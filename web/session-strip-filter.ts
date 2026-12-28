import type {
	SessionTab,
	SessionTabEntry,
	SessionTabs,
	SessionTabThings,
} from "@earendil-works/pi-roam/v1/web/coding";

const CONSUMER_THING_KINDS: ReadonlySet<string> = new Set([
	"pi.html-widgets.widget",
	"pi.markdown-documents.document",
]);

const EMPTY_ENTRIES: readonly SessionTabEntry[] = [];
const EMPTY_READY_THINGS: SessionTabThings = { kind: "ready", rows: [] };

export type FilteredStripModel = {
	readonly chat: SessionTab | undefined;
	readonly views: readonly SessionTab[];
	readonly entries: readonly SessionTabEntry[];
	readonly things: SessionTabThings;
	readonly make: (() => void) | undefined;
	readonly canAdd: boolean;
};

export function hasUnopenedThings(things: SessionTabThings): boolean {
	return things.kind === "ready" && things.rows.length > 0;
}

/**
 * Pure strip projection:
 * - Consumer mode (`BotsConsumerContext === true`): keeps Chat + open `thing` tabs (hides dev `part` tabs),
 *   restricts unopened things strictly to widgets & markdown documents, and hides dev `entries` & `make` (`New…`).
 * - Full mode (`CodingApp` or `developerMode === true`): preserves every tab, entry, thing, and `make` 1:1.
 */
export function filterSessionStripTabs(tabs: SessionTabs, consumer: boolean): FilteredStripModel {
	const [chat, ...rawViews] = tabs.views;
	if (!consumer) {
		const canAdd =
			tabs.entries.length > 0 ||
			tabs.things.kind === "failed" ||
			hasUnopenedThings(tabs.things) ||
			tabs.make !== undefined;
		return {
			chat,
			views: rawViews,
			entries: tabs.entries,
			things: tabs.things,
			make: tabs.make,
			canAdd,
		};
	}

	const views = rawViews.filter((view) => view.kind === "thing" || view.shown);
	const things: SessionTabThings =
		tabs.things.kind === "ready"
			? {
					kind: "ready",
					rows: tabs.things.rows.filter((row) => CONSUMER_THING_KINDS.has(row.kind)),
				}
			: EMPTY_READY_THINGS;
	const canAdd = hasUnopenedThings(things);
	return {
		chat,
		views,
		entries: EMPTY_ENTRIES,
		things,
		make: undefined,
		canAdd,
	};
}
