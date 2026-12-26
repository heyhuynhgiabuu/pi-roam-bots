import { drawnInput, inputAuthor, saidParts } from "@earendil-works/pi-roam/v1/harness";
import { POSES } from "@meowsora/bloub-core";
import type { BotAvatar, MascotRenderProps } from "./bot-status.ts";

export type VoicePhase = "idle" | "listening" | "thinking" | "speaking";
export type VoiceLang = "vi-VN" | "en-US";

/**
 * Maps a live Voice Mode phase to strictly valid `@meowsora/bloub-core` states & expressions.
 */
export function voicePhaseToMascotProps(
	phase: VoicePhase,
	avatar: Pick<BotAvatar, "expression">,
	opts?: { readonly reducedMotion?: boolean; readonly coarsePointer?: boolean },
): MascotRenderProps {
	const reduced = opts?.reducedMotion === true;
	const coarse = opts?.coarsePointer === true;

	switch (phase) {
		case "listening":
			return {
				state: "wide",
				expression: "attentive",
				frozenAt: reduced ? POSES.wide : undefined,
				follow: false,
				fps: 24,
			};
		case "thinking":
			return {
				state: "thinking",
				expression: "curious",
				frozenAt: reduced ? POSES.thinking : undefined,
				follow: false,
				fps: 24,
			};
		case "speaking":
			return {
				state: "play",
				expression: "happy",
				frozenAt: reduced ? POSES.play : undefined,
				follow: false,
				fps: 24,
			};
		case "idle":
			return {
				state: "idle",
				expression: avatar.expression,
				frozenAt: reduced || coarse ? 0 : undefined,
				follow: !reduced && !coarse,
				fps: 30,
			};
	}
}

type AssistantContentPart = {
	readonly type?: unknown;
	readonly text?: unknown;
};

type AssistantModelMessage = {
	readonly role?: unknown;
	readonly stopReason?: unknown;
	readonly timestamp?: unknown;
	readonly content?: readonly AssistantContentPart[];
};

type ConversationEntryLike = {
	readonly kind?: unknown;
	readonly model?: readonly AssistantModelMessage[];
};

/**
 * Extracts the newest completed assistant text reply from an `AgentConversation.entries` page.
 * Mirrors `plugins/sessions/session-control.ts:finalAnswer` and scans from the end because
 * `entries({ order: "descending" })` returns items oldest-first.
 */
export function latestFinalAssistantReply(
	items: readonly unknown[],
): { readonly text: string; readonly at: number } | undefined {
	for (let i = items.length - 1; i >= 0; i--) {
		const raw = items[i];
		if (raw === null || typeof raw !== "object") continue;
		const entry = raw as ConversationEntryLike;
		if (entry.kind !== "pi.assistant") continue;
		const message = entry.model?.[0];
		if (message?.role !== "assistant" || message.stopReason !== "stop") continue;
		if (!Array.isArray(message.content)) continue;
		const text = message.content
			.flatMap((part) => (part?.type === "text" && typeof part.text === "string" ? [part.text] : []))
			.join("")
			.trim();
		if (text.length === 0) continue;
		const at = typeof message.timestamp === "number" && Number.isFinite(message.timestamp) ? message.timestamp : 0;
		return { text, at };
	}
	return undefined;
}

/**
 * Converts a markdown assistant reply into clean spoken prose for `speechSynthesis`.
 */
export function stripMarkdownForSpeech(markdown: string): string {
	return markdown
		.replace(/```[\s\S]*?```/g, " Code block omitted. ")
		.replace(/`([^`]+)`/g, "$1")
		.replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1")
		.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
		.replace(/https?:\/\/\S+/g, "")
		.replace(/^\s{0,3}#{1,6}\s+/gm, "")
		.replace(/^\s*>\s?/gm, "")
		.replace(/^\s*[-*+]\s+/gm, "")
		.replace(/^\s*\d+\.\s+/gm, "")
		.replace(/^\s*\|?[-:\s|]+\|?\s*$/gm, " ")
		.replace(/\|/g, ", ")
		.replace(/(\*\*|__|\*|_|~~)/g, "")
		.replace(/[ \t]+/g, " ")
		.replace(/\n{2,}/g, "\n")
		.trim();
}

/**
 * Splits clean spoken text into short chunks (`<= maxLen`) along sentence/paragraph boundaries
 * to prevent Safari/Chrome `speechSynthesis` stalls on long utterances.
 */
export function chunkSpeechText(text: string, maxLen = 200): readonly string[] {
	const clean = text.trim();
	if (clean.length === 0) return [];
	if (clean.length <= maxLen) return [clean];

	const chunks: string[] = [];
	const paragraphs = clean.split(/\n+/).map((p) => p.trim()).filter((p) => p.length > 0);

	for (const para of paragraphs) {
		if (para.length <= maxLen) {
			chunks.push(para);
			continue;
		}
		let rest = para;
		while (rest.length > maxLen) {
			const slice = rest.slice(0, maxLen + 1);
			let splitAt = -1;
			for (const sep of [". ", "! ", "? ", "; ", ", "]) {
				const idx = slice.lastIndexOf(sep);
				if (idx >= Math.floor(maxLen * 0.4)) {
					splitAt = Math.max(splitAt, idx + 1);
				}
			}
			if (splitAt === -1) {
				const spaceIdx = slice.lastIndexOf(" ");
				splitAt = spaceIdx >= Math.floor(maxLen * 0.4) ? spaceIdx : maxLen;
			}
			const head = rest.slice(0, splitAt).trim();
			if (head.length > 0) chunks.push(head);
			rest = rest.slice(splitAt).trim();
		}
		if (rest.length > 0) chunks.push(rest);
	}

	return chunks;
}

/**
 * Converts little-endian signed 16-bit PCM bytes into normalized Float32 audio samples `[-1, 1]`.
 * Clamps odd trailing byte lengths safely.
 */
export function pcm16ToFloat32(bytes: Uint8Array): Float32Array {
	const count = Math.floor(bytes.byteLength / 2);
	const out = new Float32Array(count);
	const view = new DataView(bytes.buffer, bytes.byteOffset, count * 2);
	for (let i = 0; i < count; i++) {
		out[i] = view.getInt16(i * 2, true) / 32768;
	}
	return out;
}

/**
 * Downsamples mono Float32 PCM chunks from `inputSampleRate` to 16 kHz mono s16le WAV
 * with a valid 44-byte RIFF/WAVE header.
 */
export function encodeWav16kMono(chunks: readonly Float32Array[], inputSampleRate: number): Uint8Array {
	const targetRate = 16_000;
	let totalInput = 0;
	for (const c of chunks) totalInput += c.length;
	const merged = new Float32Array(totalInput);
	let pos = 0;
	for (const c of chunks) {
		merged.set(c, pos);
		pos += c.length;
	}

	const ratio = inputSampleRate > 0 ? inputSampleRate / targetRate : 1;
	const outLen = Math.max(0, Math.floor(totalInput / ratio));
	const dataBytes = outLen * 2;
	const buffer = new ArrayBuffer(44 + dataBytes);
	const view = new DataView(buffer);

	// RIFF header
	view.setUint32(0, 0x52494646, false); // "RIFF"
	view.setUint32(4, 36 + dataBytes, true);
	view.setUint32(8, 0x57415645, false); // "WAVE"
	// fmt chunk
	view.setUint32(12, 0x666d7420, false); // "fmt "
	view.setUint32(16, 16, true);
	view.setUint16(20, 1, true); // PCM
	view.setUint16(22, 1, true); // mono
	view.setUint32(24, targetRate, true);
	view.setUint32(28, targetRate * 2, true);
	view.setUint16(32, 2, true);
	view.setUint16(34, 16, true);
	// data chunk
	view.setUint32(36, 0x64617461, false); // "data"
	view.setUint32(40, dataBytes, true);

	for (let i = 0; i < outLen; i++) {
		let sample = 0;
		if (totalInput > 0) {
			const start = Math.floor(i * ratio);
			const end = Math.min(totalInput, Math.max(start + 1, Math.ceil((i + 1) * ratio)));
			let sum = 0;
			for (let j = start; j < end; j++) sum += merged[j]!;
			sample = sum / (end - start);
		}
		const clamped = Math.max(-1, Math.min(1, sample));
		view.setInt16(44 + i * 2, clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767), true);
	}
	return new Uint8Array(buffer);
}

/**
 * Splits incoming PCM s16le bytes into an even-length chunk plus an optional 1-byte carryover
 * so TCP/HTTP chunk boundaries splitting a 16-bit sample never corrupt audio into static.
 */
export function splitEvenPcmBytes(
	chunk: Uint8Array,
	pendingByte: Uint8Array | null,
): { readonly even: Uint8Array; readonly pendingByte: Uint8Array | null } {
	const merged =
		pendingByte !== null && pendingByte.byteLength > 0
			? (() => {
					const out = new Uint8Array(pendingByte.byteLength + chunk.byteLength);
					out.set(pendingByte, 0);
					out.set(chunk, pendingByte.byteLength);
					return out;
				})()
			: chunk;

	if (merged.byteLength < 2) {
		return { even: new Uint8Array(0), pendingByte: merged.byteLength === 1 ? merged.slice() : null };
	}
	if (merged.byteLength % 2 === 1) {
		return {
			even: merged.subarray(0, merged.byteLength - 1),
			pendingByte: merged.slice(merged.byteLength - 1),
		};
	}
	return { even: merged, pendingByte: null };
}

export type CommittedAssistantEntry = {
	readonly id: number;
	readonly text: string;
	readonly stopReason: string;
};

export type CommittedUserEntry = {
	readonly id: number;
	readonly text: string;
};

export type LiveAssistantGeneration = {
	readonly attempt: number;
	readonly text: string;
	readonly closed: boolean;
};

export type LiveAssistantSnapshot = {
	readonly committed: readonly CommittedAssistantEntry[];
	readonly committedUsers: readonly CommittedUserEntry[];
	readonly maxEntryId: number;
	readonly live: LiveAssistantGeneration | undefined;
};

function extractAssistantText(message: AssistantModelMessage | undefined): {
	readonly text: string;
	readonly closed: boolean;
} {
	if (message?.role !== "assistant" || !Array.isArray(message.content)) {
		return { text: "", closed: false };
	}
	const textParts = message.content.flatMap((part) =>
		part?.type === "text" && typeof part.text === "string" ? [part.text] : [],
	);
	const lastType = message.content.at(-1)?.type;
	return {
		text: textParts.join("\n"),
		closed: textParts.length > 0 && lastType !== "text",
	};
}

/**
 * Extracts committed assistant & human-user entries and the currently streaming generation from
 * an `AgentConversation.can.read.view` snapshot.
 */
export function extractLiveAssistantSnapshot(view: unknown): LiveAssistantSnapshot {
	if (view === null || typeof view !== "object") {
		return { committed: [], committedUsers: [], maxEntryId: -1, live: undefined };
	}
	const v = view as {
		readonly entries?: readonly {
			readonly id?: unknown;
			readonly kind?: unknown;
			readonly data?: unknown;
			readonly model?: readonly AssistantModelMessage[];
		}[];
		readonly docs?: Readonly<
			Record<
				string,
				{
					readonly generation?: {
						readonly attempt?: unknown;
						readonly message?: AssistantModelMessage;
					};
				}
			>
		>;
	};

	const committed: CommittedAssistantEntry[] = [];
	const committedUsers: CommittedUserEntry[] = [];
	let maxEntryId = -1;

	if (Array.isArray(v.entries)) {
		for (const entry of v.entries) {
			if (typeof entry?.id === "number") {
				maxEntryId = Math.max(maxEntryId, entry.id);
			}
			const msg = entry?.model?.[0];
			if (typeof entry?.id !== "number") continue;

			if (msg?.role === "assistant") {
				const { text } = extractAssistantText(msg);
				const stopReason = typeof msg.stopReason === "string" ? msg.stopReason : "";
				committed.push({ id: entry.id, text, stopReason });
				continue;
			}

			if (msg?.role === "user" && Array.isArray(msg.content) && typeof entry.kind === "string") {
				const harnessEntry = { kind: entry.kind, data: entry.data };
				if (inputAuthor(harnessEntry)?.kind === "person" && drawnInput(harnessEntry) === undefined) {
					const userParts = saidParts(
						msg.content as readonly { readonly type?: unknown; readonly text?: unknown }[],
						harnessEntry,
					);
					const text = userParts
						.flatMap((part) => (part?.type === "text" && typeof part.text === "string" ? [part.text] : []))
						.join("\n")
						.trim();
					if (text.length > 0) {
						committedUsers.push({ id: entry.id, text });
					}
				}
			}
		}
	}

	let live: LiveAssistantGeneration | undefined;
	const gen = v.docs?.["pi.live"]?.generation;
	if (gen?.message?.role === "assistant") {
		const { text, closed } = extractAssistantText(gen.message);
		const attempt = typeof gen.attempt === "number" ? gen.attempt : 0;
		live = { attempt, text, closed };
	}
	return { committed, committedUsers, maxEntryId, live };
}

/**
 * Incrementally extracts completed sentences from raw markdown text starting at `spokenOffset`.
 * Operates on raw offsets so closing markdown delimiters never shift earlier cursors,
 * and avoids splitting inside fenced code blocks, unclosed links, decimals, or list numbers.
 */
export function extractReadySentences(
	rawText: string,
	spokenOffset: number,
	flushRemainder: boolean,
): { readonly sentences: readonly string[]; readonly nextOffset: number } {
	const safeStart = Math.max(0, Math.min(spokenOffset, rawText.length));
	const tail = rawText.slice(safeStart);
	if (tail.length === 0) return { sentences: [], nextOffset: safeStart };

	const sentences: string[] = [];
	let cursor = 0;

	// Track whether we are inside a fenced code block starting from the beginning of rawText.
	const prefixFences = (rawText.slice(0, safeStart).match(/```/g) ?? []).length;
	let inCodeFence = prefixFences % 2 === 1;
	let openBrackets = 0;

	for (let i = 0; i < tail.length; i++) {
		if (tail.startsWith("```", i)) {
			inCodeFence = !inCodeFence;
			i += 2;
			continue;
		}
		if (inCodeFence) continue;

		const ch = tail[i]!;
		if (ch === "[") {
			openBrackets += 1;
			continue;
		}
		if (ch === "]" && openBrackets > 0) {
			openBrackets -= 1;
			continue;
		}
		if (openBrackets > 0) continue;

		const next = tail[i + 1];
		const prev = i > 0 ? tail[i - 1] : "";
		const isNewlineBreak = ch === "\n";
		const isSentencePunct =
			(ch === "." || ch === "!" || ch === "?") &&
			(next === " " || next === "\n" || next === "\t" || (flushRemainder && next === undefined));

		if (!isNewlineBreak && !isSentencePunct) continue;

		// Skip decimals / version numbers like "3.14" or "v0.5" and numbered lists like "1. "
		if (ch === ".") {
			if (/\d/.test(prev) && (next === " " || next === "\t") && i - cursor <= 4) continue;
			if (/\d/.test(prev) && next !== undefined && /\d/.test(next)) continue;
		}

		const candidate = tail.slice(cursor, i + 1);
		const trimmedLen = candidate.trim().length;
		if (isNewlineBreak ? trimmedLen < 28 : trimmedLen < 18) continue;

		const clean = stripMarkdownForSpeech(candidate).replace(/\s+/g, " ").trim();
		if (clean.length > 0) sentences.push(clean);
		cursor = i + 1;
	}

	if (flushRemainder && cursor < tail.length) {
		const rest = stripMarkdownForSpeech(tail.slice(cursor)).replace(/\s+/g, " ").trim();
		if (rest.length > 0) sentences.push(rest);
		cursor = tail.length;
	}

	return { sentences, nextOffset: safeStart + cursor };
}

const HALLUCINATION_PATTERNS: readonly RegExp[] = [
	/^[\s.,!?;:\-–—…'"()[\]]*$/,
	/^(cảm ơn (các bạn )?đã (xem|theo dõi|lắng nghe)[\s.!]*)$/i,
	/^(hẹn gặp lại[\s.!]*)$/i,
	/^(thank you( for watching)?[\s.!]*)$/i,
	/^(thanks for watching[\s.!]*)$/i,
	/^(subscribe[\s.!]*)$/i,
	/^(you[\s.!]*)$/i,
];

/** Filters empty strings and common Whisper silence/noise hallucinations before auto-sending. */
export function isWhisperHallucination(text: string): boolean {
	const trimmed = text.trim();
	if (trimmed.length === 0) return true;
	return HALLUCINATION_PATTERNS.some((re) => re.test(trimmed));
}

/** Formats elapsed call duration in `m:ss` (clamping invalid/negative values to `0:00`). */
export function formatCallDuration(seconds: number): string {
	const safe = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
	const mins = Math.floor(safe / 60);
	const secs = safe % 60;
	return `${mins}:${secs.toString().padStart(2, "0")}`;
}

/** Derives a compact display label for the active STT backend. */
export function deriveSttEngineLabel(model: string, available: boolean): string {
	if (!available) return "Browser";
	if (/cohere/i.test(model)) return "Cohere MLX";
	if (/whisper/i.test(model)) return "Whisper";
	return "Local STT";
}

/** Produces a concise single-line summary from recorded call transcript entries. */
export function summarizeTranscript(
	entries: readonly { readonly role: "user" | "assistant"; readonly text: string }[],
	maxChars = 110,
): string {
	for (let i = entries.length - 1; i >= 0; i--) {
		const cleaned = entries[i]!.text.replace(/\s+/g, " ").trim();
		if (cleaned.length === 0) continue;
		if (cleaned.length <= maxChars) return cleaned;
		return `${cleaned.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…`;
	}
	return "";
}
