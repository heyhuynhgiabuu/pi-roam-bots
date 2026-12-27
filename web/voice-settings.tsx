import { Button, Text } from "@earendil-works/elanor-react";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { messages } from "../messages.ts";
import { deriveSttEngineLabel } from "../voice-helpers.ts";
import styles from "./bots.module.css";
import { VoicePickerModal } from "./voice-picker-modal.tsx";
import { useAudioInputs, useVoicePreferences, useVoiceStatus } from "./voice-prefs.ts";

/**
 * Global "Settings -> Voice" preference section so Coding sessions and Bots share
 * default voice, language, microphone, and volume settings.
 */
export function VoiceSettingsSection() {
	const { t } = useMessages(messages);
	const { prefs, updatePrefs } = useVoicePreferences(undefined);
	const status = useVoiceStatus();
	const { devices } = useAudioInputs();
	const [pickerOpen, setPickerOpen] = useState(false);

	return (
		<div className={styles.voiceSettingsPane} data-bots-global-voice-settings="">
			<div className={styles.voiceSettingRow}>
				<div className={styles.voiceSettingInfo}>
					<span className={styles.fieldLabel}>{t("voiceSelectLabel")}</span>
					<Text className={styles.panelHint}>{prefs.voiceId || status?.tts.defaultVoice || "Browser"}</Text>
				</div>
				<Button density="compact" hierarchy="secondary" onClick={() => setPickerOpen(true)}>
					{t("voiceChange")}
				</Button>
			</div>

			<label className={styles.field}>
				<span className={styles.fieldLabel}>{t("voiceMicDevice")}</span>
				<select
					className={styles.select}
					onChange={(e) => updatePrefs({ micDeviceId: e.target.value })}
					value={prefs.micDeviceId}
				>
					<option value="">{t("voiceSystemDefault")}</option>
					{devices.map((dev) => (
						<option key={dev.deviceId} value={dev.deviceId}>
							{dev.label}
						</option>
					))}
				</select>
			</label>

			<label className={styles.field}>
				<div className={styles.memoryHead}>
					<span className={styles.fieldLabel}>{t("voiceVolume")}</span>
					<span className={styles.memoryMeter}>{`${Math.round(prefs.volume * 100)}%`}</span>
				</div>
				<input
					className={styles.volumeSlider}
					max={100}
					min={0}
					onChange={(e) => updatePrefs({ volume: Number(e.target.value) / 100 })}
					step={5}
					type="range"
					value={Math.round(prefs.volume * 100)}
				/>
			</label>

			<div className={styles.voiceLangRow}>
				{(["vi-VN", "en-US"] as const).map((code) => (
					<button
						aria-pressed={prefs.lang === code}
						className={prefs.lang === code ? styles.pickerChipActive : styles.pickerChip}
						key={code}
						onClick={() => updatePrefs({ lang: code })}
						type="button"
					>
						{code === "vi-VN" ? "Tiếng Việt" : "English"}
					</button>
				))}
			</div>

			<Text className={styles.panelHint}>
				{status === undefined
					? t("voicePrivacyNote")
					: `TTS: ${status.tts.available ? (status.tts.provider === "vieneu" ? "VieNeu-TTS" : "Local TTS") : "Browser"} · Mic: ${deriveSttEngineLabel(status.stt.model, status.stt.available)}`}
			</Text>

			{pickerOpen && (
				<VoicePickerModal
					botName="Pi"
					currentVoice={prefs.voiceId}
					lang={prefs.lang}
					onClose={() => setPickerOpen(false)}
					onSelect={(voiceId) => updatePrefs({ voiceId })}
					status={status}
					volume={prefs.volume}
				/>
			)}
		</div>
	);
}
