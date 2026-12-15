import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
require("../src/shared/i18n.js");
require("../src/shared/handles.js");
require("../src/shared/decision-rules.js");
const PROVIDERS = require("../src/shared/providers.js");

test("Gemini Decisions provider splits HTTP 400 batch and retries single post without images", async () => {
  PROVIDERS._resetCooldowns();
  let callCount = 0;

  const mockFetch = async (_url, init) => {
    callCount += 1;
    const body = JSON.parse(init.body);
    const hasImages = body.input.some((b) => b.type === "image");
    const postCount = Object.keys(body.questions).filter((k) => k.endsWith("_cat")).length;

    // Fail the 2-post batch with 400, and fail post 1 when image is included
    if (postCount > 1 || (hasImages && body.input.some((b) => b.text?.includes("sensitive photo")))) {
      return {
        ok: false,
        status: 400,
        text: async () => JSON.stringify({ error: { code: "image_safety", message: "Blocked image" } }),
      };
    }

    return {
      ok: true,
      status: 200,
      json: async () => ({
        usage: { total_input_tokens: 320, total_output_tokens: 0 },
        answers: {
          p0_cat: { choice: "worth_reading", confidence: 0.86, probabilities: { worth_reading: 0.86 } },
          p0_substance: { score: 2.5, probabilities: { "2": 0.5, "3": 0.5 } },
          p0_promo: { noul: 0.05 },
          p0_clout: { noul: 0.05 },
          p0_deceptive: { noul: 0.02 },
          p0_adult: { noul: 0.01 },
        },
      }),
    };
  };

  const res = await PROVIDERS.evaluatePostsBatch(
    [
      { id: "p1", authorHandle: "@dev1", text: "Clean benchmark post" },
      {
        id: "p2",
        authorHandle: "@dev2",
        text: "Post with sensitive photo",
        imageUrls: ["https://pbs.twimg.com/media/PHOTO1?format=jpg&name=large"],
      },
    ],
    { provider: "gemini_decisions", geminiApiKey: "test-key-123" },
    { fetchImpl: mockFetch }
  );

  assert.equal(res.evaluated.length, 2);
  assert.equal(res.totalOutputTokens, 0);
  assert.equal(res.evaluated[0].verdict.category, "worth");
  assert.equal(res.evaluated[1].verdict.category, "worth");
  assert.equal(res.evaluated[1].verdict.engineId, "gemini-decision-1-text-retry");
  assert.ok(callCount >= 4);
});

test("OpenAI-compatible provider parses fenced JSON and maps into 6-dim verdict schema", async () => {
  const mockFetch = async (url, init) => {
    assert.equal(url, "https://api.openai.com/v1/chat/completions");
    assert.equal(init.headers.Authorization, "Bearer sk-test-mock");
    return {
      ok: true,
      status: 200,
      json: async () => ({
        usage: { prompt_tokens: 410, completion_tokens: 68 },
        choices: [
          {
            message: {
              content:
                '```json\n{"results":[{"post_id":"POST_0","category":"marketing_slop","confidence":0.91,"substance":0.4,"promo":0.88,"clout":0.3,"deceptive":0.1,"adult":0.0}]}\n```',
            },
          },
        ],
      }),
    };
  };

  const res = await PROVIDERS.evaluatePostsBatch(
    [{ id: "m1", authorHandle: "@spammer", text: "Comment AI and I will DM my 100 prompts!" }],
    {
      provider: "openai_compatible",
      openaiBaseUrl: "https://api.openai.com/v1/",
      openaiApiKey: "sk-test-mock",
      openaiModel: "gpt-4.1-mini",
    },
    { fetchImpl: mockFetch }
  );

  assert.equal(res.evaluated.length, 1);
  assert.equal(res.evaluated[0].verdict.category, "marketing");
  assert.equal(res.totalInputTokens, 410);
  assert.equal(res.totalOutputTokens, 68);
});

test("Ollama local provider runs without an API key", async () => {
  assert.equal(PROVIDERS.isProviderConfigured({ provider: "ollama" }), true);
  assert.equal(PROVIDERS.isProviderConfigured({ provider: "gemini_decisions", geminiApiKey: "" }), false);
  assert.equal(PROVIDERS.isProviderConfigured({ provider: "local_only" }), false);

  const mockFetch = async (url, init) => {
    assert.equal(url, "http://localhost:11434/v1/chat/completions");
    assert.equal(init.headers.Authorization, undefined);
    return {
      ok: true,
      status: 200,
      json: async () => ({
        usage: { prompt_tokens: 280, completion_tokens: 44 },
        choices: [
          {
            message: {
              content: JSON.stringify({
                results: [
                  {
                    post_id: "POST_0",
                    category: "worth_reading",
                    confidence: 0.89,
                    substance: 2.6,
                    promo: 0.04,
                    clout: 0.06,
                    deceptive: 0.02,
                    adult: 0.0,
                  },
                ],
              }),
            },
          },
        ],
      }),
    };
  };

  const testRes = await PROVIDERS.testProviderConnection(
    { provider: "ollama", ollamaBaseUrl: "http://localhost:11434/v1", ollamaModel: "qwen2.5:7b" },
    mockFetch
  );
  assert.equal(testRes.ok, true);
  assert.ok(testRes.detail.includes("ollama:qwen2.5:7b"));
});
