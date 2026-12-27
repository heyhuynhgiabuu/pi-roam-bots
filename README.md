# Bots

A standalone Pi Roam app (`work.bots.app`) delivering a personal/work Bots experience (Grok Bot + Muse style) on top of native Pi Roam `1.12.0` primitives, with animated flat SVG mascots powered by `@meowsora/bloub-core`.

## Architecture

- **Bot = `SessionWorkspace` + `BotProfileKind` thing** (no custom workspace kind, 100% reversible in `Coding`).
- **Zero agent tools** (`work.safety` unaffected); lightweight `worker.ts` serves `VoiceMode` (`{ linger: false }`) to inject concise spoken-style guidance only while Realtime Voice Mode is active.
- **Composer-native Voice Mode:** `composerPart` (`controls` + `below`) places compact `[Dictate/Mute]` + `[Realtime Orb]` buttons directly beside Send across all sessions, with global `Settings → Voice` (`preferenceSection`) and local VieNeu-TTS / Cohere 2.0 MLX STT proxy.
- **Safe `ThisDevice` folder:** defaults to `~/pi-scratch/bots/<slug>` so `work.safety` never blocks tool calls.
- **Native unread tracking:** uses `SessionSummary.answeredAt` and `pi.sessions.read-at`.
- **Bloub mascots:** pure SVG via `@meowsora/bloub-core`, zero inline styles (CSP `style-src 'self'` clean), idle bots frozen at `frozenAt={0}` (0% CPU), `prefers-reduced-motion` respected.

## Develop & Test

```sh
PI_ROAM_MODULES='/Applications/Pi Roam.app/Contents/Resources/runtime/pi-roam/node_modules' \
PI_ROAM_NODE='/Applications/Pi Roam.app/Contents/Resources/runtime/node/bin/node' \
bash scripts/test.sh
```
