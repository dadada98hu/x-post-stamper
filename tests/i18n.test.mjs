import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const i18n = require("../src/shared/i18n.js");

const EXPECTED_LOCALES = ["en", "zh-CN", "zh-TW", "ja", "ko", "de", "fr", "es"];

function extractPlaceholders(str) {
  return [...String(str).matchAll(/\{([a-zA-Z0-9_]+)\}/g)].map((m) => m[1]).sort();
}

test("i18n supports all 8 world languages with 100% key and placeholder parity", () => {
  assert.deepEqual(i18n.LOCALES, EXPECTED_LOCALES);
  const enKeys = Object.keys(i18n.STRINGS.en).sort();

  for (const locale of EXPECTED_LOCALES) {
    const dict = i18n.STRINGS[locale];
    assert.ok(dict, `Missing locale dictionary: ${locale}`);
    assert.deepEqual(
      Object.keys(dict).sort(),
      enKeys,
      `Key mismatch in locale ${locale}`
    );
    for (const key of enKeys) {
      assert.ok(
        typeof dict[key] === "string" && dict[key].trim().length > 0,
        `Empty translation for ${locale}.${key}`
      );
      assert.deepEqual(
        extractPlaceholders(dict[key]),
        extractPlaceholders(i18n.STRINGS.en[key]),
        `Placeholder mismatch for ${locale}.${key}`
      );
      assert.equal(
        dict[key].includes("..."),
        false,
        `ASCII ellipsis '...' forbidden in ${locale}.${key}; use typographic '…'`
      );
      assert.equal(
        dict[key].includes("->"),
        false,
        `ASCII arrow '->' forbidden in ${locale}.${key}; use '→'`
      );
    }
  }
});

test("i18n resolves regional browser tags across all 8 languages", () => {
  assert.equal(i18n.resolveLanguage("zh-Hant"), "zh-TW");
  assert.equal(i18n.resolveLanguage("zh-HK"), "zh-TW");
  assert.equal(i18n.resolveLanguage("zh-Hans"), "zh-CN");
  assert.equal(i18n.resolveLanguage("ja-JP"), "ja");
  assert.equal(i18n.resolveLanguage("ko-KR"), "ko");
  assert.equal(i18n.resolveLanguage("de-AT"), "de");
  assert.equal(i18n.resolveLanguage("fr-CA"), "fr");
  assert.equal(i18n.resolveLanguage("es-MX"), "es");
  assert.equal(i18n.resolveLanguage("en-GB"), "en");
});

test("i18n interpolates placeholders cleanly across locales", () => {
  assert.equal(
    i18n.t("subCloutSkip", { handle: "@OpenAI" }, "en"),
    "2nd-hand hype · See @OpenAI"
  );
  assert.equal(
    i18n.t("subCloutSkip", { handle: "@OpenAI" }, "zh-CN"),
    "二手蹭热度 · 看 @OpenAI"
  );
  assert.equal(
    i18n.t("subCloutSkip", { handle: "@OpenAI" }, "ja"),
    "二番煎じ引用 · 元投稿 @OpenAI"
  );
  assert.equal(
    i18n.t("inspectorZeroOut", { inTokens: 420 }, "de"),
    "420 rein / 0 raus"
  );
});

test("i18n safely preserves $ replacement tokens, avoids double-interpolation, and ignores Object.prototype keys", () => {
  assert.equal(
    i18n.t("optionsSaveFailed", { error: "price $& $$ $1" }, "en"),
    "Save failed: price $& $$ $1"
  );
  assert.equal(
    i18n.t("optionsTestSuccess", { latency: "{detail}", detail: "ok" }, "en"),
    "Connected ({detail}\u00A0ms · ok)"
  );
  assert.equal(i18n.t("toString", {}, "en"), "toString");
  assert.equal(i18n.t("constructor", {}, "zh-CN"), "constructor");
});
