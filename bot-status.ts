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

export type BotStatus = {
	readonly kind: BotStatusKind;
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

function formatRelativeAge(timestampMs: number, nowMs: number): string {
	const diffSec = Math.max(0, Math.floor((nowMs - timestampMs) / 1000));
	if (diffSec < 60) return "Replied just now";
	const diffMin = Math.floor(diffSec / 60);
	if (diffMin < 60) return `Replied ${diffMin}m ago`;
	const diffHours = Math.floor(diffMin / 60);
	if (diffHours < 24) return `Replied ${diffHours}h ago`;
	const diffDays = Math.floor(diffHours / 24);
	if (diffDays === 1) return "Quiet since yesterday";
	return `Quiet for ${diffDays}d`;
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
		return {
			kind: "needs-answer",
			subtitle: waitingCount === 1 ? "Needs your answer" : `${waitingCount} waiting for you`,
			badge: "question",
			waitingCount,
			answeredAt,
			touchedAt,
		};
	}

	if (run === "busy" || session?.attention === "working") {
		return {
			kind: "working",
			subtitle: busy > 1 ? `Working (${busy} agents)` : "Working…",
			badge: "working",
			waitingCount: 0,
			answeredAt,
			touchedAt,
		};
	}

	if (run === "failed" || session?.attention === "failed") {
		return {
			kind: "failed",
			subtitle: reason.length > 0 ? reason : "Failed",
			badge: "failed",
			waitingCount: 0,
			answeredAt,
			touchedAt,
		};
	}

	// Matches Pi Roam's native ReadAt rule: no stored ReadAt (0) is never unread; unread only when readAt < answeredAt.
	if (answeredAt > 0 && readAt > 0 && readAt < answeredAt) {
		return {
			kind: "unread",
			subtitle: "New reply",
			badge: "unread",
			waitingCount: 0,
			answeredAt,
			touchedAt,
		};
	}

	return {
		kind: "idle",
		subtitle: answeredAt > 0 ? formatRelativeAge(answeredAt, nowMs) : "Ready",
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
