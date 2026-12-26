import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, "..");

const RULES = require("../src/shared/decision-rules.js");
const PROVIDERS = require("../src/shared/providers.js");
const SW = require("../src/background/service-worker.js");

const FORBIDDEN_PATTERNS = [
  /AIza[0-9A-Za-z_-]{20,}/,
  /sk-[0-9A-Za-z_-]{20,}/,
  /gh[po]_[0-9A-Za-z]{20,}/,
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
  /sslip\.io/i,
  /nip\.io/i,
  /\/Users\/[A-Za-z0-9._-]+\//,
  /\/home\/[A-Za-z0-9._-]+\//,
  /C:\\Users\\[A-Za-z0-9._-]+\\/,
];

function collectFiles(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === ".git" || entry.name === "node_modules") continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) collectFiles(full, out);
    else if (/\.(js|mjs|json|html|css|md|yml|yaml)$/i.test(entry.name)) out.push(full);
  }
  return out;
}

test("repository contains zero hardcoded API keys, private domains, or personal identifiers", () => {
  const files = [
    ...collectFiles(path.join(ROOT, "src")),
    ...collectFiles(path.join(ROOT, "scripts")),
    ...collectFiles(path.join(ROOT, "docs")),
    ...collectFiles(path.join(ROOT, "dist")),
  ];
  assert.ok(files.length > 0, "Expected source files to scan");

  for (const file of files) {
    const content = fs.readFileSync(file, "utf8");
    for (const pattern of FORBIDDEN_PATTERNS) {
      assert.equal(
        pattern.test(content),
        false,
        `Forbidden pattern ${pattern} matched in ${path.relative(ROOT, file)}`
      );
    }
  }
});

test("all target manifests follow minimal permission principles and Safari Web Extension compliance", () => {
  for (const target of ["chrome", "firefox", "safari"]) {
    const manifestPath = path.join(ROOT, "src", "manifests", `${target}.json`);
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    assert.equal(manifest.manifest_version, 3);
    assert.ok(
      manifest.description.length <= 132,
      `${target} manifest description (${manifest.description.length} chars) exceeds Chrome Web Store 132-char limit`
    );
    assert.deepEqual(
      manifest.permissions,
      ["storage", "scripting"],
      `${target} must request only minimal permissions [storage, scripting]`
    );
    assert.ok(!manifest.permissions.includes("tabs"), `${target} must not request broad tabs permission`);
    assert.ok(!manifest.permissions.includes("cookies"), `${target} must not request cookies`);
    assert.ok(
      !manifest.permissions.includes("nativeMessaging"),
      `${target} must not request nativeMessaging`
    );
    assert.ok(
      Array.isArray(manifest.optional_host_permissions) &&
        manifest.optional_host_permissions.includes("https://*/*"),
      `${target} must declare optional_host_permissions for BYOK custom endpoints`
    );
    if (target === "safari") {
      assert.equal(manifest.background.type, undefined, "Safari manifest must not set background.type=module");
      assert.equal(
        manifest.options_ui?.open_in_tab,
        undefined,
        "Safari manifest must not declare unsupported options_ui.open_in_tab"
      );
      for (const sz of ["16", "32", "48", "64", "96", "128", "256", "512"]) {
        assert.ok(manifest.icons?.[sz], `Safari manifest missing ${sz}px icon`);
        assert.ok(
          fs.existsSync(path.join(ROOT, "src", manifest.icons[sz])),
          `Missing Safari icon file ${manifest.icons[sz]}`
        );
      }
    }
    if (target === "firefox") {
      assert.equal(manifest.browser_specific_settings?.gecko?.id, "x-post-stamper@dadada98hu.github.io");
      assert.deepEqual(manifest.browser_specific_settings?.gecko?.data_collection_permissions?.required, ["none"]);
    }
  }
});

test("validateActionUrl blocks dangerous schemes and accepts HTTPS and app deep-links", () => {
  const blocked = [
    "javascript:alert(1)",
    "JAVASCRIPT:alert(document.cookie)",
    "  javascript:\nalert(1)",
    "data:text/html,<script>alert(1)</script>",
    "vbscript:msgbox(1)",
    "file:///etc/passwd",
    "blob:https://x.com/1234",
    "about:blank",
    "chrome://settings",
    "chrome-extension://abcdef/options/options.html",
    "safari-web-extension://1234-5678/options/options.html",
    "moz-extension://1234/options/options.html",
    "https://chatgpt.com/?q={{url}}\nmalicious",
    "",
  ];
  for (const url of blocked) {
    assert.equal(RULES.validateActionUrl(url), null, `Expected unsafe URL to be blocked: ${url}`);
  }

  const allowed = [
    "https://chatgpt.com/?q={{url}}",
    "https://claude.ai/new?q={{url}}",
    "http://localhost:8080/?url={{url}}",
    "obsidian://new?content={{url}}",
    "shortcuts://run-shortcut?name=SavePost&input={{url}}",
  ];
  for (const url of allowed) {
    assert.equal(RULES.validateActionUrl(url), url, `Expected safe URL to pass: ${url}`);
  }

  assert.equal(RULES.isSafeXPostUrl("https://x.com/OpenAI/status/12345"), true);
  assert.equal(RULES.isSafeXPostUrl("https://twitter.com/OpenAI/status/12345"), true);
  assert.equal(RULES.isSafeXPostUrl("javascript:alert(1)"), false);
  assert.equal(RULES.isSafeXPostUrl("https://evil.example/OpenAI/status/12345"), false);
});

test("service worker sender authentication allows tab-based options page and rejects x.com content scripts", () => {
  const fakeExt = {
    runtime: {
      id: "ext-abc-123",
      getURL: (p) => `safari-web-extension://ext-abc-123/${p}`,
    },
  };

  // Popup (no tab, extension URL)
  assert.equal(
    SW.isTrustedExtensionSender(
      { id: "ext-abc-123", url: "safari-web-extension://ext-abc-123/popup/popup.html" },
      fakeExt
    ),
    true
  );

  // Options page opened in a browser tab (sender.tab IS present, URL is extension origin!)
  assert.equal(
    SW.isTrustedExtensionSender(
      {
        id: "ext-abc-123",
        tab: { id: 42 },
        url: "safari-web-extension://ext-abc-123/options/options.html",
      },
      fakeExt
    ),
    true
  );

  // Content script on x.com (must be rejected!)
  assert.equal(
    SW.isTrustedExtensionSender(
      { id: "ext-abc-123", tab: { id: 7 }, url: "https://x.com/home" },
      fakeExt
    ),
    false
  );

  // Foreign extension sender (must be rejected!)
  assert.equal(
    SW.isTrustedExtensionSender(
      { id: "other-ext-999", url: "safari-web-extension://other-ext-999/options.html" },
      fakeExt
    ),
    false
  );
});

test("sanitizeSettingsPatch enforces HTTPS for remote OpenAI endpoints and rejects unsafe customActionUrl", () => {
  const badUrl = SW.sanitizeSettingsPatch({ customActionUrl: "javascript:alert(1)" });
  assert.equal(badUrl.ok, false);

  const badHttp = SW.sanitizeSettingsPatch({ openaiBaseUrl: "http://evil.example/v1" });
  assert.equal(badHttp.ok, false);

  const localHttp = SW.sanitizeSettingsPatch({ openaiBaseUrl: "http://127.0.0.1:8000/v1" });
  assert.equal(localHttp.ok, true);
  assert.equal(localHttp.patch.openaiBaseUrl, "http://127.0.0.1:8000/v1");

  const validHttps = SW.sanitizeSettingsPatch({
    openaiBaseUrl: "https://openrouter.ai/api/v1/",
    customActionUrl: "https://claude.ai/new?q={{url}}",
    unknownInjectedKey: "ignored",
  });
  assert.equal(validHttps.ok, true);
  assert.equal(validHttps.patch.openaiBaseUrl, "https://openrouter.ai/api/v1");
  assert.equal("unknownInjectedKey" in validHttps.patch, false);

  const redacted = PROVIDERS.redactSecrets(
    "HTTP 401 for Bearer sk-mockSecretToken99999 and AIzaSyMockKey1234567890123",
    ["custom-secret-value"]
  );
  assert.ok(!redacted.includes("sk-mockSecretToken99999"));
  assert.ok(!redacted.includes("AIzaSyMockKey1234567890123"));
});

test("migrateLegacySettings upgrades persisted gemini-decision-1 on schema bump without overwriting custom models", () => {
  const upgraded = SW.migrateLegacySettings(
    { geminiModel: "gemini-decision-1", geminiApiKey: "test-key" },
    "v4.0",
    "v4.1"
  );
  assert.equal(upgraded.migrated, true);
  assert.equal(upgraded.settings.geminiModel, "gemini-decision-2");
  assert.equal(upgraded.settings.geminiApiKey, "test-key");

  const alreadyCurrent = SW.migrateLegacySettings(
    { geminiModel: "gemini-decision-1" },
    "v4.1",
    "v4.1"
  );
  assert.equal(alreadyCurrent.migrated, false);
  assert.equal(alreadyCurrent.settings.geminiModel, "gemini-decision-1");

  const customModel = SW.migrateLegacySettings(
    { geminiModel: "gemini-decision-custom" },
    "v4.0",
    "v4.1"
  );
  assert.equal(customModel.migrated, false);
  assert.equal(customModel.settings.geminiModel, "gemini-decision-custom");
});

test("security hardening: extra blocked URL schemes, Safari-safe sender auth, safe cache keys, and language whitelist", () => {
  for (const dangerous of [
    "jscript:alert(1)",
    "ms-msdt:/id PCWDiagnostic",
    "shell:ControlPanelFolder",
    "devtools://devtools/bundled/inspector.html",
    "chrome-untrusted://media-app/",
    "jar:https://example.com/a.jar!/index.html",
  ]) {
    assert.equal(RULES.validateActionUrl(dangerous), null, `Must block ${dangerous}`);
  }

  const fakeSafariExt = {
    runtime: { id: "ext-abc-123", getURL: (p) => `safari-web-extension://ext-abc-123/${p}` },
  };
  // Safari/WebKit options/popup may omit optional sender.id while providing authentic extension origin URL
  assert.equal(
    SW.isTrustedExtensionSender(
      { url: "safari-web-extension://ext-abc-123/options/options.html" },
      fakeSafariExt
    ),
    true
  );
  // Empty sender lacking both url and id must still be rejected when extOrigin is known
  assert.equal(SW.isTrustedExtensionSender({}, fakeSafariExt), false);
  // Cross-origin URL without sender.id must be rejected
  assert.equal(
    SW.isTrustedExtensionSender({ url: "https://x.com/home" }, fakeSafariExt),
    false
  );
  assert.equal(
    SW.isTrustedExtensionSender(
      { url: "safari-web-extension://other-ext-999/options/options.html" },
      fakeSafariExt
    ),
    false
  );

  // Prototype keys must be rejected as cache keys
  assert.equal(SW.isSafeCacheKey("__proto__"), false);
  assert.equal(SW.isSafeCacheKey("constructor"), false);
  assert.equal(SW.isSafeCacheKey("prototype"), false);
  assert.equal(SW.isSafeCacheKey("  "), false);
  assert.equal(SW.isSafeCacheKey("1234567890"), true);

  // Unknown language sanitizes to auto; embedded credentials / query in endpoint rejected
  const patchedLang = SW.sanitizeSettingsPatch({ language: "xx-INVALID<script>" });
  assert.equal(patchedLang.ok, true);
  assert.equal(patchedLang.patch.language, "auto");

  assert.equal(
    SW.sanitizeSettingsPatch({ openaiBaseUrl: "https://user:secret@api.openai.com/v1" }).ok,
    false
  );
  assert.equal(
    SW.sanitizeSettingsPatch({ ollamaBaseUrl: "http://localhost:11434/v1?x=1" }).ok,
    false
  );
});

test("safePersistState halves stampCache to recover from QuotaExceededError and mergeAuthorOverrides updates existing entries at cap", async () => {
  const bigCache = {};
  for (let i = 0; i < 140; i++) {
    bigCache[`id_${i}`] = { category: "neutral", evaluatedAt: i + 1 };
  }
  const state = { stampCache: bigCache };
  let attempts = 0;
  let savedCount = 0;
  const origChrome = globalThis.chrome;
  globalThis.chrome = {
    storage: {
      local: {
        set: async (payload) => {
          attempts += 1;
          if (attempts === 1) throw new Error("QuotaExceededError: QUOTA_BYTES exceeded");
          savedCount = Object.keys(payload.stampCache || {}).length;
        },
      },
    },
  };
  try {
    await SW.safePersistState(state, { stampCache: state.stampCache });
    assert.equal(attempts, 2);
    assert.equal(savedCount, 70);
    assert.equal(Object.keys(state.stampCache).length, 70);
  } finally {
    globalThis.chrome = origChrome;
  }

  // mergeAuthorOverrides at cap still updates existing handle while rejecting brand-new overflow handles
  const existing = {
    "@alice": { mode: "trusted", displayName: "Alice", updatedAt: 1 },
    "@bob": { mode: "adult", displayName: "Bob", updatedAt: 2 },
  };
  const res = SW.mergeAuthorOverrides(
    existing,
    {
      "@Alice": { mode: "blocked_marketing" },
      "@charlie": { mode: "trusted" },
    },
    2
  );
  assert.equal(res.imported, 1);
  assert.equal(existing["@alice"].mode, "blocked_marketing");
  assert.equal("@charlie" in existing, false);
});

test("service worker discards stale in-flight API verdicts after cache invalidation and ignores prototype post IDs", async () => {
  const origEvaluate = PROVIDERS.evaluatePostsBatch;
  const testState = {
    settings: {
      enabled: true,
      stampAdsLocally: true,
      multimodalEnabled: false,
      sensitivity: "balanced",
      provider: "openai_compatible",
      openaiApiKey: "sk-test-epoch",
      openaiBaseUrl: "https://api.openai.com/v1",
      openaiModel: "gpt-6-luna",
    },
    stats: {
      totalScanned: 0,
      flaggedCount: 0,
      marketingCount: 0,
      scamCount: 0,
      skipCount: 0,
      worthCount: 0,
      adultCount: 0,
      neutralCount: 0,
      adCount: 0,
      officialSourceCount: 0,
      totalInputTokens: 0,
      totalOutputTokens: 0,
      todayDate: new Date().toISOString().slice(0, 10),
      todayScanned: 0,
      todayFlagged: 0,
      lastEngineId: "local-only",
      lastLatencyMs: 0,
    },
    stampCache: {},
    stampCacheSchemaVersion: RULES.SCHEMA_VERSION,
    authorOverrides: {},
  };

  SW._setTestState(testState);
  PROVIDERS.evaluatePostsBatch = async (posts) => {
    // Simulate CLEAR_CACHE or sensitivity change arriving while API call is in flight
    SW._bumpCacheEpoch();
    return {
      evaluated: posts.map((p) => ({
        id: p.id,
        verdict: RULES.buildAdVerdict({ engineId: "openai:gpt-6-luna" }),
      })),
      totalInputTokens: 100,
      totalOutputTokens: 20,
      latencyMs: 50,
      engineId: "openai:gpt-6-luna",
    };
  };

  try {
    const res = await SW.handleEvaluateTweets([
      { id: "__proto__", authorHandle: "@bad", text: "Prototype key attempt" },
      { id: "constructor", authorHandle: "@bad2", text: "Constructor key attempt" },
      { id: "tweet_999", authorHandle: "@user", text: "Regular post" },
    ]);
    assert.equal(res.ok, true);
    assert.equal(res.stale, true);
    assert.deepEqual(res.results, {});
    assert.equal(Object.keys(testState.stampCache).length, 0);
    assert.equal(testState.stats.totalScanned, 0);
  } finally {
    PROVIDERS.evaluatePostsBatch = origEvaluate;
    SW._setTestState(null);
  }
});

test("built dist targets contain every script, stylesheet, page, secondary reference, and icon referenced by their manifests", () => {
  if (!fs.existsSync(path.join(ROOT, "dist", "chrome", "manifest.json"))) {
    execFileSync(process.execPath, [path.join(ROOT, "scripts", "build.mjs")], { cwd: ROOT });
  }
  for (const target of ["chrome", "firefox", "safari"]) {
    const outDir = path.join(ROOT, "dist", target);
    const manifest = JSON.parse(fs.readFileSync(path.join(outDir, "manifest.json"), "utf8"));
    const refs = [
      manifest.background?.service_worker,
      ...(manifest.background?.scripts || []),
      manifest.options_ui?.page,
      manifest.action?.default_popup,
      ...(typeof manifest.action?.default_icon === "string"
        ? [manifest.action.default_icon]
        : Object.values(manifest.action?.default_icon || {})),
      ...Object.values(manifest.icons || {}),
      ...(manifest.content_scripts || []).flatMap((cs) => [...(cs.js || []), ...(cs.css || [])]),
      "shared/providers.js",
      "popup/popup.js",
      "options/options.js",
    ].filter(Boolean);
    assert.ok(refs.length > 0, `Expected manifest asset refs for ${target}`);
    for (const rel of refs) {
      const full = path.join(outDir, rel);
      assert.ok(
        fs.existsSync(full) && fs.statSync(full).isFile(),
        `Missing built asset file dist/${target}/${rel}`
      );
    }
  }
});
