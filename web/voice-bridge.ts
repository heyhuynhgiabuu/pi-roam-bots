import type { SessionId } from "@earendil-works/pi-roam/v1";
import { useCallback, useSyncExternalStore } from "react";
import type { VoicePhase } from "../bot-status.ts";

export const WORK_VOICE_PHASE_EVENT = "work.voice:phase";

export type SessionVoiceSettingsProps = {
	readonly session: SessionId;
	readonly label?: string;
	readonly simpleStatus?: boolean;
};

/**
 * Optional component token matching `work.voice`'s `session-settings` component by name.
 * Using a structural token avoids any hard compile-time or runtime dependency on `work.voice`.
 */
export const SESSION_VOICE_SETTINGS_TOKEN = {
	name: "work.voice.session-settings",
} as {
	readonly name: string;
	readonly "~props"?: (props: SessionVoiceSettingsProps) => SessionVoiceSettingsProps;
};

type WorkVoiceGlobalState = {
	readonly getPhase?: (session: SessionId) => string | undefined;
};

declare global {
	// Optional bridge published by `work.voice` when installed alongside `work.bots`.
	var __piWorkVoiceState: WorkVoiceGlobalState | undefined;
}

export function subscribeWorkVoicePhase(onStoreChange: () => void): () => void {
	if (typeof window === "undefined") return () => {};
	window.addEventListener(WORK_VOICE_PHASE_EVENT, onStoreChange);
	return () => window.removeEventListener(WORK_VOICE_PHASE_EVENT, onStoreChange);
}

/** Reads the current voice phase primitive (`string | undefined`) so `useSyncExternalStore` stays snapshot-stable. */
export function readWorkVoicePhase(session: SessionId): string | undefined {
	const getter = globalThis.__piWorkVoiceState?.getPhase;
	if (typeof getter !== "function") return undefined;
	const raw = getter(session);
	return typeof raw === "string" ? raw : undefined;
}

export function mapVoicePhaseToMascotPhase(phase: string | undefined): VoicePhase {
	switch (phase) {
		case "listening":
		case "hearing":
		case "transcribing":
			return "listening";
		case "thinking":
		case "working":
			return "thinking";
		case "speaking":
			return "speaking";
		default:
			return "idle";
	}
}

export function useExternalVoicePhase(session: SessionId): string | undefined {
	const getSnapshot = useCallback(() => readWorkVoicePhase(session), [session]);
	return useSyncExternalStore(subscribeWorkVoicePhase, getSnapshot, () => undefined);
}
