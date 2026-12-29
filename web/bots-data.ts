import type { EpochMs, SelectionRow, SessionId, ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { BotAvatar, BotStatus } from "../bot-status.ts";
import type { BotProfileId } from "../contract.ts";
import type { BotsInbox } from "./inbox-hook.ts";

export type BotSpace = {
	readonly workspace: WorkspaceId;
	readonly name: string;
	readonly role: "admin" | "editor" | "participant" | "viewer";
	readonly isPiRoot: boolean;
	readonly depth: number;
};

export type BotItem = {
	readonly session: SessionId;
	readonly profileId: BotProfileId;
	readonly parentWorkspace: WorkspaceId;
	readonly spaceName: string;
	readonly name: string;
	readonly role: string;
	readonly pinned: boolean;
	readonly legacyPinned: boolean;
	readonly avatar: BotAvatar;
	readonly status: BotStatus;
};

export type BotSpaceGroup = {
	readonly key: WorkspaceId;
	readonly label: string;
	readonly bots: readonly BotItem[];
};

export type OtherChatItem = {
	readonly session: SessionId;
	readonly parentWorkspace: WorkspaceId;
	readonly name: string;
	readonly status: BotStatus;
};

export type BotArtifactItem = {
	readonly thing: ThingId;
	readonly session: SessionId;
	readonly kind: "widget" | "document";
	readonly name: string;
	readonly touchedAt: EpochMs;
};

export type BotsData = {
	readonly loading: boolean;
	readonly hasPiRoot: boolean;
	readonly piWorkspace: WorkspaceId | undefined;
	readonly defaultTargetWorkspace: WorkspaceId | undefined;
	readonly firstAccessibleWorkspace: WorkspaceId | undefined;
	readonly writableSpaces: readonly BotSpace[];
	readonly bots: readonly BotItem[];
	readonly botsBySession: ReadonlyMap<SessionId, BotItem>;
	readonly otherChats: readonly OtherChatItem[];
	readonly automations: readonly SelectionRow<ThingId>[];
	readonly automationsAvailable: boolean;
	readonly artifacts: readonly BotArtifactItem[];
	readonly inbox: BotsInbox;
};

export function isBotNeedsAttention(bot: Pick<BotItem, "status">): boolean {
	const { badge } = bot.status;
	return badge === "unread" || badge === "question" || badge === "failed";
}

export function filterUnreadBots<T extends Pick<BotItem, "status">>(bots: readonly T[]): readonly T[] {
	return bots.filter(isBotNeedsAttention);
}

const SHARED_GROUP_KEY = "__shared__" as WorkspaceId;

/**
 * Groups bots cleanly by their parent Space while preserving each group's internal sort order.
 * Personal/Pi-root Space sorts first, followed by the user's default Space (if distinct), then named Spaces alphabetically,
 * and unnamed directly-shared bots collapsed into a single shared group.
 */
export function groupBotsBySpace(
	bots: readonly BotItem[],
	options: {
		readonly piWorkspace: WorkspaceId | undefined;
		readonly defaultTargetWorkspace: WorkspaceId | undefined;
		readonly myBotsLabel: string;
		readonly sharedBotsLabel: string;
	},
): readonly BotSpaceGroup[] {
	if (bots.length === 0) return [];
	const bySpace = new Map<WorkspaceId, BotItem[]>();
	for (const bot of bots) {
		const isPi = options.piWorkspace !== undefined && bot.parentWorkspace === options.piWorkspace;
		const isDefault =
			options.defaultTargetWorkspace !== undefined && bot.parentWorkspace === options.defaultTargetWorkspace;
		const key = bot.spaceName.length === 0 && !isPi && !isDefault ? SHARED_GROUP_KEY : bot.parentWorkspace;
		const bucket = bySpace.get(key);
		if (bucket !== undefined) {
			bucket.push(bot);
		} else {
			bySpace.set(key, [bot]);
		}
	}

	const groups: Array<{
		readonly key: WorkspaceId;
		readonly label: string;
		readonly rank: number;
		readonly bots: readonly BotItem[];
	}> = [];

	for (const [key, spaceBots] of bySpace) {
		if (key === SHARED_GROUP_KEY) {
			groups.push({ key, label: options.sharedBotsLabel, rank: 3, bots: spaceBots });
			continue;
		}
		const rawName = spaceBots[0]?.spaceName ?? "";
		const isPi = options.piWorkspace !== undefined && key === options.piWorkspace;
		const isDefault = options.defaultTargetWorkspace !== undefined && key === options.defaultTargetWorkspace;
		const label = rawName.length > 0 ? rawName : options.myBotsLabel;
		const rank = isPi ? 0 : isDefault ? 1 : 2;
		groups.push({ key, label, rank, bots: spaceBots });
	}

	groups.sort((a, b) => a.rank - b.rank || a.label.localeCompare(b.label));
	return groups.map(({ key, label, bots: spaceBots }) => ({ key, label, bots: spaceBots }));
}
