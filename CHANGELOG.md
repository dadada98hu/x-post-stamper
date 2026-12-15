# Changelog

## v4.1.0 — 8-Language Global Localization & Social Preview (2026-12-15)

### Highlights
- **Full 8-Language Localization (`en`, `zh-CN`, `zh-TW`, `ja`, `ko`, `de`, `fr`, `es`)**: Native translations across stamps, verdict score inspector, author memory menus, popup dashboard, and settings, with automatic regional browser locale detection (`zh-Hant`/`zh-HK`, `ja-JP`, `ko-KR`, `de-AT`, `fr-CA`, `es-MX`, etc.).
- **Strict i18n CI Parity**: Expanded `tests/i18n.test.mjs` to enforce 100% key and placeholder parity across all 8 languages.
- **Repository Presentation**: Added crisp 1280×640 Social Preview artwork for GitHub / X / Reddit link sharing.

## v4.0.0 — Open-Source Release (2026-12-09)

### Highlights
- **Multi-Provider BYOK Engine**: Flagship 0-output-token **Google Gemini Decisions API (`gemini-decision-1`)** + **OpenAI-Compatible** (`OpenAI / OpenRouter / DeepSeek / Groq`) + **Local Ollama / LM Studio** (no API key required) + **Offline Local Rules** mode.
- **Cross-Browser MV3 Distribution**: One clean build script outputs `dist/chrome`, `dist/firefox`, and `dist/safari` (`xcrun safari-web-extension-converter` 0-warning ready) with zero third-party runtime dependencies.
- **Calibrated Verdict Score Inspector**: Click any stamp to inspect Substance (0–3), Promo, Clout-Chasing, and Deceptive probabilities, latency, and token usage (`0 out`), plus quick Copy / Open in AI / Author Override actions.
- **First-Principles Quote-Tweet Protection**: Dims low-effort clout-chasing quote wrappers while keeping the quoted primary post crisp, with a 1-click `Original @author ↗` SPA jump pill.
- **Dual-Stack X DOM Engine**: Supports both classic `[data-testid="tweet"]` and X's Tailwind/Base UI markup, fixes native-video false-positive ad detection, and adapts automatically to X Light / Dim / Lights Out themes.
- **Full Bilingual i18n**: Auto-detects and switches seamlessly between English and Simplified Chinese (`en` / `zh-CN`).
- **Privacy & Security Hardening**: Minimal permissions (`storage`, `tabs`, `scripting` only), isolated key storage, author allowlist/blocklist JSON import/export, and automated secret-leak CI tests.
