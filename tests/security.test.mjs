import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");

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

test("all target manifests follow minimal permission principles (no cookies or nativeMessaging)", () => {
  for (const target of ["chrome", "firefox", "safari"]) {
    const manifestPath = path.join(ROOT, "src", "manifests", `${target}.json`);
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    assert.equal(manifest.manifest_version, 3);
    assert.ok(
      manifest.description.length <= 132,
      `${target} manifest description (${manifest.description.length} chars) exceeds Chrome Web Store 132-char limit`
    );
    assert.ok(!manifest.permissions.includes("cookies"), `${target} must not request cookies`);
    assert.ok(
      !manifest.permissions.includes("nativeMessaging"),
      `${target} must not request nativeMessaging`
    );
    if (target === "safari") {
      assert.equal(manifest.background.type, undefined, "Safari manifest must not set background.type=module");
    }
    if (target === "firefox") {
      assert.equal(manifest.browser_specific_settings?.gecko?.id, "x-post-stamper@dadada98hu.github.io");
      assert.deepEqual(manifest.browser_specific_settings?.gecko?.data_collection_permissions?.required, ["none"]);
    }
  }
});
