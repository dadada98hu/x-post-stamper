# Changelog

## v4.0.0 — Open-Source Release (2026-12-09)

### Highlights
- **Multi-Provider BYOK Engine**: Flagship 0-output-token **Google Gemini Decisions API (`gemini-decision-1`)** + **OpenAI-Compatible** (`OpenAI / OpenRouter / DeepSeek / Groq`) + **Local Ollama / LM Studio** (no API key required) + **Offline Local Rules** mode.
- **Cross-Browser MV3 Distribution**: One clean build script outputs `dist/chrome`, `dist/firefox`, and `dist/safari` (`xcrun safari-web-extension-converter` 0-warning ready) with zero third-party runtime dependencies.
- **Calibrated Verdict Score Inspector**: Click any stamp to inspect Substance (0–3), Promo, Clout-Chasing, and Deceptive probabilities, latency, and token usage (`0 out`), plus quick Copy / Open in AI / Author Override actions.
- **First-Principles Quote-Tweet Protection**: Dims low-effort clout-chasing quote wrappers while keeping the quoted primary post crisp, with a 1-click `Original @author ↗` SPA jump pill.
- **Dual-Stack X DOM Engine**: Supports both classic `[data-testid="tweet"]` and X's Tailwind/Base UI markup, fixes native-video false-positive ad detection, and adapts automatically to X Light / Dim / Lights Out themes.
- **Full Bilingual i18n**: Auto-detects and switches seamlessly between English and Simplified Chinese (`en` / `zh-CN`).
- **Privacy & Security Hardening**: Minimal permissions (`storage`, `tabs`, `scripting` only), isolated key storage, author allowlist/blocklist JSON import/export, and automated secret-leak CI tests.
