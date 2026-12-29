import { type MessageData, RequestInbox, type RequestView, type SessionId } from "@earendil-works/pi-roam/v1";
import { PageConnection, useAction, useHeld, useRegistry } from "@earendil-works/pi-roam/v1/web";
import { useCallback, useEffect, useState } from "react";

export function formatRequestTitle(
	req: Pick<RequestView, "description" | "title">,
	formatMessage: (data: MessageData) => string,
	fallback: string,
): string {
	if (req.description) return req.description;
	if (req.title === undefined) return fallback;
	return typeof req.title === "string" ? req.title : formatMessage(req.title);
}

export function filterInboxForMode(
	inbox: BotsInbox,
	options: {
		readonly developerMode: boolean;
		readonly botsBySession: ReadonlyMap<SessionId, unknown>;
	},
): BotsInbox {
	if (options.developerMode) return inbox;
	const allWaiting = inbox.allWaiting.filter((req) =>
		options.botsBySession.has((req.conversation?.session ?? req.workspace) as SessionId),
	);
	const waitingBySession = new Map<SessionId, readonly RequestView[]>();
	for (const [session, rows] of inbox.waitingBySession) {
		if (options.botsBySession.has(session)) waitingBySession.set(session, rows);
	}
	return {
		...inbox,
		totalCount: allWaiting.length,
		overflow: inbox.overflow && allWaiting.length > 0,
		allWaiting,
		waitingBySession,
	};
}

const READ = ["revision"] as const;
const PAGE_LIMIT = 100;
const PAGES_MAX = 5;

export type BotsInbox = {
	readonly ready: boolean;
	readonly totalCount: number;
	readonly overflow: boolean;
	readonly allWaiting: readonly RequestView[];
	readonly waitingBySession: ReadonlyMap<SessionId, readonly RequestView[]>;
	readonly refresh: () => void;
};

const EMPTY_MAP: ReadonlyMap<SessionId, readonly RequestView[]> = new Map();

function groupBySession(views: readonly RequestView[]): ReadonlyMap<SessionId, readonly RequestView[]> {
	const map = new Map<SessionId, RequestView[]>();
	for (const view of [...views].sort((a, b) => a.raisedAt - b.raisedAt)) {
		const key = (view.conversation?.session ?? view.workspace) as SessionId;
		const existing = map.get(key);
		if (existing === undefined) map.set(key, [view]);
		else existing.push(view);
	}
	return map;
}

export function useBotsInbox(): BotsInbox {
	const hold = useHeld(RequestInbox, {}, READ);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const revision = held?.data.revision;
	const connection = useRegistry(PageConnection);
	const connected = connection === undefined || connection === "connected";
	const { overlap } = useAction(held);
	const [manualTick, setManualTick] = useState(0);
	const [state, setState] = useState<{
		readonly ready: boolean;
		readonly allWaiting: readonly RequestView[];
		readonly waitingBySession: ReadonlyMap<SessionId, readonly RequestView[]>;
		readonly overflow: boolean;
	}>({
		ready: false,
		allWaiting: [],
		waitingBySession: EMPTY_MAP,
		overflow: false,
	});

	const refresh = useCallback(() => setManualTick((n) => n + 1), []);

	useEffect(() => {
		if (held === undefined || !connected || revision === undefined) return;
		let active = true;
		void overlap(async (ctx) => {
			const rows: RequestView[] = [];
			let after: RequestView["request"] | undefined;
			let overflow = false;
			for (let page = 0; page < PAGES_MAX; page++) {
				const result = await held.plain.actionablePage(
					{ limit: PAGE_LIMIT, ...(after === undefined ? {} : { after }) },
					ctx,
				);
				rows.push(...result.rows);
				after = result.next;
				if (after === undefined) break;
				if (page === PAGES_MAX - 1) overflow = true;
			}
			return { rows, overflow };
		}).then((reply) => {
			if (!active || reply.kind !== "done") return;
			const { rows, overflow } = reply.value;
			setState({
				ready: true,
				allWaiting: [...rows].sort((a, b) => b.raisedAt - a.raisedAt),
				waitingBySession: groupBySession(rows),
				overflow,
			});
		});
		return () => {
			active = false;
		};
	}, [held, connected, revision, manualTick, overlap]);

	return {
		ready: state.ready,
		totalCount: state.allWaiting.length,
		overflow: state.overflow,
		allWaiting: state.allWaiting,
		waitingBySession: state.waitingBySession,
		refresh,
	};
}
