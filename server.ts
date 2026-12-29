// roam-test: keeps no state
import { randomBytes } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve, sep } from "node:path";
import {
	allow,
	constant,
	type Ctx,
	defineFacet,
	deny,
	forbidden,
	idOf,
	invalid,
	type KindName,
	type PersonId,
	type PiRoamPrincipal,
	type SessionId,
	sessionOf,
	ShareList,
	type ThingId,
	ThingsList,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { AgentsFilesKind, InstructionsKind, SkillsKind, TemplatesKind } from "@earendil-works/pi-roam/v1/prompt";
import {
	callerKey,
	Gives,
	makeThing,
	makeWorkspace,
	OneThing,
	ServerRuntime,
	serveMarks,
	serveSelections,
	setRowFacts,
	Things,
	thingServer,
	WorkspaceKindOf,
} from "@earendil-works/pi-roam/v1/server";
import { checkMachine, machineAnswer } from "@earendil-works/pi-roam/v1/server/environments";
import { nearestDefaults } from "@earendil-works/pi-roam/v1/server/sessions";
import {
	AgentKind,
	type LocationChoiceInputOrNull,
	type ModelChoiceOrNull,
	SessionWorkspace,
} from "@earendil-works/pi-roam/v1/sessions";
import {
	DEFAULT_BOT_COLOR,
	DEFAULT_BOT_EXPRESSION,
	DEFAULT_BOT_SHAPE,
	isValidColor,
	isValidExpression,
	isValidShape,
	normalizeAvatar,
	slugifyBotFolder,
} from "./bot-status.ts";
import {
	AllArtifacts,
	AllAutomations,
	AllBots,
	AllSessions,
	BotCreator,
	BotMemory,
	BotMemoryNotes,
	type BotMemoryRead,
	BotPinned,
	type BotProfileId,
	BotProfileKind,
	type BotProfileSummary,
	type BotProfileUpdate,
	type BotPromptBundle,
	BotsApp,
	MAX_INLINE_MEMORY_BYTES,
	MAX_MEMORY_BYTES,
	MAX_MEMORY_NOTE_CHARS,
	MAX_MEMORY_PROMPT_BYTES,
	MAX_PERSONAL_PROMPT_BYTES,
	PersonMemoryNotes,
	type PersonNote,
} from "./contract.ts";
import { looksLikeSecret, secretRefusalMessage } from "./secret-guard.ts";
import {
	BotProfileStore,
	isMemoryExpired,
	serveStore,
	type StoredBotProfile,
	toPublicMemoryNote,
	toPublicPersonNote,
} from "./store.ts";

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function summaryOf(row: StoredBotProfile): BotProfileSummary {
	return {
		shape: row.shape,
		color: row.color,
		expression: row.expression,
		role: row.role,
		pinned: row.pinned ? 1 : 0,
	};
}

function validatePatch(input: BotProfileUpdate): BotProfileUpdate {
	if (input.shape !== undefined && !isValidShape(input.shape))
		throw invalid("args", `work.bots: unknown shape "${input.shape}"`);
	if (input.color !== undefined && !isValidColor(input.color))
		throw invalid("args", `work.bots: invalid color "${input.color}"`);
	if (input.expression !== undefined && !isValidExpression(input.expression))
		throw invalid("args", `work.bots: unknown expression "${input.expression}"`);
	return {
		...(input.shape === undefined ? {} : { shape: input.shape }),
		...(input.color === undefined ? {} : { color: input.color }),
		...(input.expression === undefined ? {} : { expression: input.expression }),
		...(input.role === undefined ? {} : { role: input.role.trim() }),
		...(input.pinned === undefined ? {} : { pinned: input.pinned }),
	};
}

function resolveCanonicalMemberName(
	about: string | undefined,
	personNames: ReadonlyMap<PersonId, string>,
): string {
	const needle = about?.trim().toLowerCase() ?? "";
	if (needle.length === 0) return "";
	for (const name of personNames.values()) {
		if (name.trim().toLowerCase() === needle) return name;
	}
	return "";
}

function validateMemoryText(raw: string): string {
	const text = raw.replace(/\s+/g, " ").trim();
	if (text.length === 0) throw invalid("args", "work.bots: memory note cannot be empty");
	if (text.length > MAX_MEMORY_NOTE_CHARS) {
		throw invalid("args", `work.bots: memory note exceeds ${MAX_MEMORY_NOTE_CHARS} characters`);
	}
	const secretKind = looksLikeSecret(text);
	if (secretKind !== undefined) {
		throw invalid("args", secretRefusalMessage(secretKind));
	}
	return text;
}

function validateUntilDate(raw: string | undefined): string {
	if (raw === undefined) return "";
	const clean = raw.trim();
	if (clean.length === 0) return "";
	if (!ISO_DATE_RE.test(clean)) {
		throw invalid("args", `work.bots: until date must use YYYY-MM-DD format, got "${clean}"`);
	}
	return clean;
}

function botsBaseDir(): string {
	const override = process.env.PI_ROAM_BOTS_DIR?.trim();
	return resolve(override && override.length > 0 ? override : join(homedir(), "pi-scratch", "bots"));
}

/** Atomically creates a safe dedicated folder under `~/pi-scratch/bots/<slug>` so `work.safety` never blocks ThisDevice bots. */
function allocateBotFolder(name: string): string {
	const root = botsBaseDir();
	mkdirSync(root, { recursive: true });
	const base = slugifyBotFolder(name);

	for (let attempt = 0; attempt < 16; attempt++) {
		const leaf = attempt === 0 ? base : `${base}-${randomBytes(3).toString("hex")}`;
		const candidate = resolve(root, leaf);
		if (!candidate.startsWith(`${root}${sep}`)) {
			throw invalid("args", "work.bots: invalid bot folder path");
		}
		try {
			mkdirSync(candidate);
			return candidate;
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code === "EEXIST") continue;
			throw error;
		}
	}
	throw invalid("args", "work.bots: could not allocate a unique bot folder");
}

/** Lists thing IDs living directly in `workspace` (`from === null`), never returning inherited ancestor things. */
async function listOwnThingIds(
	workspace: WorkspaceId,
	kind: KindName,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<readonly string[]> {
	const list = await ctx.get(ThingsList, { workspace, kind, from: "" });
	const watch = await list.list.watch(ctx);
	try {
		return watch.value.rows.filter((row) => row.from === null).map((row) => row.thing);
	} finally {
		await watch.stop();
	}
}

async function resolveSessionLocation(
	session: WorkspaceId,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<{ readonly machine: MachineId; readonly folder: string } | null> {
	const list = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
	const watch = await list.list.watch(ctx);
	let agentId: ReturnType<typeof idOf<typeof AgentKind>>;
	try {
		const own = watch.value.rows.findLast((row) => row.from === null);
		agentId = own === undefined ? undefined : idOf(AgentKind, own);
	} finally {
		await watch.stop();
	}
	if (agentId === undefined) return null;
	const agent = await ctx.get(AgentKind.contract, { workspace: session, thing: agentId });
	const read = withTicks(agent, "read");
	if (read === undefined) return null;
	const locWatch = await read.location.watch(ctx);
	try {
		return locWatch.value;
	} finally {
		await locWatch.stop();
	}
}

/** Confines memory reads/writes strictly to `<realFolder>/.pi/MEMORY.md` and refuses symlinks. */
function resolveConfinedMemoryPath(folder: string): { readonly piDir: string; readonly filePath: string } | null {
	let realFolder: string;
	try {
		realFolder = realpathSync.native(folder);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
		throw error;
	}
	const piDir = join(realFolder, ".pi");
	try {
		const stat = lstatSync(piDir);
		if (stat.isSymbolicLink() || !stat.isDirectory()) {
			throw invalid("args", "work.bots: .pi must be a real directory, not a symlink");
		}
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
	}
	const filePath = join(piDir, "MEMORY.md");
	try {
		const stat = lstatSync(filePath);
		if (stat.isSymbolicLink() || !stat.isFile()) {
			throw invalid("args", "work.bots: .pi/MEMORY.md must be a regular file, not a symlink");
		}
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
	}
	if (!resolve(filePath).startsWith(`${realFolder}${sep}.pi${sep}`)) {
		throw invalid("args", "work.bots: memory path escaped bot folder");
	}
	return { piDir, filePath };
}

type SessionPrivacy = {
	readonly isShared: boolean;
	readonly singleOwnerPerson: PersonId | undefined;
	readonly botName: string;
	readonly personNames: ReadonlyMap<PersonId, string>;
};

/**
 * Fail-closed privacy inspection as server:
 * - Any group role or external session agent -> shared (`singleOwnerPerson: undefined`).
 * - Exactly 1 person with access -> private to that person.
 * - Multiple people: fails closed unless there is strictly 1 Pi Owner (with ZERO explicit `rowHere` rows
 *   on the session or any ancestor Space below Pi root) + 1 non-owner who created this bot (`creatorPerson === target`).
 *   Any explicit share (on a Family Space where the Owner kept an explicit role row, or directly on the bot,
 *   or multiple Pi owners, or unknown creator) fails closed to shared and NEVER injects personal profile notes.
 */
async function inspectSessionPrivacy(
	session: SessionId,
	creatorPerson: string,
	serverCtx: Ctx<PiRoamPrincipal>,
): Promise<SessionPrivacy> {
	const things = await serverCtx.get(Things, {});
	const piId = await things.pi({}, serverCtx);

	let botName = "";
	const chain: WorkspaceId[] = [];
	let current: WorkspaceId | null = session;
	for (let depth = 0; depth < 16 && current !== null && current !== piId; depth++) {
		const targetWs: WorkspaceId = current;
		chain.push(targetWs);
		const ws = await serverCtx.get(Workspace, { workspace: targetWs });
		const infoWatch = await ws.info.watch(serverCtx);
		try {
			if (targetWs === session) botName = infoWatch.value.name;
			current = infoWatch.value.parent;
		} finally {
			await infoWatch.stop();
		}
	}

	const share = await serverCtx.get(ShareList, { workspace: session, thing: "" as ThingId });
	const shareWatch = await share.list.watch(serverCtx);
	const rows = shareWatch.value.rows;
	await shareWatch.stop();

	const personNames = new Map<PersonId, string>();
	const people: Array<{ readonly person: PersonId; readonly owner: boolean }> = [];
	let hasGroup = false;
	let hasExternalAgent = false;

	for (const row of rows) {
		if (row.party.kind === "group") {
			hasGroup = true;
		} else if (row.party.kind === "agent" && row.party.session !== session) {
			hasExternalAgent = true;
		} else if (row.party.kind === "person") {
			personNames.set(row.party.person, row.name);
			people.push({ person: row.party.person, owner: row.owner });
		}
	}

	if (hasGroup || hasExternalAgent) {
		return { isShared: true, singleOwnerPerson: undefined, botName, personNames };
	}

	if (people.length === 0) {
		return { isShared: false, singleOwnerPerson: undefined, botName, personNames };
	}

	if (people.length === 1) {
		return { isShared: false, singleOwnerPerson: people[0]!.person, botName, personNames };
	}

	// Multiple people present: fail closed if creator is unknown or there are multiple Pi owners.
	if (creatorPerson.length === 0) {
		return { isShared: true, singleOwnerPerson: undefined, botName, personNames };
	}

	const owners = people.filter((p) => p.owner);
	const nonOwners = people.filter((p) => !p.owner);
	if (owners.length > 1 || nonOwners.length !== 1) {
		return { isShared: true, singleOwnerPerson: undefined, botName, personNames };
	}

	// Pi Roam reports `from: piId` for an owner even when the owner ALSO has an explicit role row on a
	// shared space (like Family) or directly on the bot. Check `rowHere` on every workspace below Pi root.
	let hasExplicitOwnerBelowPi = false;
	for (const wsId of chain) {
		const ancestorShare = await serverCtx.get(ShareList, { workspace: wsId, thing: "" as ThingId });
		const ancestorWatch = await ancestorShare.list.watch(serverCtx);
		try {
			if (ancestorWatch.value.rows.some((r) => r.party.kind === "person" && r.owner && r.rowHere)) {
				hasExplicitOwnerBelowPi = true;
				break;
			}
		} finally {
			await ancestorWatch.stop();
		}
	}

	const target = nonOwners[0]!.person;
	if (!hasExplicitOwnerBelowPi && creatorPerson === target) {
		return { isShared: false, singleOwnerPerson: target, botName, personNames };
	}

	return { isShared: true, singleOwnerPerson: undefined, botName, personNames };
}

function capNotesToBudget<T extends { readonly text: string }>(notes: readonly T[], maxBytes: number): T[] {
	const out: T[] = [];
	let bytes = 0;
	for (const note of notes) {
		const size = Buffer.byteLength(note.text, "utf8") + 32;
		if (bytes + size > maxBytes) break;
		bytes += size;
		out.push(note);
	}
	return out;
}

export default defineFacet((host) => {
	serveStore(host);
	serveMarks(host, [BotPinned]);
	serveSelections(host, [AllBots, AllSessions, AllAutomations, AllArtifacts]);

	thingServer(host, BotProfileKind, {
		implement: ({ thing, self }) => {
			const store = self.get(BotProfileStore, {});
			const read = self.liveQuery(store.profiles.one, { thing }, { first: 1 });
			return {
				shape: () => self.derive([read], ([{ rows }]) => rows[0]?.shape ?? DEFAULT_BOT_SHAPE),
				color: () => self.derive([read], ([{ rows }]) => rows[0]?.color ?? DEFAULT_BOT_COLOR),
				expression: () => self.derive([read], ([{ rows }]) => rows[0]?.expression ?? DEFAULT_BOT_EXPRESSION),
				role: () => self.derive([read], ([{ rows }]) => rows[0]?.role ?? ""),
				pinned: () => self.derive([read], ([{ rows }]) => rows[0]?.pinned ?? false),
				update: async (input, ctx) => {
					const clean = validatePatch(input);
					const next = await store.patch({ thing, ...clean }, ctx);
					await setRowFacts(await ctx.get(Things, {}), BotProfileKind, { row: thing, summary: summaryOf(next) }, ctx);
					return null;
				},
			};
		},
		making: async ({ thing, input }, ctx) => {
			const clean = validatePatch(input);
			const avatar = normalizeAvatar(clean);
			const row: StoredBotProfile = {
				thing,
				shape: avatar.shape,
				color: avatar.color,
				expression: avatar.expression,
				role: clean.role ?? "",
				pinned: clean.pinned ?? false,
			};
			await (await ctx.get(BotProfileStore, {})).put(row, ctx);
		},
		made: async ({ thing }, ctx) => {
			const store = await ctx.get(BotProfileStore, {});
			const row = (await store.profiles.one.page({ thing }, 1, ctx)).items[0];
			if (row !== undefined) {
				await setRowFacts(await ctx.get(Things, {}), BotProfileKind, { row: thing, summary: summaryOf(row) }, ctx);
			}
		},
		deleted: async (thing, ctx) => {
			await (await ctx.get(BotProfileStore, {})).clear({ thing }, ctx);
		},
	});

	host.serve(
		BotCreator,
		(_params, principal, admitted) => {
			const caller = { kind: "person" as const, person: admitted.person };
			const key = callerKey(principal);

			const createBotSession = async (
				input: {
					readonly name: string;
					readonly cleanProfile: BotProfileUpdate;
					readonly persona: string;
					readonly targetWorkspace?: WorkspaceId;
					readonly machine?: MachineId;
					readonly explicitFolder?: string;
					readonly isolateBrain?: boolean;
					readonly model?: ModelChoiceOrNull;
				},
				ctx: Ctx<PiRoamPrincipal>,
			) => {
				const things = await ctx.get(Things, {});
				const pi = await things.pi({}, ctx);
				const target = input.targetWorkspace ?? pi;

				const targetAnswer = await things.answerOf({ workspace: target, thing: target, callerKey: key }, ctx);
				if (!targetAnswer?.makes?.includes(SessionWorkspace.name)) {
					throw forbidden("work.bots: not allowed to create a bot here");
				}

				const thisDevice = (await ctx.get(OneThing, { kind: ThisDevice.name })).thing.value as MachineId | "";
				const explicitFolder = input.explicitFolder?.trim() ?? "";

				let allocatedFolder: string | undefined;
				let location: LocationChoiceInputOrNull | undefined;

				if (input.machine !== undefined || explicitFolder.length > 0) {
					const chosenMachine = input.machine ?? (thisDevice !== "" ? thisDevice : undefined);
					if (chosenMachine !== undefined) {
						checkMachine(chosenMachine, caller, await machineAnswer(things, target, chosenMachine, caller, ctx));
						if (explicitFolder.length > 0) {
							location = { kind: "folder", location: { machine: chosenMachine, folder: explicitFolder } };
						} else if (thisDevice !== "" && chosenMachine === thisDevice) {
							allocatedFolder = allocateBotFolder(input.name);
							location = { kind: "folder", location: { machine: chosenMachine, folder: allocatedFolder } };
						} else {
							location = { kind: "scratch", machine: chosenMachine };
						}
					} else {
						location = null;
					}
				} else {
					const defaults = await nearestDefaults(target, ctx);
					if (defaults.location === null && thisDevice !== "") {
						let canUseThisDevice = false;
						try {
							checkMachine(thisDevice, caller, await machineAnswer(things, target, thisDevice, caller, ctx));
							canUseThisDevice = true;
						} catch {
							canUseThisDevice = false;
						}
						if (canUseThisDevice) {
							allocatedFolder = allocateBotFolder(input.name);
							location = { kind: "folder", location: { machine: thisDevice, folder: allocatedFolder } };
						}
					}
				}

				let madeSession: Awaited<ReturnType<typeof makeWorkspace>>;
				try {
					madeSession = await makeWorkspace(
						things,
						SessionWorkspace,
						{
							workspace: target,
							name: input.name,
							input: {
								shared: false,
								...(location === undefined ? {} : { location }),
								...(input.model === undefined ? {} : { model: input.model }),
							},
							by: caller,
						},
						ctx,
					);
				} catch (error) {
					if (allocatedFolder !== undefined) rmSync(allocatedFolder, { recursive: true, force: true });
					throw error;
				}

				const session = sessionOf(madeSession.workspace);

				const ws = await ctx.get(Workspace, { workspace: session });
				await withTicks(ws, "rename")?.setOpensWith({ opensWith: { kind: "app", app: BotsApp } }, ctx);

				const madeProfile = await makeThing(
					things,
					BotProfileKind,
					{
						workspace: session,
						name: "Bot profile",
						input: input.cleanProfile,
						by: caller,
					},
					ctx,
				);

				if (input.persona.length > 0) {
					await makeThing(
						things,
						InstructionsKind,
						{
							workspace: session,
							name: "Persona",
							input: { text: input.persona },
							by: caller,
						},
						ctx,
					);
				}

				if (input.isolateBrain === true) {
					const sessionAnswer = await things.answerOf(
						{ workspace: session, thing: session, callerKey: key },
						ctx,
					);
					const allowedMakes = sessionAnswer?.makes ?? [];
					if (allowedMakes.includes(AgentsFilesKind.name)) {
						await makeThing(
							things,
							AgentsFilesKind,
							{
								workspace: session,
								name: "Bot AGENTS.md",
								input: { serverGlobal: false, machineGlobal: false, workingFolder: false },
								by: caller,
							},
							ctx,
						);
					}
					if (allowedMakes.includes(SkillsKind.name)) {
						await makeThing(
							things,
							SkillsKind,
							{
								workspace: session,
								name: "Bot skills",
								input: { user: false, project: true },
								by: caller,
							},
							ctx,
						);
					}
					if (allowedMakes.includes(TemplatesKind.name)) {
						await makeThing(
							things,
							TemplatesKind,
							{
								workspace: session,
								name: "Bot templates",
								input: { user: false, project: true },
								by: caller,
							},
							ctx,
						);
					}
				}

				const store = await ctx.get(BotProfileStore, {});
				await store.patchMeta(
					{
						session,
						profileThing: madeProfile.thing,
						creatorPerson: admitted.person,
						usePersonalProfile: true,
					},
					ctx,
				);

				return { session, profile: madeProfile.thing as BotProfileId };
			};

			return {
				createBot: async (input, ctx) => {
					const name = input.name.trim();
					if (name.length === 0) throw invalid("args", "work.bots: name is required");
					const cleanProfile = validatePatch({
						shape: input.shape,
						color: input.color,
						expression: input.expression,
						role: input.role,
						pinned: input.pinned,
					});
					return createBotSession(
						{
							name,
							cleanProfile,
							persona: input.persona?.trim() ?? "",
							...(input.targetWorkspace === undefined ? {} : { targetWorkspace: input.targetWorkspace }),
							...(input.machine === undefined ? {} : { machine: input.machine }),
							...(input.folder === undefined ? {} : { explicitFolder: input.folder }),
							...(input.isolateBrain === undefined ? {} : { isolateBrain: input.isolateBrain }),
							...(input.model === undefined ? {} : { model: input.model }),
						},
						ctx,
					);
				},
				attachProfile: async (input, ctx) => {
					const cleanProfile = validatePatch({
						shape: input.shape,
						color: input.color,
						expression: input.expression,
						role: input.role,
						pinned: input.pinned,
					});
					const things = await ctx.get(Things, {});
					const workspaceKind = (await ctx.get(WorkspaceKindOf, { workspace: input.session })).kind.value;
					const sessionAnswer = await things.answerOf(
						{ workspace: input.session, thing: input.session, callerKey: key },
						ctx,
					);
					if (
						workspaceKind !== SessionWorkspace.name ||
						sessionAnswer === null ||
						!sessionAnswer.makes?.includes(BotProfileKind.name) ||
						!sessionAnswer.ticks.includes("rename")
					) {
						throw forbidden("work.bots: cannot turn this session into a bot");
					}

					const existingIds = await listOwnThingIds(input.session, BotProfileKind.name, ctx);
					if (existingIds.length > 0) {
						throw invalid("args", "work.bots: session already has a bot profile");
					}

					const madeProfile = await makeThing(
						things,
						BotProfileKind,
						{
							workspace: input.session,
							name: "Bot profile",
							input: cleanProfile,
							by: caller,
						},
						ctx,
					);
					const ws = await ctx.get(Workspace, { workspace: input.session });
					await withTicks(ws, "rename")?.setOpensWith({ opensWith: { kind: "app", app: BotsApp } }, ctx);
					const store = await ctx.get(BotProfileStore, {});
					await store.patchMeta(
						{
							session: sessionOf(input.session),
							profileThing: madeProfile.thing,
							creatorPerson: admitted.person,
							usePersonalProfile: true,
						},
						ctx,
					);
					return { profile: madeProfile.thing as BotProfileId };
				},
				savePersona: async (input, ctx) => {
					const things = await ctx.get(Things, {});
					const workspaceKind = (await ctx.get(WorkspaceKindOf, { workspace: input.session })).kind.value;
					const sessionAnswer = await things.answerOf(
						{ workspace: input.session, thing: input.session, callerKey: key },
						ctx,
					);
					if (
						workspaceKind !== SessionWorkspace.name ||
						sessionAnswer === null ||
						!sessionAnswer.makes?.includes(InstructionsKind.name) ||
						!sessionAnswer.ticks.includes("rename")
					) {
						throw forbidden("work.bots: cannot edit persona for this bot");
					}
					const text = input.text.trim();
					// Only update the session's own InstructionsKind (`from === null`), never an ancestor Space's instructions.
					const existingIds = await listOwnThingIds(input.session, InstructionsKind.name, ctx);
					const ownId = existingIds.at(-1);
					if (ownId !== undefined) {
						const inst = await ctx.get(InstructionsKind.contract, {
							workspace: input.session,
							thing: ownId as ReturnType<typeof idOf<typeof InstructionsKind>> & string,
						});
						const edit = withTicks(inst, "edit");
						if (edit === undefined) throw forbidden("work.bots: cannot edit persona instructions");
						await edit.set({ text }, ctx);
						return null;
					}
					if (text.length > 0) {
						await makeThing(
							things,
							InstructionsKind,
							{ workspace: input.session, name: "Persona", input: { text }, by: caller },
							ctx,
						);
					}
					return null;
				},
				duplicateBot: async (input, ctx) => {
					const things = await ctx.get(Things, {});
					const workspaceKind = (await ctx.get(WorkspaceKindOf, { workspace: input.session })).kind.value;
					const sourceAnswer = await things.answerOf(
						{ workspace: input.session, thing: input.session, callerKey: key },
						ctx,
					);
					if (workspaceKind !== SessionWorkspace.name || sourceAnswer === null) {
						throw forbidden("work.bots: cannot read source bot");
					}

					let targetWorkspace = input.targetWorkspace;
					if (targetWorkspace === undefined) {
						const sourceWs = await ctx.get(Workspace, { workspace: input.session });
						const infoWatch = await sourceWs.info.watch(ctx);
						try {
							if (infoWatch.value.parent !== null) targetWorkspace = infoWatch.value.parent;
						} finally {
							await infoWatch.stop();
						}
					}

					const profileIds = await listOwnThingIds(input.session, BotProfileKind.name, ctx);
					const profileId = profileIds.at(-1) as BotProfileId | undefined;
					let cleanProfile: BotProfileUpdate = { pinned: false };
					const store = await ctx.get(BotProfileStore, {});
					if (profileId !== undefined) {
						const row = (await store.profiles.one.page({ thing: profileId }, 1, ctx)).items[0];
						if (row !== undefined) {
							cleanProfile = {
								shape: row.shape,
								color: row.color,
								expression: row.expression,
								role: row.role,
								pinned: false,
							};
						}
					}

					let persona = "";
					const instIds = await listOwnThingIds(input.session, InstructionsKind.name, ctx);
					const instId = instIds.at(-1);
					if (instId !== undefined) {
						const inst = await ctx.get(InstructionsKind.contract, {
							workspace: input.session,
							thing: instId as ReturnType<typeof idOf<typeof InstructionsKind>> & string,
						});
						const read = withTicks(inst, "read");
						if (read !== undefined) {
							const textWatch = await read.text.watch(ctx);
							try {
								persona = textWatch.value.trim();
							} finally {
								await textWatch.stop();
							}
						}
					}

					// Inspect the bot's own AgentsFilesKind override (`from === null`), never Pi root's inherited default.
					const ownAgentsOverrides = await listOwnThingIds(input.session, AgentsFilesKind.name, ctx);
					const ownAgentsId = ownAgentsOverrides.at(-1);
					let isolateBrain = false;
					if (ownAgentsId !== undefined) {
						const af = await ctx.get(AgentsFilesKind.contract, {
							workspace: input.session,
							thing: ownAgentsId as ReturnType<typeof idOf<typeof AgentsFilesKind>> & string,
						});
						const read = withTicks(af, "read");
						if (read !== undefined) {
							const sw = await read.serverGlobal.watch(ctx);
							try {
								isolateBrain = sw.value === false;
							} finally {
								await sw.stop();
							}
						}
					}

					const sourceLoc = await resolveSessionLocation(input.session, ctx);
					let inheritedMachine: MachineId | undefined;
					if (sourceLoc !== null) {
						const checkAt = targetWorkspace ?? (await things.pi({}, ctx));
						try {
							checkMachine(
								sourceLoc.machine,
								caller,
								await machineAnswer(things, checkAt, sourceLoc.machine, caller, ctx),
							);
							inheritedMachine = sourceLoc.machine;
						} catch {
							inheritedMachine = undefined;
						}
					}

					const nextName = input.name?.trim() || `${sourceAnswer.name} (copy)`.slice(0, 80);
					return createBotSession(
						{
							name: nextName,
							cleanProfile,
							persona,
							...(targetWorkspace === undefined ? {} : { targetWorkspace }),
							...(inheritedMachine === undefined ? {} : { machine: inheritedMachine }),
							...(isolateBrain ? { isolateBrain: true } : {}),
						},
						ctx,
					);
				},
			};
		},
		{
			admit: (_params, principal) =>
				constant(
					principal.kind === "person"
						? allow({ person: principal.person })
						: deny("work.bots: only a person may create bots"),
				),
		},
	);

	host.serve(
		BotMemoryNotes,
		({ session }, _principal, admitted, objSelf) => {
			const store = objSelf.get(BotProfileStore, {});
			const runtime = objSelf.registry(ServerRuntime);
			const readNotes = objSelf.liveQuery(store.botMemories.bySession, { session }, { first: 100 });
			const readMeta = objSelf.liveQuery(store.meta.one, { session }, { first: 1 });

			const loadPrivacy = (ctx: Ctx<PiRoamPrincipal>) =>
				runtime.value.host.root(async (serverCtx) => {
					const meta = (await store.meta.one.page({ session }, 1, serverCtx)).items[0];
					return inspectSessionPrivacy(session, meta?.creatorPerson ?? "", serverCtx);
				}, ctx);

			return {
				notes: objSelf.derive([readNotes], ([{ rows }]) =>
					rows.filter((row) => !isMemoryExpired(row.until)).map(toPublicMemoryNote),
				),
				usePersonalProfile: objSelf.derive([readMeta], ([{ rows }]) => rows[0]?.usePersonalProfile ?? true),
				canEdit: constant(admitted.canEdit),
				add: async ({ text, until, about, replaceId }, ctx) => {
					if (!admitted.canEdit) {
						throw forbidden("work.bots: not allowed to edit this bot's memory");
					}
					const cleanText = validateMemoryText(text);
					const cleanUntil = until === undefined ? undefined : validateUntilDate(until);
					const cleanReplaceId = replaceId?.trim() ?? "";

					if (cleanReplaceId.length > 0) {
						let replaceByName: string | undefined;
						if (about !== undefined) {
							if (about.trim().length === 0) {
								replaceByName = "";
							} else {
								const privacy = await loadPrivacy(ctx);
								const resolved = resolveCanonicalMemberName(about, privacy.personNames);
								if (resolved.length > 0) replaceByName = resolved;
							}
						}
						const updated = await store.updateBotMemory(
							{
								session,
								id: cleanReplaceId,
								text: cleanText,
								...(cleanUntil === undefined ? {} : { until: cleanUntil }),
								...(replaceByName === undefined ? {} : { byName: replaceByName }),
							},
							ctx,
						);
						return toPublicMemoryNote(updated);
					}

					let byName = "";
					if (about !== undefined) {
						const privacy = await loadPrivacy(ctx);
						byName = resolveCanonicalMemberName(about, privacy.personNames);
					} else if (admitted.person !== undefined) {
						const privacy = await loadPrivacy(ctx);
						byName = privacy.personNames.get(admitted.person) ?? "";
					}

					const saved = await store.addBotMemory(
						{
							session,
							text: cleanText,
							// Workers always stay attributed to "bot" in byPerson so prompt injection cannot spoof a PersonId.
							byPerson: admitted.person ?? (admitted.isWorker ? "bot" : ""),
							byName,
							until: cleanUntil ?? "",
						},
						ctx,
					);
					return toPublicMemoryNote(saved);
				},
				update: async ({ id, text, until }, ctx) => {
					if (!admitted.canEdit) {
						throw forbidden("work.bots: not allowed to edit this bot's memory");
					}
					const cleanId = id.trim();
					if (cleanId.length === 0) {
						throw invalid("args", "work.bots: memory note id is required");
					}
					const cleanText = validateMemoryText(text);
					const cleanUntil = until === undefined ? undefined : validateUntilDate(until);
					const updated = await store.updateBotMemory(
						{
							session,
							id: cleanId,
							text: cleanText,
							...(cleanUntil === undefined ? {} : { until: cleanUntil }),
						},
						ctx,
					);
					return toPublicMemoryNote(updated);
				},
				forget: async ({ id, match }, ctx) => {
					if (!admitted.canEdit) {
						throw forbidden("work.bots: not allowed to edit this bot's memory");
					}
					const cleanId = id?.trim();
					const cleanMatch = match?.trim();
					if (!cleanId && !cleanMatch) {
						throw invalid("args", "work.bots: provide an id or match text to forget");
					}
					if (!cleanId && cleanMatch !== undefined && cleanMatch.length < 3) {
						throw invalid(
							"args",
							"work.bots: forget match must be at least 3 characters (or specify an exact note id)",
						);
					}
					return store.forgetBotMemory(
						{
							session,
							...(cleanId ? { id: cleanId } : {}),
							...(cleanMatch ? { match: cleanMatch } : {}),
						},
						ctx,
					);
				},
				setUsePersonalProfile: async ({ enabled }, ctx) => {
					if (!admitted.canEdit) {
						throw forbidden("work.bots: not allowed to change this bot's profile setting");
					}
					await store.patchMeta({ session, usePersonalProfile: enabled }, ctx);
					return null;
				},
				status: async (_args, ctx) => {
					const privacy = await loadPrivacy(ctx);
					const meta = (await store.meta.one.page({ session }, 1, ctx)).items[0];
					const usePersonalProfile = meta?.usePersonalProfile ?? true;
					return {
						isShared: privacy.isShared,
						usePersonalProfile,
						personalProfileActive: !privacy.isShared && usePersonalProfile && privacy.singleOwnerPerson !== undefined,
					};
				},
				promptBundle: async (_args, ctx): Promise<BotPromptBundle> => {
					const privacy = await loadPrivacy(ctx);
					const rawBotRows = (await store.botMemories.bySession.page({ session }, 100, ctx)).items;
					const activeBotNotes = capNotesToBudget(
						rawBotRows.filter((row) => !isMemoryExpired(row.until)).map(toPublicMemoryNote),
						MAX_MEMORY_PROMPT_BYTES,
					);
					const meta = (await store.meta.one.page({ session }, 1, ctx)).items[0];
					const usePersonalProfile = meta?.usePersonalProfile ?? true;

					let personalNotes: PersonNote[] = [];
					// Strict privacy invariants:
					// 1. NEVER inject personal profile notes into shared bots.
					// 2. NEVER expose one person's personal profile notes to another person over RPC (only the
					//    session's own worker OR the profile owner themselves may read personalNotes).
					const mayReadPersonal =
						admitted.isWorker ||
						(admitted.person !== undefined && admitted.person === privacy.singleOwnerPerson);
					if (mayReadPersonal && !privacy.isShared && usePersonalProfile && privacy.singleOwnerPerson !== undefined) {
						const ownerRows = (
							await store.personMemories.byPerson.page({ person: privacy.singleOwnerPerson }, 50, ctx)
						).items;
						personalNotes = capNotesToBudget(ownerRows.map(toPublicPersonNote), MAX_PERSONAL_PROMPT_BYTES);
					}

					return {
						botNotes: activeBotNotes,
						personalNotes,
						isShared: privacy.isShared,
						botName: privacy.botName,
					};
				},
			};
		},
		{
			admit: ({ session }, principal, admitSelf) => {
				if (principal.kind === "worker") {
					if (principal.session !== session) {
						return constant(deny("work.bots: a worker may only read its own session memory"));
					}
					return constant(allow({ canEdit: true, isWorker: true }));
				}
				if (principal.kind === "person") {
					const gives = admitSelf.get(Gives, { workspace: session, callerKey: callerKey(principal) }).answers;
					return admitSelf.derive([gives], ([answers]) => {
						const ans = answers[session];
						if (ans === undefined) return deny("work.bots: no access to this bot's memory");
						return allow({
							canEdit: ans.ticks.includes("rename"),
							isWorker: false,
							person: principal.person,
						});
					});
				}
				return constant(deny("work.bots: unauthorized caller for bot memory"));
			},
		},
	);

	host.serve(
		PersonMemoryNotes,
		(_params, _principal, admitted, objSelf) => {
			const store = objSelf.get(BotProfileStore, {});
			const readNotes = objSelf.liveQuery(store.personMemories.byPerson, { person: admitted.person }, { first: 50 });
			return {
				notes: objSelf.derive([readNotes], ([{ rows }]) => rows.map(toPublicPersonNote)),
				add: async ({ text }, ctx) => {
					const cleanText = validateMemoryText(text);
					const saved = await store.addPersonMemory({ person: admitted.person, text: cleanText }, ctx);
					return toPublicPersonNote(saved);
				},
				remove: async ({ id }, ctx) => {
					return store.removePersonMemory({ person: admitted.person, id: id.trim() }, ctx);
				},
			};
		},
		{
			admit: (_params, principal) =>
				constant(
					principal.kind === "person"
						? allow({ person: principal.person })
						: deny("work.bots: only a person may manage their own profile memory"),
				),
		},
	);

	host.serve(
		BotMemory,
		(_params, principal) => {
			const key = callerKey(principal);
			const verifyMemoryTarget = async (
				session: WorkspaceId,
				requireWrite: boolean,
				ctx: Ctx<PiRoamPrincipal>,
			): Promise<
				{ readonly ok: true; readonly folder: string } | { readonly ok: false; readonly reason: "remote-machine" | "no-folder" }
			> => {
				const things = await ctx.get(Things, {});
				const workspaceKind = (await ctx.get(WorkspaceKindOf, { workspace: session })).kind.value;
				const answer = await things.answerOf({ workspace: session, thing: session, callerKey: key }, ctx);
				if (workspaceKind !== SessionWorkspace.name || answer === null) {
					throw forbidden("work.bots: cannot access this bot");
				}
				if (requireWrite && !answer.ticks.includes("rename")) {
					throw forbidden("work.bots: not allowed to edit this bot's memory");
				}
				const location = await resolveSessionLocation(session, ctx);
				if (location === null || location.folder.trim().length === 0) {
					return { ok: false, reason: "no-folder" };
				}
				const thisDevice = (await ctx.get(OneThing, { kind: ThisDevice.name })).thing.value as MachineId | "";
				if (thisDevice === "" || location.machine !== thisDevice) {
					return { ok: false, reason: "remote-machine" };
				}
				return { ok: true, folder: location.folder };
			};

			return {
				read: async ({ session }, ctx): Promise<BotMemoryRead> => {
					const target = await verifyMemoryTarget(session, false, ctx);
					if (!target.ok) return { available: false, reason: target.reason };
					const confined = resolveConfinedMemoryPath(target.folder);
					if (confined === null) return { available: false, reason: "no-folder" };
					const { filePath } = confined;
					let content = "";
					try {
						const stat = lstatSync(filePath);
						if (stat.size > MAX_MEMORY_BYTES) {
							throw invalid("args", `work.bots: .pi/MEMORY.md exceeds ${MAX_MEMORY_BYTES} bytes`);
						}
						content = readFileSync(filePath, "utf8");
					} catch (error) {
						if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
					}
					return {
						available: true,
						content,
						bytes: Buffer.byteLength(content, "utf8"),
						maxInlineBytes: MAX_INLINE_MEMORY_BYTES,
						path: filePath,
					};
				},
				write: async ({ session, content }, ctx) => {
					const target = await verifyMemoryTarget(session, true, ctx);
					if (!target.ok) {
						throw invalid("args", `work.bots: memory unavailable (${target.reason})`);
					}
					const bytes = Buffer.byteLength(content, "utf8");
					if (bytes > MAX_MEMORY_BYTES) {
						throw invalid("args", `work.bots: memory exceeds ${MAX_MEMORY_BYTES} bytes`);
					}
					const confined = resolveConfinedMemoryPath(target.folder);
					if (confined === null) {
						throw invalid("args", "work.bots: bot folder does not exist");
					}
					const { piDir, filePath } = confined;
					mkdirSync(piDir, { recursive: true });
					const dirStat = lstatSync(piDir);
					if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) {
						throw invalid("args", "work.bots: .pi must be a real directory");
					}
					try {
						const fileStat = lstatSync(filePath);
						if (fileStat.isSymbolicLink() || !fileStat.isFile()) {
							throw invalid("args", "work.bots: .pi/MEMORY.md must be a regular file, not a symlink");
						}
					} catch (error) {
						if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
					}
					const tmpFile = join(piDir, `.MEMORY.md.${randomBytes(4).toString("hex")}.tmp`);
					try {
						writeFileSync(tmpFile, content, { encoding: "utf8", mode: 0o600 });
						renameSync(tmpFile, filePath);
					} catch (error) {
						rmSync(tmpFile, { force: true });
						throw error;
					}
					return { bytes, maxInlineBytes: MAX_INLINE_MEMORY_BYTES };
				},
			};
		},
		{
			admit: (_params, principal) =>
				constant(
					principal.kind === "person"
						? allow({ person: principal.person })
						: deny("work.bots: only a person may access bot memory"),
				),
		},
	);
});
