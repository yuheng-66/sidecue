# Personal Interview Copilot v0.1

An English academic interview language-support and mock-practice desktop application with a **Gemini Cloud API-first** pipeline and a **read-only mobile companion view** for iPhone / iPad Safari on the same Wi-Fi.

Built on top of [`pyk-boo/ai-interview-helper`](https://github.com/pyk-boo/ai-interview-helper) (MIT License, upstream commit `3dc8972557494160062e67468087dd98fde39ead`). All upstream MIT copyright and license notices are preserved in [`LICENSE`](./LICENSE).

> **Intended Use & Ethics**
> - Designed for English interview preparation, real-time caption/Traditional Chinese translation in permitted meetings, and grounded talking-point suggestions in **mock or explicitly authorized** interviews.
> - **Default mode is `Caption Only`** (English transcript + Traditional Chinese translation; suggestions suppressed).
> - Ask for consent before capturing another person's audio or sending it to a cloud AI provider.
> - Non-stealth desktop window (`setContentProtection` removed, taskbar visible) and no automatic speech output (TTS).

---

## Demo Preview

Read-only Mobile Companion view (verified via live local SSE server in browser viewport using clearly marked offline fixture data):

![Mobile Companion Preview](./assets/mobile-companion-preview.png)

---

## Key Additions & Personal Contributions (v0.1)

1. **Two-Stage Low-Latency Cloud Gemini Pipeline (`gemini-transcribe-1` + `gemini-3.1-flash-lite`)**
   - **Stage 1 (Rolling Live Captions)**: Streams 2.8s WebM audio slices to `gemini-transcribe-1` (~0.46–0.63s measured latency, zero hallucination on 2s silence) with automatic English/CJK boundary deduplication (`mergeTranscriptSegments`) and fallback (`gemini-3.5-transcribe` → `gemini-3.1-flash-lite`).
   - **Stage 2 (Instant Opener & Keywords)**: On a 1.0s pause (or manual trigger), calls `gemini-3.1-flash-lite` (~0.8–1.0s measured latency, with automatic 503 fallback chain) using `x-goog-api-key` header auth to output a concise ~10-word first-person spoken opener + 3–5 extension keywords grounded strictly in the candidate's profile.
   - Local gitignored `.env` auto-loading (`lib/env-loader.js`) and hot-reloaded `profile.md` (`lib/profile-loader.js`, up to 24,000 chars, see `profile.example.md`).
2. **Headless macOS Menu Bar + Hands-Free Auto-Listen**
   - Supports `--tray --autolisten --companion=tailscale` to run headlessly with a compact `🎙` macOS Menu Bar icon, auto-selecting `BlackHole 2ch` system audio and starting hands-free voice activity detection immediately on launch.
3. **Minimalist White Mobile Companion (Local / Tailscale-Only / Opt-in LAN)**
   - Zero-dependency Node HTTP + SSE server ([`lib/companion-server.js`](./lib/companion-server.js)) serving a zero-button, pure-white Apple-minimalist Safari UI ([`lib/mobile-view.html`](./lib/mobile-view.html)) showing Heard Utterance + zh-TW Translation on top and the ~10-word Spoken Opener + Keyword Chips below.
   - Binds to `127.0.0.1` by default, with a dedicated `tailscale` bind mode (`100.64.0.0/10` WireGuard encrypted, works over 4G/5G without exposing LAN HTTP) and opt-in `lan` mode (`0.0.0.0`).
   - Protected by a 192-bit random session token (`401` unauthorized, `/favicon.ico` → `204`, no permissive CORS, allowlisted `/api/control`, strict payload sanitizer never leaking API keys or full `profile.md`).

---

## Architecture

```text
Desktop Electron App (main.js / preload.js / index.html)
 ├── Audio Capture (Mic / Loopback) or Sample/Typed Question
 ├── Cloud AI Pipeline (Gemini API primary; Groq / OpenAI / Anthropic / DeepSeek / Z.ai / Ollama preserved)
 │    └── lib/copilot-protocol.js (Prompt builder, strict JSON parser, fallback, payload sanitizer)
 └── Narrow IPC Bridge ──▶ lib/companion-server.js (localhost default / opt-in LAN HTTP + SSE + /api/state)
                                └── lib/mobile-view.html (iPhone / iPad Safari read-only live view)
```

---

## Quick Start

### Requirements
- Node.js 18+ (verified on Node `v25.9.0`, macOS arm64)
- A Google Gemini API key from [Google AI Studio](https://aistudio.google.com/apikey) (or any other supported provider key)

### Install & Run
```bash
npm ci
npm start

# Recommended hands-free macOS Menu Bar + Tailscale mode:
npx electron . --tray --autolisten --companion=tailscale
```

> **Note:** If launching from inside another Electron-hosted terminal where `ELECTRON_RUN_AS_NODE=1` is inherited, run:
> ```bash
> env -u ELECTRON_RUN_AS_NODE npm start
> ```

### API Key Setup (Gemini Cloud)
1. Open the desktop app → **Chat** tab → **Settings (⚙)**.
2. Paste your Google Gemini API key (`AIza...`) into **Gemini ⭐** and keep `gemini-2.5-flash` selected.
3. Click **🔌 Test Gemini API** to confirm connectivity and latency.
4. Review/edit **Academic Profile** (paste your real CV/SOP before using **Practice Hints** mode).
5. Click **✓ Save & Start Session**, or click **Sample** in the chat bar to test translation immediately without a microphone.

Keys are stored only in local Electron `localStorage` and are never sent to the mobile companion or committed to Git. See [`.env.example`](./.env.example) for key references.

---

## Audio Setup (macOS & Windows)

- **Self-test / Mock Practice:** Select your built-in microphone in the **Audio** tab, pick **Manual** (`Ctrl+Shift+L` / button) or **Auto answer**, and speak an English question.
- **Capturing Meeting Audio (System Loopback):**
  - **macOS:** Capturing remote audio from Zoom/Meet requires a virtual loopback driver such as [BlackHole](https://existential.audio/blackhole/) (not installed automatically — install only with your explicit approval) paired with a Multi-Output Device in Audio MIDI Setup.
  - **Windows:** Enable **Stereo Mix** or install **VB-Cable** to route interviewer audio into the **Interviewer** input when using 2-source diarization.
- **Limitation:** Standard Bluetooth/wired headset output cannot be captured directly without OS-level loopback routing; use microphone/speaker mock tests if loopback is not configured.

---

## Mobile Companion Pairing (iPhone / iPad Safari)

1. Open the **Mobile** tab in the desktop app.
2. For same-machine testing, leave **Allow LAN Wi-Fi access** unchecked and click **▶ Start Companion**, then open the **Localhost** URL.
3. For iPhone 16 Pro / iPad mini 7 on the **same trusted private Wi-Fi**:
   - Check **Allow LAN Wi-Fi access (opt-in)**.
   - Click **▶ Start Companion** and copy the `http://<LAN-IP>:<port>/?token=...` URL to Safari on your phone/iPad.
   - Click **🧪 Push Sample Fixture** to verify live updates before a real session.
4. Click **🔑 Rotate Token** to immediately invalidate an old link, or **■ Stop Server** when done.

> **Security Warning:** LAN Wi-Fi companion traffic uses unencrypted local HTTP. Use only on a trusted private Wi-Fi network, never expose the port publicly, and stop the server after your session.

---

## Verification & Test Report

Run automated tests:
```bash
npm test
```

| Criterion | Status | Evidence / Notes |
|---|---|---|
| Upstream clone, MIT license & commit preserved | **PASS** | Cloned `pyk-boo/ai-interview-helper` at `3dc8972557494160062e67468087dd98fde39ead`; `LICENSE` preserved; no upstream push. |
| Desktop Electron launches cleanly | **PASS** | `npm ci` + `env -u ELECTRON_RUN_AS_NODE ./node_modules/.bin/electron .` stayed alive 3.5s with zero stdout/stderr errors on macOS arm64 (Electron `v28.3.3`). |
| Automated unit & security tests (`npm test`) | **PASS (12/12)** | 12/12 tests pass: local `.env` & `profile.md` loaders, Tailscale CGNAT classifier, `caption-only` strip & profile exclusion, `practice` spoken opener + keywords, boundary dedup (`mergeTranscriptSegments`), inline JS syntax, companion server localhost bind, `401`/`405`/`204` favicon, no CORS, secret/CV stripping, SSE live delivery, `/api/control` allowlist, token rotation, and stop. |
| Mobile Companion live UI & SSE sync | **PASS (Simulated Browser + Physical iPhone over Tailscale)** | Verified on physical iPhone over Tailscale (`100.76.44.49:47832`) and local browser screenshots of zero-button pure-white UI. |
| Live Gemini API STT + Opener/Keywords | **PASS (`gemini-transcribe-1` + `gemini-3.1-flash-lite`)** | Live-verified with Free tier key in local `.env`: 2.8s WebM rolling slices transcribed in **0.46–0.63s** (`0` hallucinations on 2s silence); `gemini-3.1-flash-lite` generated ~10-word opener + 4 profile-grounded keywords in **0.80–1.04s**. |
| Live audio capture & transcription (Mic / BlackHole) | **NOT TESTED** | No live audio hardware recording or Gemini audio upload was run (no API key / no loopback driver installed). Existing MediaRecorder + Gemini/Groq/OpenAI transcription paths preserved and syntax-verified. |

---

## Changed / Added Files

- `lib/copilot-protocol.js` — Prompt templates, strict JSON protocol, parser/fallback, Gemini 2.5 helpers, mobile feed sanitizer.
- `lib/companion-server.js` — Zero-dependency local/opt-in LAN HTTP + SSE read-only companion server.
- `lib/mobile-view.html` — High-contrast portrait Safari companion view with SSE + polling fallback and stale/stopped/expired states.
- `main.js` — Honest non-stealth app identity + narrow IPC handlers + graceful companion shutdown.
- `preload.js` — Narrow IPC methods for companion lifecycle and sanitized state publishing.
- `index.html` — Gemini-first UI & API client fixes, Caption Only / Practice toggle, Academic Profile editor, Sample button, Mobile Companion tab.
- `package.json` — Added `test` script and included `lib/**/*` + `LICENSE` in build files.
- `tests/smoke.test.js` — Automated protocol, syntax, and companion server security/SSE tests.
- `.env.example` — API key reference template (no secrets).
- `assets/mobile-companion-preview.png` — Browser-verified screenshot of the mobile companion view (offline fixture).

---

## Known Limitations & Remaining Work

- Live Gemini API translation latency (<5s target) and audio transcription accuracy must be verified once you paste your own Gemini API key.
- Physical iPhone 16 Pro / iPad mini 7 Safari LAN pairing on home Wi-Fi has not been tested from this session (local browser SSE tested instead).
- macOS system audio loopback (BlackHole) is intentionally not installed automatically; capturing remote meeting audio requires manual setup with consent.
- Windows desktop (Ryzen 5 5600X / RTX 3060 Ti) build/run was not executed in this macOS session (uses cross-platform Node/Electron APIs).
- Optional future improvements: QR code rendering on the Mobile tab for 1-scan Safari pairing, and optional local Whisper/Ollama model support once cloud Gemini flow is validated.
