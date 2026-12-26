import { homePath, useMessages } from "@earendil-works/pi-roam/v1/web";
import type { HomeTileProps, PixelGlyph } from "@earendil-works/pi-roam/v1/web/home";
import { useLayoutEffect } from "react";
import { BotsApp } from "../contract.ts";
import { messages } from "../messages.ts";

/** Cute 5x5 mascot face on Pi Roam's brand pixel grid. */
const MASCOT_GLYPH: PixelGlyph = {
	columns: 5,
	cells: [
		[1, 0, "blue"],
		[2, 0, "blue"],
		[3, 0, "blue"],
		[0, 1, "blue"],
		[1, 1, "cyan"],
		[2, 1, "blue"],
		[3, 1, "cyan"],
		[4, 1, "blue"],
		[0, 2, "blue"],
		[1, 2, "blue"],
		[2, 2, "blue"],
		[3, 2, "blue"],
		[4, 2, "blue"],
		[0, 3, "blue"],
		[2, 3, "blue"],
		[4, 3, "blue"],
		[0, 4, "coral"],
		[2, 4, "yellow"],
		[4, 4, "coral"],
	],
};

export function BotsTile({ onTile }: HomeTileProps) {
	const { t } = useMessages(messages);
	const title = t("app");
	useLayoutEffect(
		() => onTile({ title, glyph: MASCOT_GLYPH, path: homePath([], BotsApp) }),
		[onTile, title],
	);
	return null;
}
