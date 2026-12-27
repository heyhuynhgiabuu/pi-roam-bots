import { Button } from "@earendil-works/elanor-react";
import type { SelectionRow, SessionId, ThingId } from "@earendil-works/pi-roam/v1";
import { DockToRightIcon, useMessages } from "@earendil-works/pi-roam/v1/web";
import { TitleBarItem, TitleBarTitle } from "@earendil-works/pi-roam/v1/web/chrome";
import { SessionFrame } from "@earendil-works/pi-roam/v1/web/coding";
import { useState, useSyncExternalStore } from "react";
import { messages } from "../messages.ts";
import { type VoicePhase, voicePhaseToMascotProps } from "../voice-helpers.ts";
import { BotMascot, useMediaFlag } from "./bot-mascot.tsx";
import { BotPanel } from "./bot-panel.tsx";
import type { BotItem } from "./bots-data.ts";
import styles from "./bots.module.css";
import { type ComposerVoicePhase, voiceEngineRegistry } from "./voice-engine.ts";
import { VoicePickerModal } from "./voice-picker-modal.tsx";
import { useAudioInputs, useVoicePreferences, useVoiceStatus } from "./voice-prefs.ts";

function toMascotVoicePhase(phase: ComposerVoicePhase): VoicePhase {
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

export function BotSessionView({
	session,
	bot,
	sessionName,
	automations,
	narrow,
	panelOpen,
	onTogglePanel,
	onOpenSettings,
	onPromote,
	onDuplicate,
	onArchive,
	onDelete,
}: {
	readonly session: SessionId;
	readonly bot: BotItem | undefined;
	readonly sessionName: string;
	readonly automations: readonly SelectionRow<ThingId>[];
	readonly narrow: boolean;
	readonly panelOpen: boolean;
	readonly onTogglePanel: () => void;
	readonly onOpenSettings: () => void;
	readonly onPromote: () => void;
	readonly onDuplicate: (bot: BotItem) => Promise<void>;
	readonly onArchive: (bot: BotItem) => Promise<void>;
	readonly onDelete: (bot: BotItem) => Promise<void>;
}) {
	const { t } = useMessages(messages);
	const { prefs, updatePrefs } = useVoicePreferences(session);
	const voiceStatus = useVoiceStatus();
	const { devices: audioInputs } = useAudioInputs();
	const [pickerOpen, setPickerOpen] = useState(false);

	const activeVoicePhase = useSyncExternalStore(
		voiceEngineRegistry.subscribe,
		() => voiceEngineRegistry.findRunningForSession(session)?.phase,
	);
	const reducedMotion = useMediaFlag("(prefers-reduced-motion: reduce)");
	const coarsePointer = useMediaFlag("(pointer: coarse)");
	const mascotVoiceMotion =
		bot !== undefined && activeVoicePhase !== undefined
			? voicePhaseToMascotProps(toMascotVoicePhase(activeVoicePhase), bot.avatar, {
					reducedMotion,
					coarsePointer,
				})
			: undefined;

	const botName = bot?.name ?? sessionName;

	return (
		<div className={styles.botViewRoot} data-bots-session-active="">
			{narrow ? (
				<>
					<TitleBarTitle
						icon={
							bot !== undefined ? (
								<BotMascot
									avatar={bot.avatar}
									label={bot.name}
									motionOverride={mascotVoiceMotion}
									size={20}
									status={bot.status.kind}
								/>
							) : undefined
						}
						title={botName}
					/>
					{bot !== undefined ? (
						<TitleBarItem id="work.bots.panel">
							<button
								aria-expanded={panelOpen}
								aria-label={t("botPanel")}
								className={panelOpen ? styles.iconBtnActive : styles.iconBtn}
								onClick={onTogglePanel}
								type="button"
							>
								<DockToRightIcon />
							</button>
						</TitleBarItem>
					) : (
						<TitleBarItem id="work.bots.promote">
							<Button density="compact" hierarchy="tertiary" onClick={onPromote}>
								{t("promoteToBot")}
							</Button>
						</TitleBarItem>
					)}
				</>
			) : (
				<header className={styles.botHeader} data-bots-session-header="">
					<button
						className={styles.botHeaderIdentity}
						onClick={bot !== undefined ? onTogglePanel : onOpenSettings}
						type="button"
					>
						{bot !== undefined && (
							<BotMascot
								activeHeader
								avatar={bot.avatar}
								label={bot.name}
								motionOverride={mascotVoiceMotion}
								size={32}
								status={bot.status.kind}
							/>
						)}
						<span className={styles.botHeaderInfo}>
							<span className={styles.botHeaderName}>{botName}</span>
							<span className={styles.botHeaderRole}>
								{bot ? bot.role || bot.status.subtitle : t("otherChats")}
							</span>
						</span>
					</button>
					<div className={styles.botHeaderActions}>
						{bot !== undefined ? (
							<button
								aria-expanded={panelOpen}
								aria-pressed={panelOpen}
								className={panelOpen ? styles.panelToggleActive : styles.panelToggle}
								onClick={onTogglePanel}
								type="button"
							>
								<DockToRightIcon />
								<span>{t("botPanel")}</span>
							</button>
						) : (
							<Button density="compact" hierarchy="tertiary" onClick={onPromote}>
								{t("promoteToBot")}
							</Button>
						)}
					</div>
				</header>
			)}

			<div className={styles.botViewBody}>
				<div className={styles.sessionFrameWrap}>
					<div className={styles.sessionFrameInner}>
						<SessionFrame key={session} session={session} />
					</div>
				</div>

				{bot !== undefined && panelOpen && (
					<BotPanel
						audioInputs={audioInputs}
						automations={automations}
						bot={bot}
						key={bot.profileId}
						narrow={narrow}
						onArchive={onArchive}
						onClose={onTogglePanel}
						onDelete={onDelete}
						onDuplicate={onDuplicate}
						onOpenSettings={onOpenSettings}
						onOpenVoicePicker={() => setPickerOpen(true)}
						onUpdateVoicePrefs={updatePrefs}
						voicePrefs={prefs}
						voiceStatus={voiceStatus}
					/>
				)}
			</div>

			{pickerOpen && (
				<VoicePickerModal
					botName={botName}
					currentVoice={prefs.voiceId}
					lang={prefs.lang}
					onClose={() => setPickerOpen(false)}
					onSelect={(voiceId) => updatePrefs({ voiceId })}
					status={voiceStatus}
					volume={prefs.volume}
				/>
			)}
		</div>
	);
}
