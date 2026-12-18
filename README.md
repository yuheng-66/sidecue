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

1. **Cloud Gemini API First (Text + Audio Transcription)**
   - Placed Google Gemini at the top of AI Providers with `gemini-3.5-flash-lite` (default, live-verified 0.86–1.17s latency), `gemini-flash-lite-latest`, `gemini-flash-latest`, and `gemini-3.5-flash`.
   - Switched Gemini auth to the `x-goog-api-key` HTTP header (instead of URL query params), added thought-part filtering, local gitignored `.env` auto-loading (`lib/env-loader.js`), and a 1-click **Test Gemini API** check.
   - Respects provider priority for voice transcription so a Gemini-only setup works end-to-end without requiring a separate Groq or OpenAI key.
2. **Caption-Only Default & Practice Mode Switch**
   - Top-bar toggle between **Caption Only** (default) and **Practice Hints** (opt-in for mock/authorized sessions).
   - Strict JSON response protocol (`{"question_en":"...","translation_zh_tw":"...","talking_points_en":[]}`) with markdown-fence / plain-text fallback parsing in [`lib/copilot-protocol.js`](./lib/copilot-protocol.js).
   - Code-level enforcement strips `talking_points_en` to `[]` in `caption-only` mode regardless of model output, and only sends the candidate's Academic Profile to the LLM in `practice` mode.
3. **Editable Academic Profile (Anti-Fabrication Guardrails)**
   - Pre-filled with a minimal, strictly factual editable template (NCTU Industrial Engineering & Management coursework + 2027 Fall ECE/AI/ML/DS target) — never fabricates GPA, employment, publications, or projects.
4. **Read-Only Mobile Companion Server (Local HTTP + SSE + Polling Fallback)**
   - Zero-dependency Node HTTP + Server-Sent Events server inside Electron's main process ([`lib/companion-server.js`](./lib/companion-server.js)) serving a high-contrast portrait UI ([`lib/mobile-view.html`](./lib/mobile-view.html)).
   - Binds to `127.0.0.1` by default; LAN Wi-Fi (`0.0.0.0`) is explicitly opt-in with an unencrypted-HTTP warning.
   - Protected by a 192-bit random session token (constant-time check), strict `GET`/`HEAD` read-only enforcement (`405`), no permissive CORS headers, strict payload allowlist (never leaks API keys or full CV), no disk logs, token rotation, stale-data indicator, and instant server stop notification.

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
| Automated unit & security tests (`npm test`) | **PASS (8/8)** | 8/8 tests pass: local `.env` parser, `caption-only` strips suggestions & excludes profile; `practice` grounds profile & caps at 3 points; JSON/fence/fallback parsing; Gemini thought-part filtering; inline JS syntax valid; companion server localhost bind, `401` unauthorized block, `405` read-only check, no permissive CORS, secret/CV stripping, live SSE delivery, token rotation (`session-expired`), and clean stop. |
| Mobile Companion live UI & SSE sync | **PASS (Simulated Browser)** | Verified in local browser (`1247x809`) receiving live SSE updates from `caption-only` → `practice` using clearly marked `[SAMPLE]` fixture data. Physical iPhone/iPad Safari on Wi-Fi: **NOT TESTED** in this environment. |
| Live Gemini API translation & talking points (<5s latency) | **PASS (`gemini-3.5-flash-lite`)** | Live-verified via Google AI Studio key (`gen-lang-client-0774884046`, Free tier) in local gitignored `.env`: `caption-only` **1,169ms (1.17s)** (`talking_points_en: []`, accurate zh-TW); `practice` **860ms (0.86s)** (accurate zh-TW + 3 grounded English points referencing NCTU IE coursework with zero fabricated claims). Note: `gemini-2.5-flash` returned HTTP 404 for new users and was replaced as default. |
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
