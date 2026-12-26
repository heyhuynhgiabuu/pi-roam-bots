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
	readonly handsFree: boolean;
	readonly autoRead: boolean;
	readonly volume: number; // clamped 0..1
	readonly micDeviceId: string; // "" = system default
	readonly voiceId: string; // "" = server default
};

export type AudioInputDevice = {
	readonly deviceId: string;
	readonly label: string;
};

const LANG_KEY = "work.bots.voice.lang";
const HANDS_FREE_KEY = "work.bots.voice.handsFree";
const AUTO_READ_KEY = "work.bots.voice.autoRead";
const VOLUME_KEY = "work.bots.voice.volume";
const MIC_DEVICE_KEY = "work.bots.voice.micDeviceId";
const PREFS_EVENT = "work.bots.voice.prefs";

function voiceChoiceKey(session: SessionId): string {
	return `work.bots.voice.choice.${session}`;
}

export function clampVolume(value: number): number {
	if (!Number.isFinite(value)) return 1;
	return Math.max(0, Math.min(1, value));
}

function readPrefs(session: SessionId): VoicePreferences {
	try {
		const rawLang = localStorage.getItem(LANG_KEY);
		const lang: VoiceLang = rawLang === "en-US" ? "en-US" : "vi-VN";
		const handsFree = localStorage.getItem(HANDS_FREE_KEY) !== "0";
		const autoRead = localStorage.getItem(AUTO_READ_KEY) !== "0";
		const rawVol = localStorage.getItem(VOLUME_KEY);
		const volume = rawVol === null ? 1 : clampVolume(Number(rawVol));
		const micDeviceId = localStorage.getItem(MIC_DEVICE_KEY) ?? "";
		const voiceId = localStorage.getItem(voiceChoiceKey(session)) ?? "";
		return { lang, handsFree, autoRead, volume, micDeviceId, voiceId };
	} catch {
		return { lang: "vi-VN", handsFree: true, autoRead: true, volume: 1, micDeviceId: "", voiceId: "" };
	}
}

function broadcastPrefs(): void {
	if (typeof window !== "undefined") {
		window.dispatchEvent(new CustomEvent(PREFS_EVENT));
	}
}

export function useVoicePreferences(session: SessionId) {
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
				if (patch.handsFree !== undefined) localStorage.setItem(HANDS_FREE_KEY, patch.handsFree ? "1" : "0");
				if (patch.autoRead !== undefined) localStorage.setItem(AUTO_READ_KEY, patch.autoRead ? "1" : "0");
				if (patch.volume !== undefined) localStorage.setItem(VOLUME_KEY, String(clampVolume(patch.volume)));
				if (patch.micDeviceId !== undefined) localStorage.setItem(MIC_DEVICE_KEY, patch.micDeviceId);
				if (patch.voiceId !== undefined) localStorage.setItem(voiceChoiceKey(session), patch.voiceId);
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
