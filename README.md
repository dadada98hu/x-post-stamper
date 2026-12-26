<div align="center">

<img src="src/icons/icon-128.png" width="72" alt="X Post Stamper Icon" />

# X Post Stamper

Browser extension that tags AI engagement-bait, low-effort quote tweets, and scam posts on X as you scroll. 100% client-side BYOK: works with OpenAI / OpenAI-compatible APIs, local Ollama / LM Studio, Google Gemini Decisions, or offline local rules.

[![CI](https://github.com/dadada98hu/x-post-stamper/actions/workflows/ci.yml/badge.svg)](https://github.com/dadada98hu/x-post-stamper/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue?style=flat-square)](LICENSE)
[![Manifest V3](https://img.shields.io/badge/MV3-Chrome%20%7C%20Edge%20%7C%20Firefox%20%7C%20Safari-0ea5e9?style=flat-square)](#install)
[![8 Languages](https://img.shields.io/badge/Languages-8-8b5cf6?style=flat-square)](src/shared/i18n.js)

[Website & Privacy](https://dadada98hu.github.io/x-post-stamper/) · [English](README.md) · [简体中文](README.zh-CN.md)

<br />

<img src="docs/assets/demo-preview.png" width="100%" alt="X Post Stamper Preview" />

</div>

---

## Why I made this

Scrolling X for engineering updates means wading through the same three patterns all day: "Comment AI and I'll DM you" prompt funnels, empty quote-tweets wrapped around someone else's actual launch post, and crypto phishing replies.

X Post Stamper scores posts in small batches as they enter your viewport and stamps each tweet. Noise fades down to 36% opacity (hover to read normally), while the quoted original post inside a clout-chasing quote tweet stays crisp with a direct jump pill (`Original @author ↗`).

## Install

Download prebuilt ZIPs for Chrome / Edge, Firefox, and Safari from [Releases](https://github.com/dadada98hu/x-post-stamper/releases) (or use the interactive browser guide on the [project website](https://dadada98hu.github.io/x-post-stamper/#install)):

- **Microsoft Edge / Chrome / Brave / Arc**: Unzip `x-post-stamper-v*-chrome.zip`, open `edge://extensions` or `chrome://extensions` → enable **Developer mode** → **Load unpacked** → pick the unzipped folder. Then open extension Settings to pick Offline Rules, local Ollama, OpenAI, or Gemini Decisions.
- **Firefox**: Unzip `x-post-stamper-v*-firefox.zip`, open `about:debugging#/runtime/this-firefox` → **Load Temporary Add-on** → pick `manifest.json`.
- **Safari (macOS / iOS / iPadOS)**:
  ```bash
  xcrun safari-web-extension-converter dist/safari --project-location ./safari-app --app-name "XPostStamper"
  ```
  `dist/safari` ships full Retina icon sizes (`16–512 px`), `optional_host_permissions`, and converts with **0 warnings**. After enabling in **Safari → Settings → Extensions**, grant site access for `x.com` (the popup detects missing site access and prompts directly).

### Build from source

Requires Node.js 20+ (no `npm install` needed, zero third-party runtime packages):

```bash
git clone https://github.com/dadada98hu/x-post-stamper.git
cd x-post-stamper
npm run verify
```

## How it works

### 1. Switchable client-side BYOK engines

Pick whichever inference backend fits your setup — zero proxy server, keys stay in local browser storage:

| Provider | Default / Example Model | Key Needed | Notes |
| :--- | :--- | :--- | :--- |
| **OpenAI & OpenAI-Compatible** | `gpt-6-luna`, `gpt-5.4-mini`, OpenRouter, DeepSeek, Groq | BYOK | Auto-sets `reasoning_effort: "none"` for fast OpenAI classification models (`gpt-6-luna`, `gpt-5.4-mini`) and omits `temperature` for mandatory reasoning models (`gpt-6.3-astra`, `o3`). |
| **Local Ollama / LM Studio** | `qwen2.5:7b`, `llama3.2` | None (100% local) | Everything stays on `localhost:11434`; zero external API traffic. |
| **Google Gemini Decisions** | `gemini-decision-2` | Free AI Studio key | 0-output-token calibrated prefill (~300–600ms per batch of 3) + optional low-res cloud image inspection (`pbs.twimg.com/...?name=small`). |
| **Offline Rules Only** | Local handle directory + ad filter | None | Instant `<5ms` stamping with zero API requests. |

### 2. Practical details that took the most debugging
- **Local 0-token fast path (`src/shared/handles.js`)**: Known engineering labs, open-source accounts, and gold-badge orgs get stamped locally in `<5ms` without burning API requests.
- **Native video ad false positives**: X wraps normal native videos in `[data-testid="placementTracking"]`, which breaks naive ad detectors. This extension checks genuine promoted indicators instead.
- **Dual X DOM support**: Handles both classic `article[data-testid="tweet"]` and X's newer Tailwind / Base UI DOM across Light, Dim, and Lights Out themes.
- **18+ / NSFW separation**: Adult content is classified separately so it isn't mislabeled as marketing or scam (auto-unmasking X's sensitive media warning stays off unless you explicitly opt in).
- **Resilient batch retries**: If one post in a multimodal batch hits a safety `HTTP 400`, the batch splits automatically via `Promise.allSettled` and retries that post text-only so it never breaks surrounding posts.
- **Author memory & score breakdown**: Click any stamp to see the 6 calibrated scores (`substance`, `promo`, `clout`, `deceptive`, `adult`, `category`), copy the URL, or send the post to ChatGPT / Claude / Perplexity / Gemini / a custom URL template (`{{url}}`). Hold (420ms) or right-click a stamp to override an author forever, with JSON export/import in Settings.

```mermaid
flowchart LR
  DOM["X Timeline DOM"] --> Queue["Viewport Queue + Local Rules"]
  Queue -->|Local hit| UI["2-Phase rAF Stamp UI"]
  Queue -->|Uncached batch <=3| SW["MV3 Service Worker (LRU Cache)"]
  SW --> OpenAI["OpenAI / Compatible"]
  SW --> Ollama["Local Ollama / LM Studio"]
  SW --> Gemini["Gemini Decisions (0 Out)"]
  OpenAI --> Rules["6-Dim Classifier"]
  Ollama --> Rules
  Gemini --> Rules
  Rules --> UI
```

## Permissions & notes

- **Minimal permissions**: Requests only `storage` and `scripting` (no `tabs`, `cookies`, `history`, or `nativeMessaging`). Custom BYOK endpoints request per-origin permission on demand via `optional_host_permissions`.
- **Client-side & hardened**: No backend, proxy, or telemetry. API keys live in browser local storage inside the extension origin only, remote OpenAI-compatible gateways require HTTPS, custom URL templates block `javascript:`/`data:`/`file:` schemes, and error logs redact secrets. See [SECURITY.md](SECURITY.md) and the [Apple Official Spec Audit Report](docs/APPLE_AUDIT_REPORT.md).
- **Adaptive HIG & Accessibility**: Popup, Settings, and on-page Verdict Inspector adapt automatically to system Light/Dark mode, `prefers-contrast: more`, `forced-colors`, `prefers-reduced-transparency`, and `prefers-reduced-motion`, with full keyboard/VoiceOver navigation and 44px mobile sheet targets.
- **X DOM churn**: X frequently A/B tests markup. If a new layout breaks extraction, opening an issue with the snippet helps a lot.
- **Full 8 Languages**: 100% native translations across stamps, inspector, popup, and Settings for English, Simplified Chinese, Traditional Chinese, Japanese, Korean, German, French, and Spanish (CI verifies key/placeholder parity and typographic hygiene).

## Contributing & License

Adding verified engineering/OSS accounts to [`src/shared/handles.js`](src/shared/handles.js), DOM edge cases to `tests/dom-extraction.test.mjs`, or provider tests to `tests/providers.test.mjs` is always appreciated. See [CONTRIBUTING.md](CONTRIBUTING.md) and [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).

Licensed under [MIT](LICENSE).
