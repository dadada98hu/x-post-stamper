# Contributing to X Post Stamper

Thank you for helping make X (Twitter) readable again! Contributions of all sizes are welcome.

## High-Impact Ways to Contribute

1. **Curate Primary-Source Handles (`src/shared/handles.js`)**:
   - Add verified engineering teams, open-source project accounts, or active researchers/maintainers.
   - Keep entries lowercase (`@example`) and grouped under the appropriate section.
2. **Improve X DOM Resilience (`src/content/content.js`)**:
   - X frequently A/B tests between classic `data-testid` markup and Tailwind/Base UI markup. Add unit tests in `tests/dom-extraction.test.mjs` for any new DOM edge case.
3. **Tune Classification Rules & Providers (`src/shared/decision-rules.js`, `src/shared/providers.js`)**:
   - Include concrete test fixtures in `tests/decision-rules.test.mjs` or `tests/providers.test.mjs`.
4. **Translations (`src/shared/i18n.js`)**:
   - Add new locales (e.g., `ja`, `ko`, `es`, `de`) while maintaining 100% key parity verified by `tests/i18n.test.mjs`.

## Development Workflow

```bash
# 1. Build Chrome, Firefox, and Safari bundles into dist/
npm run build

# 2. Run all unit, DOM, provider, i18n, and security checks (zero runtime dependencies)
npm test

# 3. Full verification + ZIP packaging
npm run verify && npm run build:zip
```

## Pull Request Checklist

- [ ] `npm run verify` passes locally with zero failures.
- [ ] No hardcoded API keys, personal domains, or unnecessary browser permissions (`cookies`, `nativeMessaging`).
- [ ] Keep zero third-party runtime dependencies inside `src/`.
