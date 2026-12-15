(function (root) {
  "use strict";

  const RULES =
    root.__XSTAMP_DECISION_RULES ||
    (typeof require === "function" ? require("./decision-rules.js") : null);

  const GEMINI_DECISIONS_ENDPOINT =
    "https://generativelanguage.googleapis.com/v1beta/decisions";
  const DEFAULT_OPENAI_BASE_URL = "https://api.openai.com/v1";
  const DEFAULT_OPENAI_MODEL = "gpt-4.1-mini";
  const DEFAULT_OLLAMA_BASE_URL = "http://localhost:11434/v1";
  const DEFAULT_OLLAMA_MODEL = "qwen2.5:7b";
  const REQUEST_TIMEOUT_MS = 20000;
  const RATE_LIMIT_COOLDOWN_MS = 30000;

  const SAFETY_ERROR_CODES = new Set([
    "safety",
    "prohibited_content",
    "blocklist",
    "image_safety",
    "content_blocked",
  ]);

  const VALID_CATEGORIES = new Set([
    "worth_reading",
    "everyday_normal",
    "adult_content",
    "low_value_filler",
    "marketing_slop",
    "deceptive_scam",
  ]);

  const cooldownUntilByKey = new Map();

  function clamp(val, min, max, fallback) {
    const n = Number(val);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  }

  function parseApiKeys(rawKeys) {
    if (!rawKeys) return [];
    const list = Array.isArray(rawKeys)
      ? rawKeys
      : String(rawKeys)
          .split(/[\n,;]+/)
          .map((s) => s.trim());
    return Array.from(new Set(list.filter(Boolean)));
  }

  function normalizeBaseUrl(rawUrl, fallbackUrl) {
    const trimmed = String(rawUrl || "").trim().replace(/\/+$/, "");
    if (!trimmed) return fallbackUrl;
    try {
      const u = new URL(trimmed);
      if (u.protocol !== "https:" && u.protocol !== "http:") return fallbackUrl;
      return u.toString().replace(/\/+$/, "");
    } catch (_) {
      return fallbackUrl;
    }
  }

  function isProviderConfigured(providerConfig = {}) {
    const kind = providerConfig.provider || "gemini_decisions";
    if (kind === "local_only") return false;
    if (kind === "ollama") return Boolean(normalizeBaseUrl(providerConfig.ollamaBaseUrl, DEFAULT_OLLAMA_BASE_URL));
    if (kind === "openai_compatible") {
      return Boolean(String(providerConfig.openaiApiKey || "").trim());
    }
    return parseApiKeys(providerConfig.geminiApiKey).length > 0;
  }

  function pickAvailableKey(keys) {
    const now = Date.now();
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      const until = cooldownUntilByKey.get(k) || 0;
      if (now >= until) {
        return { key: k, index: i };
      }
    }
    return { key: keys[0], index: 0, allCoolingDown: true };
  }

  function markKeyCooldown(key, retryAfterSec = 0) {
    const ms =
      retryAfterSec > 0
        ? Math.min(120000, retryAfterSec * 1000)
        : RATE_LIMIT_COOLDOWN_MS;
    cooldownUntilByKey.set(key, Date.now() + ms);
  }

  async function fetchWithTimeout(fetchImpl, url, init, timeoutMs = REQUEST_TIMEOUT_MS) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetchImpl(url, { ...init, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  }

  async function callGeminiDecisions(payload, providerConfig, fetchImpl = fetch) {
    const keys = parseApiKeys(providerConfig.geminiApiKey);
    if (keys.length === 0) {
      const err = new Error("Gemini API key is not configured");
      err.code = "NO_API_KEY";
      throw err;
    }

    const tried = new Set();
    let lastError = null;

    for (let attempt = 0; attempt < keys.length; attempt++) {
      const remaining = keys.filter((k) => !tried.has(k));
      const { key } = pickAvailableKey(remaining);
      tried.add(key);

      const t0 = Date.now();
      const resp = await fetchWithTimeout(
        fetchImpl,
        GEMINI_DECISIONS_ENDPOINT,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": key,
          },
          body: JSON.stringify(payload),
        },
        REQUEST_TIMEOUT_MS
      );
      const latencyMs = Date.now() - t0;

      if (resp.ok) {
        const json = await resp.json();
        return {
          json,
          latencyMs,
          engineId: `gemini-decision-1`,
          inputTokens: Number(json?.usage?.total_input_tokens || 0),
          outputTokens: 0,
        };
      }

      const errText = await resp.text();
      let errJson = null;
      try {
        errJson = JSON.parse(errText);
      } catch (_) {}
      const errCode = errJson?.error?.code || "";
      const errMsg = errJson?.error?.message || errText || `HTTP ${resp.status}`;

      if (resp.status === 400) {
        const err = new Error(`HTTP 400 (${errCode}): ${errMsg}`);
        err.status = 400;
        err.errorCode = errCode;
        err.isSafetyBlock = SAFETY_ERROR_CODES.has(errCode);
        throw err;
      }

      if (resp.status === 429) {
        const retryHeader = Number(resp.headers?.get?.("retry-after") || 0);
        markKeyCooldown(key, retryHeader);
      }

      const err = new Error(`Gemini HTTP ${resp.status}: ${errMsg}`);
      err.status = resp.status;
      lastError = err;

      // Only fail over on transient/rate-limit/auth errors if user explicitly configured backup keys
      if (resp.status !== 429 && resp.status < 500 && resp.status !== 401 && resp.status !== 403) {
        throw err;
      }
    }

    throw lastError || new Error("Gemini Decisions request failed");
  }

  function buildOpenAIChatMessages(posts) {
    const records = posts.map((post, idx) => RULES.buildPostRecord(post, `POST_${idx}`));
    const systemPrompt = [
      "You are a calibrated, first-principles content classifier for X (Twitter) posts.",
      ...RULES.SHARED_RUBRIC_LINES,
      "Return ONLY valid JSON matching this exact schema (no markdown fences, no commentary):",
      '{"results":[{"post_id":"POST_0","category":"worth_reading|everyday_normal|adult_content|low_value_filler|marketing_slop|deceptive_scam","confidence":0.85,"substance":2.2,"promo":0.05,"clout":0.10,"deceptive":0.02,"adult":0.0}]}',
      "Field ranges: confidence/promo/clout/deceptive/adult in [0.0, 1.0]; substance in [0.0, 3.0].",
    ].join("\n");

    const userPrompt = records.map((r) => `[${r.post_id}]\n${JSON.stringify(r)}`).join("\n\n");
    return [
      { role: "system", content: systemPrompt },
      { role: "user", content: userPrompt },
    ];
  }

  function extractJsonObject(rawText) {
    const text = String(rawText || "").trim();
    if (!text) return null;
    try {
      return JSON.parse(text);
    } catch (_) {}
    const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenced) {
      try {
        return JSON.parse(fenced[1].trim());
      } catch (_) {}
    }
    const first = text.indexOf("{");
    const last = text.lastIndexOf("}");
    if (first !== -1 && last > first) {
      try {
        return JSON.parse(text.slice(first, last + 1));
      } catch (_) {}
    }
    return null;
  }

  function mapStructuredItemToDecisionAnswers(item, idx) {
    const qPrefix = `p${idx}`;
    const rawCat = String(item?.category || "everyday_normal").trim();
    const category = VALID_CATEGORIES.has(rawCat) ? rawCat : "everyday_normal";
    const confidence = clamp(item?.confidence, 0.1, 0.99, 0.72);
    const substance = clamp(item?.substance, 0, 3, 1.2);
    const promo = clamp(item?.promo, 0, 1, category === "marketing_slop" ? 0.78 : 0.12);
    const clout = clamp(item?.clout, 0, 1, category === "low_value_filler" ? 0.65 : 0.12);
    const deceptive = clamp(item?.deceptive, 0, 1, category === "deceptive_scam" ? 0.8 : 0.05);
    const adult = clamp(item?.adult, 0, 1, category === "adult_content" ? 0.9 : 0.02);

    const restProb = Math.max(0, 1 - confidence) / 5;
    const probabilities = {
      worth_reading: restProb,
      everyday_normal: restProb,
      adult_content: restProb,
      low_value_filler: restProb,
      marketing_slop: restProb,
      deceptive_scam: restProb,
    };
    probabilities[category] = confidence;

    return {
      [`${qPrefix}_cat`]: { choice: category, confidence, probabilities },
      [`${qPrefix}_substance`]: { score: substance },
      [`${qPrefix}_promo`]: { noul: promo, confidence: 0.75 },
      [`${qPrefix}_clout`]: { noul: clout, confidence: 0.75 },
      [`${qPrefix}_deceptive`]: { noul: deceptive, confidence: 0.75 },
      [`${qPrefix}_adult`]: { noul: adult, confidence: 0.75 },
    };
  }

  async function callOpenAICompatibleBatch(posts, providerConfig, fetchImpl = fetch) {
    const isOllama = providerConfig.provider === "ollama";
    const baseUrl = isOllama
      ? normalizeBaseUrl(providerConfig.ollamaBaseUrl, DEFAULT_OLLAMA_BASE_URL)
      : normalizeBaseUrl(providerConfig.openaiBaseUrl, DEFAULT_OPENAI_BASE_URL);
    const model = isOllama
      ? String(providerConfig.ollamaModel || DEFAULT_OLLAMA_MODEL).trim()
      : String(providerConfig.openaiModel || DEFAULT_OPENAI_MODEL).trim();
    const apiKey = isOllama ? "" : String(providerConfig.openaiApiKey || "").trim();

    if (!isOllama && !apiKey) {
      const err = new Error("OpenAI-compatible API key is not configured");
      err.code = "NO_API_KEY";
      throw err;
    }

    const headers = { "Content-Type": "application/json" };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

    const body = {
      model,
      temperature: 0,
      messages: buildOpenAIChatMessages(posts),
    };
    if (!isOllama) {
      body.response_format = { type: "json_object" };
    }

    const t0 = Date.now();
    const resp = await fetchWithTimeout(
      fetchImpl,
      `${baseUrl}/chat/completions`,
      {
        method: "POST",
        headers,
        body: JSON.stringify(body),
      },
      REQUEST_TIMEOUT_MS
    );
    const latencyMs = Date.now() - t0;

    if (!resp.ok) {
      const errText = await resp.text();
      const err = new Error(`${isOllama ? "Ollama" : "OpenAI"} HTTP ${resp.status}: ${errText.slice(0, 240)}`);
      err.status = resp.status;
      throw err;
    }

    const json = await resp.json();
    const content = json?.choices?.[0]?.message?.content || "";
    const parsed = extractJsonObject(content);
    const list = Array.isArray(parsed?.results)
      ? parsed.results
      : Array.isArray(parsed)
        ? parsed
        : [];

    const answers = {};
    posts.forEach((_, idx) => {
      const pid = `POST_${idx}`;
      const matched = list.find((it) => it?.post_id === pid) || list[idx] || {};
      Object.assign(answers, mapStructuredItemToDecisionAnswers(matched, idx));
    });

    return {
      answers,
      latencyMs,
      engineId: isOllama ? `ollama:${model}` : `openai:${model}`,
      inputTokens: Number(json?.usage?.prompt_tokens || 0),
      outputTokens: Number(json?.usage?.completion_tokens || 0),
    };
  }

  async function evaluatePostsBatch(posts, providerConfig, options = {}) {
    const fetchImpl = options.fetchImpl || fetch;
    const allowImages = options.allowImages !== false;
    const extraMeta = options.extraMeta || {};
    const sensitivity = options.sensitivity || "balanced";
    const kind = providerConfig?.provider || "gemini_decisions";

    if (kind === "local_only" || !isProviderConfigured(providerConfig)) {
      return {
        evaluated: [],
        totalInputTokens: 0,
        totalOutputTokens: 0,
        latencyMs: 0,
        engineId: "local-only",
        skippedNoKey: true,
      };
    }

    if (kind === "openai_compatible" || kind === "ollama") {
      const apiRes = await callOpenAICompatibleBatch(posts, providerConfig, fetchImpl);
      const perPostIn = posts.length > 0 ? Math.round(apiRes.inputTokens / posts.length) : 0;
      const perPostOut = posts.length > 0 ? Math.round(apiRes.outputTokens / posts.length) : 0;
      const now = Date.now();
      const evaluated = posts.map((post, idx) => ({
        id: post.id,
        verdict: RULES.classifyDecisionAnswers(
          apiRes.answers,
          idx,
          post,
          {
            authorHandle: RULES.normalizeHandle(post.authorHandle),
            latencyMs: apiRes.latencyMs,
            inputTokens: perPostIn,
            outputTokens: perPostOut,
            engineId: apiRes.engineId,
            evaluatedAt: now,
            ...extraMeta,
          },
          { sensitivity }
        ),
      }));
      return {
        evaluated,
        totalInputTokens: apiRes.inputTokens,
        totalOutputTokens: apiRes.outputTokens,
        latencyMs: apiRes.latencyMs,
        engineId: apiRes.engineId,
      };
    }

    // Default flagship path: Google Gemini Decisions API (0 output tokens + cloud visuals)
    const payload = RULES.buildBatchPayload(posts, {
      includeImages: allowImages && providerConfig.multimodalEnabled !== false,
      modelId: providerConfig.geminiModel || RULES.DEFAULT_GEMINI_MODEL,
    });

    try {
      const apiRes = await callGeminiDecisions(payload, providerConfig, fetchImpl);
      const perPostIn = posts.length > 0 ? Math.round(apiRes.inputTokens / posts.length) : 0;
      const now = Date.now();
      const evaluated = posts.map((post, idx) => ({
        id: post.id,
        verdict: RULES.classifyDecisionAnswers(
          apiRes.json.answers,
          idx,
          post,
          {
            authorHandle: RULES.normalizeHandle(post.authorHandle),
            latencyMs: apiRes.latencyMs,
            inputTokens: perPostIn,
            outputTokens: 0,
            engineId: allowImages ? apiRes.engineId : `${apiRes.engineId}-text-retry`,
            evaluatedAt: now,
            ...extraMeta,
          },
          { sensitivity }
        ),
      }));
      return {
        evaluated,
        totalInputTokens: apiRes.inputTokens,
        totalOutputTokens: 0,
        latencyMs: apiRes.latencyMs,
        engineId: apiRes.engineId,
      };
    } catch (err) {
      if (err?.status === 400 && posts.length > 1) {
        const subResults = await Promise.all(
          posts.map((singlePost) =>
            evaluatePostsBatch([singlePost], providerConfig, {
              ...options,
              allowImages,
              extraMeta,
            })
          )
        );
        const evaluated = [];
        let totalIn = 0;
        let maxLatency = 0;
        let lastEngine = "gemini-decision-1";
        for (const sub of subResults) {
          evaluated.push(...sub.evaluated);
          totalIn += sub.totalInputTokens;
          maxLatency = Math.max(maxLatency, sub.latencyMs);
          lastEngine = sub.engineId;
        }
        return {
          evaluated,
          totalInputTokens: totalIn,
          totalOutputTokens: 0,
          latencyMs: maxLatency,
          engineId: lastEngine,
        };
      }

      if (err?.status === 400 && posts.length === 1) {
        const hasVisualBlocks =
          allowImages &&
          ((Array.isArray(posts[0].imageUrls) && posts[0].imageUrls.length > 0) ||
            (Array.isArray(posts[0].videoUrls) && posts[0].videoUrls.length > 0));
        if (hasVisualBlocks) {
          return evaluatePostsBatch(posts, providerConfig, {
            ...options,
            allowImages: false,
            extraMeta: { ...extraMeta, imageSafetyBlocked: Boolean(err.isSafetyBlock) },
          });
        }
        if (
          posts[0].hasSensitiveWarning ||
          posts[0].hasAdultSignal ||
          (err.isSafetyBlock && posts[0].hasMedia)
        ) {
          return {
            evaluated: [
              {
                id: posts[0].id,
                verdict: RULES.buildAdultVerdict({
                  authorHandle: RULES.normalizeHandle(posts[0].authorHandle),
                  engineId: "safety-adult",
                }),
              },
            ],
            totalInputTokens: 0,
            totalOutputTokens: 0,
            latencyMs: 0,
            engineId: "safety-adult",
          };
        }
        return {
          evaluated: [
            {
              id: posts[0].id,
              verdict: RULES.buildSafetyNeutralVerdict({
                authorHandle: RULES.normalizeHandle(posts[0].authorHandle),
              }),
            },
          ],
          totalInputTokens: 0,
          totalOutputTokens: 0,
          latencyMs: 0,
          engineId: "safety-guard",
        };
      }

      throw err;
    }
  }

  async function testProviderConnection(providerConfig, fetchImpl = fetch) {
    const kind = providerConfig?.provider || "gemini_decisions";
    if (kind === "local_only") {
      return { ok: true, latencyMs: 0, detail: "Local rules active (0 API calls)" };
    }
    const samplePost = [
      {
        id: "conn_test_1",
        author: "Builder @builder",
        authorHandle: "@builder",
        text: "Open-sourced a tiny benchmark script for SQLite WAL throughput on M-series Macs with full repro repo.",
        postContext: "timeline_post",
      },
    ];
    const res = await evaluatePostsBatch(samplePost, providerConfig, {
      fetchImpl,
      allowImages: false,
    });
    if (res.skippedNoKey) {
      return { ok: false, error: "API key is missing" };
    }
    return {
      ok: true,
      latencyMs: res.latencyMs,
      detail: `${res.engineId} · ${res.totalInputTokens} in / ${res.totalOutputTokens} out`,
    };
  }

  const api = {
    GEMINI_DECISIONS_ENDPOINT,
    DEFAULT_OPENAI_BASE_URL,
    DEFAULT_OPENAI_MODEL,
    DEFAULT_OLLAMA_BASE_URL,
    DEFAULT_OLLAMA_MODEL,
    SAFETY_ERROR_CODES,
    parseApiKeys,
    normalizeBaseUrl,
    isProviderConfigured,
    buildOpenAIChatMessages,
    extractJsonObject,
    mapStructuredItemToDecisionAnswers,
    evaluatePostsBatch,
    testProviderConnection,
    _resetCooldowns: () => cooldownUntilByKey.clear(),
  };

  root.__XSTAMP_PROVIDERS = api;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : self);
