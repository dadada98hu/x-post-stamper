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
  assert.equal(res.evaluated[1].verdict.engineId, "gemini-decision-2-text-retry");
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

test("OpenAI-compatible provider rejects plaintext remote HTTP endpoints", async () => {
  await assert.rejects(
    () =>
      PROVIDERS.evaluatePostsBatch(
        [{ id: "p1", authorHandle: "@dev", text: "Hello" }],
        {
          provider: "openai_compatible",
          openaiBaseUrl: "http://remote-gateway.example/v1",
          openaiApiKey: "sk-mock-key-12345678",
          openaiModel: "gpt-4.1-mini",
        },
        { fetchImpl: async () => { throw new Error("should not call fetch"); } }
      ),
    /HTTPS/i
  );
});

test("Gemini provider enforces 429 cooldown without burning redundant requests and stores opaque hashes only", async () => {
  PROVIDERS._resetCooldowns();
  let calls = 0;
  const mockFetch = async () => {
    calls += 1;
    return {
      ok: false,
      status: 429,
      headers: { get: () => "60" },
      text: async () => JSON.stringify({ error: { message: "Quota exceeded for AIzaSyFakeKey1234567890" } }),
    };
  };

  const secretKey = "AIzaSyFakeKey1234567890";
  await assert.rejects(
    () =>
      PROVIDERS.evaluatePostsBatch(
        [{ id: "r1", authorHandle: "@a", text: "test" }],
        { provider: "gemini_decisions", geminiApiKey: secretKey },
        { fetchImpl: mockFetch }
      ),
    (err) => {
      assert.equal(err.status, 429);
      assert.ok(!err.message.includes(secretKey), "Error message must redact API key");
      return true;
    }
  );

  // Cooldown map must not contain raw API key
  const exported = PROVIDERS.exportCooldowns();
  assert.equal(Object.keys(exported).includes(secretKey), false);
  assert.equal(Object.keys(exported).length, 1);

  // Immediate second call short-circuits without hitting fetch
  await assert.rejects(
    () =>
      PROVIDERS.evaluatePostsBatch(
        [{ id: "r2", authorHandle: "@a", text: "test2" }],
        { provider: "gemini_decisions", geminiApiKey: secretKey },
        { fetchImpl: mockFetch }
      ),
    (err) => err.code === "RATE_LIMITED"
  );
  assert.equal(calls, 1);
  PROVIDERS._resetCooldowns();
});

test("buildOpenAIChatRequestBody sets reasoning_effort=none for fast OpenAI models and omits temperature for mandatory reasoning models", () => {
  const sample = [{ id: "t1", authorHandle: "@dev", text: "Benchmarks for SQLite WAL." }];

  const lunaBody = PROVIDERS.buildOpenAIChatRequestBody(sample, {
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-6-luna",
    isOllama: false,
  });
  assert.equal(lunaBody.model, "gpt-6-luna");
  assert.equal(lunaBody.reasoning_effort, "none");
  assert.equal(lunaBody.temperature, 0);
  assert.deepEqual(lunaBody.response_format, { type: "json_object" });

  const astraBody = PROVIDERS.buildOpenAIChatRequestBody(sample, {
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-6.3-astra",
    isOllama: false,
  });
  assert.equal("temperature" in astraBody, false);
  assert.equal("reasoning_effort" in astraBody, false);
  assert.deepEqual(astraBody.response_format, { type: "json_object" });

  const openRouterBody = PROVIDERS.buildOpenAIChatRequestBody(sample, {
    baseUrl: "https://openrouter.ai/api/v1",
    model: "openai/gpt-6-luna",
    isOllama: false,
  });
  assert.equal("reasoning_effort" in openRouterBody, false);
  assert.equal(openRouterBody.temperature, 0);

  const ollamaBody = PROVIDERS.buildOpenAIChatRequestBody(sample, {
    baseUrl: "http://localhost:11434/v1",
    model: "qwen2.5:7b",
    isOllama: true,
  });
  assert.equal("reasoning_effort" in ollamaBody, false);
  assert.equal("response_format" in ollamaBody, false);
  assert.equal(ollamaBody.temperature, 0);
});

test("Gemini provider throws on non-safety HTTP 400 (e.g., invalid API key) instead of returning fake safety-guard ok", async () => {
  PROVIDERS._resetCooldowns();
  let calls = 0;
  const mockFetch = async () => {
    calls += 1;
    return {
      ok: false,
      status: 400,
      text: async () =>
        JSON.stringify({
          error: {
            code: 400,
            status: "INVALID_ARGUMENT",
            message: "API key not valid. Please pass a valid API key.",
          },
        }),
    };
  };

  await assert.rejects(
    () =>
      PROVIDERS.testProviderConnection(
        { provider: "gemini_decisions", geminiApiKey: "bad-key-12345" },
        mockFetch
      ),
    /API key not valid/i
  );
  assert.equal(calls, 1, "Invalid API key must fail immediately without redundant retries");

  // Batch request with invalid key should also fail in 1 call without splitting into per-post calls
  calls = 0;
  await assert.rejects(
    () =>
      PROVIDERS.evaluatePostsBatch(
        [
          { id: "a", authorHandle: "@u1", text: "Post 1" },
          { id: "b", authorHandle: "@u2", text: "Post 2" },
        ],
        { provider: "gemini_decisions", geminiApiKey: "bad-key-12345" },
        { fetchImpl: mockFetch }
      ),
    /API key not valid/i
  );
  assert.equal(calls, 1);
});

test("Gemini provider rejects malformed or empty HTTP 200 JSON responses instead of caching fake neutrals", async () => {
  PROVIDERS._resetCooldowns();
  const truncatedFetch = async () => ({
    ok: true,
    status: 200,
    json: async () => {
      throw new SyntaxError("Unexpected end of JSON input");
    },
  });

  await assert.rejects(
    () =>
      PROVIDERS.evaluatePostsBatch(
        [{ id: "g1", authorHandle: "@dev", text: "Benchmark post" }],
        { provider: "gemini_decisions", geminiApiKey: "test-key-xyz" },
        { fetchImpl: truncatedFetch }
      ),
    (err) => err.code === "INVALID_RESPONSE"
  );

  const emptyAnswersFetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({ answers: { unexpected_key: 1 } }),
  });

  await assert.rejects(
    () =>
      PROVIDERS.evaluatePostsBatch(
        [{ id: "g2", authorHandle: "@dev", text: "Benchmark post" }],
        { provider: "gemini_decisions", geminiApiKey: "test-key-xyz" },
        { fetchImpl: emptyAnswersFetch }
      ),
    (err) => err.code === "INVALID_RESPONSE"
  );
});

test("Gemini provider handles real Google RPC 400 safety errors, HTTP 200 blockReason, and halts FAILED_PRECONDITION storms", async () => {
  PROVIDERS._resetCooldowns();
  // 1. Real Google RPC HTTP 400 safety payload with multimodalEnabled=false must fall back in 1 call
  let calls = 0;
  const rpcSafetyFetch = async () => {
    calls += 1;
    return {
      ok: false,
      status: 400,
      text: async () =>
        JSON.stringify({
          error: {
            code: 400,
            status: "INVALID_ARGUMENT",
            message: "Request rejected due to PROHIBITED_CONTENT policy.",
          },
        }),
    };
  };

  const res = await PROVIDERS.evaluatePostsBatch(
    [
      {
        id: "m_off",
        authorHandle: "@dev",
        text: "Some post with image URL while multimodal is off",
        imageUrls: ["https://pbs.twimg.com/media/IMG1?format=jpg&name=large"],
      },
    ],
    { provider: "gemini_decisions", geminiApiKey: "test-key-xyz", multimodalEnabled: false },
    { fetchImpl: rpcSafetyFetch }
  );
  assert.equal(calls, 1);
  assert.equal(res.evaluated[0].verdict.engineId, "safety-guard");

  // 2. HTTP 200 promptFeedback.blockReason=SAFETY degrades cleanly to safety-guard instead of INVALID_RESPONSE
  const http200BlockFetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({ promptFeedback: { blockReason: "SAFETY" } }),
  });
  const blockedRes = await PROVIDERS.evaluatePostsBatch(
    [{ id: "b200", authorHandle: "@dev", text: "Borderline post" }],
    { provider: "gemini_decisions", geminiApiKey: "test-key-xyz" },
    { fetchImpl: http200BlockFetch }
  );
  assert.equal(blockedRes.evaluated[0].verdict.engineId, "safety-guard");

  // 3. FAILED_PRECONDITION (unsupported region) on 3-post image batch fails in 1 call, NOT a 7-call storm
  calls = 0;
  const regionFailFetch = async () => {
    calls += 1;
    return {
      ok: false,
      status: 400,
      text: async () =>
        JSON.stringify({
          error: {
            code: 400,
            status: "FAILED_PRECONDITION",
            message: "User location is not supported for the API use.",
          },
        }),
    };
  };
  await assert.rejects(
    () =>
      PROVIDERS.evaluatePostsBatch(
        [
          { id: "r1", authorHandle: "@a", text: "P1", imageUrls: ["https://pbs.twimg.com/media/A?format=jpg&name=large"] },
          { id: "r2", authorHandle: "@b", text: "P2", imageUrls: ["https://pbs.twimg.com/media/B?format=jpg&name=large"] },
          { id: "r3", authorHandle: "@c", text: "P3", imageUrls: ["https://pbs.twimg.com/media/C?format=jpg&name=large"] },
        ],
        { provider: "gemini_decisions", geminiApiKey: "test-key-xyz" },
        { fetchImpl: regionFailFetch }
      ),
    /location is not supported/i
  );
  assert.equal(calls, 1, "Fatal config error must not split batch or retry without images");
});

test("OpenAI/Ollama provider handles bracketed [POST_1], skips leading [0] noise, preserves null scam defaults, and rejects partial anonymous output", async () => {
  // 1. Model emits leading "[0] and [1]", skips POST_0, wraps "[POST_1]" in brackets, and passes null scores
  const adversarialFetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      usage: { prompt_tokens: 200, completion_tokens: 30 },
      choices: [
        {
          message: {
            content: [
              { type: "text", text: "Classified posts [0] and [1]:\n" },
              {
                type: "text",
                text: JSON.stringify([
                  {
                    post_id: "[POST_1]",
                    category: "deceptive_scam",
                    confidence: null,
                    substance: null,
                    promo: null,
                    clout: null,
                    deceptive: null,
                    adult: null,
                  },
                ]),
              },
            ],
          },
        },
      ],
    }),
  });

  const partialRes = await PROVIDERS.evaluatePostsBatch(
    [
      { id: "real_gem", authorHandle: "@builder", text: "Deep technical write-up" },
      { id: "real_scam", authorHandle: "@scammer", text: "Claim free wallet airdrop!" },
    ],
    { provider: "openai_compatible", openaiApiKey: "sk-test-123", openaiModel: "gpt-6-luna" },
    { fetchImpl: adversarialFetch }
  );
  assert.equal(partialRes.evaluated.length, 1);
  assert.equal(partialRes.evaluated[0].id, "real_scam");
  assert.equal(partialRes.evaluated[0].verdict.category, "scam");
  assert.ok(partialRes.evaluated[0].verdict.deceptiveProb >= 0.75);

  // 2. Partial anonymous result (1 item without post_id for a 2-post batch) must NOT misalign to POST_0
  const partialAnonFetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      choices: [
        {
          message: {
            content: JSON.stringify({
              results: [{ category: "deceptive_scam", confidence: 0.9, deceptive: 0.9 }],
            }),
          },
        },
      ],
    }),
  });
  await assert.rejects(
    () =>
      PROVIDERS.evaluatePostsBatch(
        [
          { id: "p0", authorHandle: "@u0", text: "Good post" },
          { id: "p1", authorHandle: "@u1", text: "Bad post" },
        ],
        { provider: "ollama" },
        { fetchImpl: partialAnonFetch }
      ),
    (err) => err.code === "INVALID_RESPONSE"
  );

  // 3. Truncated/non-JSON model output must throw INVALID_RESPONSE rather than faking neutral
  const brokenJsonFetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      choices: [{ message: { content: '{"results":[{"post_id":"POST_0","category":"worth_' } }],
    }),
  });
  await assert.rejects(
    () =>
      PROVIDERS.evaluatePostsBatch(
        [{ id: "p_broken", authorHandle: "@dev", text: "Hello" }],
        { provider: "openai_compatible", openaiApiKey: "sk-test-123", openaiModel: "gpt-6-luna" },
        { fetchImpl: brokenJsonFetch }
      ),
    (err) => err.code === "INVALID_RESPONSE"
  );
});

test("providers parse HTTP-date Retry-After headers, guard negative/overflow values, map AbortError to TIMEOUT, and reject unsafe endpoint URLs", async () => {
  assert.equal(PROVIDERS.parseRetryAfterSeconds("-3000"), 0);
  assert.equal(PROVIDERS.parseRetryAfterSeconds("-5"), 0);
  assert.equal(PROVIDERS.parseRetryAfterSeconds("0"), 0);
  assert.equal(PROVIDERS.parseRetryAfterSeconds("1e307"), 120);
  assert.equal(PROVIDERS.parseRetryAfterSeconds("999"), 120);
  assert.equal(PROVIDERS.parseRetryAfterSeconds("42"), 42);

  PROVIDERS._resetCooldowns();
  const futureDate = new Date(Date.now() + 45_000).toUTCString();
  const date429Fetch = async () => ({
    ok: false,
    status: 429,
    headers: { get: () => futureDate },
    text: async () => "Too many requests",
  });

  await assert.rejects(
    () =>
      PROVIDERS.evaluatePostsBatch(
        [{ id: "d1", authorHandle: "@a", text: "test" }],
        { provider: "openai_compatible", openaiApiKey: "sk-date-cooldown-test" },
        { fetchImpl: date429Fetch }
      ),
    (err) => err.status === 429
  );
  const exported = PROVIDERS.exportCooldowns();
  const remainingMs = Object.values(exported)[0] - Date.now();
  assert.ok(remainingMs > 30_000 && remainingMs <= 60_000, `Expected ~45s cooldown, got ${remainingMs}ms`);
  PROVIDERS._resetCooldowns();

  // AbortError should be translated to TIMEOUT
  const abortFetch = async () => {
    const err = new Error("Aborted");
    err.name = "AbortError";
    throw err;
  };
  await assert.rejects(
    () =>
      PROVIDERS.evaluatePostsBatch(
        [{ id: "t1", authorHandle: "@a", text: "test" }],
        { provider: "ollama" },
        { fetchImpl: abortFetch }
      ),
    (err) => err.code === "TIMEOUT"
  );

  // Endpoint validator rejects embedded credentials and query/hash
  assert.equal(
    PROVIDERS.validateEndpointUrl("https://user:pass@api.openai.com/v1", PROVIDERS.DEFAULT_OPENAI_BASE_URL, {
      requireHttpsForRemote: true,
    }).ok,
    false
  );
  assert.equal(
    PROVIDERS.validateEndpointUrl("https://api.openai.com/v1?foo=bar", PROVIDERS.DEFAULT_OPENAI_BASE_URL, {
      requireHttpsForRemote: true,
    }).ok,
    false
  );
});
