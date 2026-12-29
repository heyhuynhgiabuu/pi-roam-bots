import type { FacetSelf } from "@earendil-works/pi-roam/v1";
import { type ToolCard, toolCard } from "@earendil-works/pi-roam/v1/web/transcript";
import { FORGET_TOOL_NAME, REMEMBER_TOOL_NAME } from "../contract.ts";
import { messages } from "../messages.ts";
import { looksLikeSecret } from "../secret-guard.ts";

const MAX_CARD_DESCRIPTION_CHARS = 80;

function truncateNote(raw: unknown): string | undefined {
	if (typeof raw !== "string") return undefined;
	const clean = raw.replace(/\s+/g, " ").trim();
	if (clean.length === 0) return undefined;
	return clean.length > MAX_CARD_DESCRIPTION_CHARS ? `${clean.slice(0, MAX_CARD_DESCRIPTION_CHARS - 1)}…` : clean;
}

export const REMEMBER_CARD: ToolCard = {
	describe: () => ({ kind: "edit", verb: messages.message("toolRememberDone") }),
	running: () => ({ kind: "edit", verb: messages.message("toolRememberRunning") }),
	description: (call) => {
		if (call.status === "pending") return undefined;
		if (call.status === "error") return messages.message("toolRememberBlocked");
		if (call.args.kind !== "object") return undefined;
		const raw = call.args.value.text;
		if (typeof raw === "string" && looksLikeSecret(raw.replace(/\s+/g, " ").trim()) !== undefined) {
			return messages.message("toolRememberBlocked");
		}
		return truncateNote(raw);
	},
	input: () => null,
	summary: (count, place) => ({ message: messages.message("toolRememberSummary", count, place), count }),
};

export const FORGET_CARD: ToolCard = {
	describe: () => ({ kind: "edit", verb: messages.message("toolForgetDone") }),
	running: () => ({ kind: "edit", verb: messages.message("toolForgetRunning") }),
	description: (call) => {
		if (call.status === "pending") return undefined;
		if (call.status === "error") return messages.message("toolForgetBlocked");
		if (call.args.kind !== "object") return undefined;
		const raw = call.args.value.match;
		if (typeof raw === "string" && looksLikeSecret(raw.replace(/\s+/g, " ").trim()) !== undefined) {
			return messages.message("toolForgetBlocked");
		}
		return truncateNote(raw);
	},
	input: () => null,
	summary: (count, place) => ({ message: messages.message("toolForgetSummary", count, place), count }),
};

export function registerBotToolCards(self: FacetSelf): void {
	toolCard(self, REMEMBER_TOOL_NAME, REMEMBER_CARD);
	toolCard(self, FORGET_TOOL_NAME, FORGET_CARD);
}
