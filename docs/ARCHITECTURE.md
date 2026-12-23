# SideCue Architecture & Security Design

SideCue is a local-first, low-latency interview captioning, translation, and practice companion built on Electron (macOS / Windows) with a zero-button iPhone / iPad Safari display streamed over WireGuard-encrypted Tailscale.

---

## System Overview

```mermaid
flowchart LR
    MEET["Meeting Audio\n(BlackHole 2ch / Loopback)"] --> MR["Continuous MediaRecorder\n48 kbps Opus · 2.5s Snapshots"]
    MR --> VAD["Adaptive VAD\n(lib/caption-pipeline.js)"]
    VAD --> ORD["Ordered Slice Pipeline\nIn-Order Commit + Epoch Guard"]
    ORD --> STT["Gemini 3.1 Flash-Lite STT\n(Sticky Fallback + Cooldown)"]
    STT --> TR["Coalesced Translator\nAbortController Anti-Flicker"]
    STT --> REP["Practice Reply Generator\nGrounded in local profile.md"]
    TR --> SSE["HTTP + SSE Companion Server\n192-bit Token · No Permissive CORS"]
    REP --> SSE
    SSE -->|"Tailscale 100.64.0.0/10\n+ Offline SVG QR"| PHONE["iPhone / iPad Safari\nZero-Button White Single Screen"]
```

---

## 1. Streaming Caption & Anti-Flicker Pipeline (`lib/caption-pipeline.js`)

- **Continuous Capture**: A single `MediaRecorder` stream (`48 kbps` Opus) emits cumulative `2.5s` live snapshots and finalizes turns after `1.3s` of adaptive silence — eliminating mid-word cuts common in naive fixed-window chunking.
- **Ordered Slice Commit (`createOrderedSlicePipeline`)**: Concurrent STT requests can resolve out of order; slices are buffered and committed strictly in sequence while stale-epoch responses after a reset are silently discarded.
- **Coalesced Abortable Translation (`createCoalescedTranslator`)**: Bursts of partial English transcripts coalesce into a single in-flight `zh-TW` translation request; newer transcripts abort superseded requests via `AbortController` to prevent caption flicker and wasted quota.
- **Adaptive VAD & Sticky Model Selector**: Calibrates the ambient noise floor dynamically and rotates failed models into a timed cooldown while keeping the last healthy model sticky.

---

## 2. Companion Security & Zero-Dependency QR (`lib/companion-server.js`, `lib/qr-svg.js`)

| Layer | Implementation |
| --- | --- |
| **Network Scope** | Defaults to `127.0.0.1`; optional Tailscale binding verifies `100.64.0.0/10` CGNAT interface addresses |
| **Authentication** | Ephemeral `192-bit` random bearer/query token with one-click rotation; unauthenticated requests return `401` |
| **HTTP Hardening** | No permissive `Access-Control-Allow-Origin: *`, read-only endpoints reject mutations with `405`, `/api/control` enforces an explicit action allowlist |
| **Offline QR Code** | Pure-JS QR encoder (`lib/qr-svg.js`) computes BCH format/version bits and renders an inline SVG locally — the 192-bit token never touches any third-party QR API |
| **Privacy Mode** | Defaults to `Caption Only`: `sanitizeFeedPayload()` strips personal profile data, talking points, and API keys before broadcast |
