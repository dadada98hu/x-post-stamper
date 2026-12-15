if (typeof importScripts === "function") {
  importScripts(
    "../shared/i18n.js",
    "../shared/handles.js",
    "../shared/decision-rules.js",
    "../shared/providers.js"
  );
}

const RULES = globalThis.__XSTAMP_DECISION_RULES;
const PROVIDERS = globalThis.__XSTAMP_PROVIDERS;

const MAX_CACHE_ENTRIES = 1000;
const CACHE_WARM_SNAPSHOT_LIMIT = 300;

let memState = null;
let memStateLoadingPromise = null;
let persistQueue = Promise.resolve();

const DEFAULT_SETTINGS = {
  enabled: true,
  dimNegative: true,
  showPositiveStamp: true,
  stampAdsLocally: true,
  neverDimAdult: true,
  autoUnmaskAdult: false,
  multimodalEnabled: true,
  language: "auto", // "auto" | "en" | "zh-CN"
  sensitivity: "balanced", // "balanced" | "strict" | "gentle"
  clickAction: "inspect", // "inspect" | "copy" | "open_ai"
  aiDestinationPreset: "chatgpt", // "chatgpt" | "claude" | "perplexity" | "gemini" | "custom"
  customActionUrl: "https://chatgpt.com/?q={{url}}",
  provider: "gemini_decisions", // "gemini_decisions" | "openai_compatible" | "ollama" | "local_only"
  geminiApiKey: "",
  geminiModel: "gemini-decision-1",
  openaiBaseUrl: "https://api.openai.com/v1",
  openaiApiKey: "",
  openaiModel: "gpt-4.1-mini",
  ollamaBaseUrl: "http://localhost:11434/v1",
  ollamaModel: "qwen2.5:7b",
};

function getTodayKey() {
  return new Date().toISOString().slice(0, 10);
}

function createInitialStats() {
  return {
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
    todayDate: getTodayKey(),
    todayScanned: 0,
    todayFlagged: 0,
    lastEngineId: "local-only",
    lastLatencyMs: 0,
  };
}

function computeOverrideCounts(authorOverrides) {
  let trusted = 0;
  let blocked = 0;
  let adult = 0;
  for (const entry of Object.values(authorOverrides || {})) {
    const mode = typeof entry === "string" ? entry : entry?.mode;
    if (mode === "trusted") trusted += 1;
    else if (mode === "blocked_marketing" || mode === "blocked_scam") blocked += 1;
    else if (mode === "adult") adult += 1;
  }
  return { trusted, blocked, adult };
}

function sanitizePublicSettings(settings) {
  // Content script receives everything it needs without exposing raw API keys to the page context
  const { geminiApiKey, openaiApiKey, ...rest } = settings;
  return {
    ...rest,
    hasApiKey: PROVIDERS.isProviderConfigured(settings),
  };
}

async function getStorageState() {
  const data = await chrome.storage.local.get([
    "settings",
    "stats",
    "stampCache",
    "stampCacheSchemaVersion",
    "authorOverrides",
  ]);

  const settings = { ...DEFAULT_SETTINGS, ...(data.settings || {}) };
  const stats = { ...createInitialStats(), ...(data.stats || {}) };
  const today = getTodayKey();
  if (stats.todayDate !== today) {
    stats.todayDate = today;
    stats.todayScanned = 0;
    stats.todayFlagged = 0;
  }

  let stampCache = data.stampCache || {};
  const currentSchemaVersion = RULES.SCHEMA_VERSION;
  if (data.stampCacheSchemaVersion !== currentSchemaVersion) {
    stampCache = {};
    await chrome.storage.local.set({
      stampCache: {},
      stampCacheSchemaVersion: currentSchemaVersion,
    });
  }

  const authorOverrides =
    data.authorOverrides && typeof data.authorOverrides === "object"
      ? data.authorOverrides
      : {};

  return {
    settings,
    stats,
    stampCache,
    stampCacheSchemaVersion: currentSchemaVersion,
    authorOverrides,
  };
}

async function ensureStateLoaded() {
  if (memState) {
    const today = getTodayKey();
    if (memState.stats.todayDate !== today) {
      memState.stats.todayDate = today;
      memState.stats.todayScanned = 0;
      memState.stats.todayFlagged = 0;
    }
    return memState;
  }
  if (!memStateLoadingPromise) {
    memStateLoadingPromise = (async () => {
      memState = await getStorageState();
      return memState;
    })();
  }
  try {
    return await memStateLoadingPromise;
  } finally {
    memStateLoadingPromise = null;
  }
}

function enqueuePersist(updates) {
  persistQueue = persistQueue
    .catch(() => {})
    .then(() => chrome.storage.local.set(updates));
  return persistQueue;
}

async function updateBadge(stats) {
  try {
    const count = stats.todayFlagged || 0;
    await chrome.action.setBadgeText({
      text: count > 0 ? String(count > 999 ? "999+" : count) : "",
    });
    await chrome.action.setBadgeBackgroundColor({ color: "#D9381E" });
  } catch (_) {}
}

function buildCompactCacheSnapshot(cacheObj, limit = CACHE_WARM_SNAPSHOT_LIMIT) {
  const entries = Object.entries(cacheObj || {});
  if (entries.length === 0) return {};
  entries.sort((a, b) => (b[1]?.evaluatedAt || 0) - (a[1]?.evaluatedAt || 0));
  const out = {};
  for (const [k, v] of entries.slice(0, limit)) {
    if (v && typeof v === "object") {
      out[k] = { ...v, cached: true };
    }
  }
  return out;
}

function pruneCache(cacheObj) {
  const entries = Object.entries(cacheObj);
  if (entries.length <= MAX_CACHE_ENTRIES) return cacheObj;
  entries.sort((a, b) => (b[1]?.evaluatedAt || 0) - (a[1]?.evaluatedAt || 0));
  return Object.fromEntries(entries.slice(0, MAX_CACHE_ENTRIES));
}

function recordResultStats(stats, verdict) {
  stats.totalScanned += 1;
  stats.todayScanned += 1;
  if (verdict.category === "marketing") {
    stats.marketingCount += 1;
    stats.flaggedCount += 1;
    stats.todayFlagged += 1;
  } else if (verdict.category === "scam") {
    stats.scamCount += 1;
    stats.flaggedCount += 1;
    stats.todayFlagged += 1;
  } else if (verdict.category === "skip") {
    stats.skipCount += 1;
    stats.flaggedCount += 1;
    stats.todayFlagged += 1;
  } else if (verdict.category === "ad") {
    stats.adCount += 1;
    stats.flaggedCount += 1;
    stats.todayFlagged += 1;
  } else if (verdict.category === "worth") {
    stats.worthCount += 1;
    if (verdict.officialSource) {
      stats.officialSourceCount = Number(stats.officialSourceCount || 0) + 1;
    }
  } else if (verdict.category === "adult") {
    stats.adultCount = Number(stats.adultCount || 0) + 1;
  } else {
    stats.neutralCount += 1;
  }
}

async function handleEvaluateTweets(posts, forceRefresh = false) {
  const state = await ensureStateLoaded();
  const { settings, stats, authorOverrides } = state;
  if (!settings.enabled && !forceRefresh) {
    return {
      ok: true,
      disabled: true,
      results: {},
      settings: sanitizePublicSettings(settings),
      authorOverrides,
    };
  }

  const results = {};
  const uncachedPosts = [];
  let stateDirty = false;

  for (const post of posts) {
    if (!post?.id) continue;
    const instantVerdict = RULES.resolveLocalInstantVerdict(post, {
      authorOverrides,
      stampAdsLocally: settings.stampAdsLocally,
    });
    if (instantVerdict) {
      results[post.id] = instantVerdict;
      if (!state.stampCache[post.id]) {
        state.stampCache[post.id] = instantVerdict;
        recordResultStats(stats, instantVerdict);
        stateDirty = true;
      }
      continue;
    }

    if (!forceRefresh && state.stampCache[post.id]) {
      results[post.id] = { ...state.stampCache[post.id], cached: true };
    } else {
      uncachedPosts.push(post);
    }
  }

  let skippedNoKey = false;
  if (uncachedPosts.length > 0 && PROVIDERS.isProviderConfigured(settings)) {
    stateDirty = true;
    const chunks = [];
    for (let i = 0; i < uncachedPosts.length; i += RULES.BATCH_MAX_SIZE) {
      chunks.push(uncachedPosts.slice(i, i + RULES.BATCH_MAX_SIZE));
    }

    const batchResults = await Promise.all(
      chunks.map((chunk) =>
        PROVIDERS.evaluatePostsBatch(chunk, settings, {
          allowImages: settings.multimodalEnabled !== false,
          sensitivity: settings.sensitivity || "balanced",
        })
      )
    );

    for (const batchRes of batchResults) {
      for (const item of batchRes.evaluated) {
        results[item.id] = item.verdict;
        const wasNew = !state.stampCache[item.id];
        state.stampCache[item.id] = item.verdict;
        if (wasNew) {
          recordResultStats(stats, item.verdict);
        }
      }
      stats.totalInputTokens += batchRes.totalInputTokens || 0;
      stats.totalOutputTokens = Number(stats.totalOutputTokens || 0) + (batchRes.totalOutputTokens || 0);
      stats.lastEngineId = batchRes.engineId || stats.lastEngineId;
      stats.lastLatencyMs = batchRes.latencyMs || stats.lastLatencyMs;
    }

    state.stampCache = pruneCache(state.stampCache);
    await enqueuePersist({
      stampCache: state.stampCache,
      stampCacheSchemaVersion: RULES.SCHEMA_VERSION,
      stats,
    });
    await updateBadge(stats);
  } else {
    if (uncachedPosts.length > 0) skippedNoKey = true;
    if (stateDirty) {
      state.stampCache = pruneCache(state.stampCache);
      await enqueuePersist({
        stampCache: state.stampCache,
        stampCacheSchemaVersion: RULES.SCHEMA_VERSION,
        stats,
      });
      await updateBadge(stats);
    }
  }

  return {
    ok: true,
    results,
    skippedNoKey,
    settings: sanitizePublicSettings(settings),
    stats,
    authorOverrides,
  };
}

async function broadcastToXTabs(message) {
  try {
    const tabs = await chrome.tabs.query({
      url: ["https://x.com/*", "https://twitter.com/*"],
    });
    for (const tab of tabs) {
      if (!tab.id) continue;
      try {
        await chrome.tabs.sendMessage(tab.id, message);
      } catch (_) {}
    }
  } catch (_) {}
}

chrome.runtime.onInstalled.addListener(async () => {
  memState = null;
  const data = await chrome.storage.local.get([
    "settings",
    "stats",
    "stampCacheSchemaVersion",
    "authorOverrides",
  ]);
  const next = {};
  if (!data.settings) next.settings = DEFAULT_SETTINGS;
  if (!data.stats) next.stats = createInitialStats();
  if (!data.authorOverrides) next.authorOverrides = {};
  if (data.stampCacheSchemaVersion !== RULES.SCHEMA_VERSION) {
    next.stampCache = {};
    next.stampCacheSchemaVersion = RULES.SCHEMA_VERSION;
  }
  if (Object.keys(next).length > 0) {
    await chrome.storage.local.set(next);
  }
  await updateBadge(data.stats || createInitialStats());

  try {
    const tabs = await chrome.tabs.query({
      url: ["https://x.com/*", "https://twitter.com/*"],
    });
    for (const tab of tabs) {
      if (!tab.id) continue;
      try {
        await chrome.scripting.insertCSS({
          target: { tabId: tab.id },
          files: ["content/content.css"],
        });
        await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          files: [
            "shared/i18n.js",
            "shared/handles.js",
            "shared/decision-rules.js",
            "content/content.js",
          ],
        });
      } catch (_) {}
    }
  } catch (_) {}
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message && message.type === "PING") {
    sendResponse({ ok: true, pong: true });
    return false;
  }

  const isExtensionPage = !sender?.tab;

  (async () => {
    try {
      if (!message || !message.type) {
        sendResponse({ ok: false, error: "Invalid message" });
        return;
      }

      if (message.type === "GET_STATE") {
        const { settings, stats, stampCache, authorOverrides } = await ensureStateLoaded();
        sendResponse({
          ok: true,
          settings: isExtensionPage ? settings : sanitizePublicSettings(settings),
          stats,
          cacheSize: Object.keys(stampCache).length,
          hasApiKey: PROVIDERS.isProviderConfigured(settings),
          authorOverrides,
          overrideCounts: computeOverrideCounts(authorOverrides),
          stampCache: buildCompactCacheSnapshot(stampCache),
        });
        return;
      }

      if (message.type === "UPDATE_SETTINGS") {
        if (!isExtensionPage) {
          sendResponse({ ok: false, error: "Forbidden from content script" });
          return;
        }
        const state = await ensureStateLoaded();
        const prevSensitivity = state.settings.sensitivity;
        const prevProvider = state.settings.provider;
        state.settings = { ...state.settings, ...(message.settings || {}) };

        const updates = { settings: state.settings };
        if (
          prevSensitivity !== state.settings.sensitivity ||
          prevProvider !== state.settings.provider
        ) {
          state.stampCache = {};
          updates.stampCache = {};
          updates.stampCacheSchemaVersion = RULES.SCHEMA_VERSION;
        }
        await enqueuePersist(updates);
        await broadcastToXTabs({
          type: "SETTINGS_UPDATED",
          settings: sanitizePublicSettings(state.settings),
        });
        sendResponse({
          ok: true,
          settings: state.settings,
          hasApiKey: PROVIDERS.isProviderConfigured(state.settings),
        });
        return;
      }

      if (message.type === "TEST_CONNECTION") {
        if (!isExtensionPage) {
          sendResponse({ ok: false, error: "Forbidden from content script" });
          return;
        }
        const state = await ensureStateLoaded();
        const cfg = { ...state.settings, ...(message.settings || {}) };
        const res = await PROVIDERS.testProviderConnection(cfg);
        sendResponse(res);
        return;
      }

      if (message.type === "OPEN_OPTIONS") {
        if (chrome.runtime.openOptionsPage) {
          await chrome.runtime.openOptionsPage();
        }
        sendResponse({ ok: true });
        return;
      }

      if (message.type === "CLEAR_CACHE") {
        const state = await ensureStateLoaded();
        state.stampCache = {};
        const updates = {
          stampCache: {},
          stampCacheSchemaVersion: RULES.SCHEMA_VERSION,
        };
        if (message.resetStats) {
          state.stats = createInitialStats();
          updates.stats = state.stats;
          await updateBadge(state.stats);
        }
        await enqueuePersist(updates);
        sendResponse({ ok: true });
        return;
      }

      if (message.type === "SET_AUTHOR_OVERRIDE") {
        const state = await ensureStateLoaded();
        const { authorOverrides } = state;
        const normHandle = RULES.normalizeHandle(message.handle);
        const mode = String(message.mode || "auto");
        const postId = message.postId ? String(message.postId) : "";

        if (normHandle) {
          if (mode === "auto") {
            delete authorOverrides[normHandle];
          } else {
            authorOverrides[normHandle] = {
              mode,
              displayName: String(message.displayName || "").slice(0, 80),
              updatedAt: Date.now(),
            };
          }
          for (const [k, v] of Object.entries(state.stampCache)) {
            if (k === postId || (v && v.authorHandle === normHandle)) {
              delete state.stampCache[k];
            }
          }
        } else if (postId) {
          if (mode === "auto") {
            delete state.stampCache[postId];
          } else {
            const v = RULES.buildAuthorOverrideVerdict(mode, { authorHandle: "" });
            if (v) state.stampCache[postId] = v;
          }
        }

        state.stampCache = pruneCache(state.stampCache);
        await enqueuePersist({
          authorOverrides,
          stampCache: state.stampCache,
          stampCacheSchemaVersion: RULES.SCHEMA_VERSION,
        });
        await broadcastToXTabs({
          type: "AUTHOR_OVERRIDES_UPDATED",
          authorOverrides,
        });
        sendResponse({
          ok: true,
          authorOverrides,
          overrideCounts: computeOverrideCounts(authorOverrides),
        });
        return;
      }

      if (message.type === "IMPORT_OVERRIDES") {
        if (!isExtensionPage) {
          sendResponse({ ok: false, error: "Forbidden from content script" });
          return;
        }
        const state = await ensureStateLoaded();
        const incoming = message.authorOverrides;
        if (!incoming || typeof incoming !== "object") {
          sendResponse({ ok: false, error: "Invalid authorOverrides payload" });
          return;
        }
        const validModes = new Set(["trusted", "adult", "blocked_marketing", "blocked_scam"]);
        let count = 0;
        for (const [rawHandle, entry] of Object.entries(incoming)) {
          const norm = RULES.normalizeHandle(rawHandle);
          const mode = typeof entry === "string" ? entry : entry?.mode;
          if (!norm || !validModes.has(mode)) continue;
          state.authorOverrides[norm] = {
            mode,
            displayName: String(entry?.displayName || "").slice(0, 80),
            updatedAt: Date.now(),
          };
          count += 1;
        }
        await enqueuePersist({ authorOverrides: state.authorOverrides });
        await broadcastToXTabs({
          type: "AUTHOR_OVERRIDES_UPDATED",
          authorOverrides: state.authorOverrides,
        });
        sendResponse({
          ok: true,
          imported: count,
          authorOverrides: state.authorOverrides,
          overrideCounts: computeOverrideCounts(state.authorOverrides),
        });
        return;
      }

      if (message.type === "CLEAR_AUTHOR_OVERRIDES") {
        const state = await ensureStateLoaded();
        for (const [k, v] of Object.entries(state.stampCache)) {
          if (v && v.userOverride) {
            delete state.stampCache[k];
          }
        }
        state.authorOverrides = {};
        state.stampCache = pruneCache(state.stampCache);
        await enqueuePersist({
          authorOverrides: {},
          stampCache: state.stampCache,
          stampCacheSchemaVersion: RULES.SCHEMA_VERSION,
        });
        await broadcastToXTabs({
          type: "AUTHOR_OVERRIDES_UPDATED",
          authorOverrides: {},
        });
        sendResponse({
          ok: true,
          authorOverrides: {},
          overrideCounts: { trusted: 0, blocked: 0, adult: 0 },
        });
        return;
      }

      if (message.type === "EVALUATE_TWEETS") {
        const res = await handleEvaluateTweets(
          message.posts || [],
          Boolean(message.forceRefresh)
        );
        sendResponse(res);
        return;
      }

      sendResponse({ ok: false, error: `Unknown message type: ${message.type}` });
    } catch (err) {
      console.error("[x-post-stamper] SW error:", err);
      sendResponse({ ok: false, error: err?.message || String(err) });
    }
  })();

  return true;
});
