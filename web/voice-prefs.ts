import { PAGE_SIGN_IN_STORAGE, type SessionId, SIGN_IN_STORAGE } from "@earendil-works/pi-roam/v1";
import { useCallback, useEffect, useState } from "react";
import { VOICE_STATUS_PATH } from "../contract.ts";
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
	readonly voiceId: string; // per-session override -> global default -> "" (server default)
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

function voiceChoiceKey(session: SessionId): string {
	return `work.bots.voice.choice.${session}`;
}

export function clampVolume(value: number): number {
	if (!Number.isFinite(value)) return 1;
	return Math.max(0, Math.min(1, value));
}

function readPrefs(session?: SessionId): VoicePreferences {
	try {
		const rawLang = localStorage.getItem(LANG_KEY);
		const lang: VoiceLang = rawLang === "en-US" ? "en-US" : rawLang === "vi-VN" ? "vi-VN" : "auto";
		const rawVol = localStorage.getItem(VOLUME_KEY);
		const volume = rawVol === null ? 1 : clampVolume(Number(rawVol));
		const micDeviceId = localStorage.getItem(MIC_DEVICE_KEY) ?? "";
		const globalVoice = localStorage.getItem(DEFAULT_VOICE_KEY) ?? "";
		const sessionVoice = session !== undefined ? (localStorage.getItem(voiceChoiceKey(session)) ?? "") : "";
		return {
			lang,
			volume,
			micDeviceId,
			voiceId: sessionVoice || globalVoice,
		};
	} catch {
		return {
			lang: "auto",
			volume: 1,
			micDeviceId: "",
			voiceId: "",
		};
	}
}

function broadcastPrefs(): void {
	if (typeof window !== "undefined") {
		window.dispatchEvent(new CustomEvent(PREFS_EVENT));
	}
}

export function useVoicePreferences(session?: SessionId) {
	const [prefs, setPrefs] = useState<VoicePreferences>(() => readPrefs(session));

	useEffect(() => {
		setPrefs(readPrefs(session));
		const onSync = () => setPrefs(readPrefs(session));
		window.addEventListener(PREFS_EVENT, onSync);
		window.addEventListener("storage", onSync);
		return () => {
			window.removeEventListener(PREFS_EVENT, onSync);
			window.removeEventListener("storage", onSync);
		};
	}, [session]);

	const updatePrefs = useCallback(
		(patch: Partial<VoicePreferences>) => {
			try {
				if (patch.lang !== undefined) localStorage.setItem(LANG_KEY, patch.lang);
				if (patch.volume !== undefined) localStorage.setItem(VOLUME_KEY, String(clampVolume(patch.volume)));
				if (patch.micDeviceId !== undefined) localStorage.setItem(MIC_DEVICE_KEY, patch.micDeviceId);
				if (patch.voiceId !== undefined) {
					if (session !== undefined) localStorage.setItem(voiceChoiceKey(session), patch.voiceId);
					else localStorage.setItem(DEFAULT_VOICE_KEY, patch.voiceId);
				}
			} catch {
				// Ignore private-mode storage errors.
			}
			setPrefs(readPrefs(session));
			broadcastPrefs();
		},
		[session],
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
