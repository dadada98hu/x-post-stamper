<div align="center">

<img src="src/icons/icon-128.png" width="76" alt="X Post Stamper Seal Icon" />

# X Post Stamper

**Real-time AI slop, clout-chasing, engagement-bait & scam filter for X (Twitter) — powered by 0-output-token Gemini Decisions API, OpenAI-compatible APIs, or local Ollama.**

[![CI](https://github.com/dadada98hu/x-post-stamper/actions/workflows/ci.yml/badge.svg)](https://github.com/dadada98hu/x-post-stamper/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue?style=flat-square)](LICENSE)
[![Manifest V3](https://img.shields.io/badge/Manifest-V3%20(Chrome%20%7C%20Firefox%20%7C%20Safari)-0ea5e9?style=flat-square)](#installation)
[![8 Languages](https://img.shields.io/badge/Languages-8%20(EN%20%7C%20ZH%20%7C%20JA%20%7C%20KO%20%7C%20DE%20%7C%20FR%20%7C%20ES)-8b5cf6?style=flat-square)](src/shared/i18n.js)
[![Zero Runtime Deps](https://img.shields.io/badge/Dependencies-Zero-f59e0b?style=flat-square)](package.json)

[English](README.md) · [简体中文](README.zh-CN.md)

<br />

<img src="docs/assets/demo-preview.png" width="100%" alt="X Post Stamper v4.0 Preview" />

</div>

---

## Why X Post Stamper?

X (Twitter) in 2026 is full of high-signal engineering threads buried under three kinds of noise:

1. **AI Slop & Funnel Bait**: *"RIP video editors! Here are 10 insane prompts — comment `AI` and I'll DM you!"*
2. **Second-Hand Clout-Chasing Quote Tweets**: *"It's OVER for 99% of devs. Thoughts? 💀"* wrapped around someone else's primary announcement.
3. **Crypto Phishing & Fabricated Leaks**: Fake internal rumors, wallet-drainer airdrops, and reply-section spam bots.

**X Post Stamper** evaluates posts as you scroll and slams calibrated tactile rubber stamps onto each tweet—dimming noise to 36% opacity (hover to restore), preserving quoted primary sources at full clarity, and keeping your timeline fast.

---

## Key Technical Highlights

### 1. Zero-Output-Token Prefill Calibration (`gemini-decision-1`)
Instead of asking an LLM to slowly generate verbose JSON explanations for every tweet, X Post Stamper uses **Google's Gemini Decisions API (`gemini-decision-1`)** by default:
- **`total_output_tokens = 0`**: Evaluates **6 orthogonal calibrated questions** (`category`, `substance 0–3`, `promo`, `clout-chasing`, `deceptive`, `adult`) in a single prefill forward pass (~300–600 ms per batch of 3 posts).
- **Cloud-Fetched Low-Res Multimodal Inspection**: Passes up to 2 normalized `pbs.twimg.com/...?name=small` URLs per post so Google's servers fetch low-res visuals directly (**0 local upload bandwidth**). If a single image hits an `HTTP 400` safety block, the engine isolates that tweet and retries text-only automatically—one sensitive post never poisons a batch.
- **Free Tier Friendly**: Works with a free Google AI Studio API key (`$0.00`).

### 2. Pluggable Multi-Provider BYOK Engine
Don't want to use Gemini? Switch providers in one click inside **Settings**:

| Provider | Model Example | API Key Needed | Output Tokens |
| :--- | :--- | :--- | :--- |
| **Google Gemini Decisions** *(Default)* | `gemini-decision-1` | Free AI Studio Key | **0** (calibrated prefill) |
| **OpenAI-Compatible** | `gpt-4.1-mini`, OpenRouter, DeepSeek, Groq | BYOK | Structured JSON |
| **Local Ollama / LM Studio** | `qwen2.5:7b`, `llama3.2` | **None (100% Local)** | Structured JSON |
| **Offline Local Rules Only** | Curated primary sources + Ad detector | **None** | **0** |

### 3. First-Principles Signal Protection
- **Curated 0-Token Primary Sources (`src/shared/handles.js`)**: Official labs, open-source projects, and active researchers/engineers get instant `<5ms` green stamps without wasting API calls. Verified Organization gold badges and Organization Affiliate badges are detected straight from the DOM.
- **Clout-Chasing Quote-Tweet Isolation**: When a low-effort quote wrapper is dimmed, the inner quoted primary post stays crisp (`opacity: 0.92; filter: none`), accompanied by a 1-click **`Original @author ↗`** SPA jump pill.
- **Zero False-Positive Native Video Ad Detection**: Avoids X's `[data-testid="placementTracking"]` trap (which wraps all native videos) and matches only genuine promoted indicators.
- **Dual-Stack X DOM Engine**: Works across both classic `article[data-testid="tweet"]` and X's newer Tailwind / Base UI DOM, with automatic Light / Dim / Lights Out theme detection and 2-phase `requestAnimationFrame` Read→Write rendering.
- **Respectful 18+ / NSFW Handling**: Classifies adult content orthogonally so it isn't mislabeled as marketing/scam or dimmed (auto-unmasking of X's sensitive media warning is strictly opt-in and off by default).

### 4. Interactive Score Inspector & Author Memory
- **Click any stamp** to open the **Calibrated Verdict Breakdown** (Substance 0–3, Promo %, Clout %, Deceptive %, latency, and token counts), copy the canonical URL, or send the post straight to **ChatGPT / Claude / Perplexity / Gemini / any custom URL template (`{{url}}`)**.
- **Hold (420 ms) or Right-Click any stamp** to remember an author as `Trusted`, `Marketing Slop`, `Scam`, `18+ Adult`, or `Auto`, with **JSON Import/Export** in Settings.

---

## Architecture

```mermaid
flowchart LR
  DOM["X Timeline DOM\n(Classic + Base UI)"] --> Extract["Viewport-First Queue\n& Local 0-Token Rules"]
  Extract -->|Instant hit| Render["2-Phase rAF\nRubber Stamp UI"]
  Extract -->|Uncached batch ≤3| SW["MV3 Service Worker\n(Isolated Key Storage + LRU Cache)"]
  SW --> Gemini["Gemini Decisions API\n(0 Output Tokens + Cloud Visuals)"]
  SW --> OpenAI["OpenAI-Compatible\n(OpenAI / OpenRouter / DeepSeek)"]
  SW --> Ollama["Local Ollama\n(localhost:11434)"]
  Gemini --> Classify["6-Dim Calibrated Classifier\n(decision-rules.js)"]
  OpenAI --> Classify
  Ollama --> Classify
  Classify --> Render
```

---

## Installation

### Quick Build (Zero Dependencies)

Requires Node.js 20+ (no `npm install` needed—zero third-party runtime packages):

```bash
git clone https://github.com/dadada98hu/x-post-stamper.git
cd x-post-stamper
npm run verify
```

This generates clean, ready-to-load bundles in `dist/`:
- `dist/chrome/` — Chrome, Edge, Brave, Arc, Vivaldi
- `dist/firefox/` — Firefox (MV3)
- `dist/safari/` — macOS & iOS/iPadOS Safari

### Load into Your Browser
- **Chrome / Edge / Brave / Arc**:
  1. Open `chrome://extensions` and enable **Developer mode**.
  2. Click **Load unpacked** and select `dist/chrome`.
  3. Click the crimson **`印`** extension icon → **Settings & API Key** → paste your free [Google AI Studio API Key](https://aistudio.google.com/apikey) (or switch to **Local Ollama** / **OpenAI**) and click **Test Connection**.
- **Firefox**:
  1. Open `about:debugging#/runtime/this-firefox`.
  2. Click **Load Temporary Add-on...** and choose `dist/firefox/manifest.json`.
- **Safari (macOS & iOS/iPadOS)**:
  ```bash
  xcrun safari-web-extension-converter dist/safari --project-location ./safari-app --app-name "XPostStamper"
  ```
  Open the generated Xcode project and build for macOS or iOS/iPadOS (zero converter warnings).

---

## Privacy & Permissions

- **Minimal Permissions**: Requests only `storage`, `tabs`, and `scripting`. No `cookies`, no `history`, no `nativeMessaging`.
- **Zero Telemetry / Zero Backend**: 100% client-side. API keys live strictly in browser local storage and are never exposed to `x.com` page scripts.
- **Automated Secret-Leak CI**: Every commit is verified by [`tests/security.test.mjs`](tests/security.test.mjs).

---

## Contributing

PRs are super welcome! One of the easiest ways to contribute is adding verified engineering orgs or open-source maintainers to [`src/shared/handles.js`](src/shared/handles.js) or adding new locales to [`src/shared/i18n.js`](src/shared/i18n.js). See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE)
