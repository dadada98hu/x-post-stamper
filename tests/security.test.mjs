import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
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
