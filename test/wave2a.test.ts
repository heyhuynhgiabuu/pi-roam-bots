import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { EpochMs, RequestId, RequestView, SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import type { SearchHit } from "@earendil-works/pi-roam/v1/search";
import type { ToolCall } from "@earendil-works/pi-roam/v1/web/transcript";
import { deriveBotStatus, formatRelativeTime, type RelativeTimeTranslator } from "../bot-status.ts";
import { BOT_TEMPLATES } from "../bot-templates.ts";
import type { BotProfileId } from "../contract.ts";
import { messages } from "../messages.ts";
import { type BotItem, filterUnreadBots, isBotNeedsAttention } from "../web/bots-data.ts";
import {
	CHAT_TEXT_SIZE_EVENT,
	CHAT_TEXT_SIZES,
	DEFAULT_CHAT_TEXT_SIZE,
	parseChatTextSize,
	persistChatTextSize,
	readChatTextSize,
	resetInMemoryChatTextSizeForTests,
	resolveChatTextSizeEvent,
} from "../web/consumer-prefs.ts";
import { type BotsInbox, filterInboxForMode } from "../web/inbox-hook.ts";
import { filterSearchHits, matchBotsLocally } from "../web/search-filter.ts";
import { FORGET_CARD, REMEMBER_CARD } from "../web/tool-cards.ts";

function makeTimeTranslator(locale: "en" | "vi"): RelativeTimeTranslator {
	const catalog = messages.translations.find((tr) => tr.locale === locale)!.messages;
	return ((key: string, ...args: unknown[]) => {
		const entry = catalog[key];
		if (typeof entry === "function") return (entry as (...a: unknown[]) => string)(...args);
		return String(entry ?? key);
	}) as RelativeTimeTranslator;
}

function makeToolCall(overrides: Partial<ToolCall>): ToolCall {
	return {
		name: "work__bots__tools__remember",
		toolCall: "tc-1",
		args: { kind: "object", value: {} },
		status: "done",
		session: "sess-1" as SessionId,
		output: "",
		images: [],
		diagnostics: [],
		...overrides,
	};
}

describe("Wave 2A templates, tool cards, search filtering, and relative time", () => {
	it("strips raw dev tokens from BOT_TEMPLATES and localizes web-scout persona to natural Vietnamese", () => {
		for (const tpl of BOT_TEMPLATES) {
			const combined = `${tpl.name}\n${tpl.role}\n${tpl.persona}\n${tpl.starters.join("\n")}`;
			assert.equal(combined.includes("`"), false, `template ${tpl.id} must not contain backticks`);
			assert.equal(combined.includes("pi.state"), false, `template ${tpl.id} must not mention pi.state`);
			assert.equal(combined.includes("replaceId"), false, `template ${tpl.id} must not mention replaceId`);
			assert.equal(/\babout\b/.test(combined), false, `template ${tpl.id} must not expose raw param 'about'`);
		}
		const scout = BOT_TEMPLATES.find((tpl) => tpl.id === "web-scout");
		assert.ok(scout !== undefined);
		assert.match(scout.persona, /nguồn|so sánh|trình bày/i);
	});

	it("renders localized remember/forget tool cards, hides raw JSON input, and NEVER leaks rejected secrets on error", () => {
		const doneCall = makeToolCall({
			status: "done",
			args: { kind: "object", value: { text: "Không ăn cay, bé 4 tuổi" } },
		});
		assert.deepEqual(REMEMBER_CARD.describe?.(doneCall), {
			kind: "edit",
			verb: messages.message("toolRememberDone"),
		});
		assert.deepEqual(REMEMBER_CARD.running?.(doneCall), {
			kind: "edit",
			verb: messages.message("toolRememberRunning"),
		});
		assert.equal(REMEMBER_CARD.input?.(doneCall), null);
		assert.equal(REMEMBER_CARD.description?.(doneCall), "Không ăn cay, bé 4 tuổi");

		const longCall = makeToolCall({
			status: "done",
			args: { kind: "object", value: { text: "A".repeat(120) } },
		});
		const longDesc = REMEMBER_CARD.description?.(longCall);
		assert.equal(typeof longDesc, "string");
		assert.ok(typeof longDesc === "string" && longDesc.length <= 80 && longDesc.endsWith("…"));

		// Critical security rule: rejected secret on status === "error" MUST NOT echo args.text
		const secretText = "sk-proj1234567890abcdef123456";
		const errorCall = makeToolCall({
			status: "error",
			args: { kind: "object", value: { text: secretText } },
			output: `Rejected: ${secretText}`,
		});
		const errDesc = REMEMBER_CARD.description?.(errorCall);
		assert.deepEqual(errDesc, messages.message("toolRememberBlocked"));
		assert.equal(JSON.stringify(errDesc).includes(secretText), false);

		// Streaming partial args (status === "pending") must never echo partial secret prefixes before looksLikeSecret matches
		const pendingSecretPrefix = makeToolCall({
			status: "pending",
			args: { kind: "object", value: { text: "sk-proj12345" } },
		});
		assert.equal(REMEMBER_CARD.description?.(pendingSecretPrefix), undefined);

		const forgetPending = makeToolCall({
			name: "work__bots__tools__forget",
			status: "pending",
			args: { kind: "object", value: { match: "PIN: 43" } },
		});
		assert.equal(FORGET_CARD.description?.(forgetPending), undefined);

		// Also suppress secret even if still in running state before error settles (including whitespace/newline split)
		const runningSecretCall = makeToolCall({
			status: "running",
			args: { kind: "object", value: { text: "PIN: 4321" } },
		});
		assert.deepEqual(REMEMBER_CARD.description?.(runningSecretCall), messages.message("toolRememberBlocked"));

		const splitCardCall = makeToolCall({
			status: "running",
			args: { kind: "object", value: { text: "4111\n1111\t1111\n1111" } },
		});
		assert.deepEqual(REMEMBER_CARD.description?.(splitCardCall), messages.message("toolRememberBlocked"));

		const forgetDone = makeToolCall({
			name: "work__bots__tools__forget",
			status: "done",
			args: { kind: "object", value: { match: "cà phê" } },
		});
		assert.deepEqual(FORGET_CARD.describe?.(forgetDone), {
			kind: "edit",
			verb: messages.message("toolForgetDone"),
		});
		assert.equal(FORGET_CARD.input?.(forgetDone), null);
		assert.equal(FORGET_CARD.description?.(forgetDone), "cà phê");

		const forgetErr = makeToolCall({
			name: "work__bots__tools__forget",
			status: "error",
			args: { kind: "object", value: { match: "PIN: 4321" } },
		});
		assert.deepEqual(FORGET_CARD.description?.(forgetErr), messages.message("toolForgetBlocked"));

		const remSummary = REMEMBER_CARD.summary?.(2, "first");
		assert.deepEqual(remSummary, { message: messages.message("toolRememberSummary", 2, "first"), count: 2 });
		const forgetSummary = FORGET_CARD.summary?.(1, "later");
		assert.deepEqual(forgetSummary, { message: messages.message("toolForgetSummary", 1, "later"), count: 1 });
	});

	it("matches bots locally and filters SessionSearch hits strictly by Consumer vs Developer mode", () => {
		const status = deriveBotStatus(undefined, 0, 100);
		const botA: BotItem = {
			session: "bot-a" as SessionId,
			profileId: "p-a" as BotProfileId,
			parentWorkspace: "ws-1" as WorkspaceId,
			spaceName: "",
			name: "Bếp Nhà",
			role: "Gợi ý thực đơn gia đình",
			pinned: false,
			legacyPinned: false,
			avatar: { shape: "cloud", color: "amber", expression: "happy" },
			status,
		};
		const botB: BotItem = {
			session: "bot-b" as SessionId,
			profileId: "p-b" as BotProfileId,
			parentWorkspace: "ws-1" as WorkspaceId,
			spaceName: "",
			name: "Scout",
			role: "Tra cứu sản phẩm",
			pinned: false,
			legacyPinned: false,
			avatar: { shape: "octopus", color: "blue", expression: "curious" },
			status,
		};
		const botsBySession = new Map<SessionId, BotItem>([
			[botA.session, botA],
			[botB.session, botB],
		]);
		const otherChatIds = new Set<SessionId>(["coding-1" as SessionId]);

		assert.deepEqual(
			matchBotsLocally([botA, botB], "thuc don").map((b) => b.name),
			["Bếp Nhà"],
		);
		assert.deepEqual(
			matchBotsLocally([botA, botB], "scout").map((b) => b.name),
			["Scout"],
		);
		assert.deepEqual(matchBotsLocally([botA, botB], "   "), []);

		const makeHit = (session: SessionId, snippet: string): SearchHit => ({
			session,
			conversation: "main" as ConversationKey,
			entry: 1 as SearchHit["entry"],
			role: "assistant",
			messageAt: 1_700_000_000_000 as EpochMs,
			snippet,
			place: { title: session, path: [], placement: { kind: "live" } },
		});
		const hits: readonly SearchHit[] = [
			makeHit(botA.session, "Canh chua cá lóc"),
			makeHit("coding-1" as SessionId, "Internal coding hit"),
			makeHit("archived-or-other" as SessionId, "Unknown session hit"),
		];

		const consumerHits = filterSearchHits(hits, {
			developerMode: false,
			botsBySession,
			otherChatIds,
		});
		assert.deepEqual(
			consumerHits.map((h) => h.session),
			[botA.session],
		);

		const devHits = filterSearchHits(hits, {
			developerMode: true,
			botsBySession,
			otherChatIds,
		});
		assert.deepEqual(
			devHits.map((h) => h.session),
			[botA.session, "coding-1" as SessionId],
		);

		// Consumer Mode inbox filter must exclude non-bot Coding session requests
		const botReq = {
			request: "req-bot" as RequestId,
			workspace: botA.session,
			conversation: { session: botA.session },
			raisedAt: 100,
			description: "Approve bot action",
			place: "Bếp Nhà",
		} as unknown as RequestView;
		const codingReq = {
			request: "req-coding" as RequestId,
			workspace: "coding-1" as WorkspaceId,
			conversation: { session: "coding-1" as SessionId },
			raisedAt: 200,
			description: "Approve shell command",
			place: "work-config",
		} as unknown as RequestView;
		const fullInbox: BotsInbox = {
			ready: true,
			totalCount: 2,
			overflow: false,
			allWaiting: [codingReq, botReq],
			waitingBySession: new Map([
				[botA.session, [botReq]],
				["coding-1" as SessionId, [codingReq]],
			]),
			refresh: () => {},
		};
		const consumerInbox = filterInboxForMode(fullInbox, { developerMode: false, botsBySession });
		assert.equal(consumerInbox.totalCount, 1);
		assert.deepEqual(
			consumerInbox.allWaiting.map((r) => r.request),
			["req-bot"],
		);
		const devInbox = filterInboxForMode(fullInbox, { developerMode: true, botsBySession });
		assert.equal(devInbox.totalCount, 2);
	});

	it("formats relative times cleanly in en and vi", () => {
		const now = 1_700_000_000_000;
		const tEn = makeTimeTranslator("en");
		const tVi = makeTimeTranslator("vi");

		assert.equal(formatRelativeTime(now - 20_000, now, tEn), "Just now");
		assert.equal(formatRelativeTime(now - 20_000, now, tVi), "Vừa xong");
		assert.equal(formatRelativeTime(now - 5 * 60_000, now, tEn), "5m ago");
		assert.equal(formatRelativeTime(now - 5 * 60_000, now, tVi), "5 phút trước");
		assert.equal(formatRelativeTime(now - 3 * 3600_000, now, tEn), "3h ago");
		assert.equal(formatRelativeTime(now - 3 * 3600_000, now, tVi), "3 giờ trước");
		assert.equal(formatRelativeTime(now - 30 * 3600_000, now, tEn), "Yesterday");
		assert.equal(formatRelativeTime(now - 30 * 3600_000, now, tVi), "Hôm qua");
		assert.equal(formatRelativeTime(now - 4 * 86_400_000, now, tEn), "4d ago");
		assert.equal(formatRelativeTime(now - 4 * 86_400_000, now, tVi), "4 ngày trước");
	});

	it("sanitizes chatTextSize storage values and falls back to 16 on invalid or throwing storage", () => {
		assert.deepEqual(CHAT_TEXT_SIZES, [14, 15, 16, 18]);
		assert.equal(DEFAULT_CHAT_TEXT_SIZE, 16);

		for (const valid of [14, 15, 16, 18] as const) {
			assert.equal(parseChatTextSize(valid), valid);
			assert.equal(parseChatTextSize(String(valid)), valid);
			assert.equal(readChatTextSize({ getItem: () => String(valid) }), valid);
		}

		for (const invalid of [null, undefined, "", " ", "12", "17", "20", "14px", "14.5", " 15 ", "NaN", 13, 24]) {
			assert.equal(parseChatTextSize(invalid), 16, `expected fallback 16 for ${String(invalid)}`);
		}

		assert.equal(readChatTextSize({ getItem: () => "999" }), 16);
		assert.equal(
			readChatTextSize({
				getItem: () => {
					throw new Error("SecurityError: private mode");
				},
			}),
			16,
		);
		assert.equal(readChatTextSize(undefined), 16);

		// Throwing globalThis.localStorage getter (Safari/WebKit private mode) must not throw
		const prevDescriptor = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
		resetInMemoryChatTextSizeForTests();
		try {
			Object.defineProperty(globalThis, "localStorage", {
				configurable: true,
				get() {
					throw new Error("SecurityError: localStorage disabled");
				},
			});
			assert.equal(readChatTextSize(), 16);

			// In-memory fallback + CustomEvent detail keep chosen size when setItem/getItem throw
			assert.equal(persistChatTextSize(18), 18);
			assert.equal(readChatTextSize(), 18);
			// Explicit `undefined` storage arg must return default 16 rather than falling through to in-memory state
			assert.equal(readChatTextSize(undefined), 16);
			// Detail-less CustomEvent (detail === null) falls back to readChatTextSize() instead of resetting to 16
			assert.equal(resolveChatTextSizeEvent(new CustomEvent(CHAT_TEXT_SIZE_EVENT)), 18);
			assert.equal(resolveChatTextSizeEvent(new CustomEvent(CHAT_TEXT_SIZE_EVENT, { detail: 14 })), 14);
			assert.equal(resolveChatTextSizeEvent(new CustomEvent(CHAT_TEXT_SIZE_EVENT, { detail: "999" })), 16);

			// QuotaExceededError over an existing stored value still keeps the newly chosen in-memory value
			const backed = new Map<string, string>([["work.bots.chatTextSize", "14"]]);
			let failWrite = true;
			Object.defineProperty(globalThis, "localStorage", {
				configurable: true,
				value: {
					getItem: (k: string) => backed.get(k) ?? null,
					setItem: (k: string, v: string) => {
						if (failWrite) throw new Error("QuotaExceededError");
						backed.set(k, v);
					},
					removeItem: (k: string) => backed.delete(k),
				},
			});
			resetInMemoryChatTextSizeForTests();
			assert.equal(readChatTextSize(), 14);
			assert.equal(persistChatTextSize(18), 18);
			assert.equal(readChatTextSize(), 18);

			// Once setItem succeeds, in-memory fallback clears so removing the key falls back to default 16
			failWrite = false;
			assert.equal(persistChatTextSize(15), 15);
			backed.delete("work.bots.chatTextSize");
			assert.equal(readChatTextSize(), 16);
		} finally {
			resetInMemoryChatTextSizeForTests();
			if (prevDescriptor !== undefined) {
				Object.defineProperty(globalThis, "localStorage", prevDescriptor);
			} else {
				delete (globalThis as { localStorage?: unknown }).localStorage;
			}
		}
	});

	it("filters unread-only bots to unread, question, and failed while excluding idle and working", () => {
		const now = 1_700_000_000_000;
		const makeBot = (
			id: string,
			sessionOverrides: Parameters<typeof deriveBotStatus>[0],
			waitingCount: number,
		): BotItem => ({
			session: id as SessionId,
			profileId: `p-${id}` as BotProfileId,
			parentWorkspace: "ws-1" as WorkspaceId,
			spaceName: "",
			name: id,
			role: "",
			pinned: false,
			legacyPinned: false,
			avatar: { shape: "ghost", color: "blue", expression: "curious" },
			status: deriveBotStatus(sessionOverrides, waitingCount, now),
		});

		const unreadBot = makeBot(
			"unread-bot",
			{
				touchedAt: now,
				attention: "none",
				summary: { answeredAt: now - 1000 },
				marks: { "pi.sessions.read-at": now - 5000 },
			},
			0,
		);
		const questionBot = makeBot(
			"question-bot",
			{ touchedAt: now, attention: "needs-you", summary: null, marks: {} },
			1,
		);
		const failedBot = makeBot(
			"failed-bot",
			{ touchedAt: now, attention: "failed", summary: { run: "failed" }, marks: {} },
			0,
		);
		const workingBot = makeBot(
			"working-bot",
			{ touchedAt: now, attention: "working", summary: { run: "busy" }, marks: {} },
			0,
		);
		const idleBot = makeBot("idle-bot", { touchedAt: now, attention: "none", summary: null, marks: {} }, 0);

		assert.equal(isBotNeedsAttention(unreadBot), true);
		assert.equal(isBotNeedsAttention(questionBot), true);
		assert.equal(isBotNeedsAttention(failedBot), true);
		assert.equal(isBotNeedsAttention(workingBot), false);
		assert.equal(isBotNeedsAttention(idleBot), false);

		const filtered = filterUnreadBots([idleBot, unreadBot, workingBot, questionBot, failedBot]);
		assert.deepEqual(
			filtered.map((b) => b.session),
			["unread-bot", "question-bot", "failed-bot"],
		);
	});
});
