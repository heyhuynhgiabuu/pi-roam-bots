# Bots

A standalone Pi Roam app (`work.bots.app`) delivering a consumer-friendly multi-user Bots experience with animated Bloub SVG mascots (`@meowsora/bloub-core`), structured memory, private personal profiles, and composer-native Realtime Voice Mode.

## Features

- **Bot = `SessionWorkspace` + `BotProfileKind` thing** — zero custom workspace kinds, 100% compatible with `Coding`.
- **Multi-user Spaces & Consumer Mode:**
  - Automatically discovers accessible Spaces (`useRolePlaces`) and directly-shared bots; Archive/Delete/Create/Duplicate act on each bot's owning Space.
  - Consumer Mode automatically hides developer chrome (`Other chats`, `Coding` switcher, machine/folder picker, `StartComposer`) for non-root household members, with full **Vietnamese (`vi`)** and **English (`en`)** translations.
  - Per-person tri-state pinning (`BotPinned`) and cross-device synced bot voice (`BotVoice`).
  - Clean brain isolation (`isolateBrain`) suppresses developer `AGENTS.md`, skills, and templates on consumer bots.
- **Structured Bot Memory & Fail-Closed Personal Profile:**
  - SQLite-backed `bot-memories` (up to 50 notes / 240 chars / optional `until` expiry, secret-guarded, bounded `forget`) exposed via `scope: "main"` direct worker tools (`work__bots__tools__remember`, `work__bots__tools__forget`) strictly on Bot sessions.
  - Per-person private notes in **Settings → My profile** (`person-memories`) injected only into single-person private bots (`inspectSessionPrivacy` fails closed on shared Spaces and RPC reads).
- **Muse AI-Inspired Bot Experience:**
  - 6 ready-made Vietnamese life templates (*Bếp Nhà*, *Trợ Lý Gia Đình*, *Du Lịch & Ăn Chơi*, *Tiếng Anh Giao Tiếp*, *Viết Lách & Caption*, *Sức Khỏe & Thói Quen*) plus *Jarvis* and *Scout*.
  - Empty-session Welcome Card with animated Bloub mascot and 3 tappable starter chips.
  - 3-tab Bot Panel (**Identity** with native `<ModelPicker />`, **Memory** chips with 1-tap delete, and **Share & More** with native `<ManageDialog />`).
- **Minimalist Composer-Native Voice (`composerPart`):**
  - Compact `[Dictate]` + `[Realtime Orb]` beside Send (`↑`), B1-hybrid barge-in, live tool progress narration, early first-clause TTS streaming, Smart Bilingual (`Auto VI + EN`), and live Bloub mascot sync.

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

## Develop & Test

```sh
PI_ROAM_MODULES='/Applications/Pi Roam.app/Contents/Resources/runtime/pi-roam/node_modules' \
PI_ROAM_NODE='/Applications/Pi Roam.app/Contents/Resources/runtime/node/bin/node' \
bash scripts/test.sh
```
