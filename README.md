# Bots

A standalone Pi Roam app (`work.bots.app`) delivering a personal & work Bots experience with animated Bloub SVG mascots (`@meowsora/bloub-core`) and composer-native Realtime Voice Mode.

## Features

- **Bot = `SessionWorkspace` + `BotProfileKind` thing** — zero custom workspace kinds, 100% reversible in `Coding`.
- **Zero agent tools** (`work.safety` unaffected); lightweight `worker.ts` serves `VoiceMode` (`{ linger: false }`) to inject spoken-style prompt instructions only while Realtime Voice runs.
- **Minimalist Composer-Native Voice (`composerPart`):**
  - **Idle:** compact `[Dictate]` + `[Realtime Orb]` beside Send (`↑`).
  - **Active Realtime:** chat stays completely unobstructed with one calm status bar below the composer (live status/caption, **Stop speaking** while reading, and **End**).
  - **Automatic Under the Hood:** B1-hybrid barge-in (instant headset hard-cut + speaker echo rejection & duck-confirm), live research/tool progress narration (`pi.live.tools` & `nestedTools`), early first-clause TTS streaming, subtle earcons, Smart Bilingual (`Auto VI + EN`), and live Bloub mascot sync.
- **Safe `ThisDevice` folder:** defaults to `~/pi-scratch/bots/<slug>`.

## Local Voice Setup (Optional)

Without local daemons, Voice Mode automatically falls back to browser Web Speech & `speechSynthesis`. For low-latency local Vietnamese/English neural voice, run loopback OpenAI-compatible TTS/STT daemons and create `~/.pi/work-bots-voice.json`:

```json
{
  "tts": {
    "provider": "vieneu",
    "url": "http://127.0.0.1:18420",
    "model": "vieneu-v3-turbo",
    "defaultVoice": "Hải Đăng",
    "sampleRate": 24000
  },
  "stt": {
    "url": "http://127.0.0.1:18421",
    "model": "nativ-community/cohere-transcribe-2.0-8bit"
  }
}
```

- Only loopback HTTP origins (`127.0.0.1`, `localhost`, `::1`) are allowed (enforced in `voice-server.ts`).
- `provider: "vieneu"` supports streaming `pcm_s16le` as well as `audio/mpeg` (e.g. dual-engine VieNeu + Edge Neural TTS). `provider: "openai"` requests `mp3`.
- Verify health: `curl http://127.0.0.1:18420/health && curl http://127.0.0.1:18421/health`.
- Configure Voice, Language (`Auto / Tiếng Việt / English`), Microphone, and Volume in **Settings → Voice** or the **Bot Panel → Voice** tab.

## Develop & Test

```sh
PI_ROAM_MODULES='/Applications/Pi Roam.app/Contents/Resources/runtime/pi-roam/node_modules' \
PI_ROAM_NODE='/Applications/Pi Roam.app/Contents/Resources/runtime/node/bin/node' \
bash scripts/test.sh
```
