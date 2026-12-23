# SideCue

![CI](https://github.com/yuheng-66/sidecue/actions/workflows/ci.yml/badge.svg)
![Node.js 18+](https://img.shields.io/badge/Node.js-18%2B-339933?logo=node.js&logoColor=white)
![Electron](https://img.shields.io/badge/Desktop-Electron%20%2B%20Tailscale-47848F?logo=electron&logoColor=white)
![License: MIT](https://img.shields.io/badge/License-MIT-blue)

Real-time bilingual meeting & lecture captioning (`EN → zh-TW`) and a zero-button iPhone / iPad Safari companion running headlessly from your Mac over Tailscale.

![SideCue Dual-Screen Demo](./assets/demo.gif)

**[🌐 Try Interactive Web Simulator](https://yuheng-66.github.io/sidecue/)** · **[▶ Watch Demo Video with Audio (1280×720 MP4)](./assets/demo.mp4)** · **[Architecture & Security](./docs/ARCHITECTURE.md)**

*Dual-screen setup demo (synthesized English voice & generic text): Mac running Google Meet with Menu Bar `🎙 BlackHole 2ch` capture, plus an iPhone mounted on the screen edge receiving live updates over Tailscale.*

---

## Key Features

- **Gap-free continuous capture**: Single `48 kbps` Opus `MediaRecorder` stream with `2.5s` cumulative live snapshots and `1.3s` pause finalization — no mid-word cuts.
- **Anti-flicker translation & optional speaking practice**: Uses `gemini-3.1-flash-lite` (with safe `thinkingBudget` gating & `400` fallback) to push live `zh-TW` captions, plus an optional Practice Mode for concise 2–3 sentence speaking prompts and 3–5 keywords grounded in local notes.
- **Headless Mac + zero-button mobile UI**: Runs quietly in the macOS Menu Bar (`🎙`), streams over WireGuard-encrypted Tailscale (`192-bit` token, `401` unauth, offline SVG QR), and fits cleanly on a single white Safari screen with zero scrolling.
- **Local-first BYOK privacy**: API keys (`.env`) and hot-reloaded `profile.md` stay strictly on your machine; defaults to `Caption Only` mode.

---

## Quick Start

Requires Node.js `18+` and a Google Gemini API key (or Groq / OpenAI / Anthropic / DeepSeek / Z.ai / local Ollama).

```bash
git clone https://github.com/yuheng-66/sidecue.git
cd sidecue
npm ci
npm start
```

Headless Mac Menu Bar + Tailscale mode:

```bash
env -u ELECTRON_RUN_AS_NODE npx electron . --tray --autolisten --companion=tailscale
```

- **Audio loopback**: Install [BlackHole 2ch](https://existential.audio/blackhole/) on macOS (Multi-Output Device with your headphones/speakers), or enable Stereo Mix / VB-Cable on Windows.
- **Optional local files (gitignored)**: Copy `.env.example` → `.env` and `profile.example.md` → `profile.md`.
- **Sharing & packaging**: See [`docs/SHARING_GUIDE.md`](./docs/SHARING_GUIDE.md) for `.dmg` / `.exe` builds.

---

## Architecture

```text
Mac Desktop (Electron · Menu Bar 🎙 · BlackHole 2ch)
 └── Continuous MediaRecorder (48 kbps Opus, 2.5s snapshots, 1.3s pause)
      ├── STT + Live zh-TW Translate (gemini-3.1-flash-lite, coalesced & abortable)
      ├── Reply Generator (2–3 sentences + keywords, grounded in local profile.md)
      └── HTTP + SSE Server (127.0.0.1 / Tailscale CGNAT, 192-bit token, offline QR)
           └── iPhone / iPad Safari (zero-button white single-screen display)
```

---

## Verified Benchmarks (`2026-12-19`, macOS arm64 · Free-Tier Gemini)

| Flow | Model | Latency |
| --- | --- | --- |
| Full 17.5s EN seminar speech STT | `gemini-3.1-flash-lite` | **1.48 s** |
| ZH technical talk STT | `gemini-3.1-flash-lite` | **1.39 s** |
| Live `zh-TW` incremental translation | `gemini-3.1-flash-lite` | **0.66 s** |
| Practice-mode summary prompt (36 words) + 4 keywords | `gemini-3.1-flash-lite` | **1.09 s** |

Automated checks: `node --check main.js preload.js lib/*.js` (exit `0`) · `npm test` (**20/20 pass**).

---

## Notes & License

Intended for live bilingual accessibility in consented meetings, seminars, and personal speaking practice (visible window, no automatic TTS). Prefer Tailscale over unencrypted LAN HTTP outside trusted home networks.

Released under the [MIT License](./LICENSE).
