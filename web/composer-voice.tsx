import { IconButton, Tooltip } from "@earendil-works/elanor-react";
import { reportError, type SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import { type Action, type Held, useAction, useHeld, useMessages } from "@earendil-works/pi-roam/v1/web";
import type { ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useSyncExternalStore } from "react";
import { VoiceMode } from "../contract.ts";
import { messages } from "../messages.ts";
import { extractTrailingCaption } from "../voice-helpers.ts";
import styles from "./bots.module.css";
import {
	callVoiceAction,
	ComposerVoiceEngine,
	type ComposerVoicePhase,
	composerVoiceKey,
	isCoarsePointerDevice,
	type VoiceChatTarget,
	voiceEngineRegistry,
} from "./voice-engine.ts";
import { MicGlyph, MicOffGlyph } from "./voice-icons.tsx";
import { useVoicePreferences, useVoiceStatus } from "./voice-prefs.ts";

const NO_READ = [] as const;

function chatTargetOf(
	feed: Held<typeof AgentConversation> | undefined,
	run: Action["overlap"],
): VoiceChatTarget | undefined {
	const view = feed?.can.read?.view;
	const send = feed?.can.send?.submit;
	const stop = feed?.can.stop?.abort;
	if (view === undefined || send === undefined) return undefined;
	return {
		view,
		run,
		send: (text, requestId) =>
			callVoiceAction(run, (ctx) => send({ parts: [text], whenBusy: "steer", requestId }, ctx)),
		stop: async () => {
			if (stop !== undefined) await callVoiceAction(run, (ctx) => stop(ctx));
		},
	};
}

type PhaseMessageKey =
	| "voiceHearing"
	| "voiceTranscribing"
	| "voiceThinking"
	| "voiceWorking"
	| "voiceSpeaking"
	| "voiceListening";

function phaseTooltip(phase: ComposerVoicePhase, t: (key: PhaseMessageKey) => string): string {
	switch (phase) {
		case "hearing":
			return t("voiceHearing");
		case "transcribing":
			return t("voiceTranscribing");
		case "thinking":
			return t("voiceThinking");
		case "working":
			return t("voiceWorking");
		case "speaking":
			return t("voiceSpeaking");
		default:
			return t("voiceListening");
	}
}

function blurKeyboardOnTouch(): void {
	if (!isCoarsePointerDevice()) return;
	const active = document.activeElement;
	if (active instanceof HTMLElement) active.blur();
}

/**
 * Single composer `controls` entry beside Send (`↑`):
 * - Session conversation: `[Dictate, Orb]` when idle -> `[Mute, Pulsing Orb]` when realtime is active.
 * - New-session start screen (`where.session === undefined`): `[Dictate]` only.
 */
export function ComposerVoiceControls({ where, insert, focus }: ComposerButtonProps) {
	if (where.session !== undefined && where.conversation !== undefined) {
		return (
			<SessionComposerVoiceControl
				conversation={where.conversation}
				focus={focus}
				insert={insert}
				session={where.session}
			/>
		);
	}
	return <DraftComposerVoiceControl focus={focus} insert={insert} />;
}

function DraftComposerVoiceControl({
	insert,
	focus,
}: {
	readonly insert: ComposerButtonProps["insert"];
	readonly focus: ComposerButtonProps["focus"];
}) {
	const { t } = useMessages(messages);
	const { prefs } = useVoicePreferences(undefined);
	const status = useVoiceStatus();
	const [, rerender] = useReducer((n: number) => n + 1, 0);

	const nowRef = useRef({ prefs, status });
	useLayoutEffect(() => {
		nowRef.current = { prefs, status };
	});

	const engine = useMemo(
		() =>
			new ComposerVoiceEngine(
				() => undefined,
				() => nowRef.current.prefs,
				() => nowRef.current.status,
				() => {
					rerender();
					voiceEngineRegistry.notify();
				},
			),
		[],
	);

	const key = composerVoiceKey(undefined, undefined);
	useEffect(() => voiceEngineRegistry.register(key, engine), [engine, key]);

	const dictating = engine.dictating;
	const label = dictating ? t("stopDictating") : t("dictateMessage");
	const hasError = engine.error !== undefined;

	return (
		<span className={styles.composerVoiceControl} data-voice-controls="" data-voice-mode={engine.mode}>
			<Tooltip.Root>
				<Tooltip.Trigger
					render={
						<IconButton
							aria-label={label}
							aria-pressed={dictating}
							className={dictating ? styles.composerVoiceDictateActive : styles.composerVoiceBtn}
							data-voice-dictate={dictating ? "on" : "off"}
							density="default"
							hierarchy="tertiary"
							onClick={() => {
								voiceEngineRegistry.stopAllExcept(engine);
								engine.toggleDictate({
									insert: (text) => insert(text),
									focus,
								});
							}}
						/>
					}
				>
					<MicGlyph />
					{hasError && <span aria-hidden="true" className={styles.composerVoiceDot} />}
				</Tooltip.Trigger>
				<Tooltip.Portal>
					<Tooltip.Positioner side="top">
						<Tooltip.Popup>{hasError ? engine.error : label}</Tooltip.Popup>
					</Tooltip.Positioner>
				</Tooltip.Portal>
			</Tooltip.Root>
		</span>
	);
}

function SessionComposerVoiceControl({
	session,
	conversation,
	insert,
	focus,
}: {
	readonly session: SessionId;
	readonly conversation: ConversationKey;
	readonly insert: ComposerButtonProps["insert"];
	readonly focus: ComposerButtonProps["focus"];
}) {
	const { t } = useMessages(messages);
	const params = useMemo(() => ({ session, conversation }), [session, conversation]);
	const feedHold = useHeld(AgentConversation, params, NO_READ);
	const feed = feedHold.kind === "ready" ? feedHold.held : undefined;

	const { prefs } = useVoicePreferences(session);
	const status = useVoiceStatus();
	const [, rerender] = useReducer((n: number) => n + 1, 0);

	const { overlap: chatRun } = useAction(feed);

	const nowRef = useRef({ feed, chatRun, prefs, status });
	useLayoutEffect(() => {
		nowRef.current = { feed, chatRun, prefs, status };
	});

	const engine = useMemo(
		() =>
			new ComposerVoiceEngine(
				() => chatTargetOf(nowRef.current.feed, nowRef.current.chatRun),
				() => nowRef.current.prefs,
				() => nowRef.current.status,
				() => {
					rerender();
					voiceEngineRegistry.notify();
				},
			),
		[session, conversation],
	);

	// Hold worker VoiceMode strictly while Realtime Voice Mode is running (zero idle worker overhead,
	// and dropping the hold on stop/unmount automatically releases VOICE_PROMPT on the worker).
	const running = engine.running;
	const modeHold = useHeld(VoiceMode, running ? params : undefined, NO_READ);
	const modeHandle = modeHold.kind === "ready" ? modeHold.held.can.send : undefined;
	const { overlap: modeRun } = useAction(modeHandle);

	const key = composerVoiceKey(session, conversation);
	useEffect(() => voiceEngineRegistry.register(key, engine), [engine, key]);

	// biome-ignore lint/correctness/useExhaustiveDependencies: engine reads latest feed via nowRef.
	useEffect(() => engine.rebind(), [engine, feed]);
	useEffect(() => engine.syncVolume(), [engine, prefs.volume]);
	useEffect(() => engine.syncMicDevice(), [engine, prefs.micDeviceId]);

	const activeLang = running ? prefs.lang : undefined;
	useEffect(() => {
		if (!running || modeHandle === undefined) return;
		void modeRun((ctx) =>
			modeHandle.set({ on: true, ...(activeLang === undefined ? {} : { language: activeLang }) }, ctx),
		).then((done) => {
			if (done.kind === "failed") reportError("work.bots: voice-mode switch", done.error);
		});
	}, [modeHandle, running, activeLang, modeRun]);

	// Drive Orb --level smoothly at 60fps outside React.
	const orbRef = useRef<HTMLSpanElement>(null);
	useEffect(() => {
		if (!running) {
			orbRef.current?.style.setProperty("--level", "0");
			return;
		}
		let frame = requestAnimationFrame(function draw() {
			const reactive =
				engine.phase === "hearing" || engine.phase === "speaking" || engine.phase === "listening";
			orbRef.current?.style.setProperty("--level", (reactive ? engine.level : 0).toFixed(3));
			frame = requestAnimationFrame(draw);
		});
		return () => cancelAnimationFrame(frame);
	}, [running, engine]);

	// If browser suspended audio (e.g. phone unlock), next tap anywhere outside the voice controls resumes playback.
	const blocked = engine.audioBlocked;
	useEffect(() => {
		if (!blocked) return;
		const onTouch = (event: PointerEvent) => {
			const target = event.target;
			if (target instanceof Element && target.closest("[data-voice-orb-btn], [data-voice-below]") !== null) {
				return;
			}
			engine.unblock();
		};
		addEventListener("pointerdown", onTouch, { capture: true });
		return () => removeEventListener("pointerdown", onTouch, { capture: true });
	}, [blocked, engine]);

	const dictating = engine.dictating;
	const muted = engine.muted;
	const phase = engine.phase;
	const hasError = engine.error !== undefined || phase === "error";

	const micLabel = running
		? muted
			? t("voiceUnmuteMic")
			: t("voiceMuteMic")
		: dictating
			? t("stopDictating")
			: t("dictateMessage");

	const orbLabel = !running
		? t("startVoiceCall")
		: blocked
			? t("enableAudio")
			: engine.reading
				? t("interruptSpeech")
				: t("stopVoiceCall");

	const orbTitle = !running
		? hasError
			? engine.error!
			: t("startVoiceCall")
		: blocked
			? t("enableAudio")
			: engine.reading
				? `${t("voiceSpeaking")} · ${t("interruptSpeech")}`
				: `${phaseTooltip(phase, t)} · ${t("stopVoiceCall")}`;

	const handleMicClick = () => {
		if (running) {
			engine.setMuted(!muted);
			return;
		}
		voiceEngineRegistry.stopAllExcept(engine);
		engine.toggleDictate({
			insert: (text) => insert(text),
			focus,
		});
	};

	const handleOrbClick = () => {
		if (!running) {
			blurKeyboardOnTouch();
			voiceEngineRegistry.stopAllExcept(engine);
		}
		engine.toggleRealtime();
	};

	return (
		<span
			className={styles.composerVoiceControl}
			data-voice-controls=""
			data-voice-mode={engine.mode}
			data-voice-phase={phase}
		>
			<Tooltip.Root>
				<Tooltip.Trigger
					render={
						<IconButton
							aria-label={micLabel}
							aria-pressed={running ? muted : dictating}
							className={
								running
									? styles.composerVoiceMute
									: dictating
										? styles.composerVoiceDictateActive
										: styles.composerVoiceBtn
							}
							data-voice-dictate={!running && dictating ? "on" : "off"}
							data-voice-mute={running && muted ? "on" : "off"}
							density="default"
							hierarchy="tertiary"
							onClick={handleMicClick}
						/>
					}
				>
					{running && muted ? <MicOffGlyph /> : <MicGlyph />}
				</Tooltip.Trigger>
				<Tooltip.Portal>
					<Tooltip.Positioner side="top">
						<Tooltip.Popup>{micLabel}</Tooltip.Popup>
					</Tooltip.Positioner>
				</Tooltip.Portal>
			</Tooltip.Root>

			<Tooltip.Root>
				<Tooltip.Trigger
					render={
						<IconButton
							aria-label={orbLabel}
							aria-pressed={running}
							className={styles.composerVoiceBtn}
							data-voice-orb-btn={running ? "on" : "off"}
							density="default"
							hierarchy="tertiary"
							onClick={handleOrbClick}
						/>
					}
				>
					<span
						aria-hidden="true"
						className={styles.composerVoiceOrb}
						data-active={running ? "1" : "0"}
						data-phase={running ? phase : "off"}
						ref={orbRef}
					/>
					{hasError && <span aria-hidden="true" className={styles.composerVoiceDot} />}
				</Tooltip.Trigger>
				<Tooltip.Portal>
					<Tooltip.Positioner side="top">
						<Tooltip.Popup>{orbTitle}</Tooltip.Popup>
					</Tooltip.Positioner>
				</Tooltip.Portal>
			</Tooltip.Root>
		</span>
	);
}

/**
 * Single compact non-wrapping status / live-caption line under the composer (`slot: "below"`).
 * Returns `null` when idle or quietly listening so `.below` takes zero height.
 */
export function ComposerVoiceStatus({ where }: ComposerButtonProps) {
	const { t } = useMessages(messages);
	useSyncExternalStore(voiceEngineRegistry.subscribe, () => voiceEngineRegistry.version);

	const engine = voiceEngineRegistry.get(composerVoiceKey(where.session, where.conversation));
	if (engine === undefined) return null;

	if (engine.audioBlocked) {
		return (
			<div className={styles.composerVoiceBelowError} data-voice-below="blocked" role="alert">
				<span className={styles.composerVoiceBelowText}>{engine.error ?? t("enableAudio")}</span>
				<button
					className={styles.composerVoiceBelowAction}
					onClick={() => engine.unblock()}
					type="button"
				>
					{t("enableAudio")}
				</button>
			</div>
		);
	}

	if (engine.error !== undefined && (engine.mode !== "off" || engine.phase === "error")) {
		return (
			<div className={styles.composerVoiceBelowError} data-voice-below="error" role="alert">
				<span className={styles.composerVoiceBelowText}>{engine.error}</span>
				<button
					aria-label={t("voiceDismiss")}
					className={styles.composerVoiceBelowAction}
					onClick={() => engine.clearError()}
					type="button"
				>
					×
				</button>
			</div>
		);
	}

	const liveText = extractTrailingCaption(engine.caption, 96);
	const showLiveLine =
		liveText.length > 0 || engine.phase === "transcribing" || engine.dictating;
	if (!showLiveLine) return null;

	const text =
		liveText.length > 0
			? liveText
			: engine.phase === "transcribing"
				? t("voiceTranscribing")
				: t("voiceListening");

	return (
		<div
			aria-live="polite"
			className={styles.composerVoiceBelow}
			data-voice-below={engine.dictating ? "dictate" : engine.phase}
		>
			<span aria-hidden="true" className={styles.composerVoiceBelowDot} data-phase={engine.phase} />
			<span className={styles.composerVoiceBelowText} data-voice-caption="">
				{text}
			</span>
		</div>
	);
}
