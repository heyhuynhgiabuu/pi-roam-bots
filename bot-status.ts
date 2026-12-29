import {
	COLORS,
	type ColorId,
	EXPRESSIONS,
	type ExpressionId,
	POSES,
	SHAPES,
	type ShapeId,
	type StateId,
} from "@meowsora/bloub-core";

export type BotAvatar = {
	readonly shape: ShapeId;
	readonly color: string;
	readonly expression: ExpressionId;
};

export type BotProfileData = BotAvatar & {
	readonly role: string;
	readonly pinned: boolean;
};

export type BotStatusKind = "needs-answer" | "working" | "failed" | "unread" | "idle";

export type BotBadgeKind = "question" | "working" | "failed" | "unread" | "none";

export type BotStatusDetail =
	| { readonly key: "needs-answer"; readonly count: number }
	| { readonly key: "working"; readonly busyCount: number }
	| { readonly key: "failed"; readonly reason: string }
	| { readonly key: "unread" }
	| { readonly key: "ready" }
	| { readonly key: "replied-just-now" }
	| { readonly key: "replied-minutes"; readonly count: number }
	| { readonly key: "replied-hours"; readonly count: number }
	| { readonly key: "quiet-yesterday" }
	| { readonly key: "quiet-days"; readonly count: number };

export type BotStatus = {
	readonly kind: BotStatusKind;
	readonly detail: BotStatusDetail;
	readonly subtitle: string;
	readonly badge: BotBadgeKind;
	readonly waitingCount: number;
	readonly answeredAt: number;
	readonly touchedAt: number;
};

export type SessionRowLike = {
	readonly touchedAt: number;
	readonly attention: "failed" | "needs-you" | "none" | "working";
	readonly summary: Record<string, unknown> | null;
	readonly marks: Record<string, string | number | boolean>;
};

export type MascotRenderProps = {
	readonly state: StateId;
	readonly expression: ExpressionId;
	readonly frozenAt: number | undefined;
	readonly follow: boolean;
	readonly fps: number;
};

export type VoicePhase = "idle" | "listening" | "thinking" | "speaking";

export const DEFAULT_BOT_SHAPE: ShapeId = "ghost";
export const DEFAULT_BOT_COLOR: ColorId = "blue";
export const DEFAULT_BOT_EXPRESSION: ExpressionId = "curious";

const SHAPE_IDS = new Set<string>(SHAPES.map((s) => s.id));
const COLOR_IDS = new Set<string>(COLORS.map((c) => c.id));
const EXPRESSION_IDS = new Set<string>(EXPRESSIONS.map((e) => e.id));
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

export function isValidShape(value: unknown): value is ShapeId {
	return typeof value === "string" && SHAPE_IDS.has(value);
}

export function isValidColor(value: unknown): value is string {
	return typeof value === "string" && (COLOR_IDS.has(value) || HEX_COLOR.test(value));
}

export function isValidExpression(value: unknown): value is ExpressionId {
	return typeof value === "string" && EXPRESSION_IDS.has(value);
}

export function normalizeAvatar(input?: {
	readonly shape?: unknown;
	readonly color?: unknown;
	readonly expression?: unknown;
}): BotAvatar {
	return {
		shape: isValidShape(input?.shape) ? input.shape : DEFAULT_BOT_SHAPE,
		color: isValidColor(input?.color) ? input.color : DEFAULT_BOT_COLOR,
		expression: isValidExpression(input?.expression) ? input.expression : DEFAULT_BOT_EXPRESSION,
	};
}

/** Safe single-segment folder name under `~/pi-scratch/bots/`. Never returns `.`, `..`, or path separators. */
export function slugifyBotFolder(name: string): string {
	const cleaned = name
		.normalize("NFKD")
		.replace(/[\u0300-\u036f]/g, "")
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "")
		.slice(0, 48)
		.replace(/-+$/g, "");
	return cleaned.length > 0 ? cleaned : "bot";
}

function deriveIdleDetail(timestampMs: number, nowMs: number): BotStatusDetail {
	if (timestampMs <= 0) return { key: "ready" };
	const diffSec = Math.max(0, Math.floor((nowMs - timestampMs) / 1000));
	if (diffSec < 60) return { key: "replied-just-now" };
	const diffMin = Math.floor(diffSec / 60);
	if (diffMin < 60) return { key: "replied-minutes", count: diffMin };
	const diffHours = Math.floor(diffMin / 60);
	if (diffHours < 24) return { key: "replied-hours", count: diffHours };
	const diffDays = Math.floor(diffHours / 24);
	if (diffDays === 1) return { key: "quiet-yesterday" };
	return { key: "quiet-days", count: diffDays };
}

function englishSubtitleForDetail(detail: BotStatusDetail): string {
	switch (detail.key) {
		case "needs-answer":
			return detail.count === 1 ? "Needs your answer" : `${detail.count} waiting for you`;
		case "working":
			return detail.busyCount > 1 ? `Working (${detail.busyCount} agents)` : "Working…";
		case "failed":
			return detail.reason.length > 0 ? detail.reason : "Failed";
		case "unread":
			return "New reply";
		case "ready":
			return "Ready";
		case "replied-just-now":
			return "Replied just now";
		case "replied-minutes":
			return `Replied ${detail.count}m ago`;
		case "replied-hours":
			return `Replied ${detail.count}h ago`;
		case "quiet-yesterday":
			return "Quiet since yesterday";
		case "quiet-days":
			return `Quiet for ${detail.count}d`;
	}
}

export type BotStatusTranslator = {
	(
		key:
			| "statusNeedsAnswer"
			| "statusWorking"
			| "statusFailed"
			| "statusNewReply"
			| "statusReady"
			| "statusRepliedJustNow"
			| "statusQuietYesterday",
	): string;
	(
		key:
			| "statusWaitingCount"
			| "statusWorkingAgents"
			| "statusRepliedMinutes"
			| "statusRepliedHours"
			| "statusQuietDays",
		count: number,
	): string;
};

/** Formats a structured `BotStatus` into the reader's active language using `useMessages(messages).t`. */
export function formatBotStatusSubtitle(status: Pick<BotStatus, "detail">, t: BotStatusTranslator): string {
	const { detail } = status;
	switch (detail.key) {
		case "needs-answer":
			return detail.count === 1 ? t("statusNeedsAnswer") : t("statusWaitingCount", detail.count);
		case "working":
			return detail.busyCount > 1 ? t("statusWorkingAgents", detail.busyCount) : t("statusWorking");
		case "failed":
			return detail.reason.length > 0 ? detail.reason : t("statusFailed");
		case "unread":
			return t("statusNewReply");
		case "ready":
			return t("statusReady");
		case "replied-just-now":
			return t("statusRepliedJustNow");
		case "replied-minutes":
			return t("statusRepliedMinutes", detail.count);
		case "replied-hours":
			return t("statusRepliedHours", detail.count);
		case "quiet-yesterday":
			return t("statusQuietYesterday");
		case "quiet-days":
			return t("statusQuietDays", detail.count);
	}
}

export type RelativeTimeTranslator = {
	(key: "timeJustNow" | "timeYesterday"): string;
	(key: "timeMinutesAgo" | "timeHoursAgo" | "timeDaysAgo", count: number): string;
};

/** Formats an epoch timestamp into a concise localized relative label. */
export function formatRelativeTime(timestampMs: number, nowMs: number, t: RelativeTimeTranslator): string {
	if (timestampMs <= 0) return t("timeJustNow");
	const diffSec = Math.max(0, Math.floor((nowMs - timestampMs) / 1000));
	if (diffSec < 60) return t("timeJustNow");
	const diffMin = Math.floor(diffSec / 60);
	if (diffMin < 60) return t("timeMinutesAgo", diffMin);
	const diffHours = Math.floor(diffMin / 60);
	if (diffHours < 24) return t("timeHoursAgo", diffHours);
	const diffDays = Math.floor(diffHours / 24);
	if (diffDays === 1) return t("timeYesterday");
	return t("timeDaysAgo", diffDays);
}

export function deriveBotStatus(
	session: SessionRowLike | undefined,
	waitingCount: number,
	nowMs: number,
): BotStatus {
	const summary = session?.summary;
	const run = typeof summary?.run === "string" ? summary.run : undefined;
	const reason = typeof summary?.reason === "string" ? summary.reason.trim() : "";
	const busy = typeof summary?.busy === "number" ? summary.busy : 0;
	const answeredAt = typeof summary?.answeredAt === "number" ? summary.answeredAt : 0;
	const touchedAt = session?.touchedAt ?? 0;
	const readAt = typeof session?.marks["pi.sessions.read-at"] === "number" ? session.marks["pi.sessions.read-at"] : 0;

	if (waitingCount > 0) {
		const detail: BotStatusDetail = { key: "needs-answer", count: waitingCount };
		return {
			kind: "needs-answer",
			detail,
			subtitle: englishSubtitleForDetail(detail),
			badge: "question",
			waitingCount,
			answeredAt,
			touchedAt,
		};
	}

	if (run === "busy" || session?.attention === "working") {
		const detail: BotStatusDetail = { key: "working", busyCount: busy };
		return {
			kind: "working",
			detail,
			subtitle: englishSubtitleForDetail(detail),
			badge: "working",
			waitingCount: 0,
			answeredAt,
			touchedAt,
		};
	}

	if (run === "failed" || session?.attention === "failed") {
		const detail: BotStatusDetail = { key: "failed", reason };
		return {
			kind: "failed",
			detail,
			subtitle: englishSubtitleForDetail(detail),
			badge: "failed",
			waitingCount: 0,
			answeredAt,
			touchedAt,
		};
	}

	// Matches Pi Roam's native ReadAt rule: no stored ReadAt (0) is never unread; unread only when readAt < answeredAt.
	if (answeredAt > 0 && readAt > 0 && readAt < answeredAt) {
		const detail: BotStatusDetail = { key: "unread" };
		return {
			kind: "unread",
			detail,
			subtitle: englishSubtitleForDetail(detail),
			badge: "unread",
			waitingCount: 0,
			answeredAt,
			touchedAt,
		};
	}

	const detail = deriveIdleDetail(answeredAt, nowMs);
	return {
		kind: "idle",
		detail,
		subtitle: englishSubtitleForDetail(detail),
		badge: "none",
		waitingCount: 0,
		answeredAt,
		touchedAt,
	};
}

export function mascotPropsForState(
	status: BotStatusKind,
	profile: Pick<BotAvatar, "expression">,
	opts?: {
		readonly activeHeader?: boolean;
		readonly hovered?: boolean;
		readonly reducedMotion?: boolean;
		readonly coarsePointer?: boolean;
	},
): MascotRenderProps {
	const reduced = opts?.reducedMotion === true;
	const coarse = opts?.coarsePointer === true;
	const engaged = (opts?.activeHeader === true || opts?.hovered === true) && !reduced && !coarse;

	switch (status) {
		case "working":
			return {
				state: "thinking",
				expression: profile.expression,
				frozenAt: reduced ? POSES.thinking : undefined,
				follow: false,
				fps: 24,
			};
		case "needs-answer":
			return {
				state: "notify",
				expression: "curious",
				frozenAt: reduced ? POSES.notify : undefined,
				follow: false,
				fps: 24,
			};
		case "unread":
			return {
				state: "wink",
				expression: profile.expression,
				frozenAt: engaged ? undefined : POSES.wink,
				follow: false,
				fps: 24,
			};
		case "failed":
			return {
				state: "idle",
				expression: "confused",
				frozenAt: 0,
				follow: false,
				fps: 24,
			};
		case "idle":
			return {
				state: "idle",
				expression: profile.expression,
				frozenAt: engaged ? undefined : 0,
				follow: engaged,
				fps: 30,
			};
	}
}

/**
 * Maps a live Voice phase (from optional `work.voice` bridge) to strictly valid `@meowsora/bloub-core` props.
 */
export function voicePhaseToMascotProps(
	phase: VoicePhase,
	avatar: Pick<BotAvatar, "expression">,
	opts?: { readonly reducedMotion?: boolean; readonly coarsePointer?: boolean },
): MascotRenderProps {
	const reduced = opts?.reducedMotion === true;
	const coarse = opts?.coarsePointer === true;

	switch (phase) {
		case "listening":
			return {
				state: "wide",
				expression: "attentive",
				frozenAt: reduced ? POSES.wide : undefined,
				follow: false,
				fps: 24,
			};
		case "thinking":
			return {
				state: "thinking",
				expression: "curious",
				frozenAt: reduced ? POSES.thinking : undefined,
				follow: false,
				fps: 24,
			};
		case "speaking":
			return {
				state: "play",
				expression: "happy",
				frozenAt: reduced ? POSES.play : undefined,
				follow: false,
				fps: 24,
			};
		case "idle":
			return {
				state: "idle",
				expression: avatar.expression,
				frozenAt: reduced || coarse ? 0 : undefined,
				follow: !reduced && !coarse,
				fps: 30,
			};
	}
}

const STATUS_RANK: Record<BotStatusKind, number> = {
	"needs-answer": 0,
	working: 1,
	failed: 2,
	unread: 3,
	idle: 4,
};

export type SortableBot = {
	readonly name: string;
	readonly pinned: boolean;
	readonly status: BotStatus;
};

export function sortBots<T extends SortableBot>(bots: readonly T[]): T[] {
	return [...bots].sort((a, b) => {
		const rankDiff = STATUS_RANK[a.status.kind] - STATUS_RANK[b.status.kind];
		if (rankDiff !== 0) return rankDiff;
		if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
		const touchDiff = b.status.touchedAt - a.status.touchedAt;
		if (touchDiff !== 0) return touchDiff;
		return a.name.localeCompare(b.name);
	});
}
