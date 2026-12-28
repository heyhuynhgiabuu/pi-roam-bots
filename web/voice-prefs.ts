import { PAGE_SIGN_IN_STORAGE, type SessionId, SIGN_IN_STORAGE } from "@earendil-works/pi-roam/v1";
import { useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BotVoice, VOICE_STATUS_PATH } from "../contract.ts";
import type { VoiceLang } from "../voice-helpers.ts";

export function signedInHeaders(): Record<string, string> {
	try {
		const token = localStorage.getItem(SIGN_IN_STORAGE) || sessionStorage.getItem(PAGE_SIGN_IN_STORAGE) || "";
		return token === "" ? {} : { Authorization: `Bearer ${token}` };
	} catch {
		return {};
	}
}

export type VoiceChoice = {
	readonly id: string;
	readonly name: string;
	readonly description?: string;
};

export type VoiceStatus = {
	readonly tts: {
		readonly available: boolean;
		readonly provider: "vieneu" | "openai" | null;
		readonly defaultVoice: string;
		readonly voices: readonly VoiceChoice[];
	};
	readonly stt: {
		readonly available: boolean;
		readonly model: string;
	};
};

export type VoicePreferences = {
	readonly lang: VoiceLang;
	readonly volume: number; // clamped 0..1
	readonly micDeviceId: string; // "" = system default
	readonly voiceId: string; // per-bot synced voice (or local override for non-editors) -> global default -> ""
};

export type AudioInputDevice = {
	readonly deviceId: string;
	readonly label: string;
};

const LANG_KEY = "work.bots.voice.lang";
const VOLUME_KEY = "work.bots.voice.volume";
const MIC_DEVICE_KEY = "work.bots.voice.micDeviceId";
const DEFAULT_VOICE_KEY = "work.bots.voice.defaultVoice";
const PREFS_EVENT = "work.bots.voice.prefs";
const VOICE_READ = ["voiceId", "canEdit"] as const;

function voiceChoiceKey(session: SessionId): string {
	return `work.bots.voice.choice.${session}`;
}

export function clampVolume(value: number): number {
	if (!Number.isFinite(value)) return 1;
	return Math.max(0, Math.min(1, value));
}

type LocalVoiceState = {
	readonly lang: VoiceLang;
	readonly volume: number;
	readonly micDeviceId: string;
	readonly globalVoice: string;
	readonly sessionVoice: string | null; // null = never locally overridden on this device
};

function readLocalState(session?: SessionId): LocalVoiceState {
	try {
		const rawLang = localStorage.getItem(LANG_KEY);
		const lang: VoiceLang = rawLang === "en-US" ? "en-US" : rawLang === "vi-VN" ? "vi-VN" : "auto";
		const rawVol = localStorage.getItem(VOLUME_KEY);
		const volume = rawVol === null ? 1 : clampVolume(Number(rawVol));
		const micDeviceId = localStorage.getItem(MIC_DEVICE_KEY) ?? "";
		const globalVoice = localStorage.getItem(DEFAULT_VOICE_KEY) ?? "";
		const sessionVoice = session !== undefined ? localStorage.getItem(voiceChoiceKey(session)) : null;
		return { lang, volume, micDeviceId, globalVoice, sessionVoice };
	} catch {
		return { lang: "auto", volume: 1, micDeviceId: "", globalVoice: "", sessionVoice: null };
	}
}

function broadcastPrefs(): void {
	if (typeof window !== "undefined") {
		window.dispatchEvent(new CustomEvent(PREFS_EVENT));
	}
}

export function useVoicePreferences(session?: SessionId) {
	const [localState, setLocalState] = useState<LocalVoiceState>(() => readLocalState(session));
	// Pending server write chosen by an editor (including before BotVoice finishes loading or clearing to "").
	const [pendingVoice, setPendingVoice] = useState<string | undefined>(undefined);
	const voiceParams = useMemo(() => (session === undefined ? undefined : { session }), [session]);
	const syncedVoiceHold = useHeld(BotVoice, voiceParams, VOICE_READ);
	const action = useAction();

	const syncedReady = syncedVoiceHold.kind === "ready";
	const syncedVoiceId = syncedReady ? syncedVoiceHold.held.data.voiceId : undefined;
	const canEditSynced = syncedReady ? syncedVoiceHold.held.data.canEdit : false;
	const syncedPlain = syncedReady ? syncedVoiceHold.held.plain : undefined;
	const flushingRef = useRef<string | undefined>(undefined);

	useEffect(() => {
		setLocalState(readLocalState(session));
		setPendingVoice(undefined);
		flushingRef.current = undefined;
		const onSync = () => setLocalState(readLocalState(session));
		window.addEventListener(PREFS_EVENT, onSync);
		window.addEventListener("storage", onSync);
		return () => {
			window.removeEventListener(PREFS_EVENT, onSync);
			window.removeEventListener("storage", onSync);
		};
	}, [session]);

	// Flush any voice selection made before BotVoice finished loading once editable hold is ready.
	useEffect(() => {
		if (session === undefined) return;
		if (syncedReady && !canEditSynced) {
			if (pendingVoice !== undefined) setPendingVoice(undefined);
			flushingRef.current = undefined;
			return;
		}
		if (pendingVoice === undefined || !canEditSynced || syncedPlain === undefined) return;
		if (syncedVoiceId === pendingVoice) {
			setPendingVoice(undefined);
			flushingRef.current = undefined;
			return;
		}
		if (flushingRef.current === pendingVoice) return;
		const toWrite = pendingVoice;
		flushingRef.current = toWrite;
		void action.overlap((ctx) => syncedPlain.set({ voiceId: toWrite }, ctx)).then((res) => {
			if (res.kind !== "done" && flushingRef.current === toWrite) {
				setPendingVoice(undefined);
				flushingRef.current = undefined;
			}
		});
	}, [session, pendingVoice, syncedReady, canEditSynced, syncedPlain, syncedVoiceId, action.overlap]);

	const prefs = useMemo<VoicePreferences>(() => {
		let voiceId: string;
		if (session === undefined) {
			voiceId = localState.globalVoice;
		} else if (pendingVoice !== undefined) {
			voiceId = pendingVoice;
		} else if (syncedReady && !canEditSynced) {
			// Non-editors can still override voice locally without snapping back to syncedVoiceId.
			voiceId = localState.sessionVoice ?? (syncedVoiceId || localState.globalVoice);
		} else if (syncedReady) {
			// Editors follow cross-device synced BotVoice (falling back to global default when unset).
			voiceId = syncedVoiceId || localState.globalVoice;
		} else {
			voiceId = localState.sessionVoice ?? localState.globalVoice;
		}
		return {
			lang: localState.lang,
			volume: localState.volume,
			micDeviceId: localState.micDeviceId,
			voiceId,
		};
	}, [session, localState, pendingVoice, syncedReady, canEditSynced, syncedVoiceId]);

	const updatePrefs = useCallback(
		(patch: Partial<VoicePreferences>) => {
			const cleanVoiceId = patch.voiceId?.trim();
			try {
				if (patch.lang !== undefined) localStorage.setItem(LANG_KEY, patch.lang);
				if (patch.volume !== undefined) localStorage.setItem(VOLUME_KEY, String(clampVolume(patch.volume)));
				if (patch.micDeviceId !== undefined) localStorage.setItem(MIC_DEVICE_KEY, patch.micDeviceId);
				if (cleanVoiceId !== undefined) {
					if (session !== undefined) localStorage.setItem(voiceChoiceKey(session), cleanVoiceId);
					else localStorage.setItem(DEFAULT_VOICE_KEY, cleanVoiceId);
				}
			} catch {
				// Ignore private-mode storage errors.
			}
			setLocalState(readLocalState(session));
			broadcastPrefs();

			if (session !== undefined && cleanVoiceId !== undefined) {
				if (syncedReady && !canEditSynced) {
					// Read-only viewer/participant: local override only, never issue forbidden server write.
					setPendingVoice(undefined);
					flushingRef.current = undefined;
					return;
				}
				flushingRef.current = undefined;
				setPendingVoice(cleanVoiceId);
			}
		},
		[session, syncedReady, canEditSynced],
	);

	return { prefs, updatePrefs };
}

export function useVoiceStatus(): VoiceStatus | undefined {
	const [status, setStatus] = useState<VoiceStatus | undefined>(undefined);

	useEffect(() => {
		const controller = new AbortController();
		void fetch(VOICE_STATUS_PATH, { headers: signedInHeaders(), signal: controller.signal })
			.then(async (res) => {
				if (!res.ok) return;
				const data = (await res.json()) as VoiceStatus;
				if (!controller.signal.aborted) setStatus(data);
			})
			.catch(() => {});
		return () => controller.abort();
	}, []);

	return status;
}

export function useAudioInputs(): {
	readonly devices: readonly AudioInputDevice[];
	readonly refresh: () => void;
} {
	const [devices, setDevices] = useState<readonly AudioInputDevice[]>([]);

	const refresh = useCallback(() => {
		if (typeof navigator === "undefined" || typeof navigator.mediaDevices?.enumerateDevices !== "function") {
			return;
		}
		void navigator.mediaDevices
			.enumerateDevices()
			.then((list) => {
				const inputs: AudioInputDevice[] = [];
				let idx = 1;
				for (const item of list) {
					if (item.kind !== "audioinput" || item.deviceId === "" || item.deviceId === "default") continue;
					inputs.push({
						deviceId: item.deviceId,
						label: item.label.trim() || `Microphone ${idx++}`,
					});
				}
				setDevices(inputs);
			})
			.catch(() => {});
	}, []);

	useEffect(() => {
		refresh();
		const media = typeof navigator !== "undefined" ? navigator.mediaDevices : undefined;
		if (media === undefined || typeof media.addEventListener !== "function") return;
		media.addEventListener("devicechange", refresh);
		return () => media.removeEventListener("devicechange", refresh);
	}, [refresh]);

	return { devices, refresh };
}
