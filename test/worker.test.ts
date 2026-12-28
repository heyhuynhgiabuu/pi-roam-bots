import assert from "node:assert/strict";
import { existsSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	BACKGROUND_CONTEXT as context,
	type Ctx,
	idOf,
	type PiRoamPrincipal,
	type SessionId,
	sessionOf,
	ThingsList,
	until,
	uuidv7,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, AgentKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	callAnswer,
	ids,
	owner as machineOwner,
	type PagePerson,
	person as invitedPerson,
	TEST_MODEL_PROVIDER,
	type TestServer,
	testModelProvider,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import type { ConversationView, EntryRecord } from "@earendil-works/pi-roam/v1/web";
import { BotCreator, BotMemoryNotes } from "../contract.ts";
import { BotProfileStore } from "../store.ts";
import { FORGET_TOOL_NAME, REMEMBER_TOOL_NAME } from "../worker.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const BOTS_BASE = process.env.PI_ROAM_BOTS_DIR ?? join(homedir(), "pi-scratch", "bots");

let server: TestServer | undefined;

async function as<T>(who: PagePerson, fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
	return (await server!.client(who, context)).root(fn, context);
}

function textOf(entry: EntryRecord): string | undefined {
	const message = entry.model?.[0];
	if (message?.role !== "assistant") return undefined;
	return message.content.map((part) => (part.type === "text" ? part.text : "")).join("");
}

function toolResultsOf(view: ConversationView): Array<{ readonly text: string; readonly isError: boolean }> {
	return view.entries
		.filter((entry) => entry.kind === "pi.tool-result")
		.map((entry) => {
			const msg = entry.model?.[0];
			if (msg?.role !== "toolResult") return { text: "", isError: false };
			const text = msg.content.map((part) => (part.type === "text" ? part.text : "")).join("");
			return { text, isError: msg.isError === true };
		});
}

async function runTurn(who: PagePerson, session: SessionId, text: string): Promise<ConversationView> {
	return as(who, async (ctx) => {
		const things = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
		const [row] = (await until(things.list, (l) => l.rows.length > 0, within("agent row", ctx))).rows;
		const agent = await ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row!)! });
		const main = (await until(agent.main, (key) => key !== null, within("main key", ctx)))!;
		const feed = await ctx.get(AgentConversation, { session, conversation: main });
		await withTicks(feed, "send")!.submit({ parts: [text], whenBusy: "steer", requestId: uuidv7() }, ctx);
		const read = withTicks(feed, "read")!;
		return (await until(
			read.view,
			(v) =>
				(v as ConversationView | null)?.entries.some(
					(entry) => entry.kind === "pi.assistant" && textOf(entry) === "Done.",
				) === true,
			within("turn done", ctx),
		)) as ConversationView;
	});
}

afterEach(async () => {
	await server?.close(context);
	server = undefined;
});

describe("worker BotProfileKind thingHarness and Memory v2 tools", () => {
	it("enforces BotMemoryNotes RBAC for outsider, viewer, and owner", async () => {
		server = await testServer({ plugins: [ROOT] }, context);
		const owner = await machineOwner(server, context);
		const outsider = await invitedPerson(server, { name: "Outsider", in: [], role: "viewer" }, context);
		const botName = `Memory RBAC Worker ${Date.now()}`;
		const botFolder = join(BOTS_BASE, botName.toLowerCase().replace(/[^a-z0-9]+/g, "-"));

		try {
			const { session } = await as(owner, async (ctx) => {
				const creator = await ctx.get(BotCreator, {});
				return creator.createBot({ name: botName }, ctx);
			});
			const sessionViewer = await invitedPerson(server, { name: "SessionViewer", in: [session], role: "viewer" }, context);

			await assert.rejects(
				() => as(outsider, (ctx) => ctx.get(BotMemoryNotes, { session })),
				/no access|denied|forbidden/i,
			);
			await as(sessionViewer, async (ctx) => {
				const bm = await ctx.get(BotMemoryNotes, { session });
				assert.equal(await until(bm.canEdit, (v) => v === false, within("viewer canEdit", ctx)), false);
				await assert.rejects(() => bm.add({ text: "viewer hijack" }, ctx), /not allowed|forbidden/i);
				await assert.rejects(() => bm.update({ id: "x", text: "viewer hijack" }, ctx), /not allowed|forbidden/i);
				await assert.rejects(() => bm.forget({ match: "anything" }, ctx), /not allowed|forbidden/i);
			});
			await as(owner, async (ctx) => {
				const bm = await ctx.get(BotMemoryNotes, { session });
				assert.equal(await until(bm.canEdit, (v) => v === true, within("owner canEdit", ctx)), true);
				const note = await bm.add({ text: "Prefer concise replies" }, ctx);
				assert.equal(note.text, "Prefer concise replies");
				const updated = await bm.update({ id: note.id, text: "Prefer concise Vietnamese replies" }, ctx);
				assert.equal(updated.id, note.id);
				assert.equal(updated.text, "Prefer concise Vietnamese replies");
				const removed = await bm.forget({ match: "Vietnamese" }, ctx);
				assert.equal(removed.removed, 1);
			});
		} finally {
			if (existsSync(botFolder)) rmSync(botFolder, { recursive: true, force: true });
		}
	});

	it("validates worker remember(about, replaceId), keeps byPerson='bot', enforces secret-guard, and withholds tools from Coding sessions", async () => {
		server = await testServer({ plugins: [ROOT, TEST_MODEL_PROVIDER] }, context);
		const owner = await machineOwner(server, context);
		const pi = await server.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
		const botName = `Smart Worker Bot ${Date.now()}`;
		const botFolder = join(BOTS_BASE, botName.toLowerCase().replace(/[^a-z0-9]+/g, "-"));

		try {
			// Create a Bot session and invite "Vợ" so worker `about` attribution can be validated against real members.
			const { session: botSession } = await as(owner, async (ctx) => {
				const creator = await ctx.get(BotCreator, {});
				return creator.createBot({ name: botName, role: "Kitchen helper" }, ctx);
			});
			await invitedPerson(server, { name: "Vợ", in: [botSession], role: "editor" }, context);

			// Seed one existing note so worker can test in-place replaceId in the same turn.
			const seeded = await as(owner, async (ctx) => {
				const bm = await ctx.get(BotMemoryNotes, { session: botSession });
				return bm.add({ text: "Old diet rule", about: "Vợ" }, ctx);
			});

			const botProvider = await testModelProvider(
				server,
				{
					workspace: pi,
					by: owner,
					script: [
						callAnswer(REMEMBER_TOOL_NAME, { text: "Không ăn cay", about: "vợ" }),
						callAnswer(REMEMBER_TOOL_NAME, { text: "Thích cà phê sữa", about: "SpoofedAdmin" }),
						callAnswer(REMEMBER_TOOL_NAME, {
							text: "Không ăn cay và ít dầu mỡ",
							replaceId: seeded.id,
						}),
						callAnswer(REMEMBER_TOOL_NAME, {
							text: "Bad replace target",
							replaceId: "missing-id",
						}),
						callAnswer(REMEMBER_TOOL_NAME, { text: "PIN: 4321" }),
						callAnswer(FORGET_TOOL_NAME, { match: "cà phê" }),
						"Done.",
					],
				},
				context,
			);
			await as(owner, async (ctx) => {
				const list = await ctx.get(ThingsList, { workspace: botSession, kind: AgentKind.name, from: "" });
				const [row] = (await until(list.list, (l) => l.rows.length > 0, within("agent", ctx))).rows;
				const agent = await ctx.get(AgentKind.contract, {
					workspace: botSession,
					thing: idOf(AgentKind, row!)!,
				});
				const main = (await until(agent.main, (k) => k !== null, within("main", ctx)))!;
				await withTicks(agent, "configure")!.setModel(
					{
						conversation: main,
						model: { provider: botProvider, model: ids.model("faux-1"), thinking: "off" },
					},
					ctx,
				);
			});

			const botView = await runTurn(owner, botSession, "Remember our kitchen rules.");
			const botResults = toolResultsOf(botView);
			assert.equal(botResults.length, 6, "Bot worker should execute all 6 direct memory tool calls");

			assert.equal(botResults[0]!.isError, false, "valid remember call with known about should succeed");
			const firstPayload = JSON.parse(botResults[0]!.text) as { saved: string; text: string; about?: string };
			assert.equal(firstPayload.text, "Không ăn cay");
			assert.equal(firstPayload.about, "Vợ", "known member name should be canonicalized");

			assert.equal(botResults[1]!.isError, false, "valid remember call with unknown about should succeed with empty byName");
			const secondPayload = JSON.parse(botResults[1]!.text) as { saved: string; text: string; about?: string };
			assert.equal(secondPayload.about, undefined, "spoofed unknown about must be dropped");

			assert.equal(botResults[2]!.isError, false, "replaceId with existing note id should succeed");
			const replacedPayload = JSON.parse(botResults[2]!.text) as { saved: string; text: string; about?: string };
			assert.equal(replacedPayload.saved, seeded.id);
			assert.equal(replacedPayload.text, "Không ăn cay và ít dầu mỡ");
			assert.equal(replacedPayload.about, "Vợ", "replaceId without about preserves existing attribution");

			assert.equal(botResults[3]!.isError, true, "replaceId with nonexistent id should return tool error");
			assert.match(botResults[3]!.text, /not found/i);

			assert.equal(botResults[4]!.isError, true, "PIN secret remember call must be refused by secret-guard");
			assert.match(botResults[4]!.text, /secret|pin/i);

			assert.equal(botResults[5]!.isError, false, "valid forget call should succeed");
			assert.ok(botResults[5]!.text.includes('"removed":1'));

			// Verify SQLite rows strictly keep `byPerson === "bot"` for worker-created note even when `byName === "Vợ"`
			const storedRows = await server.host.root(async (ctx) => {
				const store = await ctx.get(BotProfileStore, {});
				return (await store.botMemories.bySession.page({ session: botSession }, 10, ctx)).items;
			}, context);
			assert.equal(storedRows.length, 2);
			const workerAdded = storedRows.find((row) => row.id === firstPayload.saved)!;
			assert.equal(workerAdded.byName, "Vợ");
			assert.equal(workerAdded.byPerson, "bot", "worker remember MUST keep byPerson='bot' to prevent PersonId spoofing");
			const workerReplaced = storedRows.find((row) => row.id === seeded.id)!;
			assert.equal(workerReplaced.text, "Không ăn cay và ít dầu mỡ");
			assert.equal(workerReplaced.byName, "Vợ");

			// Plain Coding session (NO BotProfileKind): remember tool must NOT be registered!
			const codingProvider = await testModelProvider(
				server,
				{
					workspace: pi,
					by: owner,
					script: [callAnswer(REMEMBER_TOOL_NAME, { text: "Should not exist in coding" }), "Done."],
				},
				context,
			);
			const codingModel = { provider: codingProvider, model: ids.model("faux-1"), thinking: "off" } as const;
			const codingSession = await server.host.root(async (ctx) => {
				const things = await ctx.get(Things, {});
				const made = await makeWorkspace(
					things,
					SessionWorkspace,
					{
						workspace: pi,
						name: "Plain Coding Session",
						input: { model: codingModel },
						by: { kind: "person", person: owner.person },
					},
					ctx,
				);
				return sessionOf(made.workspace);
			}, context);

			const codingView = await runTurn(owner, codingSession, "Try calling bot remember tool.");
			const codingResults = toolResultsOf(codingView);
			assert.equal(codingResults.length, 1);
			assert.equal(
				codingResults[0]!.isError,
				true,
				"Plain coding session without BotProfileKind must reject work__bots__tools__remember",
			);
		} finally {
			if (existsSync(botFolder)) rmSync(botFolder, { recursive: true, force: true });
		}
	});
});
