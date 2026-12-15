# Security & Privacy Policy

## Privacy Architecture

- **100% Client-Side BYOK**: X Post Stamper runs no backend server, proxy, analytics, or telemetry.
- **Key Isolation & Trusted Sender Verification**: Your API keys are stored locally via `storage.local` and are only accessible to trusted extension-origin pages (verified by `sender.id` and `runtime.getURL("")` prefix, supporting both popup and tab-hosted Options pages). Keys are never injected into `x.com` / `twitter.com` page contexts, are never persisted as raw strings inside rate-limit cooldown state (opaque hashes only), and are redacted from error messages and console logs.
- **Minimal Permissions**: Only `storage` and `scripting` are requested across Chrome, Firefox, and Safari (plus `optional_host_permissions` only for user-configured custom BYOK endpoints). The extension intentionally does **not** request `tabs`, `cookies`, `history`, or `nativeMessaging`.
- **Transport & URL Validation**: Remote OpenAI-compatible gateways require `HTTPS` (`HTTP` is restricted to `localhost`/`127.0.0.1`/`::1`). Custom quick-open URL templates block dangerous schemes (`javascript:`, `data:`, `vbscript:`, `file:`, `blob:`, `about:`, browser/extension schemes, and control characters), and quoted-post navigation enforces `https://(x|twitter).com/`.
- **Direct Provider Calls**: Post metadata (and optionally cloud-fetched low-resolution Twitter CDN URLs when multimodal mode is enabled) is sent directly from your browser to the AI provider you explicitly configured (Google AI Studio, OpenAI-compatible gateway, or local Ollama).

## Reporting a Vulnerability

If you discover a security vulnerability (such as XSS in content injection, prompt-injection bypass, or permission overreach), please open a private security advisory on GitHub rather than posting exploit details publicly.
