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
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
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
import { BotCreator, BotMemoryNotes, VoiceMode } from "../contract.ts";
import {
	createVoiceHoldStore,
	FORGET_TOOL_NAME,
	formatVoicePrompt,
	REMEMBER_TOOL_NAME,
	VOICE_PROMPT,
} from "../worker.ts";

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

describe("worker VoiceMode, BotProfileKind thingHarness, and memory tools", () => {
	it("activates VOICE_PROMPT only while at least one caller hold is on and handles multi-tab & isolated host stores safely", () => {
		const hostA = createVoiceHoldStore();
		const hostB = createVoiceHoldStore();
		assert.equal(hostA.section("1"), undefined);

		hostA.set("1", "person:p1:1", true, "vi-VN");
		const viPrompt = hostA.section("1");
		assert.ok(viPrompt !== undefined && viPrompt.includes(VOICE_PROMPT));
		assert.ok(viPrompt.includes("Vietnamese"));
		assert.equal(hostB.section("1"), undefined, "isolated worker hosts must not cross-contaminate conversation 1");

		hostA.set("1", "person:p1:2", true, "en-US");
		hostA.set("1", "person:p1:1", false);
		assert.equal(hostA.section("1"), VOICE_PROMPT);

		hostA.set("1", "person:p1:2", false);
		assert.equal(hostA.section("1"), undefined);
	});

	it("formats English prompt concisely, handles auto bilingual mode, and appends spoken language directive for non-English tags", () => {
		assert.equal(formatVoicePrompt(undefined), VOICE_PROMPT);
		assert.equal(formatVoicePrompt("en-US"), VOICE_PROMPT);
		const autoPrompt = formatVoicePrompt("auto");
		assert.ok(autoPrompt.includes(VOICE_PROMPT));
		assert.ok(autoPrompt.includes("Match the language"));
		const vi = formatVoicePrompt("vi-VN");
		assert.ok(vi.includes("Speak Vietnamese"));
	});

	it("serves VoiceMode & BotMemoryNotes RBAC on a real session worker", async () => {
		server = await testServer({ plugins: [ROOT] }, context);
		const owner = await machineOwner(server, context);
		const outsider = await invitedPerson(server, { name: "Outsider", in: [], role: "viewer" }, context);
		const botName = `VoiceMode Worker ${Date.now()}`;
		const botFolder = join(BOTS_BASE, botName.toLowerCase().replace(/[^a-z0-9]+/g, "-"));

		try {
			const { session } = await as(owner, async (ctx) => {
				const creator = await ctx.get(BotCreator, {});
				return creator.createBot({ name: botName }, ctx);
			});
			const sessionViewer = await invitedPerson(server, { name: "SessionViewer", in: [session], role: "viewer" }, context);
			const params = { session, conversation: "1" as ConversationKey };

			await assert.rejects(
				() => as(outsider, (ctx) => ctx.get(VoiceMode, params)),
				/access|not allowed|denied|forbidden/i,
			);

			await as(sessionViewer, async (ctx) => {
				const obj = await ctx.get(VoiceMode, params);
				const read = withTicks(obj, "read");
				const send = withTicks(obj, "send");
				assert.ok(read !== undefined, "viewer should get read tick");
				assert.equal(send, undefined, "viewer must NOT get send tick on VoiceMode");
				assert.equal(await until(read.on, (v) => v === false, within("viewer initial on", ctx)), false);
			});

			await as(owner, async (ctx) => {
				const obj = await ctx.get(VoiceMode, params);
				const send = withTicks(obj, "send");
				assert.ok(send !== undefined, "owner should get send tick");
				await send.set({ on: true, language: "auto" }, ctx);
				assert.equal(await until(send.on, (v) => v === true, within("owner set on", ctx)), true);
			});

			await as(owner, async (ctx) => {
				const obj = await ctx.get(VoiceMode, params);
				const read = withTicks(obj, "read")!;
				assert.equal(await until(read.on, (v) => v === false, within("after release", ctx)), false);
			});

			// BotMemoryNotes RBAC: outsider denied, viewer read-only (canEdit=false), owner editable
			await assert.rejects(
				() => as(outsider, (ctx) => ctx.get(BotMemoryNotes, { session })),
				/no access|denied|forbidden/i,
			);
			await as(sessionViewer, async (ctx) => {
				const bm = await ctx.get(BotMemoryNotes, { session });
				assert.equal(await until(bm.canEdit, (v) => v === false, within("viewer canEdit", ctx)), false);
				await assert.rejects(() => bm.add({ text: "viewer hijack" }, ctx), /not allowed|forbidden/i);
				await assert.rejects(() => bm.forget({ match: "anything" }, ctx), /not allowed|forbidden/i);
			});
			await as(owner, async (ctx) => {
				const bm = await ctx.get(BotMemoryNotes, { session });
				assert.equal(await until(bm.canEdit, (v) => v === true, within("owner canEdit", ctx)), true);
				const note = await bm.add({ text: "Prefer concise replies" }, ctx);
				assert.equal(note.text, "Prefer concise replies");
				const removed = await bm.forget({ match: "concise" }, ctx);
				assert.equal(removed.removed, 1);
			});
		} finally {
			if (existsSync(botFolder)) rmSync(botFolder, { recursive: true, force: true });
		}
	});

	it("activates remember/forget direct tools on a real Bot session worker and withholds them from plain Coding sessions", async () => {
		server = await testServer({ plugins: [ROOT, TEST_MODEL_PROVIDER] }, context);
		const owner = await machineOwner(server, context);
		const pi = await server.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
		const botName = `Smart Worker Bot ${Date.now()}`;
		const botFolder = join(BOTS_BASE, botName.toLowerCase().replace(/[^a-z0-9]+/g, "-"));

		try {
			// 1. Real Bot session: scripted model calls remember (valid), remember (PIN secret -> error), then forget (valid)
			const botProvider = await testModelProvider(
				server,
				{
					workspace: pi,
					by: owner,
					script: [
						callAnswer(REMEMBER_TOOL_NAME, { text: "No spicy food for kids" }),
						callAnswer(REMEMBER_TOOL_NAME, { text: "PIN: 4321" }),
						callAnswer(FORGET_TOOL_NAME, { match: "spicy" }),
						"Done.",
					],
				},
				context,
			);
			const botModel = { provider: botProvider, model: ids.model("faux-1"), thinking: "off" } as const;
			const { session: botSession } = await as(owner, async (ctx) => {
				const creator = await ctx.get(BotCreator, {});
				return creator.createBot({ name: botName, role: "Kitchen helper", model: botModel }, ctx);
			});

			const botView = await runTurn(owner, botSession, "Remember our kitchen rules.");
			const botResults = toolResultsOf(botView);
			assert.equal(botResults.length, 3, "Bot worker should execute all 3 direct memory tool calls");
			assert.equal(botResults[0]!.isError, false, "valid remember call should succeed");
			assert.ok(botResults[0]!.text.includes("No spicy food for kids"));
			assert.equal(botResults[1]!.isError, true, "PIN secret remember call must be refused by secret-guard");
			assert.match(botResults[1]!.text, /secret|pin/i);
			assert.equal(botResults[2]!.isError, false, "valid forget call should succeed");
			assert.ok(botResults[2]!.text.includes('"removed":1'));

			// Verify note was deleted cleanly on server
			await as(owner, async (ctx) => {
				const bm = await ctx.get(BotMemoryNotes, { session: botSession });
				const bundle = await bm.promptBundle({}, ctx);
				assert.equal(bundle.botNotes.length, 0);
			});

			// 2. Plain Coding session (NO BotProfileKind): remember tool must NOT be registered!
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
