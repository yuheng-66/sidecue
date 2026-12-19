# Personal Interview Copilot

An open-source, privacy-first desktop interview language assistant & mock-practice copilot built on Electron, **Gemini cloud-first gap-free live transcription**, Traditional Chinese (`zh-TW`) translation, and a **zero-button pure-white read-only companion view** for iPhone / iPad Safari over Tailscale or opt-in LAN.

Built on top of [`pyk-boo/ai-interview-helper`](https://github.com/pyk-boo/ai-interview-helper) (MIT License, upstream commit `3dc8972557494160062e67468087dd98fde39ead`). All upstream MIT copyright and license notices are preserved in [`LICENSE`](./LICENSE).

> **想直接打包分享給非工程師朋友？** 請看完整教學：[分享與多人使用指南 (`docs/SHARING_GUIDE.md`)](./docs/SHARING_GUIDE.md)（含 **BYOK 零成本模式**、macOS `.dmg` / Windows `.exe` 打包發佈與隱私檢查）。

---

## Problem（解決的問題）

During fast-paced English interviews or technical meetings:
- Short rolling STT cuts (`stop()` / `start()` every 1.5s) chop words mid-syllable, drop context across pauses, and quickly trigger free-tier `429` rate limits.
- Chaining end-of-utterance wait → full STT → LLM reply leaves your phone screen blank while the speaker is still talking.
- Desktop floating overlays get in the way, whereas pasting long `?token=` links onto a phone or exposing unencrypted LAN HTTP creates friction and security risks.

**Personal Interview Copilot v0.2.1** solves this with a single uninterrupted `MediaRecorder` stream, cumulative snapshots, live coalesced `zh-TW` translation, and a minimalist zero-button Safari companion bound strictly to localhost or your private Tailscale WireGuard IP.

---

## Demo（展示）

Full dual-screen setup demo (`1280×720` MP4 with synchronized synthesized English voice + GIF): a MacBook running a simulated Google Meet technical interviewer (Menu Bar `🎙` capturing `BlackHole 2ch`, audio-reactive speaking ring & equalizer) alongside a **mounted iPhone 16 Pro frame** on the screen edge rendering the real [`lib/mobile-view.html`](./lib/mobile-view.html) updates over Tailscale (generic sample text, zero personal data):

![Personal Interview Copilot v0.2.1 Dual-Screen Demo](./assets/demo.gif)

- **Playable Demo Video with Voice (MP4, 1280×720)**: [`assets/demo.mp4`](./assets/demo.mp4)
- **Dual-Screen Final State Preview (PNG, 1280×720)**: [`assets/mobile-companion-preview.png`](./assets/mobile-companion-preview.png)

*Left: Mac running Google Meet with Menu Bar `🎙 BlackHole 2ch` capture. Right: mounted iPhone Safari displaying heard utterance + live `zh-TW` translation on top, and a 2–3 sentence ready-to-speak core answer + 4 extension keyword chips below — zero buttons, zero vertical scroll.*

---

## My Contribution（本人貢獻與版本演進）

Derivative engineering added on top of upstream MIT `pyk-boo/ai-interview-helper` (`3dc89725`):

- **Gap-Free Cumulative Audio & STT Pipeline (`lib/renderer-audio.js`, `lib/renderer-ai.js`, `lib/caption-pipeline.js`)**:
  - Replaced stop/start 1.5s slicing with **one continuous `MediaRecorder` (`48 kbps` Opus)** per turn, recycling silent idle buffers every `4s`, emitting cumulative snapshots every **`2.5s`** (configurable) without dropping audio, and waiting **`1.3s`** on pause so multi-sentence questions stay intact.
  - Promoted **`gemini-3.1-flash-lite`** to primary for both STT (fixing free-tier `429` throttling hit by `gemini-transcribe-1`) and Stage-2 structured JSON replies, keeping `gemini-transcribe-1` / `gemini-3.5-transcribe` and `gemini-3.5-flash-lite` / `gemini-flash-lite-latest` as cooldown-protected fallbacks.
  - Added strict **`thinkingBudget: 0` model gating** plus automatic 400 retry without `thinkingConfig` (empirically verified to prevent `INVALID_ARGUMENT` errors on `gemini-3.5-flash-lite` and `gemini-flash-lite-latest`).
  - Added timestamp-hallucination stripping (`00:00:00.000 --> 00:00:01.000`) in `cleanTranscriptNoise`.
- **Anti-Flicker Live Translation & Grounded 2–3 Sentence Replies (`lib/copilot-protocol.js`, `lib/renderer-ai.js`)**:
  - Added debounced/abortable live `zh-TW` translation (`createCoalescedTranslator`, `260ms` coalescing) that stays visible during Stage-2 answer generation instead of flashing `"正在生成中…"`.
  - Expanded Spoken Script mode from a ~10-word fragment to **2–3 natural first-person sentences (~28–45 English words / ~45–75 Chinese characters)** grounded strictly in local `profile.md`, plus 3–5 extension keyword chips.
  - Default mode remains **`Caption Only`** (zero personal profile attached, spoken script stripped).
- **Headless macOS Tray & Tailscale Zero-Button Companion (`main.js`, `lib/companion-server.js`, `lib/mobile-view.html`, `lib/qr-svg.js`)**:
  - Headless macOS Menu Bar `🎙` tray (`--tray --autolisten --companion=tailscale`) that auto-selects `BlackHole 2ch` without blocking startup on permission dialogs.
  - Zero-dependency HTTP + SSE companion server bound strictly to `127.0.0.1` (default) or Tailscale CGNAT (`100.64.0.0/10`) with 192-bit session tokens (`401` unauth, `204` `/favicon.ico`, zero permissive CORS) and offline ISO/IEC 18004 SVG QR pairing.
  - Pure-white minimalist mobile view tuned so the heard utterance, `zh-TW` translation, 2–3 sentence answer, and keyword chips all fit cleanly on a single screen.
- **Public BYOK Distribution & Testing**:
  - Modularized renderer (`lib/renderer-*.js`), added first-run Quick Setup card, local gitignored `.env` / hot-reloaded `profile.md` loaders, neutral `profile.example.md`, `.github/workflows/release.yml`, and 17 automated tests (`tests/smoke.test.js`).

---

## Architecture（架構）

```text
Desktop Electron App (main.js / preload.js / index.html)
 ├── Continuous MediaRecorder (48 kbps Opus, 4s idle pre-roll, 2.5s cumulative snapshots, 1.3s pause)
 │    ├── Stage 1 (STT): gemini-3.1-flash-lite (primary) -> gemini-transcribe-1 -> gemini-3.5-transcribe
 │    ├── Live Translate: Coalesced & Abortable zh-TW Preview (lib/caption-pipeline.js)
 │    └── Stage 2 (Answer): gemini-3.1-flash-lite (primary) + 400 fallback / Groq / OpenAI / Anthropic / DeepSeek / Z.ai / Ollama
 │         └── lib/copilot-protocol.js (Prompt builder, strict JSON parser, timestamp stripper, payload sanitizer)
 ├── Offline QR Generator: lib/qr-svg.js (ISO/IEC 18004 Byte-mode SVG, local only)
 └── Narrow IPC Bridge ──▶ lib/companion-server.js (127.0.0.1 default / Tailscale / opt-in LAN SSE)
                             └── lib/mobile-view.html (Pure-white zero-button iPhone / iPad Safari UI)
```

---

## Quick Start（安裝與執行）

### Option A: Shareable Desktop Installer
Download the pre-built macOS `.dmg` or Windows `.exe` from **GitHub Releases**, or build locally (`npm run build-mac` / `npm run build-win`; see [`docs/SHARING_GUIDE.md`](./docs/SHARING_GUIDE.md)).

### Option B: Run From Source (Node.js `18+`)
```bash
git clone https://github.com/yuheng-66/personal-interview-copilot.git
cd personal-interview-copilot
npm ci
npm start
```

Optional launch presets:
```bash
# Headless Menu Bar / System Tray with Auto Listen
npm run start:tray

# Auto Listen + encrypted Tailscale companion bind (works over 4G/5G/any Wi-Fi)
env -u ELECTRON_RUN_AS_NODE npx electron . --tray --autolisten --companion=tailscale

# Auto Listen + opt-in LAN Wi-Fi companion bind
npm run start:lan
```

> Use `env -u ELECTRON_RUN_AS_NODE` when launching from an Electron-hosted terminal.

### Optional Local Customization (Gitignored)
- `.env`: Copy [`.env.example`](./.env.example) to `.env` to auto-load API keys from disk (`lib/env-loader.js`). Never commit `.env`.
- `profile.md`: Copy [`profile.example.md`](./profile.example.md) to `profile.md` (up to `24,000` chars). Edits hot-reload automatically in **Spoken Script** mode (`lib/profile-loader.js`).

### Audio Loopback Setup (macOS / Windows)
- **macOS (headphones or speakers)**: Install [BlackHole 2ch](https://existential.audio/blackhole/), create a **Multi-Output Device** in Audio MIDI Setup combining `BlackHole 2ch` with your AirPods / headphones / `MacBook Air Speakers`, and set it as Default Output.
- **Windows**: Enable **Stereo Mix** or install **VB-Cable** and select it in the **Audio** tab.

---

## Verified Benchmarks & Tests（實測與驗證）

Latest checks verified locally on macOS arm64 (Node.js `v25.9.0`, Electron `v28.3.3`) on `2026-12-19`:

### Automated Checks
```bash
node --check main.js preload.js lib/*.js   # exit 0
npm test                                    # 17/17 pass (308 ms)
```
Covers `.env` / `profile.md` loaders, Tailscale CGNAT detection, `caption-only` vs `practice` prompt/parser/privacy guards, `thinkingBudget: 0` model gating, timestamp-noise cleanup, ordered concurrent `CaptionPipeline`, coalesced/abortable translator, adaptive VAD, model cooldown selector, offline QR SVG BCH math, inline/modular JS syntax (`vm.Script`), and `companion-server` security boundaries (`401`/`405`/`204`, zero permissive CORS, secret stripping, SSE, `/api/control` allowlist, token rotation).

### Live End-to-End Benchmarks (Free-Tier Gemini API + `BlackHole 2ch` + iPad mini Tailscale)
| Flow | Model | Measured Latency | Observed Result |
| --- | --- | --- | --- |
| Live `audio/webm` snapshot STT (4s EN clip via `BlackHole 2ch`) | `gemini-3.1-flash-lite` | **1.34–1.50 s** | Verbatim capture pushed to companion over Tailscale |
| Full 17.5s EN mock interviewer audio STT | `gemini-3.1-flash-lite` | **1.48 s** | Complete multi-sentence English transcription (HTTP 200) |
| ZH mock interviewer audio STT | `gemini-3.1-flash-lite` | **1.39 s** | Complete Chinese transcription (HTTP 200) |
| Live `zh-TW` incremental translation | `gemini-3.1-flash-lite` | **0.66 s** | Natural single-line Traditional Chinese caption (HTTP 200) |
| Stage-2 reply (2–3 sentence answer + 4 keywords, grounded in `profile.md`) | `gemini-3.1-flash-lite` | **1.09 s** | 36-word answer + 4 keywords, anti-flicker preserved |
| Legacy `gemini-transcribe-1` STT (comparison) | `gemini-transcribe-1` | 67–120 ms | Returned HTTP `429` quota exceeded under live tests (now fallback only) |

Additional verified runtime checks:
- Tailscale binding (`100.64.0.0/10`) returned `401` unauthenticated, `204` on `/favicon.ico`, and `200` with valid session token; verified live on iPad mini over Tailscale.
- Mobile companion view (`lib/mobile-view.html`) rendered at `460×780` (`920×1504` Retina PNG) with `scrollHeight === clientHeight === 752` across all 4 states (no scrollbar, full answer + 4 keyword chips visible).

---

## Limitations & Ethics（限制與使用原則）

- **Intended Use**: Built for English interview preparation, real-time captioning & `zh-TW` translation in permitted meetings, and grounded answers in **mock or explicitly authorized** interviews. Always obtain consent before capturing others' audio or sending audio to cloud APIs.
- **Honest Window Identity**: Standard visible desktop window (no stealth/screen-share hiding; `setContentProtection` removed) and no automatic TTS output.
- **Free-Tier API Limits & Fallback**: Live STT latency and quota depend on your own Gemini API tier; if `gemini-3.1-flash-lite` hits congestion, adjust **Live Caption Slice** to `3.5s` or configure Groq Whisper / local Ollama.
- **LAN Security**: Default bind is `127.0.0.1`. Prefer **Tailscale** outside trusted home networks because `LAN Wi-Fi (0.0.0.0)` uses unencrypted HTTP.
- **Not Verified Locally**: Windows `.exe` packaging (`npm run build-win`), signed/notarized macOS `.dmg` builds, and physical microphone-only dual-speaker diarization have not been executed in this local run.
