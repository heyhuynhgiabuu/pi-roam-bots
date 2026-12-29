import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { SearchHit } from "@earendil-works/pi-roam/v1/search";
import type { BotItem } from "./bots-data.ts";

function normalizeSearchText(raw: string): string {
	return raw
		.normalize("NFKD")
		.replace(/[\u0300-\u036f]/g, "")
		.replace(/[đĐ]/g, "d")
		.replace(/\s+/g, " ")
		.trim()
		.toLowerCase();
}

export function matchBotsLocally(bots: readonly BotItem[], rawQuery: string): readonly BotItem[] {
	const needle = normalizeSearchText(rawQuery);
	if (needle.length === 0) return [];
	return bots.filter(
		(bot) =>
			normalizeSearchText(bot.name).includes(needle) || normalizeSearchText(bot.role).includes(needle),
	);
}

export function filterSearchHits(
	hits: readonly SearchHit[],
	options: {
		readonly developerMode: boolean;
		readonly botsBySession: ReadonlyMap<SessionId, BotItem>;
		readonly otherChatIds: ReadonlySet<SessionId>;
	},
): readonly SearchHit[] {
	return hits.filter((hit) => {
		if (options.botsBySession.has(hit.session)) return true;
		return options.developerMode && options.otherChatIds.has(hit.session);
	});
}
