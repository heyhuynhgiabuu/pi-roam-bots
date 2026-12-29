import {
	type EpochMs,
	type KindName,
	PI_WORKSPACE,
	type RolePlaceRow,
	type SelectionRow,
	type SessionId,
	sessionOf,
	type ThingId,
	ThingKindsView,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { WidgetKind } from "@earendil-works/pi-roam/v1/html-widgets";
import { DocumentKind } from "@earendil-works/pi-roam/v1/markdown-documents";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { useHeld, useRolePlaces, useSelection, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { deriveBotStatus, normalizeAvatar, sortBots } from "../bot-status.ts";
import {
	AllArtifacts,
	AllAutomations,
	AllBots,
	AllSessions,
	AUTOMATION_KIND,
	BotPinned,
	type BotProfileId,
} from "../contract.ts";
import { botsPlugin } from "../plugin.ts";
import type { BotArtifactItem, BotItem, BotsData, BotSpace, OtherChatItem } from "./bots-data.ts";
import { useBotsInbox } from "./inbox-hook.ts";

const BOTS_SCREEN = botsPlugin.id("bots-list");
const SESSIONS_SCREEN = botsPlugin.id("sessions-list");
const AUTOMATIONS_SCREEN = botsPlugin.id("automations-list");
const ARTIFACTS_SCREEN = botsPlugin.id("artifacts-list");
const PI_INFO = ["info"] as const;
const KINDS_READ = ["kinds"] as const;
const KINDS_PARAMS = {} as const;
const DIRECT_SESSION_READ = ["info", "activity"] as const;
const ALL_ROLE_FILTER = {} as const;
const WRITABLE_FILTER = { containers: true as const, makes: { name: SessionWorkspace.name } };

// Stable module-scope empty arrays prevent infinite render loops when a Selection hold is loading/unavailable.
const EMPTY_THING_ROWS: readonly SelectionRow<ThingId>[] = [];
const EMPTY_WORKSPACE_ROWS: readonly SelectionRow<WorkspaceId>[] = [];

type RootDescriptor = {
	readonly workspace: WorkspaceId;
	readonly isDirectSession: boolean;
	readonly name: string;
	readonly parentWorkspace: WorkspaceId;
};

type RootSnapshot = {
	readonly loading: boolean;
	readonly botsRows: readonly SelectionRow<ThingId>[];
	readonly sessionRows: readonly SelectionRow<WorkspaceId>[];
	readonly automationRows: readonly SelectionRow<ThingId>[];
	readonly artifactRows: readonly SelectionRow<ThingId>[];
};

const EMPTY_DATA: BotsData = {
	loading: true,
	hasPiRoot: false,
	piWorkspace: undefined,
	defaultTargetWorkspace: undefined,
	firstAccessibleWorkspace: undefined,
	writableSpaces: [],
	bots: [],
	botsBySession: new Map(),
	otherChats: [],
	automations: [],
	automationsAvailable: false,
	artifacts: [],
	inbox: {
		ready: false,
		totalCount: 0,
		overflow: false,
		allWaiting: [],
		waitingBySession: new Map(),
		refresh: () => {},
	},
};

const BotsDataContext = createContext<BotsData>(EMPTY_DATA);

export function useBotsData(): BotsData {
	return useContext(BotsDataContext);
}

function useMinuteTick(): number {
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		const id = window.setInterval(() => setNow(Date.now()), 60_000);
		return () => window.clearInterval(id);
	}, []);
	return now;
}

/**
 * Selects only the topmost accessible roots so we never issue redundant nested Selection holds
 * AND never call SelectionList on PI_WORKSPACE when the caller is inert there (which Pi Roam denies).
 */
export function topmostRoleRoots(rows: readonly RolePlaceRow[]): readonly RolePlaceRow[] {
	const presentIds = new Set<WorkspaceId>(rows.map((row) => row.workspace));
	return rows.filter((row) => {
		for (let i = 0; i < row.path.length - 1; i++) {
			if (presentIds.has(row.path[i]!.workspace)) return false;
		}
		return true;
	});
}

function ContainerRootCollector({
	workspace,
	onReport,
	onRemove,
}: {
	readonly workspace: WorkspaceId;
	readonly onReport: (workspace: WorkspaceId, snapshot: RootSnapshot) => void;
	readonly onRemove: (workspace: WorkspaceId) => void;
}) {
	const botsHold = useSelection(AllBots, { workspace, screen: `${BOTS_SCREEN}:${workspace}` });
	const sessionsHold = useSelection(AllSessions, { workspace, screen: `${SESSIONS_SCREEN}:${workspace}` });
	const automationsHold = useSelection(AllAutomations, {
		workspace,
		screen: `${AUTOMATIONS_SCREEN}:${workspace}`,
	});
	const artifactsHold = useSelection(AllArtifacts, {
		workspace,
		screen: `${ARTIFACTS_SCREEN}:${workspace}`,
	});

	const loading = botsHold.kind === "loading" || sessionsHold.kind === "loading";
	const botsRows = botsHold.kind === "ready" ? (botsHold.rows as readonly SelectionRow<ThingId>[]) : EMPTY_THING_ROWS;
	const sessionRows =
		sessionsHold.kind === "ready" ? (sessionsHold.rows as readonly SelectionRow<WorkspaceId>[]) : EMPTY_WORKSPACE_ROWS;
	const automationRows =
		automationsHold.kind === "ready" ? (automationsHold.rows as readonly SelectionRow<ThingId>[]) : EMPTY_THING_ROWS;
	const artifactRows =
		artifactsHold.kind === "ready" ? (artifactsHold.rows as readonly SelectionRow<ThingId>[]) : EMPTY_THING_ROWS;

	useEffect(() => {
		onReport(workspace, { loading, botsRows, sessionRows, automationRows, artifactRows });
	}, [workspace, loading, botsRows, sessionRows, automationRows, artifactRows, onReport]);

	useEffect(() => () => onRemove(workspace), [workspace, onRemove]);

	return null;
}

/**
 * Directly-shared single bot sessions (where the recipient has no role in the parent space) are excluded from
 * `AllSessions` scoped at `under === session` by Pi Roam's WorldView (`line.workspace === spec.under`).
 * Read the session's own Workspace `info` + `activity` directly and synthesize its session row cleanly.
 */
function DirectSessionRootCollector({
	root,
	onReport,
	onRemove,
}: {
	readonly root: RootDescriptor;
	readonly onReport: (workspace: WorkspaceId, snapshot: RootSnapshot) => void;
	readonly onRemove: (workspace: WorkspaceId) => void;
}) {
	const workspace = root.workspace;
	const wsHold = useWorkspace(workspace, DIRECT_SESSION_READ);
	const botsHold = useSelection(AllBots, { workspace, screen: `${BOTS_SCREEN}:${workspace}` });
	const automationsHold = useSelection(AllAutomations, {
		workspace,
		screen: `${AUTOMATIONS_SCREEN}:${workspace}`,
	});
	const artifactsHold = useSelection(AllArtifacts, {
		workspace,
		screen: `${ARTIFACTS_SCREEN}:${workspace}`,
	});

	const loading = wsHold.kind === "loading" || botsHold.kind === "loading";
	const botsRows = botsHold.kind === "ready" ? (botsHold.rows as readonly SelectionRow<ThingId>[]) : EMPTY_THING_ROWS;
	const automationRows =
		automationsHold.kind === "ready" ? (automationsHold.rows as readonly SelectionRow<ThingId>[]) : EMPTY_THING_ROWS;
	const artifactRows =
		artifactsHold.kind === "ready" ? (artifactsHold.rows as readonly SelectionRow<ThingId>[]) : EMPTY_THING_ROWS;

	const sessionRows = useMemo<readonly SelectionRow<WorkspaceId>[]>(() => {
		if (wsHold.kind !== "ready") return EMPTY_WORKSPACE_ROWS;
		const { info, activity } = wsHold.held.data;
		const parent = info.parent ?? root.parentWorkspace;
		const row: SelectionRow<WorkspaceId> = {
			row: workspace,
			kind: SessionWorkspace.name as KindName,
			name: info.name || root.name,
			parent,
			touchedAt: activity.touchedAt as EpochMs,
			attention: activity.attention,
			summary: activity.summary,
			marks: {},
			g: "",
			m1: false,
			n1: 0,
			s1: "",
			m2: false,
			n2: 0,
			s2: "",
			t: info.name || root.name,
		};
		return [row];
	}, [wsHold, workspace, root.name, root.parentWorkspace]);

	useEffect(() => {
		onReport(workspace, { loading, botsRows, sessionRows, automationRows, artifactRows });
	}, [workspace, loading, botsRows, sessionRows, automationRows, artifactRows, onReport]);

	useEffect(() => () => onRemove(workspace), [workspace, onRemove]);

	return null;
}

export function BotsDataProvider({ children }: { readonly children: ReactNode }) {
	const piHold = useWorkspace(PI_WORKSPACE, PI_INFO);
	const kindsHold = useHeld(ThingKindsView, KINDS_PARAMS, KINDS_READ);
	const allPlacesHold = useRolePlaces(PI_WORKSPACE, ALL_ROLE_FILTER);
	const writableHold = useRolePlaces(PI_WORKSPACE, WRITABLE_FILTER);
	const inbox = useBotsInbox();
	const nowMs = useMinuteTick();

	const automationsAvailable =
		kindsHold.kind === "ready" && Object.hasOwn(kindsHold.held.data.kinds, AUTOMATION_KIND);

	const piInfo = piHold.kind === "ready" ? piHold.held.data.info : undefined;
	const piRootId = piInfo?.workspace;
	const hasPiRoot = piInfo?.present === true;
	const piWorkspace = hasPiRoot ? piRootId : undefined;

	const selectionRoots = useMemo<readonly RootDescriptor[]>(() => {
		if (hasPiRoot && piWorkspace !== undefined) {
			return [{ workspace: piWorkspace, isDirectSession: false, name: piInfo?.name ?? "Pi", parentWorkspace: piWorkspace }];
		}
		if (allPlacesHold.kind !== "ready") return [];
		return topmostRoleRoots(allPlacesHold.rows).map((row) => ({
			workspace: row.workspace,
			isDirectSession: row.kind === SessionWorkspace.name,
			name: row.name,
			parentWorkspace: row.path.at(-2)?.workspace ?? row.workspace,
		}));
	}, [hasPiRoot, piWorkspace, piInfo?.name, allPlacesHold]);

	const [snapshots, setSnapshots] = useState<ReadonlyMap<WorkspaceId, RootSnapshot>>(() => new Map());

	const handleReport = useCallback((workspace: WorkspaceId, snapshot: RootSnapshot) => {
		setSnapshots((prev) => {
			const current = prev.get(workspace);
			if (
				current !== undefined &&
				current.loading === snapshot.loading &&
				current.botsRows === snapshot.botsRows &&
				current.sessionRows === snapshot.sessionRows &&
				current.automationRows === snapshot.automationRows &&
				current.artifactRows === snapshot.artifactRows
			) {
				return prev;
			}
			const next = new Map(prev);
			next.set(workspace, snapshot);
			return next;
		});
	}, []);

	const handleRemove = useCallback((workspace: WorkspaceId) => {
		setSnapshots((prev) => {
			if (!prev.has(workspace)) return prev;
			const next = new Map(prev);
			next.delete(workspace);
			return next;
		});
	}, []);

	const data = useMemo((): BotsData => {
		const placeNameById = new Map<WorkspaceId, string>();
		if (allPlacesHold.kind === "ready") {
			for (const row of allPlacesHold.rows) {
				placeNameById.set(row.workspace, row.name);
				for (const step of row.path) {
					placeNameById.set(step.workspace, step.name);
				}
			}
		}

		const writableSpaces: BotSpace[] = [];
		if (writableHold.kind === "ready") {
			const sorted = [...writableHold.rows].sort(
				(a, b) => a.path.length - b.path.length || a.name.localeCompare(b.name),
			);
			for (const row of sorted) {
				const isPi = row.path.length === 1 || row.workspace === piRootId;
				writableSpaces.push({
					workspace: row.workspace,
					name: row.name,
					role: row.role,
					isPiRoot: isPi,
					depth: row.path.length,
				});
			}
		}

		let defaultTargetWorkspace: WorkspaceId | undefined;
		if (hasPiRoot && piWorkspace !== undefined) {
			defaultTargetWorkspace = piWorkspace;
		} else {
			const adminSpace = writableSpaces.find((s) => s.role === "admin");
			defaultTargetWorkspace = adminSpace?.workspace ?? writableSpaces[0]?.workspace;
		}

		const firstAccessibleWorkspace =
			defaultTargetWorkspace ??
			(hasPiRoot ? piWorkspace : undefined) ??
			(allPlacesHold.kind === "ready" ? allPlacesHold.rows[0]?.workspace : undefined);

		const loading =
			allPlacesHold.kind === "loading" ||
			writableHold.kind === "loading" ||
			selectionRoots.some((root) => {
				const snap = snapshots.get(root.workspace);
				return snap === undefined || snap.loading;
			});

		const sessionsById = new Map<WorkspaceId, SelectionRow<WorkspaceId>>();
		const profileRows: SelectionRow<ThingId>[] = [];
		const seenProfileIds = new Set<ThingId>();
		const automations: SelectionRow<ThingId>[] = [];
		const seenAutomationIds = new Set<ThingId>();
		const artifactRows: SelectionRow<ThingId>[] = [];
		const seenArtifactIds = new Set<ThingId>();

		for (const root of selectionRoots) {
			const snap = snapshots.get(root.workspace);
			if (snap === undefined) continue;
			for (const row of snap.sessionRows) {
				if (!sessionsById.has(row.row)) sessionsById.set(row.row, row);
			}
			for (const row of snap.botsRows) {
				if (!seenProfileIds.has(row.row)) {
					seenProfileIds.add(row.row);
					profileRows.push(row);
				}
			}
			if (automationsAvailable) {
				for (const row of snap.automationRows) {
					if (!seenAutomationIds.has(row.row)) {
						seenAutomationIds.add(row.row);
						automations.push(row);
					}
				}
			}
			for (const row of snap.artifactRows) {
				if (!seenArtifactIds.has(row.row)) {
					seenArtifactIds.add(row.row);
					artifactRows.push(row);
				}
			}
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
			const legacyPinned = summary.pinned === 1 || summary.pinned === true;
			const pinMark = profileRow.marks[BotPinned.name];
			// Tri-state per-person pin mark: 1 = pinned, -1 = unpinned (overrides legacy), 0/absent = legacy fallback.
			const pinned = pinMark === 1 ? true : pinMark === -1 ? false : legacyPinned;
			const waitingCount = inbox.waitingBySession.get(session)?.length ?? 0;
			const parentWorkspace = sessionRow.parent;
			const spaceName =
				parentWorkspace === piRootId ? "" : (placeNameById.get(parentWorkspace) ?? "");

			unsortedBots.push({
				session,
				profileId: profileRow.row as BotProfileId,
				parentWorkspace,
				spaceName,
				name: sessionRow.name,
				role,
				pinned,
				legacyPinned,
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
		for (const row of sessionsById.values()) {
			const session = sessionOf(row.row);
			if (botSessionIds.has(session)) continue;
			const waitingCount = inbox.waitingBySession.get(session)?.length ?? 0;
			otherChats.push({
				session,
				parentWorkspace: row.parent,
				name: row.name,
				status: deriveBotStatus(row, waitingCount, nowMs),
			});
		}

		const artifacts: BotArtifactItem[] = [];
		for (const row of artifactRows) {
			if (row.kind !== WidgetKind.name && row.kind !== DocumentKind.name) continue;
			const session = row.parent as SessionId;
			if (!botsBySession.has(session)) continue;
			artifacts.push({
				thing: row.row,
				session,
				kind: row.kind === WidgetKind.name ? "widget" : "document",
				name: row.name,
				touchedAt: row.touchedAt,
			});
		}
		artifacts.sort((a, b) => b.touchedAt - a.touchedAt || a.name.localeCompare(b.name));

		return {
			loading,
			hasPiRoot,
			piWorkspace,
			defaultTargetWorkspace,
			firstAccessibleWorkspace,
			writableSpaces,
			bots,
			botsBySession,
			otherChats,
			automations: automationsAvailable ? automations : EMPTY_THING_ROWS,
			automationsAvailable,
			artifacts,
			inbox,
		};
	}, [
		allPlacesHold,
		writableHold,
		piRootId,
		piWorkspace,
		hasPiRoot,
		automationsAvailable,
		selectionRoots,
		snapshots,
		inbox,
		nowMs,
	]);

	return (
		<BotsDataContext.Provider value={data}>
			{selectionRoots.map((root) =>
				root.isDirectSession ? (
					<DirectSessionRootCollector
						key={`direct:${root.workspace}`}
						onRemove={handleRemove}
						onReport={handleReport}
						root={root}
					/>
				) : (
					<ContainerRootCollector
						key={`container:${root.workspace}`}
						onRemove={handleRemove}
						onReport={handleReport}
						workspace={root.workspace}
					/>
				),
			)}
			{children}
		</BotsDataContext.Provider>
	);
}
