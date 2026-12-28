import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { KindName, SessionId, ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { SessionTabs } from "@earendil-works/pi-roam/v1/web/coding";
import type { PaneId } from "@earendil-works/pi-roam/v1/web/layout";
import { POSES } from "@meowsora/bloub-core";
import {
	type BotStatusTranslator,
	deriveBotStatus,
	formatBotStatusSubtitle,
	isValidColor,
	isValidExpression,
	isValidShape,
	mascotPropsForState,
	normalizeAvatar,
	slugifyBotFolder,
	sortBots,
	voicePhaseToMascotProps,
} from "../bot-status.ts";
import { BOT_TEMPLATES } from "../bot-templates.ts";
import type { BotProfileId } from "../contract.ts";
import { messages } from "../messages.ts";
import { type BotItem, groupBotsBySpace } from "../web/bots-data.ts";
import { filterSessionStripTabs } from "../web/session-strip-filter.ts";
import { mapVoicePhaseToMascotPhase } from "../web/voice-bridge.ts";

function makeTranslator(locale: "en" | "vi"): BotStatusTranslator {
	const catalog = messages.translations.find((tr) => tr.locale === locale)!.messages;
	return ((key: string, ...args: unknown[]) => {
		const entry = catalog[key];
		if (typeof entry === "function") return (entry as (...a: unknown[]) => string)(...args);
		return String(entry ?? key);
	}) as BotStatusTranslator;
}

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

	it("derives needs-answer, working, failed, unread (ReadAt), and idle statuses and localizes them to en & vi", () => {
		const now = 1_700_000_000_000;
		const tEn = makeTranslator("en");
		const tVi = makeTranslator("vi");

		const singleWait = deriveBotStatus(
			{ touchedAt: now - 5_000, attention: "needs-you", summary: { run: "idle", answeredAt: now - 60_000 }, marks: {} },
			1,
			now,
		);
		assert.equal(singleWait.kind, "needs-answer");
		assert.equal(singleWait.subtitle, "Needs your answer");
		assert.equal(singleWait.badge, "question");
		assert.equal(formatBotStatusSubtitle(singleWait, tEn), "Needs your answer");
		assert.equal(formatBotStatusSubtitle(singleWait, tVi), "Cần bạn trả lời");

		const multiWait = deriveBotStatus(undefined, 3, now);
		assert.equal(multiWait.kind, "needs-answer");
		assert.equal(multiWait.subtitle, "3 waiting for you");
		assert.equal(formatBotStatusSubtitle(multiWait, tVi), "3 câu hỏi đang chờ");

		const working = deriveBotStatus(
			{ touchedAt: now, attention: "working", summary: { run: "busy", busy: 2, answeredAt: 0 }, marks: {} },
			0,
			now,
		);
		assert.equal(working.kind, "working");
		assert.equal(working.subtitle, "Working (2 agents)");
		assert.equal(formatBotStatusSubtitle(working, tVi), "Đang xử lý (2 tác vụ)");

		const singleWorking = deriveBotStatus(
			{ touchedAt: now, attention: "working", summary: { run: "busy", busy: 1, answeredAt: 0 }, marks: {} },
			0,
			now,
		);
		assert.equal(formatBotStatusSubtitle(singleWorking, tVi), "Đang trả lời…");

		const failed = deriveBotStatus(
			{ touchedAt: now, attention: "failed", summary: { run: "failed", reason: "Rate limited" }, marks: {} },
			0,
			now,
		);
		assert.equal(failed.kind, "failed");
		assert.equal(failed.subtitle, "Rate limited");
		assert.equal(formatBotStatusSubtitle(failed, tVi), "Rate limited");

		const ready = deriveBotStatus(undefined, 0, now);
		assert.equal(formatBotStatusSubtitle(ready, tEn), "Ready");
		assert.equal(formatBotStatusSubtitle(ready, tVi), "Sẵn sàng");

		const justNow = deriveBotStatus(
			{ touchedAt: now, attention: "none", summary: { run: "idle", answeredAt: now - 10_000 }, marks: {} },
			0,
			now,
		);
		assert.equal(formatBotStatusSubtitle(justNow, tEn), "Replied just now");
		assert.equal(formatBotStatusSubtitle(justNow, tVi), "Vừa trả lời");

		// Native ReadAt rule: no stored ReadAt (0) is NOT unread.
		const noReadMark = deriveBotStatus(
			{ touchedAt: now, attention: "none", summary: { run: "idle", answeredAt: now - 120_000 }, marks: {} },
			0,
			now,
		);
		assert.equal(noReadMark.kind, "idle");
		assert.equal(noReadMark.subtitle, "Replied 2m ago");
		assert.equal(formatBotStatusSubtitle(noReadMark, tVi), "Trả lời 2 phút trước");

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
		assert.equal(formatBotStatusSubtitle(unread, tVi), "Có tin mới");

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
		assert.equal(formatBotStatusSubtitle(quietYesterday, tVi), "Im lặng từ hôm qua");
	});

	it("gates mascot animations for idle CPU savings, prefers-reduced-motion, and decoupled work.voice phases", () => {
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

		// Decoupled work.voice phase bridge mapping + mascot props
		assert.equal(mapVoicePhaseToMascotPhase("listening"), "listening");
		assert.equal(mapVoicePhaseToMascotPhase("hearing"), "listening");
		assert.equal(mapVoicePhaseToMascotPhase("transcribing"), "listening");
		assert.equal(mapVoicePhaseToMascotPhase("thinking"), "thinking");
		assert.equal(mapVoicePhaseToMascotPhase("working"), "thinking");
		assert.equal(mapVoicePhaseToMascotPhase("speaking"), "speaking");
		assert.equal(mapVoicePhaseToMascotPhase("error"), "idle");
		assert.equal(mapVoicePhaseToMascotPhase(undefined), "idle");

		const listeningProps = voicePhaseToMascotProps("listening", { expression: "happy" });
		assert.equal(listeningProps.state, "wide");
		assert.equal(listeningProps.expression, "attentive");

		const speakingReduced = voicePhaseToMascotProps("speaking", { expression: "curious" }, { reducedMotion: true });
		assert.equal(speakingReduced.state, "play");
		assert.equal(speakingReduced.frozenAt, POSES.play);
	});

	it("sorts bots by urgency, then pinned, then touchedAt desc", () => {
		const idleStatus = deriveBotStatus(undefined, 0, 100);
		const sorted = sortBots([
			{ name: "Idle", pinned: false, status: { ...idleStatus, touchedAt: 100 } },
			{ name: "Pinned", pinned: true, status: { ...idleStatus, touchedAt: 50 } },
			{
				name: "Working",
				pinned: false,
				status: { ...idleStatus, kind: "working", badge: "working", touchedAt: 10 },
			},
			{
				name: "Asking",
				pinned: false,
				status: { ...idleStatus, kind: "needs-answer", badge: "question", waitingCount: 1, touchedAt: 1 },
			},
		]);
		assert.deepEqual(
			sorted.map((b) => b.name),
			["Asking", "Working", "Pinned", "Idle"],
		);
	});

	it("groups bots cleanly by Space with personal/Pi root first and named Spaces sorted", () => {
		const piId = "ws-pi" as WorkspaceId;
		const wifeId = "ws-wife" as WorkspaceId;
		const familyId = "ws-family" as WorkspaceId;
		const status = deriveBotStatus(undefined, 0, 100);
		const makeBot = (name: string, parentWorkspace: WorkspaceId, spaceName: string): BotItem => ({
			session: `s-${name}` as SessionId,
			profileId: `p-${name}` as BotProfileId,
			parentWorkspace,
			spaceName,
			name,
			role: "",
			pinned: false,
			legacyPinned: false,
			avatar: { shape: "ghost", color: "blue", expression: "curious" },
			status,
		});

		const groups = groupBotsBySpace(
			[
				makeBot("Gia Đình Bot", familyId, "Gia đình"),
				makeBot("Jarvis", piId, ""),
				makeBot("Bếp Nhà", wifeId, "Vợ"),
			],
			{
				piWorkspace: piId,
				defaultTargetWorkspace: piId,
				myBotsLabel: "My bots",
				sharedBotsLabel: "Shared",
			},
		);
		assert.deepEqual(
			groups.map((g) => g.label),
			["My bots", "Gia đình", "Vợ"],
		);

		// Non-Pi-root user (Wife) gets her default Space first, then Family
		const wifeGroups = groupBotsBySpace(
			[makeBot("Gia Đình Bot", familyId, "Gia đình"), makeBot("Bếp Nhà", wifeId, "Vợ")],
			{
				piWorkspace: undefined,
				defaultTargetWorkspace: wifeId,
				myBotsLabel: "Bot của tôi",
				sharedBotsLabel: "Dùng chung",
			},
		);
		assert.deepEqual(
			wifeGroups.map((g) => g.label),
			["Vợ", "Gia đình"],
		);

		// Multiple directly-shared bots from distinct inaccessible parent Spaces collapse into ONE "Shared" group
		const foreignA = "ws-foreign-a" as WorkspaceId;
		const foreignB = "ws-foreign-b" as WorkspaceId;
		const sharedGroups = groupBotsBySpace(
			[
				makeBot("Direct A", foreignA, ""),
				makeBot("Jarvis", piId, ""),
				makeBot("Direct B", foreignB, ""),
			],
			{
				piWorkspace: piId,
				defaultTargetWorkspace: piId,
				myBotsLabel: "My bots",
				sharedBotsLabel: "Shared",
			},
		);
		assert.deepEqual(
			sharedGroups.map((g) => g.label),
			["My bots", "Shared"],
		);
		assert.deepEqual(
			sharedGroups[1]!.bots.map((b) => b.name),
			["Direct A", "Direct B"],
		);
	});

	it("filters SessionStripView tabs strictly in Consumer Mode while preserving full strip in developer/Coding mode", () => {
		const dummyIcon = () => null;
		const tabs: SessionTabs = {
			views: [
				{
					pane: "chat" as PaneId,
					kind: "transcript",
					title: "Chat",
					icon: undefined,
					unseen: false,
					closable: false,
					pending: false,
					shown: true,
				},
				{
					pane: "term" as PaneId,
					kind: "part",
					title: "Terminals",
					icon: dummyIcon,
					unseen: false,
					closable: true,
					pending: false,
					shown: false,
				},
				{
					pane: "widget-1" as PaneId,
					kind: "thing",
					title: "Đi chợ cuối tuần",
					icon: dummyIcon,
					unseen: true,
					closable: true,
					pending: false,
					shown: false,
				},
			],
			shown: "chat" as PaneId,
			show: () => {},
			close: () => {},
			keep: () => {},
			entries: [{ part: "pi.terminals", title: "Terminals", icon: dummyIcon }],
			things: {
				kind: "ready",
				rows: [
					{ thing: "t1" as ThingId, kind: "pi.html-widgets.widget" as KindName, name: "Thực đơn" },
					{ thing: "t2" as ThingId, kind: "pi.markdown-documents.document" as KindName, name: "Lịch trình" },
					{ thing: "t3" as ThingId, kind: "work.bots.profile" as KindName, name: "Bot profile" },
				],
			},
			open: () => {},
			make: () => {},
			area: { current: null },
		};

		const consumer = filterSessionStripTabs(tabs, true);
		assert.equal(consumer.views.length, 1);
		assert.equal(consumer.views[0]!.pane, "widget-1");
		assert.equal(consumer.entries.length, 0);
		assert.equal(consumer.make, undefined);
		assert.equal(consumer.things.kind, "ready");
		if (consumer.things.kind === "ready") {
			assert.deepEqual(
				consumer.things.rows.map((r) => r.name),
				["Thực đơn", "Lịch trình"],
			);
		}
		assert.equal(consumer.canAdd, true);

		// Empty consumer session (no widgets/docs, only inactive dev entries/make) yields zero views and canAdd=false -> strip returns null
		const emptyConsumer = filterSessionStripTabs(
			{
				...tabs,
				views: [tabs.views[0]!, tabs.views[1]!],
				things: {
					kind: "ready",
					rows: [{ thing: "t3" as ThingId, kind: "work.bots.profile" as KindName, name: "Bot profile" }],
				},
			},
			true,
		);
		assert.equal(emptyConsumer.views.length, 0);
		assert.equal(emptyConsumer.canAdd, false);

		// Active (shown: true) part tab MUST stay visible and closable in Consumer Mode so user can return to Chat or close it
		const activePartConsumer = filterSessionStripTabs(
			{
				...tabs,
				shown: "term" as PaneId,
				views: [
					{ ...tabs.views[0]!, shown: false },
					{ ...tabs.views[1]!, shown: true },
					{
						pane: "files" as PaneId,
						kind: "part",
						title: "Files",
						icon: dummyIcon,
						unseen: false,
						closable: true,
						pending: false,
						shown: false,
					},
				],
				things: { kind: "ready", rows: [] },
			},
			true,
		);
		assert.equal(activePartConsumer.views.length, 1);
		assert.equal(activePartConsumer.views[0]!.pane, "term");
		assert.equal(activePartConsumer.views[0]!.closable, true);
		assert.equal(activePartConsumer.canAdd, false);

		// Full mode (CodingApp or developerMode) preserves everything 1:1
		const full = filterSessionStripTabs(tabs, false);
		assert.equal(full.views.length, 2);
		assert.equal(full.entries.length, 1);
		assert.notEqual(full.make, undefined);
		assert.equal(full.canAdd, true);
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
