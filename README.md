<div align="center">

<img src="src/icons/icon-128.png" width="72" alt="X Post Stamper Icon" />

# X Post Stamper

Browser extension that tags AI engagement-bait, low-effort quote tweets, and scam posts on X as you scroll. Works with Gemini Decisions (0 output tokens), OpenAI-compatible APIs, or local Ollama.

[![CI](https://github.com/dadada98hu/x-post-stamper/actions/workflows/ci.yml/badge.svg)](https://github.com/dadada98hu/x-post-stamper/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue?style=flat-square)](LICENSE)
[![Manifest V3](https://img.shields.io/badge/MV3-Chrome%20%7C%20Firefox%20%7C%20Safari-0ea5e9?style=flat-square)](#install)
[![8 Languages](https://img.shields.io/badge/Languages-8-8b5cf6?style=flat-square)](src/shared/i18n.js)

[English](README.md) · [简体中文](README.zh-CN.md)

<br />

<img src="docs/assets/demo-preview.png" width="100%" alt="X Post Stamper Preview" />

</div>

---

## Why I made this

Scrolling X for technical updates means wading through the same three patterns all day: "Comment AI and I'll DM you" prompt funnels, empty quote-tweets wrapped around someone else's actual launch post, and crypto phishing replies.

X Post Stamper scores posts in small batches as they enter your viewport and stamps each tweet. Noise fades down to 36% opacity (hover to read normally), while the quoted original post inside a clout-chasing quote tweet stays crisp with a direct jump pill (`Original @author ↗`).

## How it works

### 1. Fast 0-output-token scoring by default (`gemini-decision-2`)
Instead of waiting for an LLM to stream a paragraph of JSON for every tweet, the default engine calls **Google's Gemini Decisions API (`gemini-decision-2`)**:
- `total_output_tokens = 0`: evaluates 6 calibrated signals (`category`, `substance 0-3`, `promo`, `clout-chasing`, `deceptive`, `adult`) in one prefill pass (~300-600ms per batch of 3 posts).
- Optional image checks pass low-res `pbs.twimg.com/...?name=small` URLs directly (no local image upload). If one post hits a safety `HTTP 400`, the batch splits automatically and retries that post text-only so it never breaks the rest of the batch.
- Runs on a free Google AI Studio key.

### 2. Switchable BYOK providers

| Provider | Example Model | Key Needed |
| :--- | :--- | :--- |
| **Google Gemini Decisions** (default) | `gemini-decision-2` | Free AI Studio key |
| **OpenAI-Compatible** | `gpt-4.1-mini`, OpenRouter, DeepSeek, Groq | BYOK |
| **Local Ollama / LM Studio** | `qwen2.5:7b`, `llama3.2` | None (100% local) |
| **Offline Rules Only** | Local handle allowlist + ad detection | None |

### 3. Practical details that took the most debugging
- **Local 0-token fast path (`src/shared/handles.js`)**: Known engineering labs, open-source accounts, and gold-badge orgs get stamped locally in `<5ms` without burning API requests.
- **Native video ad false positives**: X wraps normal native videos in `[data-testid="placementTracking"]`, which breaks naive ad detectors. This extension checks genuine promoted indicators instead.
- **Dual X DOM support**: Handles both classic `article[data-testid="tweet"]` and X's newer Tailwind / Base UI DOM across Light, Dim, and Lights Out themes.
- **18+ / NSFW separation**: Adult content is classified separately so it isn't mislabeled as marketing or scam (auto-unmasking X's sensitive media warning stays off unless you explicitly opt in).
- **Author memory & score breakdown**: Click any stamp to see the 6 scores, copy the URL, or send the post to ChatGPT / Claude / Perplexity / Gemini / a custom URL template (`{{url}}`). Hold (420ms) or right-click a stamp to override an author forever, with JSON export/import in Settings.

```mermaid
flowchart LR
  DOM["X Timeline DOM"] --> Queue["Viewport Queue + Local Rules"]
  Queue -->|Local hit| UI["2-Phase rAF Stamp UI"]
  Queue -->|Uncached batch <=3| SW["MV3 Service Worker (LRU Cache)"]
  SW --> Gemini["Gemini Decisions (0 Out)"]
  SW --> OpenAI["OpenAI-Compatible"]
  SW --> Ollama["Local Ollama"]
  Gemini --> Rules["6-Dim Classifier"]
  OpenAI --> Rules
  Ollama --> Rules
  Rules --> UI
```

## Install

Requires Node.js 20+ (no `npm install` needed, zero third-party runtime packages):

```bash
git clone https://github.com/dadada98hu/x-post-stamper.git
cd x-post-stamper
npm run verify
```

Or download prebuilt ZIPs for Chrome, Firefox, and Safari from [Releases](https://github.com/dadada98hu/x-post-stamper/releases).

- **Chrome / Edge / Brave / Arc**: Open `chrome://extensions` -> enable **Developer mode** -> **Load unpacked** -> pick `dist/chrome`. Open the extension Settings to paste a free [Google AI Studio key](https://aistudio.google.com/apikey) or switch to **Local Ollama**.
- **Firefox**: Open `about:debugging#/runtime/this-firefox` -> **Load Temporary Add-on** -> select `dist/firefox/manifest.json`.
- **Safari (macOS / iOS / iPadOS)**:
  ```bash
  xcrun safari-web-extension-converter dist/safari --project-location ./safari-app --app-name "XPostStamper"
  ```
  `dist/safari` ships full Retina icon sizes (`16–512 px`), `optional_host_permissions`, and converts with **0 warnings**. After enabling in **Safari → Settings → Extensions**, grant site access for `x.com` (the popup detects missing site access and prompts directly).

## Permissions & notes

- **Minimal permissions**: Requests only `storage` and `scripting` (no `tabs`, `cookies`, `history`, or `nativeMessaging`). Custom BYOK endpoints request per-origin permission on demand via `optional_host_permissions`.
- **Client-side & hardened**: No backend, proxy, or telemetry. API keys live in browser local storage inside the extension origin only, remote OpenAI-compatible gateways require HTTPS, custom URL templates block `javascript:`/`data:`/`file:` schemes, and error logs redact secrets. See [SECURITY.md](SECURITY.md) and the [Apple Official Spec Audit Report](docs/APPLE_AUDIT_REPORT.md).
- **Adaptive HIG & Accessibility**: Popup, Settings, and on-page Verdict Inspector adapt automatically to system Light/Dark mode, `prefers-contrast: more`, `forced-colors`, `prefers-reduced-transparency`, and `prefers-reduced-motion`, with full keyboard/VoiceOver navigation and 44px mobile sheet targets.
- **X DOM churn**: X frequently A/B tests markup. If a new layout breaks extraction, opening an issue with the snippet helps a lot.
- **Full 8 Languages**: 100% native translations across stamps, inspector, popup, and Settings for English, Simplified Chinese, Traditional Chinese, Japanese, Korean, German, French, and Spanish (CI verifies key/placeholder parity and typographic hygiene).

## Contributing & License

Adding verified engineering/OSS accounts to [`src/shared/handles.js`](src/shared/handles.js) or DOM edge cases to `tests/dom-extraction.test.mjs` is always appreciated. See [CONTRIBUTING.md](CONTRIBUTING.md).

Licensed under [MIT](LICENSE).
