# Changelog

## v4.3.3 — Anti-Spoofing, Virtual-List & Provider Hardening (2026-12-27)

### Highlights
- **Anti-Spoofing & Quoted-Card Isolation (`content.js`)**: Closed blue-check display-name/handle spoofing and non-official organization affiliate badge elevation (`isLabInsider` now requires verified official organization handles); isolated Base UI embedded quote cards, repost banners, and focal detail posts to prevent cross-post metadata bleed.
- **Virtual-List & Cache-Epoch Concurrency (`content.js`, `service-worker.js`)**: Fixed stale stamps on recycled virtual-list nodes (including promoted cards without `/status/` links), refreshed live DOM references in `pendingMap`, introduced `cacheEpoch` with automatic client requeue on stale inflight responses, and preserved Safari WebExtension sender authentication when optional `sender.id` is omitted.
- **Provider Parsing & Security (`providers.js`, `decision-rules.js`, `i18n.js`)**: Distinguished real Google RPC HTTP 400 / HTTP 200 `promptFeedback.blockReason` safety blocks from fatal config/key/region errors (preventing 7× retry storms); hardened OpenAI/Ollama balanced JSON and `[POST_N]` ID matching against partial-response misattribution; prevented `null`/`""` fields from laundering scam verdicts via `safeClampedNumber`; fixed negative `Retry-After` date parsing and i18n `$&`/`$$`/prototype-key edge cases.
- **UI, Build & Test Suite (`options.js`, `popup.js`, `scripts/build.mjs`, `tests/`)**: Fixed Safari Blob download revocation timing, added 2 MB import limits and in-place updates at the 2,000-override cap, added recursive manifest/HTML/SW asset integrity checks and macOS-metadata-free ZIP packaging (`zip -rqX`), and expanded automated tests to **46/46 passing** from clean checkouts.

## v4.3.2 — Quoted Base UI Card Fixture & Community Primary-Source Updates (2026-12-19)

### Highlights
- **Quoted Base UI Card Extraction Coverage (`tests/dom-extraction.test.mjs`)**: Merged the repository's first external community pull request (#6 by `@anushkasingh-commits`), adding regression coverage for quoted Base UI card posts so primary-source metadata and quote links stay intact.
- **Expanded Offline Primary-Source Directory (`handles.js`)**: Added widely followed open-source engineering accounts (`@astral_sh`, `@bunjavascript`, `@vite_js`, `@typescript`, `@duckdb`, `@sqlite`, `@homebrew`, `@base_ui`) and indie/OSS maintainers (`@sindresorhus`, `@jordibruin`, `@charliermarsh`, `@antfu7`, `@jarredsumner`) to the 0-token local fast path.
- **Handle Normalization Guard (`tests/decision-rules.test.mjs`)**: Added an automated invariant test ensuring every entry in `OFFICIAL_SOURCE_HANDLES` and `AI_LAB_INSIDER_HANDLES` remains strictly normalized (`^@[a-z0-9_]+$`) for future community PRs.

## v4.3.1 — Provider-Neutral Positioning, OpenAI GPT-6 Luna Support & Community Standards (2026-12-16)

### Highlights
- **OpenAI GPT-6 Luna & Reasoning Model Compatibility (`providers.js`)**: Upgraded default OpenAI model from `gpt-4.1-mini` to `gpt-6-luna`; added spec-compliant `buildOpenAIChatRequestBody()` that automatically sets `reasoning_effort: "none"` for fast OpenAI classification models (`gpt-6-luna`, `gpt-5.4-mini`, `gpt-6.1-terra`, etc.) and omits `temperature` for mandatory reasoning models (`gpt-6.3-astra`, `gpt-6.2-sol`, `o3`, etc.) while keeping third-party OpenAI-compatible gateways (`OpenRouter`, `DeepSeek`, `Groq`, `Ollama`) clean.
- **Provider-Neutral Presentation & Multi-Browser Docs**: Refreshed `README.md`, `README.zh-CN.md`, Settings engine order, and MV3 manifest descriptions (`<= 132` chars) to present OpenAI, local Ollama / LM Studio, Google Gemini Decisions, and Offline Rules neutrally across Chrome, Microsoft Edge, Firefox, and Safari.
- **Community Health Standards**: Added Contributor Covenant `CODE_OF_CONDUCT.md` and upgraded `.github/ISSUE_TEMPLATE` to structured YAML Issue Forms (`bug_report.yml`, `feature_request.yml`, `add_official_handle.yml`, `config.yml`).

## v4.3.0 — Upgrade Default Engine to Gemini Decision 2 (2026-12-16)

### Highlights
- **Default Engine Upgraded to `gemini-decision-2`**: Switched default Gemini Decisions API model from `gemini-decision-1` to `gemini-decision-2` (higher AA Decision Index accuracy, faster latency, stronger 256K context & multimodal judgment, still `0` output tokens and compatible with the free Google AI Studio tier).
- **Seamless Legacy Migration & Cache Refresh (`v4.1` schema)**: Added automatic settings migration (`migrateLegacySettings`) in `service-worker.js` so existing `v4.0–v4.2` users with persisted `geminiModel: "gemini-decision-1"` seamlessly upgrade to `gemini-decision-2` and refresh stale 1st-gen caches on update without losing API keys or author overrides.
- **Official Source Directory & 8-Language Localization**: Added `@googleaistudio` to `OFFICIAL_SOURCE_HANDLES` (0-token primary-source fast path) and updated model labels/help strings across all 8 languages (`en`, `zh-CN`, `zh-TW`, `ja`, `ko`, `de`, `fr`, `es`).

## v4.2.0 — Safari Web Extension 0-Warning Upgrade, Security Hardening & Adaptive HIG UI (2026-12-16)

Comprehensive upgrade following a two-track audit against Apple Safari Web Extension Developer Documentation, App Store Review Guidelines, macOS/iOS Human Interface Guidelines, Accessibility, and Apple Style Guide.

### Critical Security & Permission Fixes
- **Fixed Tab-Hosted Options Page Sender Auth (`service-worker.js`)**: Replaced brittle `!sender?.tab` check with strict `isTrustedExtensionSender(sender)` validating `sender.id` and `runtime.getURL("")` prefix so tab-opened Settings pages reliably read/save keys, test connections, and import overrides across Safari, Chrome, and Firefox while keeping `x.com` content scripts completely isolated.
- **Closed Unauthorized Cache/Override Reset**: Guarded `CLEAR_CACHE` and `CLEAR_AUTHOR_OVERRIDES` behind `isTrustedExtensionSender` so untrusted page scripts can never wipe user overrides or cache.
- **Blocked `customActionUrl` XSS & Unsafe Redirects (`decision-rules.js`, `content.js`, `service-worker.js`)**: Added `validateActionUrl()` rejecting `javascript:`, `data:`, `vbscript:`, `file:`, `blob:`, `about:`, browser/extension schemes, and control characters; enforced `isSafeXPostUrl()` (`https://(x|twitter).com/`) before quoted-post fallback navigation.
- **Transport, Secret Redaction & Input Validation (`providers.js`, `service-worker.js`)**: Enforced `HTTPS` for remote credentialed OpenAI-compatible endpoints (`HTTP` allowed for `localhost`/`127.0.0.1`/`::1` only); added `redactSecrets()` across errors and console logs; stored opaque key hashes instead of raw API keys in rate-limit cooldown state (persisted in `storage.session` when available) with immediate short-circuit on active cooldown; wrapped `AbortError` as readable timeout; hardened prompt-injection boundaries; validated override modes & settings keys; capped imports at 2,000 entries and invalidated matching cache entries; switched batch retries & multi-chunk execution to `Promise.allSettled`; snapshotted storage writes in `enqueuePersist`.

### Safari Web Extension & App Store Compliance
- **0-Warning Safari Conversion**: Removed unsupported `options_ui.open_in_tab` from `safari.json`, added `optional_host_permissions` (`https://*/*`, `http://*/*`), generated full Retina icon set (`16, 32, 48, 64, 96, 128, 256, 512 px`), removed unnecessary `tabs` permission across all 3 manifests (`permissions: ["storage", "scripting"]`), unified `globalThis.browser || globalThis.chrome` across all scripts, and verified `xcrun safari-web-extension-converter` exits with **0 warnings** across macOS/iOS/iPadOS.
- **App Store 4.4.2 & iOS Performance Compliance**: Removed `setupIPadHomeScreenExportRemodel()` (which stripped X's `<link rel="manifest">` via an un-debounced `<head>` MutationObserver).
- **Safari Site-Access & Origin Permission UX**: Added non-intrusive `x.com` site-access detection banner in Popup and explicit host-permission denial feedback in Settings.

### Adaptive Apple HIG UI, Accessibility & Full 8-Language Settings
- **Full 8-Language Settings Localization**: Wired 100% of `options.html` headings, labels, dropdown options, help texts, checkboxes, buttons, and override mode pills to `i18n.js` with live language switching, dynamic `<html lang>`, dynamic `document.title`, dynamic manifest version in Popup (fixing hardcoded `v4.0`), `Intl.NumberFormat` compact counters, and `⌘S` / `Ctrl+S` save shortcut.
- **Adaptive Light & Dark Mode + High Contrast / Reduced Motion**: Upgraded `popup.css`, `options.css`, and `content.css` with `:root { color-scheme: light dark; }` Apple Base/Elevated Light & Dark palettes, responsive compact 320px popup layout (zero horizontal overflow on iOS/iPadOS sheets), `env(safe-area-inset-*)`, 44px touch targets under `@media (pointer: coarse)`, `prefers-contrast: more`, `forced-colors: active`, `prefers-reduced-transparency: reduce`, and complete `prefers-reduced-motion: reduce`; fixed transparent `rgba(0,0,0,0)` misdetection in `syncXPageTheme()`.
- **Keyboard & VoiceOver Accessibility**: Added `aria-labelledby`, `role="menuitemradio"` + `aria-checked`, ArrowUp/ArrowDown/Home/End menu navigation, Tab focus loop, focus restoration on close, scoped `Escape` handling, `aria-live="polite"` status announcements, `:focus-visible` focus rings, `article.xstamp-dimmed:focus-within` clarity restoration, post-mount real-rect positioning, and mobile bottom-sheet Score Inspector (`.xstamp-inspector--sheet`).
- **Apple Style Guide Polish (All 8 Languages)**: Replaced ASCII `...` and `->` with typographic `…` and `→`, standardized `{latency}\u00A0ms` spacing, replaced non-inclusive blacklist/whitelist wording, unified Traditional Chinese (`貼文`/`原貼文`), and enforced Style Guide checks in `tests/i18n.test.mjs` (23/23 automated tests passing).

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
