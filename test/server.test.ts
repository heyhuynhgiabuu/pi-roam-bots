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
	PI_WORKSPACE,
	type PiRoamPrincipal,
	SelectionList,
	ThingsList,
	until,
	Workspace,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { InstructionsKind } from "@earendil-works/pi-roam/v1/prompt";
import { Things } from "@earendil-works/pi-roam/v1/server";
import {
	owner as machineOwner,
	type PagePerson,
	person as invitedPerson,
	type TestServer,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { AllBots, BotCreator, BotMemory, BotProfileKind, BotsApp, MAX_MEMORY_BYTES } from "../contract.ts";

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
});
