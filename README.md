# Personal Interview Copilot

An open-source, privacy-first desktop interview language assistant & mock-practice copilot built on Electron, **Gemini Cloud API-first streaming**, and a **read-only mobile companion view** (iPhone / iPad / Android Safari via offline QR code).

Built on top of [`pyk-boo/ai-interview-helper`](https://github.com/pyk-boo/ai-interview-helper) (MIT License, upstream commit `3dc8972557494160062e67468087dd98fde39ead`). All upstream MIT copyright and license notices are preserved in [`LICENSE`](./LICENSE).

> **Intended Use & Ethics**
> - Built for English interview preparation, real-time captioning & Traditional Chinese (`zh-TW`) translation in permitted meetings, and grounded talking-point suggestions in **mock or explicitly authorized** interviews.
> - **Default mode is `Caption Only`** (English captions + zh-TW translation; AI response suggestions stay off until you switch modes).
> - Always obtain consent before capturing another participant's audio or sending audio to a cloud AI provider.
> - Honest non-stealth desktop window (`setContentProtection` removed, normal taskbar/dock visibility) and no automatic TTS output.

> **想直接打包分享給非工程師朋友？** 請看完整教學：[分享與多人使用指南 (`docs/SHARING_GUIDE.md`)](./docs/SHARING_GUIDE.md)（含 **BYOK 零成本模式**、macOS `.dmg` / Windows `.exe` 打包發佈與隱私檢查）。

---

## Demo Preview

Read-only Mobile Companion view (minimalist white Safari layout with live caption + zh-TW translation on top and optional spoken opener + keyword chips below):

![Mobile Companion Preview](./assets/mobile-companion-preview.png)

---

## What's New in v0.2 (Low Latency & Public Distribution)

1. **Non-Blocking Low-Latency Caption Pipeline ([`lib/caption-pipeline.js`](./lib/caption-pipeline.js))**
   - **Concurrent Ordered STT Queue (`createOrderedSlicePipeline`)**: Sends up to `3` audio slices concurrently while strictly committing captions in sequence order, and **decouples Stage-2 LLM answer generation (`onFinalTurn`)** so waiting on an opener never stalls live subtitles.
   - **Faster Defaults**: Rolling live slice interval lowered from `2.8s` to **`1.5s` (recommended)** with selectable `1.2s` (ultra fast) / `1.5s` / `2.2s` in **Audio**, `800ms` pause break threshold, `24 kbps` compact WebM bitrate, and sub-1KB tail-slice skipping.
   - **Live Desktop Caption Banner (`#liveCaptionBanner`) & Live zh-TW Translation (`createCoalescedTranslator`)**: Displays rolling English captions and debounced/abortable zh-TW translations (`260ms` coalescing) directly at the top of the desktop Chat view as well as on the mobile companion, along with real-time `STT <ms>ms` telemetry.
   - **Adaptive VAD (`createAdaptiveVad`) & Sticky Model Selector (`createModelSelector`)**: Dynamically adapts silence thresholds to your ambient noise floor, applies an `8s` STT request timeout with `60s` cooldown around failed models, and expands `thinkingBudget: 0` fast-path handling to Flash / Flash-Lite models.
2. **Ready for Anyone to Use (Zero Personal Data Shipped)**
   - **First-Run BYOK Onboarding Card (`#onboardingCard`)**: 3-step setup guide directly inside the app with a copyable [Google AI Studio API Key](https://aistudio.google.com/apikey) link — every user enters their own key (stored only locally; repo maintainers pay `$0`).
   - **Offline ISO/IEC 18004 QR Pairing (`lib/qr-svg.js`)**: Generates crisp inline SVG QR codes locally on the **Mobile** tab with source switcher tabs (`Tailscale` / `LAN` / `Localhost`) — your 192-bit session token never touches a third-party QR server.
   - **Cross-Platform Tray & Neutral Templates**: Cross-platform Tray icon helper (`getTrayIcon()` using `🎙` title on macOS and `build/icon.png` resized for Windows/Linux), generic placeholder templates in `lib/copilot-protocol.js` and `profile.example.md`, and CI/Release automation in [`.github/workflows/release.yml`](./.github/workflows/release.yml).

---

## Architecture

```text
Desktop Electron App (main.js / preload.js / index.html)
 ├── Audio Capture (Mic / BlackHole / VB-Cable) + Adaptive VAD + Ordered Concurrent STT Queue
 │    ├── Stage 1 (STT): Gemini Audio API (gemini-transcribe-1 -> 3.5-transcribe -> 3.1-flash-lite)
 │    ├── Live Translate: Coalesced & Abortable zh-TW Preview (lib/caption-pipeline.js)
 │    └── Stage 2 (Answer): Gemini Chat / Groq / OpenAI / Anthropic / DeepSeek / Z.ai / Ollama
 │         └── lib/copilot-protocol.js (Prompt builder, strict JSON parser, payload sanitizer)
 ├── Offline QR Generator: lib/qr-svg.js (Byte mode, ECC Level L SVG rendered locally)
 └── Narrow IPC Bridge ──▶ lib/companion-server.js (127.0.0.1 default / Tailscale / opt-in LAN SSE)
                             └── lib/mobile-view.html (Mobile Safari read-only live view)
```

---

## Quick Start

### Option A: Shareable Desktop Installer (For End Users)
1. Download the pre-built macOS `.dmg` or Windows `.exe` from **GitHub Releases** (or build locally with `npm run build-mac` / `npm run build-win` — see [`docs/SHARING_GUIDE.md`](./docs/SHARING_GUIDE.md)).
2. Launch **Personal Interview Copilot** and follow the in-app **Quick Setup** card:
   - Paste your free Gemini API key from [Google AI Studio](https://aistudio.google.com/apikey) into **Gemini ⭐** (or turn on **Local Ollama**).
   - Pick your input device in **Audio** (`Mic` for self-practice, or loopback audio for meetings).
   - Click **Save & Start Session**, click **Sample** to verify instant translation, or press `Ctrl+Shift+L` (`Cmd+Shift+L` on macOS) for live captions.

### Option B: Run From Source (Developers)

#### Requirements
- Node.js `18+` and npm
- A Google Gemini API key from [Google AI Studio](https://aistudio.google.com/apikey) (or Groq / OpenAI / Anthropic / DeepSeek / Z.ai / local Ollama)

#### Install & Run
```bash
git clone https://github.com/yuheng-66/personal-interview-copilot.git
cd personal-interview-copilot
npm ci
npm start
```

Optional launch presets:
```bash
# Start minimized in Menu Bar / System Tray with Auto Listen enabled
npm run start:tray

# Start with Auto Listen + opt-in LAN companion server
npm run start:lan

# macOS Menu Bar + Auto Listen + encrypted Tailscale companion bind
npx electron . --tray --autolisten --companion=tailscale
```

> **Note:** When launching from inside an Electron-hosted terminal where `ELECTRON_RUN_AS_NODE=1` may be inherited, unset it first:
> ```bash
> env -u ELECTRON_RUN_AS_NODE npm start
> ```

#### Optional Local Customization Files (Gitignored)
- `.env`: Copy [`.env.example`](./.env.example) to `.env` if you prefer auto-loading API keys from disk on startup (`lib/env-loader.js`). Never commit `.env`.
- `profile.md`: Copy [`profile.example.md`](./profile.example.md) to `profile.md` (~500–2,000 words, up to `24,000` chars). In **Practice Hints** mode, edits to `profile.md` hot-reload automatically without restarting (`lib/profile-loader.js`).

### Gemini Cloud Default Models
- **Chat / Translation / Opener**: `gemini-3.1-flash-lite` primary, with automatic sticky fallback across `gemini-3.5-flash-lite` and `gemini-flash-lite-latest` (or switch to `gemini-3.8-flash` / `gemini-4-neon` in Settings).
- **Audio Transcription (STT)**: `gemini-transcribe-1` primary, with automatic fallback across `gemini-3.5-transcribe` and `gemini-3.1-flash-lite` (`8s` timeout + `60s` cooldown on unhealthy endpoints).

---

## Audio Setup (macOS & Windows)

- **Mock Practice / Self-Test:** Choose your built-in or headset microphone in the **Audio** tab, adjust **Live Caption Slice** (`1.5s` recommended; `1.2s` on fast connections) and **Pause Threshold** (`800ms` default), then speak naturally or trigger manually via `Ctrl+Shift+L`.
- **Capturing Remote Meeting Audio (System Loopback):**
  - **macOS:** Install a virtual loopback driver such as [BlackHole](https://existential.audio/blackhole/) and create a Multi-Output Device in **Audio MIDI Setup**, then select that loopback device in **Audio**.
  - **Windows:** Enable **Stereo Mix** in Sound Settings or install **VB-Cable** to route system output into the **Interviewer** input.
- **2-Source Diarization:** Enable **Separate Mic & System Audio** in **Audio** to label interviewer audio separately from your own microphone voice activity.

---

## Mobile Companion Pairing (QR + Same Wi-Fi / Tailscale)

1. Open the **Mobile** tab in the desktop app.
2. Choose **Bind Mode**:
   - **Localhost only (`127.0.0.1`)** — default for same-machine preview.
   - **Tailscale only (`100.64.0.0/10`)** — WireGuard-encrypted access across 4G/5G/any Wi-Fi without exposing local LAN HTTP.
   - **LAN Wi-Fi (`0.0.0.0`)** — opt-in access for devices on the same private trusted Wi-Fi.
3. Click **▶ Start Companion**. An offline SVG QR code (`#companionQrBox`) renders locally inside the app — scan it directly with your phone/tablet camera, or click **🧪 Push Sample Fixture** to verify live updates before an interview.
4. Click **🔑 Rotate Token** anytime to invalidate old pairing links, or **■ Stop Server** when finished.

> **Security Notes:**
> - API keys (`localStorage` / `.env`) and your full `profile.md` are **never** exposed to the mobile endpoint (`sanitizeFeedPayload`).
> - LAN Wi-Fi (`0.0.0.0`) serves plain HTTP without TLS; use it only on a trusted private network, prefer Tailscale outside home networks, and stop the server after your session.

---

## Verification & Automated Tests

Run all automated tests and syntax checks:
```bash
npm test
node --check main.js preload.js lib/*.js
```

Latest verified test scope (run in headless Linux Node environment):
- `npm test` (`tests/smoke.test.js`): verifies `.env` and `profile.md` loaders, Tailscale CGNAT detection, prompt/parser safety (`caption-only` vs `practice`), `buildLiveTranslatePrompt` & `thinkingBudget: 0` model handling, concurrent ordered `CaptionPipeline` commits & decoupled `onFinalTurn`, coalesced/abortable translator, adaptive VAD, model fallback cooldowns, offline ISO/IEC 18004 QR SVG encoding/BCH math, inline HTML/JS syntax (`vm.Script`), and `companion-server` security boundaries (`401`/`405`/`204`, zero permissive CORS, secret stripping, SSE delivery, `/api/control` allowlist, token rotation).
- **Not run in headless CI/cloud container**: interactive Electron GUI rendering (`npm start`), physical macOS/Windows microphone/loopback audio capture, physical `.dmg`/`.exe` packaging via `electron-builder`, and live Gemini network latency benchmarks depend on local desktop OS audio/API credentials.

---

## Project Structure

- `main.js` — Electron main window, cross-platform system tray (`getTrayIcon`), narrow IPC handlers, CLI presets (`--tray`, `--autolisten`, `--companion=`).
- `preload.js` — Narrow IPC bridge between Electron renderer and main process (`contextIsolation` safe).
- `index.html` & `lib/app.css` — Desktop UI layout/styles, onboarding card, desktop live caption banner, and Mobile QR pairing tab.
- `lib/renderer-state.js`, `lib/renderer-ai.js`, `lib/renderer-audio.js`, `lib/renderer-companion.js` — Modular Electron renderer state, multi-provider Gemini-first AI client, audio/VAD streaming controller, and companion UI bindings.
- `lib/caption-pipeline.js` — Zero-dependency ordered concurrent STT queue, coalesced abortable translator, adaptive VAD, and sticky model selector.
- `lib/qr-svg.js` — Zero-dependency ISO/IEC 18004 Byte-mode QR matrix encoder & SVG renderer (Versions 1–9).
- `lib/copilot-protocol.js` — System/user/live-translation prompts, strict JSON extraction, response fallback, Gemini request builder, and mobile feed sanitizer.
- `lib/companion-server.js` — Zero-dependency Node HTTP + SSE server with 192-bit token auth and strict bind mode isolation.
- `lib/mobile-view.html` — High-contrast pure-white read-only mobile Safari UI.
- `lib/env-loader.js` & `lib/profile-loader.js` — Gitignored local `.env` and hot-reloaded `profile.md` loaders.
- `docs/SHARING_GUIDE.md` — Detailed guide for distributing the app to other users safely via BYOK + GitHub Releases.
- `.github/workflows/release.yml` — Automated test runner + tagged macOS/Windows `electron-builder` draft release workflow.
- `tests/smoke.test.js` — Automated unit, protocol, pipeline, QR, syntax, and companion server security suite.
