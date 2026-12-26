import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { EXPRESSIONS, POSES, STATES } from "@meowsora/bloub-core";
import {
	chunkSpeechText,
	deriveSttEngineLabel,
	encodeWav16kMono,
	extractLiveAssistantSnapshot,
	extractReadySentences,
	formatCallDuration,
	isWhisperHallucination,
	latestFinalAssistantReply,
	pcm16ToFloat32,
	splitEvenPcmBytes,
	stripMarkdownForSpeech,
	summarizeTranscript,
	voicePhaseToMascotProps,
} from "../voice-helpers.ts";

const VALID_STATES = new Set<string>(STATES.map((s) => s.id));
const VALID_EXPRESSIONS = new Set<string>(EXPRESSIONS.map((e) => e.id));

describe("voice-helpers", () => {
	it("maps every voice phase to valid Bloub states and expressions and respects reducedMotion", () => {
		for (const phase of ["idle", "listening", "thinking", "speaking"] as const) {
			const live = voicePhaseToMascotProps(phase, { expression: "curious" });
			assert.ok(VALID_STATES.has(live.state), `invalid Bloub state "${live.state}" for ${phase}`);
			assert.ok(VALID_EXPRESSIONS.has(live.expression), `invalid Bloub expression "${live.expression}" for ${phase}`);
			if (phase !== "idle") assert.equal(live.follow, false);

			const reduced = voicePhaseToMascotProps(phase, { expression: "curious" }, { reducedMotion: true });
			assert.notEqual(reduced.frozenAt, undefined, `reducedMotion must freeze ${phase}`);
			assert.equal(reduced.follow, false);
		}
		assert.equal(voicePhaseToMascotProps("listening", { expression: "curious" }, { reducedMotion: true }).frozenAt, POSES.wide);
		assert.equal(voicePhaseToMascotProps("speaking", { expression: "curious" }, { reducedMotion: true }).frozenAt, POSES.play);
		assert.equal(voicePhaseToMascotProps("idle", { expression: "curious" }, { coarsePointer: true }).frozenAt, 0);
	});

	it("extracts newest completed assistant text reply while skipping thinking, tool calls, and aborted runs", () => {
		const items = [
			{
				kind: "pi.assistant",
				model: [
					{
						role: "assistant",
						stopReason: "stop",
						timestamp: 1000,
						content: [{ type: "text", text: "Older answer." }],
					},
				],
			},
			{
				kind: "pi.assistant",
				model: [
					{
						role: "assistant",
						stopReason: "stop",
						timestamp: 2000,
						content: [
							{ type: "thinking", thinking: "secret reasoning" },
							{ type: "text", text: "Newest final answer." },
						],
					},
				],
			},
			{
				kind: "pi.assistant",
				model: [
					{
						role: "assistant",
						stopReason: "toolUse",
						timestamp: 3000,
						content: [{ type: "text", text: "Running a tool..." }],
					},
				],
			},
			{
				kind: "pi.assistant",
				model: [
					{
						role: "assistant",
						stopReason: "aborted",
						timestamp: 4000,
						content: [{ type: "text", text: "Partial aborted text" }],
					},
				],
			},
		];

		const reply = latestFinalAssistantReply(items);
		assert.deepEqual(reply, { text: "Newest final answer.", at: 2000 });
		assert.equal(latestFinalAssistantReply([]), undefined);
	});

	it("strips markdown syntax, code fences, and URLs cleanly for speech synthesis", () => {
		const md = [
			"## Summary",
			"- Check [Pi Roam](https://example.com/pi-roam) and https://example.com/raw",
			"Run `pi-roam apply` now.",
			"```ts",
			"const x = 1;",
			"```",
			"**Done!**",
		].join("\n");

		const clean = stripMarkdownForSpeech(md);
		assert.ok(clean.includes("Summary"));
		assert.ok(clean.includes("Check Pi Roam"));
		assert.ok(clean.includes("Run pi-roam apply now."));
		assert.ok(clean.includes("Code block omitted."));
		assert.ok(clean.includes("Done!"));
		assert.equal(clean.includes("https://"), false);
		assert.equal(clean.includes("const x = 1"), false);
		assert.equal(clean.includes("**"), false);
	});

	it("chunks long prose along sentence boundaries without dropping trailing text", () => {
		const text =
			"First sentence is clear and concise. Second sentence adds important details about the bot. Third sentence finishes the thought cleanly without being lost.";
		const chunks = chunkSpeechText(text, 80);
		assert.ok(chunks.length >= 2);
		for (const chunk of chunks) {
			assert.ok(chunk.length <= 80, `chunk too long: ${chunk.length}`);
		}
		assert.equal(chunks.join(" "), text);
		assert.deepEqual(chunkSpeechText("   "), []);
	});

	it("converts s16le PCM bytes to normalized Float32 samples and clamps odd trailing bytes", () => {
		const raw = new Uint8Array([0x00, 0x00, 0xff, 0x7f, 0x00, 0x80, 0xaa]); // 0, 32767, -32768, plus odd byte
		const samples = pcm16ToFloat32(raw);
		assert.equal(samples.length, 3);
		assert.equal(samples[0], 0);
		assert.ok(Math.abs(samples[1]! - 32767 / 32768) < 1e-6);
		assert.equal(samples[2], -1);
	});

	it("encodes 48kHz Float32 chunks into a valid 16kHz mono RIFF WAVE buffer", () => {
		const chunk = new Float32Array(4800); // 0.1s at 48kHz -> 1600 samples at 16kHz
		chunk.fill(0.5);
		const wav = encodeWav16kMono([chunk], 48_000);
		assert.equal(wav.byteLength, 44 + 1600 * 2);
		assert.equal(String.fromCharCode(wav[0]!, wav[1]!, wav[2]!, wav[3]!), "RIFF");
		assert.equal(String.fromCharCode(wav[8]!, wav[9]!, wav[10]!, wav[11]!), "WAVE");
		const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
		assert.equal(view.getUint32(24, true), 16_000); // sample rate
		assert.equal(view.getUint16(22, true), 1); // mono
		assert.equal(view.getUint16(34, true), 16); // 16-bit
	});

	it("preserves odd trailing PCM byte across streaming HTTP chunks", () => {
		const c1 = new Uint8Array([0x00, 0x00, 0xff]);
		const r1 = splitEvenPcmBytes(c1, null);
		assert.deepEqual([...r1.even], [0x00, 0x00]);
		assert.deepEqual([...(r1.pendingByte ?? [])], [0xff]);

		const c2 = new Uint8Array([0x7f, 0x00, 0x80]);
		const r2 = splitEvenPcmBytes(c2, r1.pendingByte);
		assert.deepEqual([...r2.even], [0xff, 0x7f, 0x00, 0x80]);
		assert.equal(r2.pendingByte, null);
	});

	it("extracts committed and live streaming assistant text while skipping thinking/tools", () => {
		const snap = extractLiveAssistantSnapshot({
			entries: [
				{
					id: 10,
					model: [
						{
							role: "assistant",
							stopReason: "stop",
							content: [
								{ type: "thinking", thinking: "hidden" },
								{ type: "text", text: "First reply." },
							],
						},
					],
				},
			],
			docs: {
				"pi.live": {
					generation: {
						attempt: 2,
						message: {
							role: "assistant",
							content: [
								{ type: "text", text: "Streaming sentence one. Streaming two" },
								{ type: "toolCall", name: "bash" },
							],
						},
					},
				},
			},
		});
		assert.deepEqual(snap.committed, [{ id: 10, text: "First reply.", stopReason: "stop" }]);
		assert.deepEqual(snap.live, {
			attempt: 2,
			text: "Streaming sentence one. Streaming two",
			closed: true,
		});
	});

	it("splits streaming markdown incrementally without shifting raw offsets or breaking code/decimals", () => {
		const r1 = extractReadySentences("Version v0.5 is ready. Now checking ```ts\nconst x = 1.2;\n``` done", 0, false);
		assert.deepEqual(r1.sentences, ["Version v0.5 is ready."]);

		const r2 = extractReadySentences(
			"Version v0.5 is ready. Now checking ```ts\nconst x = 1.2;\n``` done!",
			r1.nextOffset,
			true,
		);
		assert.equal(r2.sentences.length, 1);
		assert.ok(r2.sentences[0]!.includes("Code block omitted."));
		assert.ok(r2.sentences[0]!.includes("done!"));
	});

	it("filters common Whisper silence hallucinations while keeping real replies", () => {
		assert.equal(isWhisperHallucination(""), true);
		assert.equal(isWhisperHallucination("..."), true);
		assert.equal(isWhisperHallucination("Cảm ơn các bạn đã xem."), true);
		assert.equal(isWhisperHallucination("Thank you."), true);
		assert.equal(isWhisperHallucination("Chào Jarvis, kiểm tra giúp tao."), false);
	});

	it("formats call durations, derives STT engine labels, and summarizes transcripts", () => {
		assert.equal(formatCallDuration(-5), "0:00");
		assert.equal(formatCallDuration(6), "0:06");
		assert.equal(formatCallDuration(125), "2:05");

		assert.equal(deriveSttEngineLabel("mlx-community/cohere-transcribe-2.0-nano-bf16", true), "Cohere MLX");
		assert.equal(deriveSttEngineLabel("Systran/faster-whisper-small", true), "Whisper");
		assert.equal(deriveSttEngineLabel("custom-model", true), "Local STT");
		assert.equal(deriveSttEngineLabel("mlx-community/cohere-transcribe-2.0-nano-bf16", false), "Browser");

		assert.equal(summarizeTranscript([]), "");
		assert.equal(
			summarizeTranscript([
				{ role: "user", text: "Kiểm tra server" },
				{ role: "assistant", text: "Tất cả đều ổn hết rồi ạ." },
			]),
			"Tất cả đều ổn hết rồi ạ.",
		);
		assert.equal(summarizeTranscript([{ role: "assistant", text: "a".repeat(50) }], 10), "aaaaaaaaa…");
	});

	it("box-averages WAV downsampling at 48kHz, 44.1kHz, and 16kHz and coalesces short newline lines", () => {
		for (const sr of [48_000, 44_100, 16_000]) {
			const c = new Float32Array(Math.floor(sr * 0.1));
			c.fill(0.5);
			const wav = encodeWav16kMono([c], sr);
			assert.ok(wav.byteLength > 44);
			const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
			assert.equal(view.getUint32(24, true), 16_000);
		}

		// Short newline line (< 28 chars) coalesces into next sentence as a single space-joined TTS chunk
		const r1 = extractReadySentences("Rồi, hiểu.\nTao kiểm tra ngay đây cho mày.", 0, true);
		assert.equal(r1.sentences.length, 1);
		assert.equal(r1.sentences[0], "Rồi, hiểu. Tao kiểm tra ngay đây cho mày.");
		assert.equal(chunkSpeechText(r1.sentences[0]!, 140).length, 1);

		// maxEntryId covers all roles and user entries strip harness sender headers via saidParts
		const snap = extractLiveAssistantSnapshot({
			entries: [
				{
					id: 5,
					kind: "pi.harness.input",
					data: { author: { kind: "person", name: "Admin" }, digest: false, mentionCount: 0 },
					model: [
						{
							role: "user",
							content: [
								{ type: "text", text: "Admin:" },
								{ type: "text", text: "Hello Jarvis" },
							],
						},
					],
				},
				{ id: 9, kind: "other", model: [{ role: "toolResult", content: [] }] },
			],
		});
		assert.equal(snap.maxEntryId, 9);
		assert.deepEqual(snap.committedUsers, [{ id: 5, text: "Hello Jarvis" }]);
	});
});
