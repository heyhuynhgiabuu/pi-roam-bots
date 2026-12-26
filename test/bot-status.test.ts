import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { POSES } from "@meowsora/bloub-core";
import {
	deriveBotStatus,
	isValidColor,
	isValidExpression,
	isValidShape,
	mascotPropsForState,
	normalizeAvatar,
	slugifyBotFolder,
	sortBots,
} from "../bot-status.ts";
import { BOT_TEMPLATES } from "../bot-templates.ts";

describe("bot-status", () => {
	it("validates shapes, colors, and expressions and normalizes invalid input", () => {
		assert.equal(isValidShape("ghost"), true);
		assert.equal(isValidShape("octopus"), true);
		assert.equal(isValidShape("nonexistent"), false);

		assert.equal(isValidColor("blue"), true);
		assert.equal(isValidColor("#3b93f0"), true);
		assert.equal(isValidColor("rgb(0,0,0)"), false);

		assert.equal(isValidExpression("curious"), true);
		assert.equal(isValidExpression("unknown"), false);

		const norm = normalizeAvatar({ shape: "bad", color: "bad", expression: "bad" });
		assert.deepEqual(norm, { shape: "ghost", color: "blue", expression: "curious" });
	});

	it("slugifies bot folder names safely without path traversal", () => {
		assert.equal(slugifyBotFolder("English Tutor"), "english-tutor");
		assert.equal(slugifyBotFolder("../../etc/passwd"), "etc-passwd");
		assert.equal(slugifyBotFolder("..."), "bot");
		assert.equal(slugifyBotFolder("Tiếng Việt Bot!"), "tieng-viet-bot");
	});

	it("derives needs-answer, working, failed, unread (ReadAt), and idle statuses", () => {
		const now = 1_700_000_000_000;

		const singleWait = deriveBotStatus(
			{ touchedAt: now - 5_000, attention: "needs-you", summary: { run: "idle", answeredAt: now - 60_000 }, marks: {} },
			1,
			now,
		);
		assert.equal(singleWait.kind, "needs-answer");
		assert.equal(singleWait.subtitle, "Needs your answer");
		assert.equal(singleWait.badge, "question");

		const multiWait = deriveBotStatus(undefined, 3, now);
		assert.equal(multiWait.kind, "needs-answer");
		assert.equal(multiWait.subtitle, "3 waiting for you");

		const working = deriveBotStatus(
			{ touchedAt: now, attention: "working", summary: { run: "busy", busy: 2, answeredAt: 0 }, marks: {} },
			0,
			now,
		);
		assert.equal(working.kind, "working");
		assert.equal(working.subtitle, "Working (2 agents)");

		const failed = deriveBotStatus(
			{ touchedAt: now, attention: "failed", summary: { run: "failed", reason: "Rate limited" }, marks: {} },
			0,
			now,
		);
		assert.equal(failed.kind, "failed");
		assert.equal(failed.subtitle, "Rate limited");

		// Native ReadAt rule: no stored ReadAt (0) is NOT unread.
		const noReadMark = deriveBotStatus(
			{ touchedAt: now, attention: "none", summary: { run: "idle", answeredAt: now - 120_000 }, marks: {} },
			0,
			now,
		);
		assert.equal(noReadMark.kind, "idle");
		assert.equal(noReadMark.subtitle, "Replied 2m ago");

		// ReadAt < answeredAt => unread.
		const unread = deriveBotStatus(
			{
				touchedAt: now,
				attention: "none",
				summary: { run: "idle", answeredAt: now - 10_000 },
				marks: { "pi.sessions.read-at": now - 60_000 },
			},
			0,
			now,
		);
		assert.equal(unread.kind, "unread");
		assert.equal(unread.subtitle, "New reply");
		assert.equal(unread.badge, "unread");

		const quietYesterday = deriveBotStatus(
			{
				touchedAt: now - 30 * 3600_000,
				attention: "none",
				summary: { run: "idle", answeredAt: now - 30 * 3600_000 },
				marks: { "pi.sessions.read-at": now - 29 * 3600_000 },
			},
			0,
			now,
		);
		assert.equal(quietYesterday.kind, "idle");
		assert.equal(quietYesterday.subtitle, "Quiet since yesterday");
	});

	it("gates mascot animations for idle CPU savings and prefers-reduced-motion", () => {
		const idleSidebar = mascotPropsForState("idle", { expression: "happy" });
		assert.equal(idleSidebar.frozenAt, 0);
		assert.equal(idleSidebar.follow, false);

		const idleHeader = mascotPropsForState("idle", { expression: "happy" }, { activeHeader: true });
		assert.equal(idleHeader.frozenAt, undefined);
		assert.equal(idleHeader.follow, true);
		assert.equal(idleHeader.fps, 30);

		const working = mascotPropsForState("working", { expression: "curious" });
		assert.equal(working.state, "thinking");
		assert.equal(working.frozenAt, undefined);
		assert.equal(working.fps, 24);

		const workingReduced = mascotPropsForState("working", { expression: "curious" }, { reducedMotion: true });
		assert.equal(workingReduced.frozenAt, POSES.thinking);
		assert.equal(workingReduced.follow, false);

		const unreadStatic = mascotPropsForState("unread", { expression: "curious" });
		assert.equal(unreadStatic.state, "wink");
		assert.equal(unreadStatic.frozenAt, POSES.wink);

		const coarseIdle = mascotPropsForState("idle", { expression: "happy" }, { activeHeader: true, coarsePointer: true });
		assert.equal(coarseIdle.follow, false);
		assert.equal(coarseIdle.frozenAt, 0);
	});

	it("sorts bots by urgency, then pinned, then touchedAt desc", () => {
		const sorted = sortBots([
			{ name: "Idle", pinned: false, status: { kind: "idle", subtitle: "", badge: "none", waitingCount: 0, answeredAt: 0, touchedAt: 100 } },
			{ name: "Pinned", pinned: true, status: { kind: "idle", subtitle: "", badge: "none", waitingCount: 0, answeredAt: 0, touchedAt: 50 } },
			{ name: "Working", pinned: false, status: { kind: "working", subtitle: "", badge: "working", waitingCount: 0, answeredAt: 0, touchedAt: 10 } },
			{ name: "Asking", pinned: false, status: { kind: "needs-answer", subtitle: "", badge: "question", waitingCount: 1, answeredAt: 0, touchedAt: 1 } },
		]);
		assert.deepEqual(
			sorted.map((b) => b.name),
			["Asking", "Working", "Pinned", "Idle"],
		);
	});

	it("provides valid curated starter templates with unique ids and Bloub presets", () => {
		assert.ok(BOT_TEMPLATES.length >= 5);
		const ids = new Set<string>();
		for (const tpl of BOT_TEMPLATES) {
			assert.ok(tpl.id.length > 0 && !ids.has(tpl.id), `duplicate or empty id: ${tpl.id}`);
			ids.add(tpl.id);
			assert.ok(tpl.name.trim().length > 0);
			assert.ok(tpl.role.trim().length > 0);
			assert.ok(tpl.persona.trim().length > 0);
			assert.equal(isValidShape(tpl.shape), true, `invalid shape ${tpl.shape}`);
			assert.equal(isValidColor(tpl.color), true, `invalid color ${tpl.color}`);
			assert.equal(isValidExpression(tpl.expression), true, `invalid expression ${tpl.expression}`);
		}
	});
});
