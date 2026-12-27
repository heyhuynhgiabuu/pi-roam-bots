import assert from "node:assert/strict";
import { existsSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	BACKGROUND_CONTEXT as context,
	type Ctx,
	type PiRoamPrincipal,
	until,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
	owner as machineOwner,
	type PagePerson,
	person as invitedPerson,
	type TestServer,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { BotCreator, VoiceMode } from "../contract.ts";
import { createVoiceHoldStore, formatVoicePrompt, VOICE_PROMPT } from "../worker.ts";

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

describe("worker VoiceMode & VOICE_PROMPT", () => {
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

	it("serves VoiceMode on a real session worker with RBAC (owner send, viewer read-only, outsider denied) and hold-release cleanup", async () => {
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

			// 1. Outsider with no session access is rejected by admitBySessionAccess
			await assert.rejects(
				() => as(outsider, (ctx) => ctx.get(VoiceMode, params)),
				/access|not allowed|denied|forbidden/i,
			);

			// 2. Session viewer receives read tick only — never send tick
			await as(sessionViewer, async (ctx) => {
				const obj = await ctx.get(VoiceMode, params);
				const read = withTicks(obj, "read");
				const send = withTicks(obj, "send");
				assert.ok(read !== undefined, "viewer should get read tick");
				assert.equal(send, undefined, "viewer must NOT get send tick on VoiceMode");
				assert.equal(await until(read.on, (v) => v === false, within("viewer initial on", ctx)), false);
			});

			// 3. Owner gets send tick, turns VoiceMode ON (including "auto"), and dropping the Chord hold resets on -> false
			await as(owner, async (ctx) => {
				const obj = await ctx.get(VoiceMode, params);
				const send = withTicks(obj, "send");
				assert.ok(send !== undefined, "owner should get send tick");
				await send.set({ on: true, language: "auto" }, ctx);
				assert.equal(await until(send.on, (v) => v === true, within("owner set on", ctx)), true);
			});

			// Re-acquiring after the previous root() scope released its hold must observe on === false
			await as(owner, async (ctx) => {
				const obj = await ctx.get(VoiceMode, params);
				const read = withTicks(obj, "read")!;
				assert.equal(await until(read.on, (v) => v === false, within("after release", ctx)), false);
			});
		} finally {
			if (existsSync(botFolder)) rmSync(botFolder, { recursive: true, force: true });
		}
	});
});
