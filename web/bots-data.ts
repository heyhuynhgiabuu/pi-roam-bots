import type { SelectionRow, SessionId, ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";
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

export type OtherChatItem = {
	readonly session: SessionId;
	readonly parentWorkspace: WorkspaceId;
	readonly name: string;
	readonly status: BotStatus;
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
	readonly inbox: BotsInbox;
};
