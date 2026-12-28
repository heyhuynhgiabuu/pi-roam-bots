import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	BACKGROUND_CONTEXT as context,
	type Ctx,
	idOf,
	MyMarks,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	SelectionList,
	ThingsList,
	until,
	Workspace,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { AgentsFilesKind, InstructionsKind, SkillsKind } from "@earendil-works/pi-roam/v1/prompt";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import {
	owner as machineOwner,
	type PagePerson,
	person as invitedPerson,
	type TestServer,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import {
	AllBots,
	BotCreator,
	BotMemory,
	BotMemoryNotes,
	BotPinned,
	BotProfileKind,
	BotsApp,
	MAX_MEMORY_BYTES,
	PersonMemoryNotes,
} from "../contract.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const BOTS_BASE = process.env.PI_ROAM_BOTS_DIR ?? join(homedir(), "pi-scratch", "bots");

let server: TestServer | undefined;

async function as<T>(who: PagePerson, fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
	return (await server!.client(who, context)).root(fn, context);
}

afterEach(async () => {
	await server?.close(context);
	server = undefined;
});

describe("work.bots server", () => {
	it("creates a bot, updates profile & persona, duplicates bot, and cleans up store on delete", async () => {
		server = await testServer({ plugins: [ROOT] }, context);
		const owner = await machineOwner(server, context);
		const botName = `Test Bot ${Date.now()}`;
		const expectedSlug = botName.toLowerCase().replace(/[^a-z0-9]+/g, "-");
		const expectedFolder = join(BOTS_BASE, expectedSlug);
		const copyFolder = join(BOTS_BASE, `${expectedSlug}-copy`);

		try {
			const { session, profile } = await as(owner, async (ctx) => {
				const creator = await ctx.get(BotCreator, {});
				return creator.createBot(
					{
						name: botName,
						role: "Daily study buddy",
						persona: "Always answer concisely.",
						shape: "octopus",
						color: "turquoise",
						expression: "happy",
						pinned: true,
					},
					ctx,
				);
			});

			assert.ok(session.length > 0);
			assert.ok(profile.length > 0);
			assert.ok(existsSync(expectedFolder), "should allocate dedicated bot folder");

			// Verify BotProfileKind state and update via ticks
			await as(owner, async (ctx) => {
				const profileObj = await ctx.get(BotProfileKind.contract, { workspace: session, thing: profile });
				const read = withTicks(profileObj, "read")!;
				assert.equal(await until(read.shape, (v) => v === "octopus", within("shape", ctx)), "octopus");
				assert.equal(await until(read.color, (v) => v === "turquoise", within("color", ctx)), "turquoise");
				assert.equal(await until(read.expression, (v) => v === "happy", within("expression", ctx)), "happy");
				assert.equal(await until(read.role, (v) => v === "Daily study buddy", within("role", ctx)), "Daily study buddy");
				assert.equal(await until(read.pinned, (v) => v === true, within("pinned", ctx)), true);

				const edit = withTicks(profileObj, "edit")!;
				await edit.update({ shape: "cloud", color: "purple", role: "Updated role" }, ctx);
				assert.equal(await until(read.shape, (v) => v === "cloud", within("updated shape", ctx)), "cloud");
				assert.equal(await until(read.color, (v) => v === "purple", within("updated color", ctx)), "purple");
				assert.equal(await until(read.role, (v) => v === "Updated role", within("updated role", ctx)), "Updated role");
			});

			// Verify savePersona updates existing InstructionsKind
			await as(owner, async (ctx) => {
				const creator = await ctx.get(BotCreator, {});
				await creator.savePersona({ session, text: "Updated Jarvis instructions." }, ctx);

				const list = await ctx.get(ThingsList, { workspace: session, kind: InstructionsKind.name, from: "" });
				const rows = await until(list.list, (l) => l.rows.length > 0, within("instructions list", ctx));
				const instId = idOf(InstructionsKind, rows.rows[0]!);
				assert.ok(instId);
				const inst = await ctx.get(InstructionsKind.contract, { workspace: session, thing: instId });
				const read = withTicks(inst, "read")!;
				assert.equal(
					await until(read.text, (v) => v === "Updated Jarvis instructions.", within("saved persona", ctx)),
					"Updated Jarvis instructions.",
				);
			});

			// Verify duplicateBot copies profile + persona into a fresh folder
			const dup = await as(owner, async (ctx) => {
				const creator = await ctx.get(BotCreator, {});
				return creator.duplicateBot({ session }, ctx);
			});
			assert.notEqual(dup.session, session);
			assert.ok(existsSync(copyFolder), "duplicate bot should allocate its own folder");

			await as(owner, async (ctx) => {
				const dupProfile = await ctx.get(BotProfileKind.contract, { workspace: dup.session, thing: dup.profile });
				const read = withTicks(dupProfile, "read")!;
				assert.equal(await until(read.shape, (v) => v === "cloud", within("dup shape", ctx)), "cloud");
				assert.equal(await until(read.role, (v) => v === "Updated role", within("dup role", ctx)), "Updated role");

				const list = await ctx.get(ThingsList, { workspace: dup.session, kind: InstructionsKind.name, from: "" });
				const rows = await until(list.list, (l) => l.rows.length > 0, within("dup instructions", ctx));
				const dupInstId = idOf(InstructionsKind, rows.rows[0]!);
				assert.ok(dupInstId);
				const inst = await ctx.get(InstructionsKind.contract, {
					workspace: dup.session,
					thing: dupInstId,
				});
				assert.equal(
					await until(withTicks(inst, "read")!.text, (v) => v === "Updated Jarvis instructions.", within("dup persona", ctx)),
					"Updated Jarvis instructions.",
				);
			});

			// Verify AllBots Selection sees both profiles, and deleting one clears it from AllBots
			await as(owner, async (ctx) => {
				const selection = await ctx.get(SelectionList, {
					workspace: PI_WORKSPACE,
					selection: AllBots.name,
					screen: "test",
				});
				const found = await until(
					selection.list,
					(list) => list.rows.some((r) => r.row === profile && r.summary?.shape === "cloud") &&
						list.rows.some((r) => r.row === dup.profile),
					within("AllBots selection rows", ctx),
				);
				const row = found.rows.find((r) => r.row === profile)!;
				assert.equal(row.parent, session);
				assert.equal(row.summary?.color, "purple");
				assert.equal(row.summary?.pinned, 1);

				// Delete duplicated BotProfileKind and assert AllBots drops it
				const dupWs = await ctx.get(Workspace, { workspace: dup.session });
				await withTicks(dupWs, "move")!.removeThing({ thing: dup.profile }, ctx);
				await until(
					selection.list,
					(list) => !list.rows.some((r) => r.row === dup.profile),
					within("AllBots row removed after delete", ctx),
				);
			});

			// Verify workspace opensWith is BotsApp
			await as(owner, async (ctx) => {
				const ws = await ctx.get(Workspace, { workspace: session });
				const info = await until(ws.info, (i) => i.opensWith !== null, within("opensWith", ctx));
				assert.deepEqual(info.opensWith, { kind: "app", app: BotsApp });
			});

			// Verify attachProfile rejects invalid shape and duplicate profiles
			await assert.rejects(
				() =>
					as(owner, async (ctx) => {
						const creator = await ctx.get(BotCreator, {});
						return creator.attachProfile({ session, shape: "not-a-shape" }, ctx);
					}),
				/unknown shape/i,
			);

			await assert.rejects(
				() =>
					as(owner, async (ctx) => {
						const creator = await ctx.get(BotCreator, {});
						return creator.attachProfile({ session, shape: "ghost" }, ctx);
					}),
				/already has a bot profile/i,
			);
		} finally {
			for (const dir of [expectedFolder, copyFolder]) {
				if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
			}
		}
	});

	it("reads and writes .pi/MEMORY.md atomically, enforces byte cap, and rejects symlinks", async () => {
		server = await testServer({ plugins: [ROOT] }, context);
		const owner = await machineOwner(server, context);
		const botName = `Mem Bot ${Date.now()}`;
		const expectedFolder = join(BOTS_BASE, botName.toLowerCase().replace(/[^a-z0-9]+/g, "-"));
		const outsideFile = join(BOTS_BASE, `outside-${Date.now()}.txt`);
		writeFileSync(outsideFile, "secret", "utf8");

		try {
			const { session } = await as(owner, async (ctx) => {
				const creator = await ctx.get(BotCreator, {});
				return creator.createBot({ name: botName }, ctx);
			});

			// Initial read: available, empty content
			const initial = await as(owner, async (ctx) => {
				const mem = await ctx.get(BotMemory, {});
				return mem.read({ session }, ctx);
			});
			assert.equal(initial.available, true);
			if (initial.available) {
				assert.equal(initial.content, "");
				assert.equal(initial.bytes, 0);
				assert.equal(initial.maxInlineBytes, 4_096);
				assert.ok(initial.path.endsWith("/.pi/MEMORY.md"));
			}

			// Write creates .pi/MEMORY.md atomically
			const payload = "# Memory\n- Prefers concise Vietnamese.\n";
			const written = await as(owner, async (ctx) => {
				const mem = await ctx.get(BotMemory, {});
				return mem.write({ session, content: payload }, ctx);
			});
			assert.equal(written.bytes, Buffer.byteLength(payload, "utf8"));
			assert.equal(readFileSync(join(expectedFolder, ".pi", "MEMORY.md"), "utf8"), payload);

			const afterRead = await as(owner, async (ctx) => {
				const mem = await ctx.get(BotMemory, {});
				return mem.read({ session }, ctx);
			});
			assert.equal(afterRead.available, true);
			if (afterRead.available) {
				assert.equal(afterRead.content, payload);
				assert.equal(afterRead.bytes, Buffer.byteLength(payload, "utf8"));
			}

			// Rejects content exceeding MAX_MEMORY_BYTES (both wire char cap and UTF-8 byte cap)
			await assert.rejects(
				() =>
					as(owner, async (ctx) => {
						const mem = await ctx.get(BotMemory, {});
						return mem.write({ session, content: "x".repeat(MAX_MEMORY_BYTES + 1) }, ctx);
					}),
				/16384|too large|at most/i,
			);
			await assert.rejects(
				() =>
					as(owner, async (ctx) => {
						const mem = await ctx.get(BotMemory, {});
						return mem.write({ session, content: "é".repeat(MAX_MEMORY_BYTES) }, ctx);
					}),
				/16384|too large|bytes/i,
			);

			// Rejects symlink MEMORY.md
			const memFile = join(expectedFolder, ".pi", "MEMORY.md");
			rmSync(memFile, { force: true });
			symlinkSync(outsideFile, memFile);
			await assert.rejects(
				() =>
					as(owner, async (ctx) => {
						const mem = await ctx.get(BotMemory, {});
						return mem.read({ session }, ctx);
					}),
				/symlink/i,
			);
			await assert.rejects(
				() =>
					as(owner, async (ctx) => {
						const mem = await ctx.get(BotMemory, {});
						return mem.write({ session, content: "overwrite" }, ctx);
					}),
				/symlink/i,
			);

			// Rejects symlink .pi directory
			rmSync(join(expectedFolder, ".pi"), { recursive: true, force: true });
			const outsideDir = join(BOTS_BASE, `outside-dir-${Date.now()}`);
			mkdirSync(outsideDir, { recursive: true });
			symlinkSync(outsideDir, join(expectedFolder, ".pi"));
			try {
				await assert.rejects(
					() =>
						as(owner, async (ctx) => {
							const mem = await ctx.get(BotMemory, {});
							return mem.write({ session, content: "escape" }, ctx);
						}),
					/symlink/i,
				);
			} finally {
				rmSync(outsideDir, { recursive: true, force: true });
			}
		} finally {
			for (const p of [expectedFolder, outsideFile]) {
				if (existsSync(p)) rmSync(p, { recursive: true, force: true });
			}
		}
	});

	it("enforces RBAC on createBot, attachProfile, edit, savePersona, duplicateBot, and BotMemory.write for viewers", async () => {
		server = await testServer({ plugins: [ROOT] }, context);
		const owner = await machineOwner(server, context);
		const pi = await server.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
		const viewer = await invitedPerson(server, { name: "Viewer", in: [pi], role: "viewer" }, context);

		const deniedName = `Denied Bot ${Date.now()}`;
		const deniedFolder = join(BOTS_BASE, deniedName.toLowerCase().replace(/[^a-z0-9]+/g, "-"));

		const ownerBotName = `Owner Bot ${Date.now()}`;
		const ownerFolder = join(BOTS_BASE, ownerBotName.toLowerCase().replace(/[^a-z0-9]+/g, "-"));

		try {
			// Viewer cannot createBot and must not allocate any folder on disk
			await assert.rejects(
				() =>
					as(viewer, async (ctx) => {
						const creator = await ctx.get(BotCreator, {});
						return creator.createBot({ name: deniedName }, ctx);
					}),
				/not allowed/i,
			);
			assert.equal(existsSync(deniedFolder), false, "viewer rejection must not create a folder");

			// Owner creates a bot; give a second person viewer access on the session itself
			const { session, profile } = await as(owner, async (ctx) => {
				const creator = await ctx.get(BotCreator, {});
				return creator.createBot({ name: ownerBotName }, ctx);
			});
			const sessionViewer = await invitedPerson(
				server,
				{ name: "SessionViewer", in: [pi, session], role: "viewer" },
				context,
			);

			await assert.rejects(
				() =>
					as(sessionViewer, async (ctx) => {
						const creator = await ctx.get(BotCreator, {});
						return creator.attachProfile({ session, shape: "ghost" }, ctx);
					}),
				/cannot turn this session into a bot/i,
			);

			await as(sessionViewer, async (ctx) => {
				const profileObj = await ctx.get(BotProfileKind.contract, { workspace: session, thing: profile });
				assert.equal(withTicks(profileObj, "edit"), undefined, "viewer must not receive edit tick on BotProfileKind");
			});

			await assert.rejects(
				() =>
					as(sessionViewer, async (ctx) => {
						const creator = await ctx.get(BotCreator, {});
						return creator.savePersona({ session, text: "hijack" }, ctx);
					}),
				/not allowed|cannot|forbidden/i,
			);

			await assert.rejects(
				() =>
					as(sessionViewer, async (ctx) => {
						const creator = await ctx.get(BotCreator, {});
						return creator.duplicateBot({ session }, ctx);
					}),
				/not allowed|cannot|forbidden/i,
			);

			await assert.rejects(
				() =>
					as(sessionViewer, async (ctx) => {
						const mem = await ctx.get(BotMemory, {});
						return mem.write({ session, content: "hijack" }, ctx);
					}),
				/not allowed|cannot|forbidden/i,
			);

			// Outsider (not in session) is refused on BotMemory.read, BotMemory.write, and duplicateBot
			await assert.rejects(
				() =>
					as(viewer, async (ctx) => {
						const mem = await ctx.get(BotMemory, {});
						return mem.read({ session }, ctx);
					}),
				/cannot|forbidden/i,
			);
			await assert.rejects(
				() =>
					as(viewer, async (ctx) => {
						const mem = await ctx.get(BotMemory, {});
						return mem.write({ session, content: "outsider" }, ctx);
					}),
				/cannot|forbidden/i,
			);
			await assert.rejects(
				() =>
					as(viewer, async (ctx) => {
						const creator = await ctx.get(BotCreator, {});
						return creator.duplicateBot({ session }, ctx);
					}),
				/cannot|forbidden/i,
			);

			// Owner cannot attachProfile to a non-session workspace (Pi root)
			await assert.rejects(
				() =>
					as(owner, async (ctx) => {
						const creator = await ctx.get(BotCreator, {});
						return creator.attachProfile({ session: pi, shape: "ghost" }, ctx);
					}),
				/cannot turn this session into a bot/i,
			);
		} finally {
			for (const dir of [deniedFolder, ownerFolder]) {
				if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
			}
		}
	});

	it("supports real owner-created multi-user Spaces, clean brain duplication, tri-state BotPinned, Memory v2 (about/replaceId/update), bounded forget, and fail-closed personal memory privacy", async () => {
		server = await testServer({ plugins: [ROOT] }, context);
		const owner = await machineOwner(server, context);
		const pi = await server.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);

		// Create BOTH Spaces the real UI way (by: owner.person):
		// - `Vợ`: owner creates private Space, invites Wife as Admin, then clicks "Use inherited" (unsetRole) for himself.
		// - `Gia đình`: owner creates private Space and KEEPS himself as an explicit member alongside Wife.
		const wifeSpace = await server.host.root(async (ctx) => {
			const things = await ctx.get(Things, {});
			const made = await makeWorkspace(
				things,
				Project,
				{
					workspace: pi,
					name: "Vợ",
					input: { folder: "/tmp", private: true },
					by: { kind: "person", person: owner.person },
				},
				ctx,
			);
			return made.workspace;
		}, context);

		const familySpace = await server.host.root(async (ctx) => {
			const things = await ctx.get(Things, {});
			const made = await makeWorkspace(
				things,
				Project,
				{
					workspace: pi,
					name: "Gia đình",
					input: { folder: "/tmp", private: true },
					by: { kind: "person", person: owner.person },
				},
				ctx,
			);
			return made.workspace;
		}, context);

		const wife = await invitedPerson(server, { name: "Vợ", in: [wifeSpace, familySpace], role: "admin" }, context);
		const husbandBotName = `Husband Private ${Date.now()}`;
		const husbandFolder = join(BOTS_BASE, husbandBotName.toLowerCase().replace(/[^a-z0-9]+/g, "-"));
		const husbandDupFolder = join(BOTS_BASE, `${husbandBotName.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-copy`);

		try {
			// Husband creates a consumer bot in Pi root with isolateBrain=true -> duplicating it must preserve isolateBrain=true
			// even though Pi root has an ancestor AgentsFilesKind with serverGlobal=true!
			const husbandBot = await as(owner, async (ctx) => {
				const creator = await ctx.get(BotCreator, {});
				return creator.createBot({ name: husbandBotName, role: "Dev ops", isolateBrain: true }, ctx);
			});
			const husbandDup = await as(owner, async (ctx) => {
				const creator = await ctx.get(BotCreator, {});
				return creator.duplicateBot({ session: husbandBot.session }, ctx);
			});
			await as(owner, async (ctx) => {
				const afList = await ctx.get(ThingsList, { workspace: husbandDup.session, kind: AgentsFilesKind.name, from: "" });
				const afRows = await until(afList.list, (l) => l.rows.some((r) => r.from === null), within("dup agentsFiles", ctx));
				const ownAf = afRows.rows.findLast((r) => r.from === null)!;
				const af = await ctx.get(AgentsFilesKind.contract, {
					workspace: husbandDup.session,
					thing: idOf(AgentsFilesKind, ownAf)!,
				});
				const read = withTicks(af, "read")!;
				assert.equal(await until(read.serverGlobal, (v) => v === false, within("dup serverGlobal", ctx)), false);
			});

			// Wife creates a bot inside Vợ BEFORE owner removes his explicit maker row -> MUST fail closed (isShared=true)
			const wifeBot = await as(wife, async (ctx) => {
				const creator = await ctx.get(BotCreator, {});
				return creator.createBot(
					{
						name: "Bếp Nhà",
						role: "Thực đơn gia đình",
						targetWorkspace: wifeSpace,
						isolateBrain: true,
					},
					ctx,
				);
			});

			// Personal profile notes (including byte cap check and secret guard)
			await as(wife, async (ctx) => {
				const pm = await ctx.get(PersonMemoryNotes, {});
				await pm.add({ text: "Vợ ở Quận 7, không ăn cay" }, ctx);
				await assert.rejects(
					() => pm.add({ text: "mật khẩu ngân hàng là secret987654" }, ctx),
					/secret|password/i,
				);
				await assert.rejects(() => pm.add({ text: "PIN: 4321" }, ctx), /secret|pin/i);
			});
			await as(owner, async (ctx) => {
				const pm = await ctx.get(PersonMemoryNotes, {});
				await pm.add({ text: "Chồng uống cà phê đen không đường" }, ctx);
			});

			await as(wife, async (ctx) => {
				const bm = await ctx.get(BotMemoryNotes, { session: wifeBot.session });
				const beforeUnset = await bm.promptBundle({}, ctx);
				assert.equal(
					beforeUnset.isShared,
					true,
					"while Owner still has explicit maker row on Vợ, privacy must fail closed (isShared=true)",
				);
				assert.equal(beforeUnset.personalNotes.length, 0);
			});

			// Owner clicks "Use inherited" (unsetRole) on Vợ so Vợ is Wife's dedicated private Space
			await as(owner, async (ctx) => {
				const ws = await ctx.get(Workspace, { workspace: wifeSpace });
				const share = withTicks(ws, "share")!;
				await share.unsetRole({ party: { kind: "person", person: owner.person } }, ctx);
			});

			// Now Wife's bot in Vợ is private to Wife, AND Owner calling promptBundle() over RPC still receives ZERO personalNotes!
			await as(wife, async (ctx) => {
				const bm = await ctx.get(BotMemoryNotes, { session: wifeBot.session });
				await assert.rejects(
					() => bm.add({ text: "api_key: prod_1234_5678_90ab" }, ctx),
					/secret|key|token/i,
				);
				const n1 = await bm.add({ text: "Bé Bông 4 tuổi thích cá hồi" }, ctx);
				await bm.add({ text: "Bé Bông không uống sữa lạnh" }, ctx);

				// Bounded forget: <3 chars refused; multi-match returns ambiguous list WITHOUT deleting anything!
				await assert.rejects(() => bm.forget({ match: "Bé" }, ctx), /at least 3|min/i);
				const multi = await bm.forget({ match: "Bé Bông" }, ctx);
				assert.equal(multi.removed, 0, "multi-match forget must NOT wipe multiple notes");
				assert.equal(multi.ambiguous?.length, 2);

				// Exact id deletes strictly 1 note
				const exact = await bm.forget({ id: n1.id }, ctx);
				assert.equal(exact.removed, 1);

				const bundle = await bm.promptBundle({}, ctx);
				assert.equal(bundle.isShared, false, "after Owner unsetRole on Vợ, Wife's bot is single-person private");
				assert.equal(bundle.botNotes.length, 1);
				assert.equal(bundle.personalNotes.length, 1, "Wife reading own private bot gets Wife's personal profile");
				assert.equal(bundle.personalNotes[0]!.text, "Vợ ở Quận 7, không ăn cay");
			});

			// Cross-person RPC privacy test: Owner calling promptBundle() on Wife's private bot MUST NOT read Wife's personalNotes!
			await as(owner, async (ctx) => {
				const bm = await ctx.get(BotMemoryNotes, { session: wifeBot.session });
				const bundle = await bm.promptBundle({}, ctx);
				assert.equal(bundle.personalNotes.length, 0, "Owner must NEVER exfiltrate Wife's personalNotes via promptBundle()");
			});

			// Memory v2: in-place update(), secret-guard on update(), replaceId validation, about validation, and viewer RBAC
			const wifeViewer = await invitedPerson(server, { name: "WifeViewer", in: [wifeBot.session], role: "viewer" }, context);
			await as(wife, async (ctx) => {
				const bm = await ctx.get(BotMemoryNotes, { session: wifeBot.session });
				const createdNote = await bm.add({ text: "Thích cà phê sữa đá", about: "vợ" }, ctx);
				assert.equal(createdNote.byName, "Vợ", "about should match known member case-insensitively and store canonical name");

				// Spoofed unknown `about` must resolve to empty byName
				const spoofedNote = await bm.add({ text: "Thích trà đào", about: "FakeAdmin" }, ctx);
				assert.equal(spoofedNote.byName, "", "unknown about name must not be stored");

				// In-place update() preserves id, enforces secret-guard, and rejects missing id
				const updated = await bm.update({ id: createdNote.id, text: "Thích bạc xỉu ít ngọt", until: "2027-06-01" }, ctx);
				assert.equal(updated.id, createdNote.id);
				assert.equal(updated.text, "Thích bạc xỉu ít ngọt");
				assert.equal(updated.until, "2027-06-01");

				await assert.rejects(
					() => bm.update({ id: createdNote.id, text: "PIN: 9988" }, ctx),
					/secret|pin/i,
				);
				await assert.rejects(
					() => bm.update({ id: "missing-note-id", text: "Nope" }, ctx),
					/not found/i,
				);

				// replaceId via add() updates in place, preserves byName on unmatched about, clears byName on explicit empty about, and rejects unknown id
				const replaced = await bm.add({ text: "Thích trà sữa ít đường", replaceId: spoofedNote.id, about: "Vợ" }, ctx);
				assert.equal(replaced.id, spoofedNote.id);
				assert.equal(replaced.text, "Thích trà sữa ít đường");
				assert.equal(replaced.byName, "Vợ");

				const unmatchedKeep = await bm.add(
					{ text: "Thích trà sữa không đá", replaceId: spoofedNote.id, about: "UnknownSpoof" },
					ctx,
				);
				assert.equal(unmatchedKeep.id, spoofedNote.id);
				assert.equal(unmatchedKeep.byName, "Vợ", "unmatched about during replaceId must preserve existing byName");

				const explicitClear = await bm.add(
					{ text: "Thích trà sữa ít đá", replaceId: spoofedNote.id, about: "" },
					ctx,
				);
				assert.equal(explicitClear.id, spoofedNote.id);
				assert.equal(explicitClear.byName, "", "explicit empty about during replaceId clears byName");

				await assert.rejects(
					() => bm.add({ text: "Bad replace", replaceId: "nonexistent-id" }, ctx),
					/not found/i,
				);

				// Cleanup extra notes so counts below stay deterministic
				await bm.forget({ id: createdNote.id }, ctx);
				await bm.forget({ id: spoofedNote.id }, ctx);
			});

			await as(wifeViewer, async (ctx) => {
				const bm = await ctx.get(BotMemoryNotes, { session: wifeBot.session });
				await assert.rejects(
					() => bm.update({ id: "any", text: "viewer tamper" }, ctx),
					/not allowed|forbidden/i,
				);
			});

			// Wife creates a legacy-pinned shared bot in Gia đình -> tri-state BotPinned allows independent unpin without mutating profile!
			const familyBot = await as(wife, async (ctx) => {
				const creator = await ctx.get(BotCreator, {});
				return creator.createBot({ name: "Trợ Lý Gia Đình", targetWorkspace: familySpace, pinned: true }, ctx);
			});

			await as(wife, async (ctx) => {
				const marks = await ctx.get(MyMarks, {});
				await marks.set(
					{ workspace: familyBot.session, row: familyBot.profile, mark: BotPinned.name, value: -1 },
					ctx,
				);
				const list = await ctx.get(SelectionList, {
					selection: AllBots.name,
					workspace: familySpace,
					screen: "test-wife-unpin",
				});
				const rows = await until(
					list.list,
					(r) => r.rows.some((row) => row.row === familyBot.profile && row.marks[BotPinned.name] === -1),
					within("wife sees unpin override", ctx),
				);
				assert.ok(rows.rows.some((row) => row.row === familyBot.profile && row.marks[BotPinned.name] === -1));
			});
			await as(owner, async (ctx) => {
				const list = await ctx.get(SelectionList, {
					selection: AllBots.name,
					workspace: familySpace,
					screen: "test-owner-still-pinned",
				});
				const rows = await until(
					list.list,
					(r) => r.rows.some((row) => row.row === familyBot.profile),
					within("owner sees familyBot", ctx),
				);
				const row = rows.rows.find((r) => r.row === familyBot.profile)!;
				assert.equal(row.summary?.pinned, 1, "legacy pinned stays 1 for Owner");
				assert.notEqual(row.marks[BotPinned.name], -1, "Wife's unpin must NOT affect Owner");
			});

			// Shared Family bot MUST NEVER inject either spouse's personal profile!
			// Also test cross-session Memory v2 isolation: wifeBot cannot update/replaceId a REAL note owned by familyBot.
			await as(wife, async (ctx) => {
				const bm = await ctx.get(BotMemoryNotes, { session: familyBot.session });
				const familyNote = await bm.add({ text: "Cuối tuần đi Đà Lạt" }, ctx);
				const bundle = await bm.promptBundle({}, ctx);
				assert.equal(bundle.isShared, true, "Gia đình bot must be detected as shared");
				assert.equal(bundle.personalNotes.length, 0, "Shared bot must NEVER inject personal profile notes");

				const wifeBm = await ctx.get(BotMemoryNotes, { session: wifeBot.session });
				await assert.rejects(
					() => wifeBm.update({ id: familyNote.id, text: "Cross-session tamper" }, ctx),
					/not found/i,
				);
				await assert.rejects(
					() => wifeBm.add({ text: "Cross-session replace tamper", replaceId: familyNote.id }, ctx),
					/not found/i,
				);
				const afterCrossAttempt = await bm.promptBundle({}, ctx);
				assert.equal(
					afterCrossAttempt.botNotes.find((n) => n.id === familyNote.id)?.text,
					"Cuối tuần đi Đà Lạt",
					"cross-session update/replaceId attempt must leave target note intact",
				);
			});

			// Duplicating Wife's bot stays in Vợ, preserves SQLite BotMeta compatibility, and deleting it purges orphaned SQLite memories!
			const dup = await as(wife, async (ctx) => {
				const creator = await ctx.get(BotCreator, {});
				return creator.duplicateBot({ session: wifeBot.session, name: "Bếp Nhà 2" }, ctx);
			});
			await as(wife, async (ctx) => {
				const bm = await ctx.get(BotMemoryNotes, { session: dup.session });
				await bm.add({ text: "Temp note before delete" }, ctx);

				const parentWs = await ctx.get(Workspace, { workspace: wifeSpace });
				const move = withTicks(parentWs, "move")!;
				await move.removeWorkspace({ workspace: dup.session }, ctx);
			});

			// Verify BotMeta & BotMemories were purged cleanly when dup was deleted
			const remainingDupNotes = await server.host.root(async (ctx) => {
				const { BotProfileStore } = await import("../store.ts");
				const store = await ctx.get(BotProfileStore, {});
				const mems = await store.botMemories.bySession.page({ session: dup.session }, 10, ctx);
				const meta = await store.meta.one.page({ session: dup.session }, 1, ctx);
				return { mems: mems.items.length, meta: meta.items.length };
			}, context);
			assert.equal(remainingDupNotes.mems, 0, "deleted bot's memories must be purged from SQLite");
			assert.equal(remainingDupNotes.meta, 0, "deleted bot's meta must be purged from SQLite");
		} finally {
			for (const dir of [husbandFolder, husbandDupFolder]) {
				if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
			}
		}
	});
});
