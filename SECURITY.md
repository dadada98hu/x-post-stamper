# Security & Privacy Policy

## Privacy Architecture

- **100% Client-Side BYOK**: X Post Stamper runs no backend server, proxy, analytics, or telemetry.
- **Key Isolation**: Your API keys are stored locally via `chrome.storage.local` and are only read inside the extension's background service worker and options page—never injected into X page contexts.
- **Minimal Permissions**: Only `storage`, `tabs`, and `scripting` are requested. The extension intentionally does **not** request `cookies`, `history`, or `nativeMessaging`.
- **Direct Provider Calls**: Post metadata (and optionally cloud-fetched low-resolution Twitter CDN URLs when multimodal mode is enabled) is sent directly from your browser to the AI provider you explicitly configured (Google AI Studio, OpenAI-compatible gateway, or local Ollama).

## Reporting a Vulnerability

If you discover a security vulnerability (such as XSS in content injection, prompt-injection bypass, or permission overreach), please open a private security advisory on GitHub rather than posting exploit details publicly.
