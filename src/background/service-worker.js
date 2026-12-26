if (typeof importScripts === "function") {
  importScripts(
    "../shared/i18n.js",
    "../shared/handles.js",
    "../shared/decision-rules.js",
    "../shared/providers.js"
  );
}

const EXT = globalThis.browser || globalThis.chrome;
const I18N =
  globalThis.__XSTAMP_I18N ||
  (typeof require === "function" ? require("../shared/i18n.js") : null);
const RULES =
  globalThis.__XSTAMP_DECISION_RULES ||
  (typeof require === "function" ? require("../shared/decision-rules.js") : null);
const PROVIDERS =
  globalThis.__XSTAMP_PROVIDERS ||
  (typeof require === "function" ? require("../shared/providers.js") : null);

const MAX_CACHE_ENTRIES = 1000;
const CACHE_WARM_SNAPSHOT_LIMIT = 300;
const MAX_AUTHOR_OVERRIDES = 2000;
const SESSION_COOLDOWN_KEY = "providerCooldowns";
const FORBIDDEN_OBJECT_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const VALID_LANGUAGES = new Set(
  I18N?.SUPPORTED_LANGUAGES || ["auto", "en", "zh-CN", "zh-TW", "ja", "ko", "de", "fr", "es"]
);

const VALID_OVERRIDE_MODES = new Set([
  "auto",
  "trusted",
  "adult",
  "blocked_marketing",
  "blocked_scam",
]);
const VALID_IMPORT_MODES = new Set(["trusted", "adult", "blocked_marketing", "blocked_scam"]);
const VALID_PROVIDERS = new Set(["gemini_decisions", "openai_compatible", "ollama", "local_only"]);
const VALID_SENSITIVITIES = new Set(["balanced", "strict", "gentle"]);
const VALID_CLICK_ACTIONS = new Set(["inspect", "copy", "open_ai"]);
const VALID_AI_PRESETS = new Set(["chatgpt", "claude", "perplexity", "gemini", "custom"]);

let memState = null;
let memStateLoadingPromise = null;
let persistQueue = Promise.resolve();
let cacheEpoch = 0;

function isSafeCacheKey(key) {
  if (typeof key !== "string") return false;
  const trimmed = key.trim();
  if (!trimmed || trimmed.length > 128) return false;
  if (FORBIDDEN_OBJECT_KEYS.has(trimmed)) return false;
  return true;
}

const DEFAULT_SETTINGS = {
  enabled: true,
  dimNegative: true,
  showPositiveStamp: true,
  stampAdsLocally: true,
  neverDimAdult: true,
  autoUnmaskAdult: false,
  multimodalEnabled: true,
  language: "auto",
  sensitivity: "balanced",
  clickAction: "inspect",
  aiDestinationPreset: "chatgpt",
  customActionUrl: "https://chatgpt.com/?q={{url}}",
  provider: "gemini_decisions",
  geminiApiKey: "",
  geminiModel: "gemini-decision-2",
  openaiBaseUrl: "https://api.openai.com/v1",
  openaiApiKey: "",
  openaiModel: "gpt-6-luna",
  ollamaBaseUrl: "http://localhost:11434/v1",
  ollamaModel: "qwen2.5:7b",
};

const SCORING_CACHE_KEYS = [
  "sensitivity",
  "provider",
  "geminiModel",
  "openaiModel",
  "openaiBaseUrl",
  "ollamaModel",
  "ollamaBaseUrl",
  "multimodalEnabled",
  "stampAdsLocally",
];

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

function mergeAuthorOverrides(authorOverrides, incoming, maxOverrides = MAX_AUTHOR_OVERRIDES) {
  let imported = 0;
  const touchedHandles = new Set();
  for (const [rawHandle, entry] of Object.entries(incoming || {})) {
    const norm = RULES.normalizeHandle(rawHandle);
    const mode = typeof entry === "string" ? entry : entry?.mode;
    if (!norm || !VALID_IMPORT_MODES.has(mode)) continue;
    if (
      !Object.hasOwn(authorOverrides, norm) &&
      Object.keys(authorOverrides).length >= maxOverrides
    ) {
      continue;
    }
    authorOverrides[norm] = {
      mode,
      displayName: String(entry?.displayName || "").slice(0, 80),
      updatedAt: Date.now(),
    };
    touchedHandles.add(norm);
    imported += 1;
  }
  return { imported, touchedHandles };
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

function isTrustedExtensionSender(sender, extApi = EXT) {
  if (!sender || typeof sender !== "object") return false;
  const runtimeId = extApi?.runtime?.id;
  if (runtimeId && sender.id && sender.id !== runtimeId) return false;
  const extOrigin =
    typeof extApi?.runtime?.getURL === "function" ? extApi.runtime.getURL("") : "";
  const senderUrl =
    typeof sender.url === "string" && sender.url.length > 0
      ? sender.url
      : typeof sender.origin === "string" && sender.origin.length > 0
        ? `${sender.origin.replace(/\/+$/, "")}/`
        : "";
  if (extOrigin) {
    if (senderUrl) return senderUrl.startsWith(extOrigin);
    return !sender.tab && Boolean(runtimeId && sender.id === runtimeId);
  }
  if (senderUrl) {
    return /^(?:chrome-extension|moz-extension|safari-web-extension):\/\//i.test(senderUrl);
  }
  return !sender.tab;
}

function sanitizePublicSettings(settings) {
  // Content script receives everything it needs without exposing raw API keys to the page context
  const { geminiApiKey, openaiApiKey, ...rest } = settings;
  return {
    ...rest,
    hasApiKey: PROVIDERS.isProviderConfigured(settings),
  };
}

function sanitizeSettingsPatch(rawPatch) {
  if (!rawPatch || typeof rawPatch !== "object" || Array.isArray(rawPatch)) {
    return { ok: false, error: "Invalid settings payload" };
  }
  const patch = {};
  const boolKeys = [
    "enabled",
    "dimNegative",
    "showPositiveStamp",
    "stampAdsLocally",
    "neverDimAdult",
    "autoUnmaskAdult",
    "multimodalEnabled",
  ];
  for (const k of boolKeys) {
    if (k in rawPatch) patch[k] = Boolean(rawPatch[k]);
  }
  if ("language" in rawPatch) {
    const lang = String(rawPatch.language || "auto").trim().slice(0, 16);
    patch.language = VALID_LANGUAGES.has(lang) ? lang : "auto";
  }
  if ("sensitivity" in rawPatch) {
    const s = String(rawPatch.sensitivity || "balanced");
    patch.sensitivity = VALID_SENSITIVITIES.has(s) ? s : "balanced";
  }
  if ("clickAction" in rawPatch) {
    const a = String(rawPatch.clickAction || "inspect");
    patch.clickAction = VALID_CLICK_ACTIONS.has(a) ? a : "inspect";
  }
  if ("aiDestinationPreset" in rawPatch) {
    const p = String(rawPatch.aiDestinationPreset || "chatgpt");
    patch.aiDestinationPreset = VALID_AI_PRESETS.has(p) ? p : "chatgpt";
  }
  if ("customActionUrl" in rawPatch) {
    const rawUrl = String(rawPatch.customActionUrl ?? "").trim();
    if (!rawUrl) {
      patch.customActionUrl = DEFAULT_SETTINGS.customActionUrl;
    } else {
      const valid = RULES.validateActionUrl(rawUrl);
      if (!valid) {
        return {
          ok: false,
          error: "Unsafe custom URL template (blocked script/file/extension scheme).",
        };
      }
      patch.customActionUrl = valid;
    }
  }
  if ("provider" in rawPatch) {
    const pr = String(rawPatch.provider || "gemini_decisions");
    patch.provider = VALID_PROVIDERS.has(pr) ? pr : "gemini_decisions";
  }
  if ("geminiApiKey" in rawPatch) {
    patch.geminiApiKey = String(rawPatch.geminiApiKey ?? "").trim().slice(0, 4096);
  }
  if ("geminiModel" in rawPatch) {
    patch.geminiModel =
      String(rawPatch.geminiModel || DEFAULT_SETTINGS.geminiModel).trim().slice(0, 128) ||
      DEFAULT_SETTINGS.geminiModel;
  }
  if ("openaiApiKey" in rawPatch) {
    patch.openaiApiKey = String(rawPatch.openaiApiKey ?? "").trim().slice(0, 4096);
  }
  if ("openaiModel" in rawPatch) {
    patch.openaiModel =
      String(rawPatch.openaiModel || DEFAULT_SETTINGS.openaiModel).trim().slice(0, 128) ||
      DEFAULT_SETTINGS.openaiModel;
  }
  if ("openaiBaseUrl" in rawPatch) {
    const check = PROVIDERS.validateEndpointUrl(
      rawPatch.openaiBaseUrl,
      DEFAULT_SETTINGS.openaiBaseUrl,
      { requireHttpsForRemote: true }
    );
    if (!check.ok) return { ok: false, error: check.error };
    patch.openaiBaseUrl = check.url;
  }
  if ("ollamaBaseUrl" in rawPatch) {
    const check = PROVIDERS.validateEndpointUrl(
      rawPatch.ollamaBaseUrl,
      DEFAULT_SETTINGS.ollamaBaseUrl,
      { requireHttpsForRemote: false }
    );
    if (!check.ok) return { ok: false, error: check.error };
    patch.ollamaBaseUrl = check.url;
  }
  if ("ollamaModel" in rawPatch) {
    patch.ollamaModel =
      String(rawPatch.ollamaModel || DEFAULT_SETTINGS.ollamaModel).trim().slice(0, 128) ||
      DEFAULT_SETTINGS.ollamaModel;
  }
  return { ok: true, patch };
}

async function hydrateSessionCooldowns() {
  try {
    if (!EXT?.storage?.session?.get) return;
    const data = await EXT.storage.session.get([SESSION_COOLDOWN_KEY]);
    if (data?.[SESSION_COOLDOWN_KEY]) {
      PROVIDERS.hydrateCooldowns(data[SESSION_COOLDOWN_KEY]);
    }
  } catch (_) {}
}

async function persistSessionCooldowns() {
  try {
    if (!EXT?.storage?.session?.set) return;
    await EXT.storage.session.set({
      [SESSION_COOLDOWN_KEY]: PROVIDERS.exportCooldowns(),
    });
  } catch (_) {}
}

function migrateLegacySettings(settings, prevSchemaVersion, currentSchemaVersion) {
  const next = { ...DEFAULT_SETTINGS, ...(settings || {}) };
  let migrated = false;
  if (next.customActionUrl && !RULES.validateActionUrl(next.customActionUrl)) {
    next.customActionUrl = DEFAULT_SETTINGS.customActionUrl;
    migrated = true;
  }
  if (
    prevSchemaVersion !== currentSchemaVersion &&
    next.geminiModel === "gemini-decision-1"
  ) {
    next.geminiModel = DEFAULT_SETTINGS.geminiModel;
    migrated = true;
  }
  return { settings: next, migrated };
}

async function getStorageState() {
  await hydrateSessionCooldowns();
  const data = await EXT.storage.local.get([
    "settings",
    "stats",
    "stampCache",
    "stampCacheSchemaVersion",
    "authorOverrides",
  ]);

  const currentSchemaVersion = RULES.SCHEMA_VERSION;
  const { settings, migrated } = migrateLegacySettings(
    data.settings,
    data.stampCacheSchemaVersion,
    currentSchemaVersion
  );

  const stats = { ...createInitialStats(), ...(data.stats || {}) };
  const today = getTodayKey();
  if (stats.todayDate !== today) {
    stats.todayDate = today;
    stats.todayScanned = 0;
    stats.todayFlagged = 0;
  }

  let stampCache =
    data.stampCache && typeof data.stampCache === "object" && !Array.isArray(data.stampCache)
      ? data.stampCache
      : {};
  if (data.stampCacheSchemaVersion !== currentSchemaVersion) {
    stampCache = {};
    const schemaUpdates = {
      stampCache: {},
      stampCacheSchemaVersion: currentSchemaVersion,
    };
    if (migrated) {
      schemaUpdates.settings = settings;
    }
    await EXT.storage.local.set(schemaUpdates);
  } else if (migrated) {
    await EXT.storage.local.set({ settings });
  }

  const authorOverrides =
    data.authorOverrides &&
    typeof data.authorOverrides === "object" &&
    !Array.isArray(data.authorOverrides)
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

function snapshotUpdates(updates) {
  const copy = {};
  for (const [k, v] of Object.entries(updates)) {
    if (v && typeof v === "object" && !Array.isArray(v)) {
      copy[k] = { ...v };
    } else {
      copy[k] = v;
    }
  }
  return copy;
}

function enqueuePersist(updates) {
  const payload = snapshotUpdates(updates);
  const storageLocal =
    EXT?.storage?.local || (globalThis.browser || globalThis.chrome)?.storage?.local;
  persistQueue = persistQueue
    .catch(() => {})
    .then(() => storageLocal.set(payload));
  return persistQueue;
}

async function safePersistState(state, extraUpdates = {}) {
  try {
    await enqueuePersist(extraUpdates);
  } catch (err) {
    // Recover gracefully from storage quota pressure by trimming cache once
    if (extraUpdates.stampCache && Object.keys(state.stampCache).length > 100) {
      const entries = Object.entries(state.stampCache);
      entries.sort((a, b) => (b[1]?.evaluatedAt || 0) - (a[1]?.evaluatedAt || 0));
      state.stampCache = Object.fromEntries(entries.slice(0, Math.floor(entries.length / 2)));
      try {
        await enqueuePersist({ ...extraUpdates, stampCache: state.stampCache });
        return;
      } catch (_) {}
    }
    console.warn("[x-post-stamper] storage persist skipped:", err?.message || String(err));
  }
}

async function updateBadge(stats) {
  try {
    const count = stats.todayFlagged || 0;
    await EXT.action.setBadgeText({
      text: count > 0 ? String(count > 999 ? "999+" : count) : "",
    });
    await EXT.action.setBadgeBackgroundColor({ color: "#D9381E" });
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

  const startEpoch = cacheEpoch;
  const results = {};
  const uncachedPosts = [];
  const postsById = new Map();
  let stateDirty = false;
  const safePosts = Array.isArray(posts) ? posts.slice(0, 60) : [];

  for (const post of safePosts) {
    if (!post || !isSafeCacheKey(post.id)) continue;
    const postId = post.id.trim();
    const normalizedPost = postId === post.id ? post : { ...post, id: postId };
    postsById.set(postId, normalizedPost);

    const instantVerdict = RULES.resolveLocalInstantVerdict(normalizedPost, {
      authorOverrides,
      stampAdsLocally: settings.stampAdsLocally,
    });
    if (instantVerdict) {
      results[postId] = instantVerdict;
      const existing = Object.hasOwn(state.stampCache, postId) ? state.stampCache[postId] : null;
      if (!existing) {
        state.stampCache[postId] = instantVerdict;
        recordResultStats(stats, instantVerdict);
        stateDirty = true;
      } else if (
        existing.category !== instantVerdict.category ||
        existing.userOverride !== instantVerdict.userOverride ||
        Boolean(existing.officialSource) !== Boolean(instantVerdict.officialSource)
      ) {
        state.stampCache[postId] = instantVerdict;
        stateDirty = true;
      }
      continue;
    }

    if (!forceRefresh && Object.hasOwn(state.stampCache, postId) && state.stampCache[postId]) {
      results[postId] = { ...state.stampCache[postId], cached: true };
    } else {
      uncachedPosts.push(normalizedPost);
    }
  }

  let skippedNoKey = false;
  let partialError = null;
  if (uncachedPosts.length > 0 && PROVIDERS.isProviderConfigured(settings)) {
    const chunks = [];
    for (let i = 0; i < uncachedPosts.length; i += RULES.BATCH_MAX_SIZE) {
      chunks.push(uncachedPosts.slice(i, i + RULES.BATCH_MAX_SIZE));
    }

    const settled = await Promise.allSettled(
      chunks.map((chunk) =>
        PROVIDERS.evaluatePostsBatch(chunk, settings, {
          allowImages: settings.multimodalEnabled !== false,
          sensitivity: settings.sensitivity || "balanced",
        })
      )
    );
    await persistSessionCooldowns();

    // If cache was cleared or scoring settings changed while requests were in flight,
    // discard stale API verdicts so they cannot poison the freshly invalidated cache.
    if (cacheEpoch !== startEpoch) {
      return {
        ok: true,
        stale: true,
        results: {},
        settings: sanitizePublicSettings(state.settings),
        stats: state.stats,
        authorOverrides: state.authorOverrides,
      };
    }

    let fulfilledAny = false;
    for (const outcome of settled) {
      if (outcome.status === "fulfilled") {
        fulfilledAny = true;
        stateDirty = true;
        const batchRes = outcome.value;
        for (const item of batchRes.evaluated) {
          if (!isSafeCacheKey(item?.id)) continue;
          const origPost = postsById.get(item.id);
          const latestInstant = origPost
            ? RULES.resolveLocalInstantVerdict(origPost, {
                authorOverrides: state.authorOverrides,
                stampAdsLocally: state.settings.stampAdsLocally,
              })
            : null;
          const finalVerdict = latestInstant || item.verdict;
          results[item.id] = finalVerdict;
          const wasNew = !Object.hasOwn(state.stampCache, item.id);
          state.stampCache[item.id] = finalVerdict;
          if (wasNew) {
            recordResultStats(stats, finalVerdict);
          }
        }
        stats.totalInputTokens += batchRes.totalInputTokens || 0;
        stats.totalOutputTokens =
          Number(stats.totalOutputTokens || 0) + (batchRes.totalOutputTokens || 0);
        stats.lastEngineId = batchRes.engineId || stats.lastEngineId;
        stats.lastLatencyMs = batchRes.latencyMs || stats.lastLatencyMs;
      } else if (!partialError) {
        partialError = outcome.reason;
      }
    }

    if (stateDirty) {
      state.stampCache = pruneCache(state.stampCache);
      await safePersistState(state, {
        stampCache: state.stampCache,
        stampCacheSchemaVersion: RULES.SCHEMA_VERSION,
        stats,
      });
      await updateBadge(stats);
    }

    if (!fulfilledAny && Object.keys(results).length === 0 && partialError) {
      throw partialError;
    }
  } else {
    if (uncachedPosts.length > 0) skippedNoKey = true;
    if (stateDirty && cacheEpoch === startEpoch) {
      state.stampCache = pruneCache(state.stampCache);
      await safePersistState(state, {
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
    partialError: partialError
      ? PROVIDERS.redactSecrets(partialError?.message || String(partialError), [
          settings.geminiApiKey,
          settings.openaiApiKey,
        ])
      : undefined,
    settings: sanitizePublicSettings(state.settings),
    stats,
    authorOverrides: state.authorOverrides,
  };
}

async function broadcastToXTabs(message) {
  try {
    const tabs = await EXT.tabs.query({
      url: ["https://x.com/*", "https://twitter.com/*"],
    });
    for (const tab of tabs) {
      if (!tab.id) continue;
      try {
        await EXT.tabs.sendMessage(tab.id, message);
      } catch (_) {}
    }
  } catch (_) {}
}

if (EXT?.runtime?.onInstalled?.addListener) {
  EXT.runtime.onInstalled.addListener(async () => {
    try {
      memState = null;
      const data = await EXT.storage.local.get([
        "settings",
        "stats",
        "stampCacheSchemaVersion",
        "authorOverrides",
      ]);
      const next = {};
      if (!data.settings) {
        next.settings = DEFAULT_SETTINGS;
      } else {
        const { settings: migratedSettings, migrated } = migrateLegacySettings(
          data.settings,
          data.stampCacheSchemaVersion,
          RULES.SCHEMA_VERSION
        );
        if (migrated) next.settings = migratedSettings;
      }
      if (!data.stats) next.stats = createInitialStats();
      if (!data.authorOverrides) next.authorOverrides = {};
      if (data.stampCacheSchemaVersion !== RULES.SCHEMA_VERSION) {
        cacheEpoch += 1;
        next.stampCache = {};
        next.stampCacheSchemaVersion = RULES.SCHEMA_VERSION;
      }
      if (Object.keys(next).length > 0) {
        await EXT.storage.local.set(next);
      }
      await updateBadge(data.stats || createInitialStats());

      try {
        const tabs = await EXT.tabs.query({
          url: ["https://x.com/*", "https://twitter.com/*"],
        });
        for (const tab of tabs) {
          if (!tab.id) continue;
          try {
            await EXT.scripting.insertCSS({
              target: { tabId: tab.id },
              files: ["content/content.css"],
            });
            await EXT.scripting.executeScript({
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
    } catch (err) {
      console.error("[x-post-stamper] onInstalled error:", err?.message || String(err));
    }
  });
}

if (EXT?.runtime?.onMessage?.addListener) {
  EXT.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message && message.type === "PING") {
      sendResponse({ ok: true, pong: true });
      return false;
    }

    const isExtensionPage = isTrustedExtensionSender(sender);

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
          const sanitized = sanitizeSettingsPatch(message.settings);
          if (!sanitized.ok) {
            sendResponse({ ok: false, error: sanitized.error });
            return;
          }
          const state = await ensureStateLoaded();
          const prev = state.settings;
          const nextSettings = { ...prev, ...sanitized.patch };
          const cacheInvalidated = SCORING_CACHE_KEYS.some((k) => prev[k] !== nextSettings[k]);
          state.settings = nextSettings;

          const updates = { settings: state.settings };
          if (cacheInvalidated) {
            cacheEpoch += 1;
            state.stampCache = {};
            updates.stampCache = {};
            updates.stampCacheSchemaVersion = RULES.SCHEMA_VERSION;
          }
          await enqueuePersist(updates);
          await broadcastToXTabs({
            type: "SETTINGS_UPDATED",
            settings: sanitizePublicSettings(state.settings),
            cacheInvalidated,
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
          const sanitized = message.settings ? sanitizeSettingsPatch(message.settings) : { ok: true, patch: {} };
          if (!sanitized.ok) {
            sendResponse({ ok: false, error: sanitized.error });
            return;
          }
          const cfg = { ...state.settings, ...sanitized.patch };
          const res = await PROVIDERS.testProviderConnection(cfg);
          await persistSessionCooldowns();
          sendResponse(res);
          return;
        }

        if (message.type === "OPEN_OPTIONS") {
          if (EXT.runtime.openOptionsPage) {
            await EXT.runtime.openOptionsPage();
          } else if (EXT.tabs?.create && EXT.runtime.getURL) {
            await EXT.tabs.create({ url: EXT.runtime.getURL("options/options.html") });
          }
          sendResponse({ ok: true });
          return;
        }

        if (message.type === "CLEAR_CACHE") {
          if (!isExtensionPage) {
            sendResponse({ ok: false, error: "Forbidden from content script" });
            return;
          }
          const state = await ensureStateLoaded();
          cacheEpoch += 1;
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
          if (!VALID_OVERRIDE_MODES.has(mode)) {
            sendResponse({ ok: false, error: "Invalid override mode" });
            return;
          }
          const rawPostId = message.postId ? String(message.postId).trim() : "";
          const postId = isSafeCacheKey(rawPostId) ? rawPostId : "";

          if (normHandle) {
            if (mode === "auto") {
              delete authorOverrides[normHandle];
            } else {
              if (
                !Object.hasOwn(authorOverrides, normHandle) &&
                Object.keys(authorOverrides).length >= MAX_AUTHOR_OVERRIDES
              ) {
                sendResponse({ ok: false, error: "Author override limit reached" });
                return;
              }
              authorOverrides[normHandle] = {
                mode,
                displayName: String(message.displayName || "").slice(0, 80),
                updatedAt: Date.now(),
              };
            }
            for (const [k, v] of Object.entries(state.stampCache)) {
              if (k === postId || (v && RULES.normalizeHandle(v.authorHandle) === normHandle)) {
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
          if (!incoming || typeof incoming !== "object" || Array.isArray(incoming)) {
            sendResponse({ ok: false, error: "Invalid authorOverrides payload" });
            return;
          }
          const { imported: count, touchedHandles } = mergeAuthorOverrides(
            state.authorOverrides,
            incoming,
            MAX_AUTHOR_OVERRIDES
          );
          if (touchedHandles.size > 0) {
            for (const [k, v] of Object.entries(state.stampCache)) {
              const cachedHandle = v ? RULES.normalizeHandle(v.authorHandle) : "";
              if (cachedHandle && touchedHandles.has(cachedHandle)) {
                delete state.stampCache[k];
              }
            }
          }
          state.stampCache = pruneCache(state.stampCache);
          await enqueuePersist({
            authorOverrides: state.authorOverrides,
            stampCache: state.stampCache,
            stampCacheSchemaVersion: RULES.SCHEMA_VERSION,
          });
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
          if (!isExtensionPage) {
            sendResponse({ ok: false, error: "Forbidden from content script" });
            return;
          }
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
        const knownSecrets = memState?.settings
          ? [memState.settings.geminiApiKey, memState.settings.openaiApiKey]
          : [];
        const safeMsg = PROVIDERS.redactSecrets(err?.message || String(err), knownSecrets);
        console.error("[x-post-stamper] SW error:", safeMsg);
        sendResponse({ ok: false, error: safeMsg });
      }
    })();

    return true;
  });
}

globalThis.__XSTAMP_SW_TEST_HOOKS = {
  isTrustedExtensionSender,
  isSafeCacheKey,
  sanitizeSettingsPatch,
  sanitizePublicSettings,
  migrateLegacySettings,
  handleEvaluateTweets,
  safePersistState,
  mergeAuthorOverrides,
  _setTestState: (state) => {
    memState = state;
  },
  _bumpCacheEpoch: () => {
    cacheEpoch += 1;
    return cacheEpoch;
  },
};
if (typeof module !== "undefined" && module.exports) {
  module.exports = globalThis.__XSTAMP_SW_TEST_HOOKS;
}
