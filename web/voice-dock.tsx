import { Button, Text } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { CloseIcon, ErrorLine, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useState } from "react";
import { DEFAULT_BOT_COLOR, DEFAULT_BOT_EXPRESSION, DEFAULT_BOT_SHAPE } from "../bot-status.ts";
import { messages } from "../messages.ts";
import { formatCallDuration, summarizeTranscript, voicePhaseToMascotProps } from "../voice-helpers.ts";
import { BotMascot, useMediaFlag } from "./bot-mascot.tsx";
import type { BotItem } from "./bots-data.ts";
import styles from "./bots.module.css";
import { type CallSummary, useVoiceCallEngine } from "./voice-engine.ts";
import {
	ChevronDownGlyph,
	ChevronUpGlyph,
	MicGlyph,
	MicOffGlyph,
	StopSquareGlyph,
	TranscriptGlyph,
	VolumeGlyph,
	VolumeOffGlyph,
} from "./voice-icons.tsx";
import type { VoicePreferences, VoiceStatus } from "./voice-prefs.ts";

type DockMode = "docked" | "collapsed" | "expanded";

/** Isolated 1s leaf timer so ticking the call clock causes 0 re-renders in parent views. */
export function CallTimer({
	startedAt,
	active,
	fallbackDurationSec = 0,
}: {
	readonly startedAt: number;
	readonly active: boolean;
	readonly fallbackDurationSec?: number;
}) {
	const [secs, setSecs] = useState(() =>
		active ? Math.max(0, Math.floor((Date.now() - startedAt) / 1000)) : fallbackDurationSec,
	);

	useEffect(() => {
		if (!active) {
			setSecs(fallbackDurationSec);
			return;
		}
		const tick = () => setSecs(Math.max(0, Math.floor((Date.now() - startedAt) / 1000)));
		tick();
		const id = setInterval(tick, 1000);
		return () => clearInterval(id);
	}, [active, fallbackDurationSec, startedAt]);

	return <span className={styles.voiceDockTimer}>{formatCallDuration(secs)}</span>;
}

export function BotVoiceDock({
	session,
	bot,
	sessionName,
	narrow,
	prefs,
	status,
	onAudioPermissionGranted,
	onLiveSummaryChange,
	onOpenVoicePicker,
	onOpenTranscript,
	onEnd,
}: {
	readonly session: SessionId;
	readonly bot: BotItem | undefined;
	readonly sessionName: string;
	readonly narrow: boolean;
	readonly prefs: VoicePreferences;
	readonly status: VoiceStatus | undefined;
	readonly onAudioPermissionGranted?: () => void;
	readonly onLiveSummaryChange?: (summary: CallSummary) => void;
	readonly onOpenVoicePicker: () => void;
	readonly onOpenTranscript: (summary: CallSummary) => void;
	readonly onEnd: (summary: CallSummary) => void;
}) {
	const { t } = useMessages(messages);
	const [mode, setMode] = useState<DockMode>("docked");
	const reducedMotion = useMediaFlag("(prefers-reduced-motion: reduce)");
	const coarsePointer = useMediaFlag("(pointer: coarse)");

	const engine = useVoiceCallEngine({
		session,
		botWorking: bot?.status.kind === "working",
		prefs,
		status,
		onAudioPermissionGranted,
		onLiveSummaryChange,
	});

	const botName = bot?.name ?? sessionName;
	const avatar = bot?.avatar ?? {
		shape: DEFAULT_BOT_SHAPE,
		color: DEFAULT_BOT_COLOR,
		expression: DEFAULT_BOT_EXPRESSION,
	};
	const mascotMotion = voicePhaseToMascotProps(engine.effectivePhase, avatar, { reducedMotion, coarsePointer });
	const activeAudio = engine.effectivePhase === "listening" || engine.effectivePhase === "speaking";

	const phaseLabel = engine.transcribing
		? t("voiceTranscribing")
		: engine.effectivePhase === "listening"
			? t("voiceListening")
			: engine.effectivePhase === "thinking"
				? t("voiceThinking")
				: engine.effectivePhase === "speaking"
					? t("voiceSpeaking")
					: engine.micMuted
						? t("voiceMutedHint")
						: t("tapToSpeak");

	const heroLabel =
		engine.phase === "listening"
			? t("stopListening")
			: engine.phase === "speaking" || engine.botWorking
				? t("tapToInterrupt")
				: t("startSpeaking");

	const displayCaption =
		engine.caption ||
		(engine.micMuted
			? t("voiceMutedHint")
			: engine.effectivePhase === "listening"
				? t("voiceListeningPrompt")
				: phaseLabel);

	const activeVoiceName = prefs.voiceId || status?.tts.defaultVoice || "";

	const handleEnd = () => {
		onEnd(engine.endCall());
	};

	// Mobile full-screen expanded live call stage (opt-in via Expand button)
	if (narrow && mode === "expanded") {
		return (
			<div className={styles.voiceExpandedOverlay} data-bots-voice-dock="" data-mode="expanded">
				<div aria-label={`${botName} ${t("voiceMode")}`} className={styles.voiceExpandedStage} role="region">
					<header className={styles.voiceDockBar}>
						<div className={styles.voiceDockIdentity}>
							<span className={styles.eqBars} data-active={activeAudio ? "1" : "0"}>
								<i />
								<i />
								<i />
							</span>
							<span className={styles.voiceDockName}>{botName}</span>
							<CallTimer active startedAt={engine.startedAt} />
						</div>
						<div className={styles.voiceDockControls}>
							<button
								aria-label={t("voiceCollapse")}
								className={styles.voiceCtrlBtn}
								onClick={() => setMode("docked")}
								type="button"
							>
								<ChevronDownGlyph />
							</button>
							<button
								aria-label={t("endCall")}
								className={styles.voiceEndPill}
								onClick={handleEnd}
								type="button"
							>
								<CloseIcon />
								<span>End</span>
							</button>
						</div>
					</header>

					<div className={styles.voiceExpandedCenter}>
						<div
							className={styles.voiceOrbWrap}
							data-level="0"
							data-phase={engine.effectivePhase}
							ref={engine.registerLevelTarget}
						>
							<div aria-hidden="true" className={styles.voiceOrbAura} />
							<BotMascot
								avatar={avatar}
								label={botName}
								motionOverride={mascotMotion}
								paper="var(--semantic-color-background-canvas)"
								size={112}
							/>
						</div>
						<p aria-live="polite" className={styles.voiceExpandedCaption} data-bots-voice-caption="">
							{displayCaption}
						</p>
						{!engine.canDictate && <Text className={styles.voiceDockNotice}>{t("voiceUnsupported")}</Text>}
						{engine.notice !== undefined && <Text className={styles.voiceDockNotice}>{engine.notice}</Text>}
						{engine.error !== undefined && <ErrorLine text={engine.error} />}
					</div>

					<div className={styles.voiceExpandedThumbDock}>
						<button
							aria-label={engine.speakerMuted ? t("voiceUnmuteSpeaker") : t("voiceMuteSpeaker")}
							aria-pressed={engine.speakerMuted}
							className={engine.speakerMuted ? styles.voiceThumbBtnActive : styles.voiceThumbBtn}
							onClick={engine.toggleSpeakerMute}
							type="button"
						>
							{engine.speakerMuted ? <VolumeOffGlyph /> : <VolumeGlyph />}
						</button>

						<button
							aria-label={heroLabel}
							className={
								engine.phase === "listening"
									? styles.voiceHeroBtnListening
									: engine.phase === "speaking" || engine.botWorking
										? styles.voiceHeroBtnInterrupt
										: styles.voiceHeroBtn
							}
							disabled={!engine.canDictate && engine.phase !== "listening" && engine.phase !== "speaking" && !engine.botWorking}
							onClick={engine.handlePrimaryAction}
							type="button"
						>
							{engine.phase !== "listening" && (engine.phase === "speaking" || engine.botWorking) ? (
								<StopSquareGlyph />
							) : (
								<MicGlyph />
							)}
						</button>

						<button
							aria-label={t("endCall")}
							className={styles.voiceThumbEndBtn}
							onClick={handleEnd}
							type="button"
						>
							<CloseIcon />
						</button>
					</div>
				</div>
			</div>
		);
	}

	return (
		<section
			aria-label={`${botName} ${t("voiceMode")}`}
			className={mode === "collapsed" ? styles.voiceDockCollapsed : styles.voiceDock}
			data-bots-voice-dock=""
			data-level="0"
			data-mode={mode}
			data-phase={engine.effectivePhase}
			ref={engine.registerLevelTarget}
		>
			<div aria-hidden="true" className={styles.voiceDockGlow} />

			<header className={styles.voiceDockBar}>
				<div className={styles.voiceDockIdentity}>
					<span className={styles.eqBars} data-active={activeAudio ? "1" : "0"}>
						<i />
						<i />
						<i />
					</span>
					<BotMascot
						avatar={avatar}
						label={botName}
						motionOverride={mascotMotion}
						paper="var(--semantic-color-background-surface)"
						size={22}
					/>
					<span className={styles.voiceDockName}>{botName}</span>
					<CallTimer active startedAt={engine.startedAt} />
				</div>

				<div className={styles.voiceDockControls}>
					<button
						aria-label={engine.micMuted ? t("voiceUnmuteMic") : t("voiceMuteMic")}
						aria-pressed={engine.micMuted}
						className={engine.micMuted ? styles.voiceCtrlBtnMuted : styles.voiceCtrlBtn}
						onClick={engine.toggleMicMute}
						type="button"
					>
						{engine.micMuted ? <MicOffGlyph /> : <MicGlyph />}
					</button>

					<button
						aria-label={engine.speakerMuted ? t("voiceUnmuteSpeaker") : t("voiceMuteSpeaker")}
						aria-pressed={engine.speakerMuted}
						className={engine.speakerMuted ? styles.voiceCtrlBtnMuted : styles.voiceCtrlBtn}
						onClick={engine.toggleSpeakerMute}
						type="button"
					>
						{engine.speakerMuted ? <VolumeOffGlyph /> : <VolumeGlyph />}
					</button>

					{status?.tts.available === true && activeVoiceName.length > 0 && !narrow && (
						<button
							className={styles.voiceChipBtn}
							onClick={onOpenVoicePicker}
							type="button"
						>
							{activeVoiceName}
						</button>
					)}

					<button
						aria-label={t("voiceTranscriptTitle")}
						className={styles.voiceCtrlBtn}
						onClick={() => onOpenTranscript(engine.getSnapshot())}
						type="button"
					>
						<TranscriptGlyph />
					</button>

					{narrow && mode === "docked" && (
						<button
							aria-label={t("voiceExpand")}
							className={styles.voiceCtrlBtn}
							onClick={() => setMode("expanded")}
							type="button"
						>
							<ChevronUpGlyph />
						</button>
					)}

					<button
						aria-label={mode === "collapsed" ? t("voiceExpand") : t("voiceCollapse")}
						className={styles.voiceCtrlBtn}
						onClick={() => setMode((m) => (m === "collapsed" ? "docked" : "collapsed"))}
						type="button"
					>
						{mode === "collapsed" ? <ChevronUpGlyph /> : <ChevronDownGlyph />}
					</button>

					<button
						aria-label={t("endCall")}
						className={styles.voiceEndPill}
						onClick={handleEnd}
						type="button"
					>
						<CloseIcon />
						<span>End</span>
					</button>
				</div>
			</header>

			{mode !== "collapsed" && (
				<div className={styles.voiceDockBody}>
					<p aria-live="polite" className={styles.voiceDockCaption} data-bots-voice-caption="">
						{displayCaption}
					</p>

					<div className={styles.voiceDockFoot}>
						<button
							aria-label={heroLabel}
							className={
								engine.phase === "listening"
									? styles.voiceActionPillListening
									: engine.phase === "speaking" || engine.botWorking
										? styles.voiceActionPillInterrupt
										: styles.voiceActionPill
							}
							disabled={!engine.canDictate && engine.phase !== "listening" && engine.phase !== "speaking" && !engine.botWorking}
							onClick={engine.handlePrimaryAction}
							type="button"
						>
							{engine.phase !== "listening" && (engine.phase === "speaking" || engine.botWorking) ? (
								<StopSquareGlyph />
							) : (
								<MicGlyph />
							)}
							<span>{heroLabel}</span>
						</button>
					</div>

					{!engine.canDictate && <Text className={styles.voiceDockNotice}>{t("voiceUnsupported")}</Text>}
					{engine.notice !== undefined && <Text className={styles.voiceDockNotice}>{engine.notice}</Text>}
					{engine.error !== undefined && <ErrorLine text={engine.error} />}
				</div>
			)}
		</section>
	);
}

export function VoiceSummaryCard({
	summary,
	onOpen,
	onDismiss,
}: {
	readonly summary: CallSummary;
	readonly onOpen: () => void;
	readonly onDismiss: () => void;
}) {
	const { t } = useMessages(messages);
	const snippet = summarizeTranscript(summary.entries);
	const startedLabel = new Date(summary.startedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

	return (
		<div className={styles.voiceSummaryWrap} data-bots-voice-summary="">
			<div className={styles.voiceSummaryDivider}>
				{`${t("voiceEndedSummary")} · ${formatCallDuration(summary.durationSec)}`}
			</div>
			<div className={styles.voiceSummaryCard}>
				<div className={styles.voiceSummaryTop}>
					<span className={styles.voiceSummaryIcon}>
						<TranscriptGlyph />
					</span>
					<div className={styles.voiceSummaryMeta}>
						<span className={styles.voiceSummaryTitle}>{t("voiceTranscriptTitle")}</span>
						<span className={styles.voiceSummarySub}>
							{`${startedLabel} · ${formatCallDuration(summary.durationSec)}`}
						</span>
					</div>
					<Button density="compact" hierarchy="secondary" onClick={onOpen}>
						{t("voiceTranscriptOpen")}
					</Button>
					<button
						aria-label={t("voiceDismiss")}
						className={styles.iconBtn}
						onClick={onDismiss}
						type="button"
					>
						<CloseIcon />
					</button>
				</div>
				{snippet.length > 0 && <Text className={styles.voiceSummarySnippet}>{snippet}</Text>}
			</div>
		</div>
	);
}
