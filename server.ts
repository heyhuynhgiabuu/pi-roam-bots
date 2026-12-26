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
	type PiRoamPrincipal,
	sessionOf,
	ThingsList,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { InstructionsKind } from "@earendil-works/pi-roam/v1/prompt";
import {
	callerKey,
	makeThing,
	makeWorkspace,
	OneThing,
	serveSelections,
	setRowFacts,
	Things,
	thingServer,
	WorkspaceKindOf,
} from "@earendil-works/pi-roam/v1/server";
import { checkMachine, machineAnswer } from "@earendil-works/pi-roam/v1/server/environments";
import { AgentKind, type LocationChoiceInputOrNull, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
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
	AllAutomations,
	AllBots,
	AllSessions,
	BotCreator,
	BotMemory,
	type BotMemoryRead,
	type BotProfileId,
	BotProfileKind,
	type BotProfileSummary,
	type BotProfileUpdate,
	BotsApp,
	MAX_INLINE_MEMORY_BYTES,
	MAX_MEMORY_BYTES,
} from "./contract.ts";
import { BotProfileStore, serveStore, type StoredBotProfile } from "./store.ts";
import { serveVoiceRoutes } from "./voice-server.ts";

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

async function listThingIds(
	workspace: WorkspaceId,
	kind: KindName,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<readonly string[]> {
	const list = await ctx.get(ThingsList, { workspace, kind, from: "" });
	const watch = await list.list.watch(ctx);
	try {
		return watch.value.rows.map((row) => row.thing);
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
		const [first] = watch.value.rows;
		agentId = first === undefined ? undefined : idOf(AgentKind, first);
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

export default defineFacet((host, self) => {
	serveStore(host);
	serveSelections(host, [AllBots, AllSessions, AllAutomations]);
	serveVoiceRoutes(self);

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
					readonly machine?: MachineId;
					readonly explicitFolder?: string;
				},
				ctx: Ctx<PiRoamPrincipal>,
			) => {
				const things = await ctx.get(Things, {});
				const pi = await things.pi({}, ctx);

				const piAnswer = await things.answerOf({ workspace: pi, thing: pi, callerKey: key }, ctx);
				if (!piAnswer?.makes?.includes(SessionWorkspace.name)) {
					throw forbidden("work.bots: not allowed to create a bot here");
				}

				const thisDevice = (await ctx.get(OneThing, { kind: ThisDevice.name })).thing.value as MachineId | "";
				const chosenMachine = input.machine ?? (thisDevice !== "" ? thisDevice : undefined);
				const explicitFolder = input.explicitFolder?.trim() ?? "";

				if (chosenMachine !== undefined) {
					checkMachine(chosenMachine, caller, await machineAnswer(things, pi, chosenMachine, caller, ctx));
				}

				let allocatedFolder: string | undefined;
				let location: LocationChoiceInputOrNull = null;
				if (chosenMachine !== undefined) {
					if (explicitFolder.length > 0) {
						location = { kind: "folder", location: { machine: chosenMachine, folder: explicitFolder } };
					} else if (thisDevice !== "" && chosenMachine === thisDevice) {
						allocatedFolder = allocateBotFolder(input.name);
						location = { kind: "folder", location: { machine: chosenMachine, folder: allocatedFolder } };
					} else {
						location = { kind: "scratch", machine: chosenMachine };
					}
				}

				let madeSession: Awaited<ReturnType<typeof makeWorkspace>>;
				try {
					madeSession = await makeWorkspace(
						things,
						SessionWorkspace,
						{
							workspace: pi,
							name: input.name,
							input: { shared: false, location },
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
							...(input.machine === undefined ? {} : { machine: input.machine }),
							...(input.folder === undefined ? {} : { explicitFolder: input.folder }),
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

					const existingIds = await listThingIds(input.session, BotProfileKind.name, ctx);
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
					const existingIds = await listThingIds(input.session, InstructionsKind.name, ctx);
					const firstId = existingIds[0];
					if (firstId !== undefined) {
						const inst = await ctx.get(InstructionsKind.contract, {
							workspace: input.session,
							thing: firstId as ReturnType<typeof idOf<typeof InstructionsKind>> & string,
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

					const profileIds = await listThingIds(input.session, BotProfileKind.name, ctx);
					const profileId = profileIds[0] as BotProfileId | undefined;
					let cleanProfile: BotProfileUpdate = { pinned: false };
					if (profileId !== undefined) {
						const store = await ctx.get(BotProfileStore, {});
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
					const instIds = await listThingIds(input.session, InstructionsKind.name, ctx);
					const instId = instIds[0];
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

					const sourceLoc = await resolveSessionLocation(input.session, ctx);
					const nextName = input.name?.trim() || `${sourceAnswer.name} (copy)`.slice(0, 80);
					return createBotSession(
						{
							name: nextName,
							cleanProfile,
							persona,
							...(sourceLoc === null ? {} : { machine: sourceLoc.machine }),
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
		BotMemory,
		(_params, principal) => {
			const key = callerKey(principal);
			const verifyMemoryTarget = async (
				session: WorkspaceId,
				requireWrite: boolean,
				ctx: Ctx<PiRoamPrincipal>,
			): Promise<{ readonly ok: true; readonly folder: string } | { readonly ok: false; readonly reason: "remote-machine" | "no-folder" }> => {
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
