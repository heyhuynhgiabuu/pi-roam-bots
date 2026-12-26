import { Button } from "@earendil-works/elanor-react";
import type { SelectionRow, SessionId, ThingId } from "@earendil-works/pi-roam/v1";
import { DockToRightIcon, useMessages } from "@earendil-works/pi-roam/v1/web";
import { TitleBarItem, TitleBarTitle } from "@earendil-works/pi-roam/v1/web/chrome";
import { SessionFrame } from "@earendil-works/pi-roam/v1/web/coding";
import { useCallback, useEffect, useRef, useState } from "react";
import { messages } from "../messages.ts";
import { BotMascot } from "./bot-mascot.tsx";
import { BotPanel } from "./bot-panel.tsx";
import type { BotItem } from "./bots-data.ts";
import styles from "./bots.module.css";
import { BotVoiceDock, VoiceSummaryCard } from "./voice-dock.tsx";
import type { CallSummary } from "./voice-engine.ts";
import { MicGlyph } from "./voice-icons.tsx";
import { VoicePickerModal } from "./voice-picker-modal.tsx";
import { useAudioInputs, useVoicePreferences, useVoiceStatus } from "./voice-prefs.ts";
import { VoiceTranscriptPanel } from "./voice-transcript-panel.tsx";

export function BotSessionView({
	session,
	bot,
	sessionName,
	automations,
	narrow,
	panelOpen,
	transcriptOpen,
	voiceOpen,
	onTogglePanel,
	onOpenTranscript,
	onCloseTranscript,
	onToggleVoice,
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
	readonly transcriptOpen: boolean;
	readonly voiceOpen: boolean;
	readonly onTogglePanel: () => void;
	readonly onOpenTranscript: () => void;
	readonly onCloseTranscript: () => void;
	readonly onToggleVoice: () => void;
	readonly onOpenSettings: () => void;
	readonly onPromote: () => void;
	readonly onDuplicate: (bot: BotItem) => Promise<void>;
	readonly onArchive: (bot: BotItem) => Promise<void>;
	readonly onDelete: (bot: BotItem) => Promise<void>;
}) {
	const { t } = useMessages(messages);
	const { prefs, updatePrefs } = useVoicePreferences(session);
	const voiceStatus = useVoiceStatus();
	const { devices: audioInputs, refresh: refreshAudioInputs } = useAudioInputs();
	const [pickerOpen, setPickerOpen] = useState(false);
	const [liveCallSummary, setLiveCallSummary] = useState<CallSummary | undefined>(undefined);
	const [lastCallSummary, setLastCallSummary] = useState<CallSummary | undefined>(undefined);

	const liveSummaryRef = useRef<CallSummary | undefined>(undefined);
	liveSummaryRef.current = liveCallSummary;
	const prevVoiceOpenRef = useRef(voiceOpen);

	// Sync call start & header-toggle call end so live transcript never freezes or drops summary.
	useEffect(() => {
		const prev = prevVoiceOpenRef.current;
		prevVoiceOpenRef.current = voiceOpen;
		if (!prev && voiceOpen) {
			const fresh: CallSummary = { startedAt: Date.now(), durationSec: 0, entries: [] };
			liveSummaryRef.current = fresh;
			setLiveCallSummary(fresh);
		} else if (prev && !voiceOpen) {
			const current = liveSummaryRef.current;
			if (current !== undefined && current.entries.length > 0) {
				const finalized: CallSummary = {
					...current,
					durationSec: Math.max(0, Math.floor((Date.now() - current.startedAt) / 1000)),
				};
				setLastCallSummary(finalized);
			}
			liveSummaryRef.current = undefined;
			setLiveCallSummary(undefined);
		}
	}, [voiceOpen]);

	const botName = bot?.name ?? sessionName;

	const handleLiveSummaryChange = useCallback((summary: CallSummary) => {
		liveSummaryRef.current = summary;
		setLiveCallSummary(summary);
	}, []);

	const handleVoiceEnd = useCallback(
		(summary: CallSummary) => {
			if (summary.entries.length > 0) {
				setLastCallSummary(summary);
			}
			liveSummaryRef.current = undefined;
			setLiveCallSummary(undefined);
			onToggleVoice();
		},
		[onToggleVoice],
	);

	const handleOpenLiveTranscript = useCallback(
		(summary: CallSummary) => {
			liveSummaryRef.current = summary;
			setLiveCallSummary(summary);
			onOpenTranscript();
		},
		[onOpenTranscript],
	);

	const activeSummary = voiceOpen ? liveCallSummary : lastCallSummary;

	return (
		<div className={styles.botViewRoot} data-bots-session-active="">
			{narrow ? (
				<>
					<TitleBarTitle
						icon={
							bot !== undefined ? (
								<BotMascot avatar={bot.avatar} label={bot.name} size={20} status={bot.status.kind} />
							) : undefined
						}
						title={botName}
					/>
					<TitleBarItem id="work.bots.voice">
						<button
							aria-label={t("voiceMode")}
							aria-pressed={voiceOpen}
							className={voiceOpen ? styles.iconBtnActive : styles.iconBtn}
							onClick={onToggleVoice}
							type="button"
						>
							<MicGlyph />
						</button>
					</TitleBarItem>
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
						<button
							aria-expanded={voiceOpen}
							aria-pressed={voiceOpen}
							className={voiceOpen ? styles.panelToggleActive : styles.panelToggle}
							onClick={onToggleVoice}
							type="button"
						>
							<MicGlyph />
							<span>{t("voiceMode")}</span>
						</button>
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
				<div
					className={styles.sessionFrameWrap}
					data-bots-voice-active={voiceOpen ? "1" : undefined}
				>
					<div className={styles.sessionFrameInner}>
						<SessionFrame key={session} session={session} />
					</div>
					{voiceOpen ? (
						<BotVoiceDock
							bot={bot}
							narrow={narrow}
							onAudioPermissionGranted={refreshAudioInputs}
							onEnd={handleVoiceEnd}
							onLiveSummaryChange={handleLiveSummaryChange}
							onOpenTranscript={handleOpenLiveTranscript}
							onOpenVoicePicker={() => setPickerOpen(true)}
							prefs={prefs}
							session={session}
							sessionName={sessionName}
							status={voiceStatus}
						/>
					) : (
						lastCallSummary !== undefined && (
							<VoiceSummaryCard
								onDismiss={() => setLastCallSummary(undefined)}
								onOpen={onOpenTranscript}
								summary={lastCallSummary}
							/>
						)
					)}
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

				{transcriptOpen && activeSummary !== undefined && (
					<VoiceTranscriptPanel
						botName={botName}
						callActive={voiceOpen && activeSummary === liveCallSummary}
						narrow={narrow}
						onClose={onCloseTranscript}
						summary={activeSummary}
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
