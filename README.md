# Bots

A standalone Pi Roam app (`work.bots.app`) delivering a consumer-friendly multi-user Bots experience with animated Bloub SVG mascots (`@meowsora/bloub-core`), structured Memory v2, private personal profiles, and living interactive widgets/docs.

## Features

- **Bot = `SessionWorkspace` + `BotProfileKind` thing** — zero custom workspace kinds, 100% compatible with `Coding`.
- **Multi-user Spaces, Grouping & Consumer Mode:**
  - Automatically discovers accessible Spaces (`useRolePlaces`) and directly-shared bots; groups bots cleanly by Space in Sidebar & Home when spanning multiple Spaces (collapsing unnamed directly-shared bots under a single Shared group).
  - Consumer Mode (`BotsConsumerContext`, automatically active for non-root household members and toggleable in Settings for Pi-root admins) removes developer chrome:
    - Hides `Other chats`, `Coding` switcher, machine/folder setup, and `StartComposer`.
    - Replaces `ComposerFooterView` (scoped strictly to Consumer Mode) to hide location and token/cost figures while leaving `CodingApp` and `developerMode` untouched.
    - Replaces `SessionStripView` (scoped strictly to Consumer Mode) to keep Chat + open widget/document tabs (and any currently active pane so the user can always return to Chat or close it), hiding `Terminals`/`Debug`/`Changes`/`Files` and `New…` and collapsing to zero-chrome when empty.
    - Declutters `BotPanel` by tucking `ModelPicker` and `Personality` into a collapsed `Advanced options` disclosure in Consumer Mode while keeping `ModelPicker` at the top in `developerMode`.
  - Per-person tri-state pinning (`BotPinned`), Bot Rename in `BotPanel`, and clean brain isolation (`isolateBrain`).
  - Full **English (`en`)** and **Vietnamese (`vi`)** localization (pairs seamlessly with the optional `work.vi` Vietnamese shell plugin).
- **Memory v2 & Fail-Closed Personal Profile:**
  - SQLite-backed `bot-memories` (up to 50 notes / 240 chars / optional `until` expiry, secret-guarded, bounded `forget`) exposed via `scope: "main"` direct worker tools (`work__bots__tools__remember`, `work__bots__tools__forget`) strictly on Bot sessions.
  - **Speaker attribution (`about`)**: validates member names case-insensitively against known human session/space members while keeping `byPerson: "bot"` for worker writes.
  - **In-place updates**: `replaceId` on `remember`/`add`, secret-guarded `BotMemoryNotes.update`, and inline click-to-edit memory chips in `BotPanel` → **Memory**.
  - **Memory Saved Toast**: subtle 5s auto-dismissing toast with 1-tap **Undo** (`forget`) when a bot saves a new memory mid-chat.
  - Per-person private notes in **Settings → My profile** (`person-memories`) injected only into single-person private bots (`inspectSessionPrivacy` fails closed on shared Spaces and RPC reads).
- **Living Interactive Widgets & Shared Docs:**
  - 6 Vietnamese life templates (*Bếp Nhà*, *Trợ Lý Gia Đình*, *Du Lịch & Ăn Chơi*, *Tiếng Anh Giao Tiếp*, *Viết Lách & Caption*, *Sức Khỏe & Thói Quen*) plus *Jarvis* and *Scout*.
  - Bot identity prompt & templates guide bots to proactively build/open interactive HTML widgets (`pi__html_widgets__widget`) and shared Markdown documents (`pi__markdown_documents__document`) with iPhone Safari guardrails (`pi.state` flat keys, responsive viewport, `16px` inputs, `>=44px` tap targets).

## Optional Companion Plugins

- **`work.voice`** (zero hard dependency):
  - When installed, `work.bots` listens to `window` `"work.voice:phase"` events and reads `globalThis.__piWorkVoiceState?.getPhase?.(session)` to animate `BotMascot` live across listening, thinking, and speaking phases.
  - `BotPanel` renders the optional `work.voice.session-settings` component slot (`useComponent`) inside the **Identity** tab when available, and omits it cleanly when `work.voice` is absent.
- **`work.vi`** (optional): translates Pi Roam's core shell chrome alongside `work.bots`'s built-in `vi` catalog.

## Develop & Test

```sh
pi-roam plugin check .
PI_ROAM_MODULES='/Applications/Pi Roam.app/Contents/Resources/runtime/pi-roam/node_modules' \
PI_ROAM_NODE='/Applications/Pi Roam.app/Contents/Resources/runtime/node/bin/node' \
TSC=/opt/homebrew/bin/tsc \
bash scripts/test.sh
```
