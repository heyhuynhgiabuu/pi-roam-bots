import { idOf, type SessionId, uuidv7 } from "@earendil-works/pi-roam/v1";
import { AgentConversation, AgentKind } from "@earendil-works/pi-roam/v1/sessions";
import { useAction, useHeld, useMessages, useThing, useThings } from "@earendil-works/pi-roam/v1/web";
import { useCallback, useEffect, useRef, useState } from "react";
import { VOICE_STT_PATH, VOICE_TTS_PATH } from "../contract.ts";
import { messages } from "../messages.ts";
import {
	chunkSpeechText,
	encodeWav16kMono,
	extractLiveAssistantSnapshot,
	extractReadySentences,
	isWhisperHallucination,
	pcm16ToFloat32,
	splitEvenPcmBytes,
	type VoiceLang,
	type VoicePhase,
} from "../voice-helpers.ts";
import { clampVolume, signedInHeaders, type VoicePreferences, type VoiceStatus } from "./voice-prefs.ts";

const AGENT_READ = ["main"] as const;
const MAX_RECORD_SECONDS = 60;
const CAPTURE_BUFFER_SIZE = 2048;

// Adaptive jitter-buffer & sentence coalescing tuning for smooth streaming PCM playback.
const INITIAL_PREBUFFER_SEC = 0.25;
const REBUFFER_ON_UNDERRUN_SEC = 0.30;
const MIN_SCHEDULE_CHUNK_SEC = 0.08;
const MAX_COALESCED_TTS_CHARS = 140;
const LIVE_UI_THROTTLE_MS = 120;

// Client-side adaptive noise-floor VAD tuning for hands-free live voice calls.
const VAD_MARGIN = 3.5;
const VAD_MIN_LEVEL = 0.005;
const VAD_MAX_LEVEL = 0.12;
const VAD_ONSET_MS = 140;
const VAD_SILENCE_MS = 850;
const VAD_MIN_VOICED_MS = 350;
const VAD_PREROLL_MS = 500;
const HANDS_FREE_REARM_MS = 280;

type ViewWatchHandle = {
	readonly value: unknown;
	start(fn: (call: { readonly kind: string; readonly value?: unknown }) => Promise<void> | void): void;
	stop(): Promise<void> | void;
};

export type TranscriptEntry = {
	readonly id: string;
	readonly role: "user" | "assistant";
	readonly text: string;
	readonly at: number;
};

export type CallSummary = {
	readonly startedAt: number;
	readonly durationSec: number;
	readonly entries: readonly TranscriptEntry[];
};

type SpeechRecognitionResultLike = {
	readonly isFinal: boolean;
	readonly 0?: { readonly transcript?: string };
};

type SpeechRecognitionEventLike = {
	readonly results: {
		readonly length: number;
		readonly [index: number]: SpeechRecognitionResultLike | undefined;
	};
};

type SpeechRecognitionLike = {
	lang: string;
	continuous: boolean;
	interimResults: boolean;
	onresult: ((event: SpeechRecognitionEventLike) => void) | null;
	onerror: ((event: { readonly error?: string }) => void) | null;
	onend: (() => void) | null;
	start: () => void;
	stop: () => void;
	abort: () => void;
};

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

type ActiveRecorder = {
	readonly stream: MediaStream;
	readonly source: MediaStreamAudioSourceNode;
	readonly processor: ScriptProcessorNode;
	readonly chunks: Float32Array[];
	readonly sampleRate: number;
	readonly timer: ReturnType<typeof setTimeout>;
};

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | undefined {
	if (typeof window === "undefined") return undefined;
	const win = window as unknown as {
		SpeechRecognition?: SpeechRecognitionCtor;
		webkitSpeechRecognition?: SpeechRecognitionCtor;
	};
	return win.SpeechRecognition ?? win.webkitSpeechRecognition;
}

export function pickBrowserVoice(lang: VoiceLang): SpeechSynthesisVoice | undefined {
	if (typeof window === "undefined" || !("speechSynthesis" in window)) return undefined;
	const list = window.speechSynthesis.getVoices();
	const prefix = lang.slice(0, 2).toLowerCase();
	return (
		list.find((v) => v.lang.toLowerCase() === lang.toLowerCase()) ??
		list.find((v) => v.lang.toLowerCase().startsWith(prefix))
	);
}

function mergeFloat32(parts: readonly Float32Array[], totalLength: number): Float32Array {
	const merged = new Float32Array(totalLength);
	let off = 0;
	for (const part of parts) {
		merged.set(part, off);
		off += part.length;
	}
	return merged;
}

async function resampleChunksTo16kWav(
	chunks: readonly Float32Array[],
	inputSampleRate: number,
): Promise<Uint8Array> {
	let total = 0;
	for (const c of chunks) total += c.length;
	if (
		total === 0 ||
		inputSampleRate === 16_000 ||
		!Number.isFinite(inputSampleRate) ||
		inputSampleRate < 8_000 ||
		typeof OfflineAudioContext === "undefined"
	) {
		return encodeWav16kMono(chunks, inputSampleRate);
	}
	try {
		const targetLength = Math.max(1, Math.round((total * 16_000) / inputSampleRate));
		const offline = new OfflineAudioContext(1, targetLength, 16_000);
		const buf = offline.createBuffer(1, total, inputSampleRate);
		const dst = buf.getChannelData(0);
		let off = 0;
		for (const c of chunks) {
			dst.set(c, off);
			off += c.length;
		}
		const source = offline.createBufferSource();
		source.buffer = buf;
		source.connect(offline.destination);
		source.start(0);
		const rendered = await offline.startRendering();
		return encodeWav16kMono([rendered.getChannelData(0)], 16_000);
	} catch {
		return encodeWav16kMono(chunks, inputSampleRate);
	}
}

export function useVoiceCallEngine({
	session,
	botWorking,
	prefs,
	status,
	onAudioPermissionGranted,
	onLiveSummaryChange,
}: {
	readonly session: SessionId;
	readonly botWorking: boolean;
	readonly prefs: VoicePreferences;
	readonly status: VoiceStatus | undefined;
	readonly onAudioPermissionGranted?: () => void;
	readonly onLiveSummaryChange?: (summary: CallSummary) => void;
}) {
	const { t } = useMessages(messages);
	const SpeechCtor = getSpeechRecognitionCtor();

	const [phase, setPhase] = useState<VoicePhase>("idle");
	const [caption, setCaption] = useState("");
	const [notice, setNotice] = useState<string | undefined>(undefined);
	const [transcribing, setTranscribing] = useState(false);
	const [micMuted, setMicMuted] = useState(false);
	const [speakerMuted, setSpeakerMuted] = useState(false);
	const [transcript, setTranscript] = useState<readonly TranscriptEntry[]>([]);

	const startedAtRef = useRef(Date.now());
	const transcriptRef = useRef<readonly TranscriptEntry[]>([]);
	const captionRef = useRef("");
	const liveUiFlushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const seqRef = useRef(0);

	// Direct DOM-ref level updates (0 React re-renders during mic capture)
	const levelTargetsRef = useRef<Set<HTMLElement>>(new Set());
	const lastLevelRef = useRef<"0" | "1" | "2" | "3">("0");
	const lastLevelUpdateRef = useRef(0);

	// Media & streaming refs
	const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
	const recorderRef = useRef<ActiveRecorder | null>(null);
	const recordRunRef = useRef(0);
	const sttAbortRef = useRef<AbortController | null>(null);
	const audioCtxRef = useRef<AudioContext | null>(null);
	const gainNodeRef = useRef<GainNode | null>(null);
	const activeSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
	const nextPlayTimeRef = useRef(0);
	const ttsAbortRef = useRef<AbortController | null>(null);
	const speakRunRef = useRef(0);
	const ttsQueueRef = useRef<string[]>([]);
	const ttsDrainingRef = useRef(false);
	const rearmTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

	// Live view streaming & transcript sync state
	const initializedBaselineRef = useRef(false);
	const baselineEntryIdRef = useRef(-1);
	const liveTurnSeqRef = useRef(0);
	const activeAttemptRef = useRef<number | null>(null);
	const spokenOffsetRef = useRef(0);
	const ignoreLiveUntilNewTurnRef = useRef(false);
	const pendingVoiceUsersRef = useRef<{ readonly id: string; readonly text: string }[]>([]);

	// Mirror mutable flags in refs for async callbacks
	const statusRef = useRef(status);
	statusRef.current = status;
	const prefsRef = useRef(prefs);
	prefsRef.current = prefs;
	const micMutedRef = useRef(micMuted);
	micMutedRef.current = micMuted;
	const speakerMutedRef = useRef(speakerMuted);
	speakerMutedRef.current = speakerMuted;
	const phaseRef = useRef(phase);
	phaseRef.current = phase;
	const startListeningRef = useRef<() => void>(() => {});
	const onPermRef = useRef(onAudioPermissionGranted);
	onPermRef.current = onAudioPermissionGranted;
	const onLiveSummaryRef = useRef(onLiveSummaryChange);
	onLiveSummaryRef.current = onLiveSummaryChange;

	const currentDurationSec = () => Math.max(0, Math.floor((Date.now() - startedAtRef.current) / 1000));

	const pushMicLevelDom = useCallback((lvl: "0" | "1" | "2" | "3") => {
		if (lastLevelRef.current === lvl) return;
		lastLevelRef.current = lvl;
		for (const el of levelTargetsRef.current) {
			el.dataset.level = lvl;
		}
	}, []);

	const registerLevelTarget = useCallback((el: HTMLElement | null) => {
		if (el !== null) {
			el.dataset.level = lastLevelRef.current;
			levelTargetsRef.current.add(el);
			return;
		}
		for (const node of levelTargetsRef.current) {
			if (!node.isConnected) levelTargetsRef.current.delete(node);
		}
	}, []);

	// Sync GainNode volume live when user adjusts Volume slider
	useEffect(() => {
		if (gainNodeRef.current !== null) {
			gainNodeRef.current.gain.value = clampVolume(prefs.volume);
		}
	}, [prefs.volume]);

	const agents = useThings(session, { kind: AgentKind });
	const agentRow = agents.kind === "ready" ? agents.rows[0] : undefined;
	const agentId = agentRow === undefined ? undefined : idOf(AgentKind, agentRow);
	const agentHold = useThing(AgentKind, session, agentId, AGENT_READ);
	const mainKey = agentHold.kind === "ready" ? agentHold.held.data.main : null;
	const botWorkingRef = useRef(botWorking);
	botWorkingRef.current = botWorking;

	const convHold = useHeld(AgentConversation, mainKey === null ? undefined : { session, conversation: mainKey }, []);
	const send = convHold.kind === "ready" ? convHold.held.can.send : undefined;
	const stopAgent = convHold.kind === "ready" ? convHold.held.can.stop : undefined;
	const read = convHold.kind === "ready" ? convHold.held.can.read : undefined;
	const sendAction = useAction();
	const watchAction = useAction();

	const hasLocalStt =
		status?.stt.available === true &&
		typeof navigator !== "undefined" &&
		typeof navigator.mediaDevices?.getUserMedia === "function";
	const canDictate = hasLocalStt || SpeechCtor !== undefined;

	const clearRearmTimer = useCallback(() => {
		if (rearmTimerRef.current !== null) {
			clearTimeout(rearmTimerRef.current);
			rearmTimerRef.current = null;
		}
	}, []);

	const flushLiveUi = useCallback(() => {
		if (liveUiFlushTimerRef.current !== null) {
			clearTimeout(liveUiFlushTimerRef.current);
			liveUiFlushTimerRef.current = null;
		}
		const nextEntries = transcriptRef.current;
		setTranscript(nextEntries);
		setCaption(captionRef.current);
		onLiveSummaryRef.current?.({
			startedAt: startedAtRef.current,
			durationSec: currentDurationSec(),
			entries: nextEntries,
		});
	}, []);

	const scheduleLiveUiFlush = useCallback(() => {
		if (liveUiFlushTimerRef.current !== null) return;
		liveUiFlushTimerRef.current = setTimeout(() => {
			liveUiFlushTimerRef.current = null;
			flushLiveUi();
		}, LIVE_UI_THROTTLE_MS);
	}, [flushLiveUi]);

	const setCaptionImmediate = useCallback((next: string) => {
		captionRef.current = next;
		setCaption(next);
	}, []);

	const upsertTranscriptRef = useCallback(
		(entry: TranscriptEntry, replaceId?: string, immediate = true) => {
			const prev = transcriptRef.current;
			const targetIdx =
				replaceId !== undefined
					? prev.findIndex((e) => e.id === replaceId || e.id === entry.id)
					: prev.findIndex((e) => e.id === entry.id);
			let next: TranscriptEntry[];
			if (targetIdx >= 0) {
				next = [...prev];
				next[targetIdx] = entry;
			} else {
				next = [...prev, entry];
			}
			transcriptRef.current = next;
			if (immediate) {
				flushLiveUi();
			} else {
				scheduleLiveUiFlush();
			}
		},
		[flushLiveUi, scheduleLiveUiFlush],
	);

	const ensureAudioContext = useCallback((): AudioContext | undefined => {
		if (typeof window === "undefined") return undefined;
		const AudioCtxCtor =
			window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
		if (AudioCtxCtor === undefined) return undefined;
		let ctx = audioCtxRef.current;
		if (ctx === null || ctx.state === "closed") {
			ctx = new AudioCtxCtor();
			audioCtxRef.current = ctx;
			const gain = ctx.createGain();
			gain.gain.value = clampVolume(prefsRef.current.volume);
			gain.connect(ctx.destination);
			gainNodeRef.current = gain;
		} else if (gainNodeRef.current === null) {
			const gain = ctx.createGain();
			gain.gain.value = clampVolume(prefsRef.current.volume);
			gain.connect(ctx.destination);
			gainNodeRef.current = gain;
		}
		if (ctx.state === "suspended") {
			void ctx.resume().catch(() => {});
		}
		return ctx;
	}, []);

	const stopSpeaking = useCallback(() => {
		speakRunRef.current += 1;
		ttsQueueRef.current = [];
		ttsDrainingRef.current = false;
		if (ttsAbortRef.current !== null) {
			ttsAbortRef.current.abort();
			ttsAbortRef.current = null;
		}
		for (const src of activeSourcesRef.current) {
			try {
				src.onended = null;
				src.stop();
			} catch {
				// Already stopped.
			}
		}
		activeSourcesRef.current.clear();
		nextPlayTimeRef.current = 0;
		if (typeof window !== "undefined" && "speechSynthesis" in window) {
			window.speechSynthesis.cancel();
		}
		setPhase((curr) => (curr === "speaking" ? "idle" : curr));
	}, []);

	const releaseRecorder = useCallback((): ActiveRecorder | null => {
		const rec = recorderRef.current;
		recorderRef.current = null;
		pushMicLevelDom("0");
		if (rec === null) return null;
		clearTimeout(rec.timer);
		try {
			rec.processor.onaudioprocess = null;
			rec.source.disconnect();
			rec.processor.disconnect();
		} catch {
			// Ignore disconnect races.
		}
		for (const track of rec.stream.getTracks()) {
			try {
				track.stop();
			} catch {
				// Ignore.
			}
		}
		return rec;
	}, [pushMicLevelDom]);

	const abortListening = useCallback(() => {
		clearRearmTimer();
		recordRunRef.current += 1;
		releaseRecorder();
		if (sttAbortRef.current !== null) {
			sttAbortRef.current.abort();
			sttAbortRef.current = null;
			setTranscribing(false);
		}
		const rec = recognitionRef.current;
		if (rec !== null) {
			recognitionRef.current = null;
			rec.onresult = null;
			rec.onerror = null;
			rec.onend = null;
			try {
				rec.abort();
			} catch {
				// Ignore.
			}
		}
		setPhase((curr) => (curr === "listening" ? "idle" : curr));
	}, [clearRearmTimer, releaseRecorder]);

	const scheduleHandsFreeRearm = useCallback(() => {
		clearRearmTimer();
		if (!prefsRef.current.handsFree || micMutedRef.current) return;
		if (statusRef.current?.stt.available !== true) return;
		rearmTimerRef.current = setTimeout(() => {
			rearmTimerRef.current = null;
			if (!prefsRef.current.handsFree || micMutedRef.current) return;
			if (botWorkingRef.current || ttsDrainingRef.current || activeSourcesRef.current.size > 0) return;
			if (recorderRef.current !== null || recognitionRef.current !== null) return;
			startListeningRef.current();
		}, HANDS_FREE_REARM_MS);
	}, [clearRearmTimer]);

	const drainTtsQueue = useCallback(() => {
		if (ttsDrainingRef.current) return;
		if (ttsQueueRef.current.length === 0) return;
		if (speakerMutedRef.current || !prefsRef.current.autoRead) {
			ttsQueueRef.current = [];
			return;
		}

		ttsDrainingRef.current = true;
		const runId = speakRunRef.current;
		setPhase("speaking");

		const currentStatus = statusRef.current;
		const activeLang = prefsRef.current.lang;

		if (currentStatus?.tts.available !== true) {
			const nextSentence = () => {
				if (speakRunRef.current !== runId) return;
				const piece = ttsQueueRef.current.shift();
				if (piece === undefined) {
					ttsDrainingRef.current = false;
					setPhase("idle");
					scheduleHandsFreeRearm();
					return;
				}
				setCaptionImmediate(piece);
				if (typeof window === "undefined" || !("speechSynthesis" in window)) {
					nextSentence();
					return;
				}
				const utt = new SpeechSynthesisUtterance(piece);
				utt.lang = activeLang;
				utt.volume = clampVolume(prefsRef.current.volume);
				const voice = pickBrowserVoice(activeLang);
				if (voice !== undefined) utt.voice = voice;
				utt.onend = () => nextSentence();
				utt.onerror = () => nextSentence();
				window.speechSynthesis.speak(utt);
			};
			nextSentence();
			return;
		}

		const audioCtx = ensureAudioContext();
		const gainNode = gainNodeRef.current;
		if (audioCtx === undefined || gainNode === null) {
			ttsDrainingRef.current = false;
			setPhase("idle");
			return;
		}

		void (async () => {
			try {
				if (audioCtx.state === "suspended") {
					await audioCtx.resume().catch(() => {});
					if (speakRunRef.current !== runId) return;
					if (audioCtx.state === "suspended") {
						setNotice(t("voiceTapToUnlock"));
						ttsQueueRef.current = [];
						ttsDrainingRef.current = false;
						setPhase("idle");
						return;
					}
				}

				const chosenVoice = prefsRef.current.voiceId || currentStatus.tts.defaultVoice;

				while (ttsQueueRef.current.length > 0) {
					if (speakRunRef.current !== runId) return;

					// Greedily coalesce short back-to-back queued sentences up to MAX_COALESCED_TTS_CHARS
					// so VieNeu synthesizes them continuously without inter-sentence TTFA gaps.
					let sentence = ttsQueueRef.current.shift()!;
					while (
						ttsQueueRef.current.length > 0 &&
						sentence.length + 1 + ttsQueueRef.current[0]!.length <= MAX_COALESCED_TTS_CHARS
					) {
						sentence = `${sentence} ${ttsQueueRef.current.shift()!}`;
					}
					setCaptionImmediate(sentence);

					const controller = new AbortController();
					ttsAbortRef.current = controller;
					const res = await fetch(VOICE_TTS_PATH, {
						method: "POST",
						headers: { ...signedInHeaders(), "Content-Type": "application/json" },
						body: JSON.stringify({ text: sentence, voice: chosenVoice }),
						signal: controller.signal,
					});
					if (speakRunRef.current !== runId) return;
					if (!res.ok) {
						throw new Error(`Local TTS error (${res.status})`);
					}

					const format = res.headers.get("X-Audio-Format");
					if (format === "pcm_s16le" && res.body !== null) {
						const sr = Number(res.headers.get("X-Sample-Rate") ?? "24000") || 24000;
						const reader = res.body.getReader();
						let pendingByte: Uint8Array | null = null;
						const pendingParts: Float32Array[] = [];
						let pendingCount = 0;

						const minScheduleSamples = Math.floor(sr * MIN_SCHEDULE_CHUNK_SEC);
						const initialPrebufferSamples = Math.floor(sr * INITIAL_PREBUFFER_SEC);
						const rebufferSamples = Math.floor(sr * REBUFFER_ON_UNDERRUN_SEC);

						// Dynamically check actual playout runway instead of blindly skipping pre-buffer on sentence 2+.
						let targetSamples =
							nextPlayTimeRef.current - audioCtx.currentTime >= INITIAL_PREBUFFER_SEC
								? minScheduleSamples
								: initialPrebufferSamples;

						const scheduleSamples = (samples: Float32Array) => {
							if (samples.length === 0 || speakRunRef.current !== runId) return;
							const audioBuffer = audioCtx.createBuffer(1, samples.length, sr);
							audioBuffer.copyToChannel(new Float32Array(samples), 0);
							const source = audioCtx.createBufferSource();
							source.buffer = audioBuffer;
							source.connect(gainNode);
							const startAt = Math.max(audioCtx.currentTime + 0.02, nextPlayTimeRef.current);
							nextPlayTimeRef.current = startAt + audioBuffer.duration;
							activeSourcesRef.current.add(source);
							source.onended = () => {
								activeSourcesRef.current.delete(source);
								if (
									speakRunRef.current === runId &&
									!ttsDrainingRef.current &&
									ttsQueueRef.current.length === 0 &&
									activeSourcesRef.current.size === 0
								) {
									setPhase("idle");
									scheduleHandsFreeRearm();
								}
							};
							source.start(startAt);
						};

						const flushPending = () => {
							if (pendingCount === 0) return;
							const merged = mergeFloat32(pendingParts, pendingCount);
							pendingParts.length = 0;
							pendingCount = 0;
							scheduleSamples(merged);
						};

						try {
							while (true) {
								const { done, value } = await reader.read();
								if (speakRunRef.current !== runId) {
									void reader.cancel().catch(() => {});
									return;
								}
								if (done) break;
								if (value === undefined || value.byteLength === 0) continue;
								const split = splitEvenPcmBytes(value, pendingByte);
								pendingByte = split.pendingByte;
								if (split.even.byteLength === 0) continue;

								// If playout ran dry mid-stream, re-engage a cushion before scheduling again.
								if (
									targetSamples === minScheduleSamples &&
									nextPlayTimeRef.current > 0 &&
									audioCtx.currentTime >= nextPlayTimeRef.current - 0.015
								) {
									targetSamples = rebufferSamples;
								}

								const samples = pcm16ToFloat32(split.even);
								pendingParts.push(samples);
								pendingCount += samples.length;

								if (pendingCount >= targetSamples) {
									flushPending();
									targetSamples = minScheduleSamples;
								}
							}
						} finally {
							if (speakRunRef.current === runId && pendingCount > 0) {
								flushPending();
							}
						}
					} else {
						const raw = await res.arrayBuffer();
						if (speakRunRef.current !== runId) return;
						const audioBuffer = await audioCtx.decodeAudioData(raw.slice(0));
						if (speakRunRef.current !== runId) return;
						const source = audioCtx.createBufferSource();
						source.buffer = audioBuffer;
						source.connect(gainNode);
						const startAt = Math.max(audioCtx.currentTime + 0.02, nextPlayTimeRef.current);
						nextPlayTimeRef.current = startAt + audioBuffer.duration;
						activeSourcesRef.current.add(source);
						source.onended = () => {
							activeSourcesRef.current.delete(source);
							if (
								speakRunRef.current === runId &&
								!ttsDrainingRef.current &&
								ttsQueueRef.current.length === 0 &&
								activeSourcesRef.current.size === 0
							) {
								setPhase("idle");
								scheduleHandsFreeRearm();
							}
						};
						source.start(startAt);
					}
				}

				if (speakRunRef.current !== runId) return;
				ttsDrainingRef.current = false;
				if (ttsQueueRef.current.length === 0 && activeSourcesRef.current.size === 0) {
					setPhase("idle");
					scheduleHandsFreeRearm();
				}
			} catch (error) {
				if (speakRunRef.current !== runId) return;
				ttsDrainingRef.current = false;
				if ((error as { name?: string })?.name === "AbortError") return;
				ttsQueueRef.current = [];
				setNotice(error instanceof Error ? error.message : "Local TTS failed");
				setPhase("idle");
			}
		})();
	}, [ensureAudioContext, scheduleHandsFreeRearm, setCaptionImmediate, t]);

	const enqueueSentences = useCallback(
		(sentences: readonly string[]) => {
			if (!prefsRef.current.autoRead || speakerMutedRef.current || sentences.length === 0) return;
			const cleanList = sentences.flatMap((s) => chunkSpeechText(s.replace(/\s+/g, " "), MAX_COALESCED_TTS_CHARS));
			if (cleanList.length === 0) return;
			clearRearmTimer();
			if (recorderRef.current !== null || recognitionRef.current !== null) {
				abortListening();
			}
			ttsQueueRef.current.push(...cleanList);
			drainTtsQueue();
		},
		[abortListening, clearRearmTimer, drainTtsQueue],
	);

	const handleViewUpdate = useCallback(
		(view: unknown) => {
			const snap = extractLiveAssistantSnapshot(view);

			if (!initializedBaselineRef.current) {
				initializedBaselineRef.current = true;
				baselineEntryIdRef.current = snap.maxEntryId;
				return;
			}

			// Collect newly committed user + assistant entries in entry.id order
			const newEvents: (
				| { readonly kind: "user"; readonly id: number; readonly text: string }
				| { readonly kind: "assistant"; readonly id: number; readonly text: string; readonly stopReason: string }
			)[] = [];

			for (const u of snap.committedUsers) {
				if (u.id > baselineEntryIdRef.current) {
					newEvents.push({ kind: "user", id: u.id, text: u.text });
				}
			}
			for (const a of snap.committed) {
				if (a.id > baselineEntryIdRef.current) {
					newEvents.push({ kind: "assistant", id: a.id, text: a.text, stopReason: a.stopReason });
				}
			}
			newEvents.sort((a, b) => a.id - b.id);

			for (const ev of newEvents) {
				baselineEntryIdRef.current = Math.max(baselineEntryIdRef.current, ev.id);

				if (ev.kind === "user") {
					const pending = pendingVoiceUsersRef.current;
					const matchIdx = pending.findIndex((p) => p.text === ev.text);
					if (matchIdx >= 0) {
						const matched = pending[matchIdx]!;
						pending.splice(matchIdx, 1);
						upsertTranscriptRef(
							{ id: `user-entry-${ev.id}`, role: "user", text: ev.text, at: Date.now() },
							matched.id,
							true,
						);
					} else {
						upsertTranscriptRef(
							{ id: `user-entry-${ev.id}`, role: "user", text: ev.text, at: Date.now() },
							undefined,
							true,
						);
					}
					continue;
				}

				if (ignoreLiveUntilNewTurnRef.current) {
					ignoreLiveUntilNewTurnRef.current = false;
					liveTurnSeqRef.current += 1;
					activeAttemptRef.current = null;
					spokenOffsetRef.current = 0;
					continue;
				}

				if (ev.stopReason === "aborted" || ev.stopReason === "error") {
					liveTurnSeqRef.current += 1;
					activeAttemptRef.current = null;
					spokenOffsetRef.current = 0;
					continue;
				}

				const prevAttempt = activeAttemptRef.current;
				const prevTurnSeq = liveTurnSeqRef.current;
				const cleanCommitted = ev.text.trim();
				if (cleanCommitted.length > 0) {
					if (speakerMutedRef.current || !prefsRef.current.autoRead) {
						captionRef.current = cleanCommitted;
					}
					upsertTranscriptRef(
						{ id: `entry-${ev.id}`, role: "assistant", text: cleanCommitted, at: Date.now() },
						prevAttempt !== null ? `live-${prevTurnSeq}-${prevAttempt}` : undefined,
						true,
					);
				}

				const startOffset = prevAttempt !== null ? spokenOffsetRef.current : 0;
				const { sentences } = extractReadySentences(ev.text, startOffset, true);
				liveTurnSeqRef.current += 1;
				activeAttemptRef.current = null;
				spokenOffsetRef.current = 0;
				if (sentences.length > 0) {
					enqueueSentences(sentences);
				}
			}

			if (snap.maxEntryId > baselineEntryIdRef.current) {
				baselineEntryIdRef.current = snap.maxEntryId;
			}

			if (snap.live !== undefined && !ignoreLiveUntilNewTurnRef.current) {
				if (activeAttemptRef.current !== snap.live.attempt) {
					activeAttemptRef.current = snap.live.attempt;
					spokenOffsetRef.current = 0;
				}
				const liveTrimmed = snap.live.text.trim();
				if (liveTrimmed.length > 0) {
					if (speakerMutedRef.current || !prefsRef.current.autoRead) {
						captionRef.current = liveTrimmed;
					}
					upsertTranscriptRef(
						{
							id: `live-${liveTurnSeqRef.current}-${snap.live.attempt}`,
							role: "assistant",
							text: liveTrimmed,
							at: Date.now(),
						},
						undefined,
						snap.live.closed,
					);
				}
				const { sentences, nextOffset } = extractReadySentences(
					snap.live.text,
					spokenOffsetRef.current,
					snap.live.closed,
				);
				if (nextOffset > spokenOffsetRef.current) {
					spokenOffsetRef.current = nextOffset;
				}
				if (sentences.length > 0) {
					enqueueSentences(sentences);
				}
			}
		},
		[enqueueSentences, upsertTranscriptRef],
	);

	// Subscribe to live conversation view updates via dedicated watchAction
	useEffect(() => {
		const viewWatchable = read?.view as { watch(ctx: unknown): Promise<ViewWatchHandle> } | undefined;
		if (viewWatchable === undefined) return;
		let alive = true;
		let handle: ViewWatchHandle | undefined;

		void watchAction.overlap((ctx) => viewWatchable.watch(ctx)).then((res) => {
			if (!alive || res.kind !== "done") {
				if (res.kind === "done") void res.value.stop();
				return;
			}
			handle = res.value;
			handleViewUpdate(handle.value);
			handle.start(async (call) => {
				if (!alive || call.kind !== "value") return;
				handleViewUpdate(call.value);
			});
		});

		return () => {
			alive = false;
			if (handle !== undefined) void handle.stop();
		};
	}, [handleViewUpdate, read, watchAction.overlap]);

	// Cleanup on unmount
	useEffect(() => {
		return () => {
			if (liveUiFlushTimerRef.current !== null) {
				clearTimeout(liveUiFlushTimerRef.current);
				liveUiFlushTimerRef.current = null;
				onLiveSummaryRef.current?.({
					startedAt: startedAtRef.current,
					durationSec: Math.max(0, Math.floor((Date.now() - startedAtRef.current) / 1000)),
					entries: transcriptRef.current,
				});
			}
			clearRearmTimer();
			abortListening();
			stopSpeaking();
			if (audioCtxRef.current !== null) {
				void audioCtxRef.current.close().catch(() => {});
				audioCtxRef.current = null;
				gainNodeRef.current = null;
			}
		};
	}, [abortListening, clearRearmTimer, stopSpeaking]);

	const submitText = useCallback(
		async (text: string) => {
			const trimmed = text.trim();
			if (trimmed.length === 0 || send === undefined) return;
			ensureAudioContext();
			abortListening();
			stopSpeaking();
			ignoreLiveUntilNewTurnRef.current = false;
			setNotice(undefined);
			setCaptionImmediate(trimmed);

			// Push optimistic pending user entry BEFORE awaiting send.submit so if view.watch
			// delivers the committed user entry before the RPC resolves, dedup matches cleanly.
			seqRef.current += 1;
			const pendingId = `pending-user-${Date.now()}-${seqRef.current}`;
			pendingVoiceUsersRef.current.push({ id: pendingId, text: trimmed });
			upsertTranscriptRef({ id: pendingId, role: "user", text: trimmed, at: Date.now() }, undefined, true);

			const res = await sendAction.run((ctx) =>
				send.submit({ parts: [trimmed], whenBusy: "followUp", requestId: uuidv7() }, ctx),
			);
			if (res.kind !== "done") {
				const pIdx = pendingVoiceUsersRef.current.findIndex((p) => p.id === pendingId);
				if (pIdx >= 0) pendingVoiceUsersRef.current.splice(pIdx, 1);
				if (transcriptRef.current.some((e) => e.id === pendingId)) {
					transcriptRef.current = transcriptRef.current.filter((e) => e.id !== pendingId);
					flushLiveUi();
				}
			}
		},
		[abortListening, ensureAudioContext, flushLiveUi, send, sendAction, setCaptionImmediate, stopSpeaking, upsertTranscriptRef],
	);

	const finishLocalRecording = useCallback(
		async (overrideChunks?: readonly Float32Array[]) => {
			const rec = releaseRecorder();
			if (rec === null) return;
			const chunks = overrideChunks ?? rec.chunks;
			setPhase("idle");
			if (chunks.length === 0) {
				if (prefsRef.current.handsFree && !micMutedRef.current) scheduleHandsFreeRearm();
				return;
			}

			const langCode = prefsRef.current.lang.slice(0, 2).toLowerCase();
			if (sttAbortRef.current !== null) sttAbortRef.current.abort();
			const controller = new AbortController();
			sttAbortRef.current = controller;
			setTranscribing(true);
			setNotice(undefined);

			try {
				const wav = await resampleChunksTo16kWav(chunks, rec.sampleRate);
				if (controller.signal.aborted) return;
				const res = await fetch(`${VOICE_STT_PATH}?lang=${encodeURIComponent(langCode)}`, {
					method: "POST",
					headers: { ...signedInHeaders(), "Content-Type": "audio/wav" },
					body: wav.slice(),
					signal: controller.signal,
				});
				if (controller.signal.aborted) return;
				if (!res.ok) {
					setNotice(`Local STT failed (${res.status})`);
					return;
				}
				const data = (await res.json()) as { readonly text?: unknown };
				if (controller.signal.aborted) return;
				const spoken = typeof data.text === "string" ? data.text.trim() : "";
				if (spoken.length === 0 || isWhisperHallucination(spoken)) {
					if (prefsRef.current.handsFree && !micMutedRef.current) scheduleHandsFreeRearm();
					return;
				}
				setCaptionImmediate(spoken);
				void submitText(spoken);
			} catch (error) {
				if (controller.signal.aborted || (error as { name?: string })?.name === "AbortError") return;
				setNotice(error instanceof Error ? error.message : "Local STT failed");
			} finally {
				if (sttAbortRef.current === controller) {
					sttAbortRef.current = null;
					setTranscribing(false);
				}
			}
		},
		[releaseRecorder, scheduleHandsFreeRearm, setCaptionImmediate, submitText],
	);

	const startListening = useCallback(() => {
		abortListening();
		clearRearmTimer();
		stopSpeaking();
		micMutedRef.current = false;
		setMicMuted(false);
		const audioCtx = ensureAudioContext();
		setNotice(undefined);

		if (statusRef.current?.stt.available === true && typeof navigator.mediaDevices?.getUserMedia === "function") {
			const runId = ++recordRunRef.current;
			setPhase("listening");

			const chosenMic = prefsRef.current.micDeviceId.trim();
			// Disable WebRTC NS/AGC to avoid double-denoising against macOS Voice Isolation
			// and pumping the adaptive client VAD floor; server runs high-pass + RMS norm + Silero VAD.
			const audioConstraints: MediaTrackConstraints = {
				channelCount: 1,
				echoCancellation: true,
				noiseSuppression: false,
				autoGainControl: false,
				...(chosenMic.length > 0 ? { deviceId: { ideal: chosenMic } } : {}),
			};

			void navigator.mediaDevices
				.getUserMedia({ audio: audioConstraints })
				.then((stream) => {
					if (recordRunRef.current !== runId) {
						for (const track of stream.getTracks()) track.stop();
						return;
					}
					onPermRef.current?.();
					const track = stream.getAudioTracks()[0];
					const trackSr = track?.getSettings?.().sampleRate;
					const trackLabel = track?.label ?? "";
					if ((typeof trackSr === "number" && trackSr > 0 && trackSr <= 12_000) || /hands[- ]?free|airpods/i.test(trackLabel)) {
						setNotice(t("voiceLowQualityMicHint"));
					}
					const ctx = audioCtx ?? new AudioContext();
					audioCtxRef.current = ctx;
					if (ctx.state === "suspended") void ctx.resume().catch(() => {});

					let source: MediaStreamAudioSourceNode;
					let processor: ScriptProcessorNode;
					try {
						source = ctx.createMediaStreamSource(stream);
						processor = ctx.createScriptProcessor(CAPTURE_BUFFER_SIZE, 1, 1);
					} catch {
						for (const track of stream.getTracks()) track.stop();
						if (recordRunRef.current === runId) {
							setPhase("idle");
							setNotice("Audio capture initialization failed.");
						}
						return;
					}

					const chunks: Float32Array[] = [];
					const sampleRate = ctx.sampleRate;
					const frameMs = (CAPTURE_BUFFER_SIZE / sampleRate) * 1000;
					const preRollFrames = Math.max(2, Math.ceil(VAD_PREROLL_MS / frameMs));
					const preRoll: Float32Array[] = [];
					let floor = VAD_MIN_LEVEL;
					let speechActive = false;
					let onsetMs = 0;
					let voicedMs = 0;
					let silenceMs = 0;

					processor.onaudioprocess = (event) => {
						if (recordRunRef.current !== runId) return;
						const input = new Float32Array(event.inputBuffer.getChannelData(0));

						let sumSq = 0;
						for (let i = 0; i < input.length; i++) sumSq += input[i]! * input[i]!;
						const rms = Math.sqrt(sumSq / input.length);

						const now = performance.now();
						if (now - lastLevelUpdateRef.current >= 90) {
							lastLevelUpdateRef.current = now;
							const lvl: "0" | "1" | "2" | "3" =
								rms > 0.05 ? "3" : rms > 0.02 ? "2" : rms > 0.008 ? "1" : "0";
							pushMicLevelDom(lvl);
						}

						if (!prefsRef.current.handsFree) {
							chunks.push(input);
							return;
						}

						const threshold = Math.min(VAD_MAX_LEVEL, Math.max(VAD_MIN_LEVEL, floor * VAD_MARGIN));
						const isLoud = rms >= threshold;

						if (!speechActive) {
							floor = floor * 0.92 + rms * 0.08;
							preRoll.push(input);
							if (preRoll.length > preRollFrames) preRoll.shift();
							if (isLoud) {
								onsetMs += frameMs;
								if (onsetMs >= VAD_ONSET_MS) {
									speechActive = true;
									voicedMs = onsetMs;
									silenceMs = 0;
									chunks.push(...preRoll);
									preRoll.length = 0;
								}
							} else {
								onsetMs = 0;
							}
							return;
						}

						chunks.push(input);
						if (isLoud) {
							voicedMs += frameMs;
							silenceMs = 0;
						} else {
							silenceMs += frameMs;
							if (silenceMs >= VAD_SILENCE_MS) {
								if (voicedMs >= VAD_MIN_VOICED_MS) {
									void finishLocalRecording(chunks);
								} else {
									chunks.length = 0;
									speechActive = false;
									onsetMs = 0;
									voicedMs = 0;
									silenceMs = 0;
								}
							}
						}
					};

					source.connect(processor);
					processor.connect(ctx.destination);
					const timer = setTimeout(() => {
						void finishLocalRecording();
					}, MAX_RECORD_SECONDS * 1000);
					recorderRef.current = { stream, source, processor, chunks, sampleRate, timer };
				})
				.catch(() => {
					if (recordRunRef.current !== runId) return;
					setPhase("idle");
					setNotice("Microphone permission denied.");
				});
			return;
		}

		// Fallback path: browser Web Speech API
		if (SpeechCtor === undefined) {
			setNotice(t("voiceUnsupported"));
			return;
		}
		let rec: SpeechRecognitionLike;
		try {
			rec = new SpeechCtor();
		} catch {
			setNotice(t("voiceUnsupported"));
			return;
		}

		rec.lang = prefsRef.current.lang;
		rec.continuous = false;
		rec.interimResults = true;
		let finalCaptured = "";

		rec.onresult = (event) => {
			let interimText = "";
			let finalText = "";
			for (let i = 0; i < event.results.length; i++) {
				const row = event.results[i];
				const piece = row?.[0]?.transcript ?? "";
				if (row?.isFinal) finalText += piece;
				else interimText += piece;
			}
			finalCaptured = finalText.trim();
			if (finalCaptured.length > 0) {
				setCaptionImmediate(finalCaptured);
			} else if (interimText.trim().length > 0) {
				setCaptionImmediate(interimText.trim());
			}
		};

		rec.onerror = (event) => {
			const code = event.error ?? "";
			if (code === "network") setNotice(t("voiceNetworkFallback"));
			else if (code === "not-allowed" || code === "service-not-allowed") {
				setNotice(t("voiceMacAppSpeechNote"));
			}
			abortListening();
		};

		rec.onend = () => {
			if (recognitionRef.current !== rec) return;
			recognitionRef.current = null;
			setPhase((curr) => (curr === "listening" ? "idle" : curr));
			if (finalCaptured.length > 0 && !isWhisperHallucination(finalCaptured)) {
				void submitText(finalCaptured);
			}
		};

		recognitionRef.current = rec;
		setPhase("listening");
		try {
			rec.start();
		} catch {
			abortListening();
			setNotice(t("voiceUnsupported"));
		}
	}, [
		SpeechCtor,
		abortListening,
		clearRearmTimer,
		ensureAudioContext,
		finishLocalRecording,
		pushMicLevelDom,
		setCaptionImmediate,
		stopSpeaking,
		submitText,
		t,
	]);

	startListeningRef.current = startListening;

	const handlePrimaryAction = useCallback(() => {
		ensureAudioContext();
		if (phaseRef.current === "listening") {
			if (recorderRef.current !== null) {
				void finishLocalRecording();
			} else if (recognitionRef.current !== null) {
				try {
					recognitionRef.current.stop();
				} catch {
					abortListening();
				}
			} else {
				abortListening();
			}
			return;
		}
		if (phaseRef.current === "speaking" || botWorkingRef.current) {
			stopSpeaking();
			if (botWorkingRef.current) {
				ignoreLiveUntilNewTurnRef.current = true;
				if (stopAgent !== undefined) {
					void sendAction.run((ctx) => stopAgent.abort(ctx));
				}
			}
			if (canDictate && !micMutedRef.current) startListening();
			return;
		}
		if (canDictate) startListening();
	}, [abortListening, canDictate, ensureAudioContext, finishLocalRecording, sendAction, startListening, stopAgent, stopSpeaking]);

	const toggleMicMute = useCallback(() => {
		ensureAudioContext();
		if (!micMutedRef.current) {
			micMutedRef.current = true;
			setMicMuted(true);
			abortListening();
		} else {
			micMutedRef.current = false;
			setMicMuted(false);
			if (prefsRef.current.handsFree && phaseRef.current === "idle" && !botWorkingRef.current && canDictate) {
				startListening();
			}
		}
	}, [abortListening, canDictate, ensureAudioContext, startListening]);

	const toggleSpeakerMute = useCallback(() => {
		ensureAudioContext();
		if (!speakerMutedRef.current) {
			speakerMutedRef.current = true;
			setSpeakerMuted(true);
			stopSpeaking();
		} else {
			speakerMutedRef.current = false;
			setSpeakerMuted(false);
		}
	}, [ensureAudioContext, stopSpeaking]);

	const getSnapshot = useCallback(
		(): CallSummary => ({
			startedAt: startedAtRef.current,
			durationSec: currentDurationSec(),
			entries: transcriptRef.current,
		}),
		[],
	);

	const endCall = useCallback((): CallSummary => {
		flushLiveUi();
		abortListening();
		stopSpeaking();
		return getSnapshot();
	}, [abortListening, flushLiveUi, getSnapshot, stopSpeaking]);

	const effectivePhase: VoicePhase =
		phase === "listening" || phase === "speaking" ? phase : botWorking || transcribing ? "thinking" : "idle";

	return {
		phase,
		effectivePhase,
		caption,
		notice,
		error: sendAction.error,
		canDictate,
		micMuted,
		speakerMuted,
		startedAt: startedAtRef.current,
		transcript,
		botWorking,
		transcribing,
		registerLevelTarget,
		handlePrimaryAction,
		toggleMicMute,
		toggleSpeakerMute,
		getSnapshot,
		endCall,
		startListening,
		stopSpeaking,
		ensureAudioContext,
	};
}
