import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const i18n = require("../src/shared/i18n.js");

test("i18n has 100% key parity between English and Simplified Chinese", () => {
  const enKeys = Object.keys(i18n.STRINGS.en).sort();
  const zhKeys = Object.keys(i18n.STRINGS["zh-CN"]).sort();
  assert.deepEqual(enKeys, zhKeys);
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
    i18n.t("inspectorZeroOut", { inTokens: 420 }, "en"),
    "420 in / 0 out"
  );
});
