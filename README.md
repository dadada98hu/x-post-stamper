<div align="center">

<img src="src/icons/icon-128.png" width="72" alt="X Post Stamper Icon" />

# X Post Stamper

**Dim X engagement-bait, clout-chasing quote tweets, and crypto scams to 36%—while keeping the quoted original post crisp and one click away.**

100% client-side BYOK (local Ollama, OpenAI-compatible APIs, Gemini Decisions, or offline local rules). Zero backend, zero telemetry, 2 minimal permissions.

[![CI](https://github.com/dadada98hu/x-post-stamper/actions/workflows/ci.yml/badge.svg)](https://github.com/dadada98hu/x-post-stamper/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/dadada98hu/x-post-stamper?style=flat-square&color=0ea5e9)](https://github.com/dadada98hu/x-post-stamper/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue?style=flat-square)](LICENSE)
[![MV3](https://img.shields.io/badge/MV3-Chrome%20%7C%20Edge%20%7C%20Firefox%20%7C%20Safari-111827?style=flat-square)](#install)
[![8 Languages](https://img.shields.io/badge/Languages-8-8b5cf6?style=flat-square)](src/shared/i18n.js)

[Website & Privacy](https://dadada98hu.github.io/x-post-stamper/) · [English](README.md) · [简体中文](README.zh-CN.md)

<br />

<img src="docs/assets/demo-preview.png" width="100%" alt="X Post Stamper dimming engagement bait while keeping quoted original post crisp" />

</div>

---

## What it fixes on your timeline

Scrolling X for engineering updates means wading through the same three noise patterns all day: *"Comment AI and I'll DM you"* prompt funnels, empty quote-tweets wrapping someone else's real release, and crypto phishing replies.

X Post Stamper evaluates posts as they enter your viewport:
- **Fades noise to 36% opacity** (hover anytime to read normally);
- **Protects quoted primary sources**: inside a low-effort quote tweet, the quoted original stays at full clarity with a direct `Original @author ↗` jump pill;
- **Instant `<5ms` local fast path**: verified engineering labs, open-source maintainers, and gold-badge orgs bypass AI calls completely;
- **Zero-cost private local mode**: run completely on your own machine with **Ollama / LM Studio** or **Offline Rules Only**—zero keys, zero cloud traffic.

---

## Install

> **Official $0 Browser Stores**: Firefox Add-ons (AMO) and Microsoft Edge Add-ons listings are tracked in [#4](https://github.com/dadada98hu/x-post-stamper/issues/4). *(Once approved, direct 1-click store badges will replace this line.)*

Download prebuilt ZIPs (with `SHA256SUMS.txt` checksums) for Chrome / Edge, Firefox, and Safari from [Releases](https://github.com/dadada98hu/x-post-stamper/releases) (or follow the browser guide on the [project website](https://dadada98hu.github.io/x-post-stamper/#install)):

- **Microsoft Edge / Chrome / Brave / Arc**: Unzip `x-post-stamper-v*-chrome.zip` → open `edge://extensions` or `chrome://extensions` → enable **Developer mode** → **Load unpacked** → pick the unzipped folder.
- **Firefox**: Unzip `x-post-stamper-v*-firefox.zip` → open `about:debugging#/runtime/this-firefox` → **Load Temporary Add-on** → pick `manifest.json`.
- **Safari (macOS / iOS / iPadOS · 0 converter warnings)**:
  ```bash
  xcrun safari-web-extension-converter dist/safari --project-location ./safari-app --app-name "XPostStamper"
  ```
  `dist/safari` ships full Retina icons (`16–512 px`) and `optional_host_permissions`. After enabling in **Safari → Settings → Extensions**, grant site access for `x.com` (the popup detects missing site access and prompts directly).
- **Build & test from source** (Node.js 20+, zero runtime npm dependencies, no `npm install`, **46/46** automated tests passing):
  ```bash
  git clone https://github.com/dadada98hu/x-post-stamper.git
  cd x-post-stamper
  npm run verify
  ```

---

## Switchable client-side engines (100% BYOK, zero proxy)

| Engine | Default / Example Model | API Key | Cost & Privacy |
| :--- | :--- | :---: | :--- |
| **Local Ollama / LM Studio** | `qwen2.5:7b`, `llama3.2` | None | **$0 · 100% on-device** (`localhost:11434`) |
| **Offline Rules Only** | Local OSS handle directory + ad filter | None | **$0 · `<5ms` · 0 network requests** |
| **OpenAI & Compatible** | `gpt-6-luna`, `gpt-5.4-mini`, OpenRouter, DeepSeek, Groq | BYOK | Auto-passes `reasoning_effort: "none"` for fast classifiers; omits `temperature` for mandatory reasoning models (`gpt-6.3-astra`, `o3`) |
| **Google Gemini Decisions** | `gemini-decision-2` | Free AI Studio key | 0-output-token calibrated prefill (~300–600ms / batch of 3) + optional low-res image check |

---

## Hard-won X engineering details

- **Anti-spoofing & quoted-card isolation (`v4.3.3`)**: Blocks blue-check display-name/handle spoofing and non-official organization affiliate badge elevation (`isLabInsider` requires verified official organization handles), and isolates Base UI embedded quote cards, repost banners, and focal detail views against metadata bleed.
- **Virtual-list & cache-epoch resilience (`v4.3.3`)**: Clears stale stamps on recycled virtual-list DOM nodes (including promoted cards without `/status/` links), refreshes live DOM references in flight, and uses `cacheEpoch` requeuing so cache clears never paint stale verdicts.
- **No native-video false positives**: X wraps regular native videos inside `[data-testid="placementTracking"]`, tripping naive ad blockers. X Post Stamper checks genuine promoted markers instead.
- **Dual X DOM & theme resilient**: Supports both classic `article[data-testid="tweet"]` and X's newer Tailwind / Base UI cards across Light, Dim, and Lights Out themes, plus `prefers-contrast: more`, `forced-colors`, `prefers-reduced-transparency`, and `prefers-reduced-motion`.
- **Fault-isolated multimodal batches & hardened parsing**: Distinguishes real safety blocks (`HTTP 400` safety / `promptFeedback.blockReason`) from fatal key/config/region errors to prevent retry storms, splits safe batches via `Promise.allSettled`, matches `[POST_N]` IDs strictly against partial-response misattribution, and guards against `null`/`""` score laundering.
- **Adult / NSFW separation**: Classified independently rather than mislabeled as promo or scam (auto-unmasking X's sensitive media cover stays off unless explicitly enabled).
- **Verdict Inspector & Author Memory**: Click any stamp to inspect 6 calibrated scores (`substance`, `promo`, `clout`, `deceptive`, `adult`, `category`), copy the canonical URL, or send the post to ChatGPT / Claude / Perplexity / Gemini / a custom `{{url}}` template. Long-press (420ms) or right-click to trust or mute an author forever (JSON import/export with 2 MB cap and 2,000-override limit).

```mermaid
flowchart LR
  DOM["X Timeline DOM"] --> Queue["Viewport Queue + Local Rules (<5ms)"]
  Queue -->|Allowlist / Ad hit| UI["2-Phase rAF Stamp UI"]
  Queue -->|Uncached batch <=3| SW["MV3 Service Worker (LRU Cache + Epoch)"]
  SW --> Ollama["Local Ollama / LM Studio"]
  SW --> OpenAI["OpenAI / Compatible"]
  SW --> Gemini["Gemini Decisions (0 Out)"]
  Ollama --> Rules["6-Dim Classifier"]
  OpenAI --> Rules
  Gemini --> Rules
  Rules --> UI
```

---

## Minimal permissions & security

| Requested | Never Requested |
| :--- | :--- |
| `storage` (local settings, cache, BYOK key) | ~~`tabs`~~ · ~~`cookies`~~ · ~~`history`~~ · ~~`nativeMessaging`~~ |
| `scripting` (rescan open `x.com` tabs on demand) | Zero backend servers · Zero analytics · Zero telemetry |

Custom endpoints request per-origin permission on demand via `optional_host_permissions`, remote OpenAI-compatible gateways enforce HTTPS, custom URL templates block `javascript:` / `data:` / `file:` schemes, Safari sender authentication handles omitted optional `sender.id` safely, and error logs redact secrets. See [SECURITY.md](SECURITY.md) and [APPLE_AUDIT_REPORT.md](docs/APPLE_AUDIT_REPORT.md).

## Localization, Contributing & License

100% native UI in 8 languages (English, 简体中文, 繁體中文, 日本語, 한국어, Deutsch, Français, Español), backed by **46/46** automated CI tests covering DOM extraction, anti-spoofing, provider parsing, manifest/asset integrity, and i18n parity.

PRs adding verified engineering handles to [`src/shared/handles.js`](src/shared/handles.js) or new X DOM fixtures to `tests/dom-extraction.test.mjs` are welcome ([CONTRIBUTING.md](CONTRIBUTING.md) · [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)).

Licensed under [MIT](LICENSE).
