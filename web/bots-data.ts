import {
	PI_WORKSPACE,
	type SelectionRow,
	type SessionId,
	sessionOf,
	type ThingId,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { useSelection, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useMemo, useState } from "react";
import {
	type BotAvatar,
	type BotStatus,
	deriveBotStatus,
	normalizeAvatar,
	sortBots,
} from "../bot-status.ts";
import { AllAutomations, AllBots, AllSessions, type BotProfileId } from "../contract.ts";
import { botsPlugin } from "../plugin.ts";
import { type BotsInbox, useBotsInbox } from "./inbox-hook.ts";

const BOTS_SCREEN = botsPlugin.id("bots-list");
const SESSIONS_SCREEN = botsPlugin.id("sessions-list");
const AUTOMATIONS_SCREEN = botsPlugin.id("automations-list");
const PI_INFO = ["info"] as const;

export type BotItem = {
	readonly session: SessionId;
	readonly profileId: BotProfileId;
	readonly name: string;
	readonly role: string;
	readonly pinned: boolean;
	readonly avatar: BotAvatar;
	readonly status: BotStatus;
};

export type OtherChatItem = {
	readonly session: SessionId;
	readonly name: string;
	readonly status: BotStatus;
};

export type BotsData = {
	readonly loading: boolean;
	readonly piWorkspace: WorkspaceId | undefined;
	readonly bots: readonly BotItem[];
	readonly botsBySession: ReadonlyMap<SessionId, BotItem>;
	readonly otherChats: readonly OtherChatItem[];
	readonly automations: readonly SelectionRow<ThingId>[];
	readonly automationsAvailable: boolean;
	readonly inbox: BotsInbox;
};

function useMinuteTick(): number {
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		const id = window.setInterval(() => setNow(Date.now()), 60_000);
		return () => window.clearInterval(id);
	}, []);
	return now;
}

export function useBotsData(): BotsData {
	const piHold = useWorkspace(PI_WORKSPACE, PI_INFO);
	const piWorkspace = piHold.kind === "ready" ? piHold.held.data.info.workspace : undefined;
	const botsHold = useSelection(AllBots, { workspace: PI_WORKSPACE, screen: BOTS_SCREEN });
	const sessionsHold = useSelection(AllSessions, { workspace: PI_WORKSPACE, screen: SESSIONS_SCREEN });
	const automationsHold = useSelection(AllAutomations, { workspace: PI_WORKSPACE, screen: AUTOMATIONS_SCREEN });
	const inbox = useBotsInbox();
	const nowMs = useMinuteTick();

	return useMemo(() => {
		const loading = botsHold.kind === "loading" || sessionsHold.kind === "loading";
		const sessionRows = sessionsHold.kind === "ready" ? sessionsHold.rows : [];
		const profileRows = botsHold.kind === "ready" ? botsHold.rows : [];

		const sessionsById = new Map<WorkspaceId, SelectionRow<WorkspaceId>>();
		for (const row of sessionRows) {
			sessionsById.set(row.row, row);
		}

		const botSessionIds = new Set<SessionId>();
		const unsortedBots: BotItem[] = [];

		for (const profileRow of profileRows) {
			const session = sessionOf(profileRow.parent);
			if (botSessionIds.has(session)) continue;
			const sessionRow = sessionsById.get(profileRow.parent);
			if (sessionRow === undefined) continue;
			botSessionIds.add(session);

			const summary = profileRow.summary ?? {};
			const avatar = normalizeAvatar({
				shape: summary.shape,
				color: summary.color,
				expression: summary.expression,
			});
			const role = typeof summary.role === "string" ? summary.role : "";
			const pinned = summary.pinned === 1 || summary.pinned === true;
			const waitingCount = inbox.waitingBySession.get(session)?.length ?? 0;

			unsortedBots.push({
				session,
				profileId: profileRow.row as BotProfileId,
				name: sessionRow.name,
				role,
				pinned,
				avatar,
				status: deriveBotStatus(sessionRow, waitingCount, nowMs),
			});
		}

		const bots = sortBots(unsortedBots);
		const botsBySession = new Map<SessionId, BotItem>();
		for (const bot of bots) {
			botsBySession.set(bot.session, bot);
		}

		const otherChats: OtherChatItem[] = [];
		for (const row of sessionRows) {
			const session = sessionOf(row.row);
			if (botSessionIds.has(session)) continue;
			const waitingCount = inbox.waitingBySession.get(session)?.length ?? 0;
			otherChats.push({
				session,
				name: row.name,
				status: deriveBotStatus(row, waitingCount, nowMs),
			});
		}

		const automationsAvailable = automationsHold.kind === "ready";
		const automations = automationsHold.kind === "ready" ? (automationsHold.rows as readonly SelectionRow<ThingId>[]) : [];

		return {
			loading,
			piWorkspace,
			bots,
			botsBySession,
			otherChats,
			automations,
			automationsAvailable,
			inbox,
		};
	}, [piWorkspace, botsHold, sessionsHold, automationsHold, inbox, nowMs]);
}
