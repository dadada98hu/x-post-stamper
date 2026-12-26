const EXT = globalThis.browser || globalThis.chrome;
const I18N = globalThis.__XSTAMP_I18N;
let currentLang = "auto";
let latestOverrides = {};

const els = {
  pageTitle: document.getElementById("pageTitle"),
  heroSub: document.getElementById("heroSub"),
  languageSelect: document.getElementById("languageSelect"),
  providerSelect: document.getElementById("providerSelect"),
  geminiFields: document.getElementById("geminiFields"),
  openaiFields: document.getElementById("openaiFields"),
  ollamaFields: document.getElementById("ollamaFields"),
  geminiApiKey: document.getElementById("geminiApiKey"),
  toggleGeminiKey: document.getElementById("toggleGeminiKey"),
  multimodalEnabled: document.getElementById("multimodalEnabled"),
  openaiBaseUrl: document.getElementById("openaiBaseUrl"),
  openaiModel: document.getElementById("openaiModel"),
  openaiApiKey: document.getElementById("openaiApiKey"),
  toggleOpenaiKey: document.getElementById("toggleOpenaiKey"),
  ollamaBaseUrl: document.getElementById("ollamaBaseUrl"),
  ollamaModel: document.getElementById("ollamaModel"),
  sensitivitySelect: document.getElementById("sensitivitySelect"),
  clickActionSelect: document.getElementById("clickActionSelect"),
  aiPresetSelect: document.getElementById("aiPresetSelect"),
  customUrlField: document.getElementById("customUrlField"),
  customActionUrl: document.getElementById("customActionUrl"),
  stampAdsLocally: document.getElementById("stampAdsLocally"),
  neverDimAdult: document.getElementById("neverDimAdult"),
  autoUnmaskAdult: document.getElementById("autoUnmaskAdult"),
  saveBtn: document.getElementById("saveBtn"),
  testBtn: document.getElementById("testBtn"),
  statusMsg: document.getElementById("statusMsg"),
  exportBtn: document.getElementById("exportBtn"),
  importBtn: document.getElementById("importBtn"),
  importFile: document.getElementById("importFile"),
  overridesContainer: document.getElementById("overridesContainer"),
};

function tr(key, params) {
  return I18N.t(key, params, currentLang);
}

function setStatus(text, tone = "ok") {
  els.statusMsg.textContent = text;
  els.statusMsg.className =
    tone === "error"
      ? "status-msg status-msg--error"
      : tone === "muted"
        ? "status-msg status-msg--muted"
        : "status-msg";
}

const VALID_OVERRIDE_PILL_MODES = new Set([
  "trusted",
  "adult",
  "blocked_marketing",
  "blocked_scam",
]);
const MAX_IMPORT_BYTES = 2 * 1024 * 1024;

function overrideModeLabel(mode) {
  switch (mode) {
    case "trusted":
      return tr("overrideModeTrusted");
    case "adult":
      return tr("overrideModeAdult");
    case "blocked_marketing":
      return tr("overrideModeBlockedMarketing");
    case "blocked_scam":
      return tr("overrideModeBlockedScam");
    default:
      return String(mode || "");
  }
}

function syncSecretToggleLabel(inputEl, btnEl) {
  const showing = inputEl.type === "text";
  btnEl.textContent = showing ? tr("optionsHideSecret") : tr("optionsShowSecret");
  btnEl.setAttribute("aria-pressed", showing ? "true" : "false");
}

function applyLocalization() {
  const resolved = I18N.resolveLanguage(currentLang);
  document.documentElement.lang = resolved;
  document.title = tr("optionsPageTitle");

  for (const node of document.querySelectorAll("[data-i18n]")) {
    const key = node.getAttribute("data-i18n");
    if (key) node.textContent = tr(key);
  }
  syncSecretToggleLabel(els.geminiApiKey, els.toggleGeminiKey);
  syncSecretToggleLabel(els.openaiApiKey, els.toggleOpenaiKey);
  renderOverridesList(latestOverrides);
}

function syncProviderVisibility() {
  const p = els.providerSelect.value;
  els.geminiFields.hidden = p !== "gemini_decisions";
  els.openaiFields.hidden = p !== "openai_compatible";
  els.ollamaFields.hidden = p !== "ollama";
}

function syncCustomUrlVisibility() {
  els.customUrlField.hidden = els.aiPresetSelect.value !== "custom";
}

function collectSettingsFromForm() {
  return {
    language: els.languageSelect.value,
    provider: els.providerSelect.value,
    geminiApiKey: els.geminiApiKey.value.trim(),
    multimodalEnabled: els.multimodalEnabled.checked,
    openaiBaseUrl: els.openaiBaseUrl.value.trim() || "https://api.openai.com/v1",
    openaiModel: els.openaiModel.value.trim() || "gpt-6-luna",
    openaiApiKey: els.openaiApiKey.value.trim(),
    ollamaBaseUrl: els.ollamaBaseUrl.value.trim() || "http://localhost:11434/v1",
    ollamaModel: els.ollamaModel.value.trim() || "qwen2.5:7b",
    sensitivity: els.sensitivitySelect.value,
    clickAction: els.clickActionSelect.value,
    aiDestinationPreset: els.aiPresetSelect.value,
    customActionUrl: els.customActionUrl.value.trim(),
    stampAdsLocally: els.stampAdsLocally.checked,
    neverDimAdult: els.neverDimAdult.checked,
    autoUnmaskAdult: els.autoUnmaskAdult.checked,
  };
}

function renderOverridesList(overrides) {
  latestOverrides = overrides || {};
  els.overridesContainer.replaceChildren();
  const entries = Object.entries(latestOverrides);
  if (entries.length === 0) {
    const empty = document.createElement("p");
    empty.className = "empty-note";
    empty.textContent = tr("optionsNoOverrides");
    els.overridesContainer.appendChild(empty);
    return;
  }

  entries.sort((a, b) => (b[1]?.updatedAt || 0) - (a[1]?.updatedAt || 0));
  for (const [handle, entry] of entries) {
    const mode = typeof entry === "string" ? entry : entry?.mode;
    const row = document.createElement("div");
    row.className = "override-item";

    const meta = document.createElement("div");
    meta.className = "override-meta";
    const strong = document.createElement("strong");
    strong.textContent = handle;
    const pill = document.createElement("span");
    const safeModeClass = VALID_OVERRIDE_PILL_MODES.has(mode) ? mode : "trusted";
    pill.className = `override-pill override-pill--${safeModeClass}`;
    pill.textContent = overrideModeLabel(mode);
    meta.appendChild(strong);
    meta.appendChild(pill);

    const removeBtn = document.createElement("button");
    removeBtn.type = "button";
    removeBtn.className = "btn-small";
    removeBtn.textContent = tr("optionsRemoveBtn");
    removeBtn.setAttribute("aria-label", tr("optionsRemoveHandleAria", { handle }));
    removeBtn.addEventListener("click", async () => {
      if (!EXT?.runtime?.sendMessage) return;
      removeBtn.disabled = true;
      try {
        const res = await EXT.runtime.sendMessage({
          type: "SET_AUTHOR_OVERRIDE",
          handle,
          mode: "auto",
        });
        if (res?.ok) renderOverridesList(res.authorOverrides);
        else setStatus(tr("optionsSaveFailed", { error: res?.error || "Unknown error" }), "error");
      } catch (err) {
        setStatus(tr("optionsSaveFailed", { error: err?.message || String(err) }), "error");
      } finally {
        removeBtn.disabled = false;
      }
    });

    row.appendChild(meta);
    row.appendChild(removeBtn);
    els.overridesContainer.appendChild(row);
  }
}

async function loadOptions() {
  applyLocalization();
  syncProviderVisibility();
  syncCustomUrlVisibility();
  if (!EXT?.runtime?.sendMessage) return;

  try {
    const res = await EXT.runtime.sendMessage({ type: "GET_STATE" });
    if (!res?.ok) return;
    const s = res.settings;
    currentLang = s.language || "auto";

    els.languageSelect.value = s.language || "auto";
    els.providerSelect.value = s.provider || "gemini_decisions";
    els.geminiApiKey.value = s.geminiApiKey || "";
    els.multimodalEnabled.checked = s.multimodalEnabled !== false;
    els.openaiBaseUrl.value = s.openaiBaseUrl || "https://api.openai.com/v1";
    els.openaiModel.value = s.openaiModel || "gpt-6-luna";
    els.openaiApiKey.value = s.openaiApiKey || "";
    els.ollamaBaseUrl.value = s.ollamaBaseUrl || "http://localhost:11434/v1";
    els.ollamaModel.value = s.ollamaModel || "qwen2.5:7b";
    els.sensitivitySelect.value = s.sensitivity || "balanced";
    els.clickActionSelect.value = s.clickAction || "inspect";
    els.aiPresetSelect.value = s.aiDestinationPreset || "chatgpt";
    els.customActionUrl.value = s.customActionUrl || "https://chatgpt.com/?q={{url}}";
    els.stampAdsLocally.checked = s.stampAdsLocally !== false;
    els.neverDimAdult.checked = s.neverDimAdult !== false;
    els.autoUnmaskAdult.checked = Boolean(s.autoUnmaskAdult);

    latestOverrides = res.authorOverrides || {};
    applyLocalization();
    syncProviderVisibility();
    syncCustomUrlVisibility();
  } catch (err) {
    setStatus(tr("optionsTestFailed", { error: err?.message || String(err) }), "error");
  }
}

function wirePasswordToggle(inputEl, btnEl) {
  btnEl.addEventListener("click", () => {
    const showing = inputEl.type === "text";
    inputEl.type = showing ? "password" : "text";
    syncSecretToggleLabel(inputEl, btnEl);
  });
}

wirePasswordToggle(els.geminiApiKey, els.toggleGeminiKey);
wirePasswordToggle(els.openaiApiKey, els.toggleOpenaiKey);

els.languageSelect.addEventListener("change", () => {
  currentLang = els.languageSelect.value;
  applyLocalization();
});
els.providerSelect.addEventListener("change", syncProviderVisibility);
els.aiPresetSelect.addEventListener("change", syncCustomUrlVisibility);

function isLoopbackHost(hostname) {
  const h = String(hostname || "").toLowerCase();
  return h === "localhost" || h === "127.0.0.1" || h === "::1" || h === "[::1]";
}

async function ensureOriginPermission(rawUrl, options = {}) {
  if (!EXT?.permissions || !rawUrl) return { ok: true };
  let origin = "";
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== "https:" && u.protocol !== "http:") return { ok: true };
    if (options.requireHttpsForRemote && u.protocol === "http:" && !isLoopbackHost(u.hostname)) {
      // Do not prompt for insecure remote HTTP permission; let service worker return validation error.
      return { ok: true };
    }
    origin = u.origin;
  } catch (_) {
    return { ok: true };
  }
  const pattern = `${origin}/*`;
  try {
    if (typeof EXT.permissions.contains === "function") {
      const already = await EXT.permissions.contains({ origins: [pattern] });
      if (already) return { ok: true };
    }
    if (typeof EXT.permissions.request === "function") {
      const granted = await EXT.permissions.request({ origins: [pattern] });
      if (!granted) {
        return { ok: false, error: tr("optionsOriginDenied", { origin }) };
      }
    }
    return { ok: true };
  } catch (_) {
    return { ok: true };
  }
}

async function saveSettings() {
  const settings = collectSettingsFromForm();
  if (settings.provider === "openai_compatible") {
    const perm = await ensureOriginPermission(settings.openaiBaseUrl, {
      requireHttpsForRemote: true,
    });
    if (!perm.ok) {
      setStatus(perm.error, "error");
      return;
    }
  } else if (settings.provider === "ollama") {
    const perm = await ensureOriginPermission(settings.ollamaBaseUrl);
    if (!perm.ok) {
      setStatus(perm.error, "error");
      return;
    }
  }
  currentLang = settings.language;
  if (!EXT?.runtime?.sendMessage) {
    applyLocalization();
    setStatus(tr("optionsSaved"), "ok");
    return;
  }
  try {
    const res = await EXT.runtime.sendMessage({ type: "UPDATE_SETTINGS", settings });
    if (res?.ok) {
      applyLocalization();
      setStatus(tr("optionsSaved"), "ok");
    } else {
      setStatus(tr("optionsSaveFailed", { error: res?.error || "Unknown error" }), "error");
    }
  } catch (err) {
    setStatus(tr("optionsSaveFailed", { error: err?.message || String(err) }), "error");
  }
}

els.saveBtn.addEventListener("click", saveSettings);

document.addEventListener("keydown", (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
    e.preventDefault();
    saveSettings();
  }
});

els.testBtn.addEventListener("click", async () => {
  const settings = collectSettingsFromForm();
  if (settings.provider === "openai_compatible") {
    const perm = await ensureOriginPermission(settings.openaiBaseUrl, {
      requireHttpsForRemote: true,
    });
    if (!perm.ok) {
      setStatus(perm.error, "error");
      return;
    }
  } else if (settings.provider === "ollama") {
    const perm = await ensureOriginPermission(settings.ollamaBaseUrl);
    if (!perm.ok) {
      setStatus(perm.error, "error");
      return;
    }
  }
  setStatus(tr("optionsTesting"), "muted");
  els.testBtn.disabled = true;
  try {
    const res = await EXT.runtime.sendMessage({ type: "TEST_CONNECTION", settings });
    if (res?.ok) {
      const detail =
        res.engineId === "local-only"
          ? tr("optionsTestLocalDetail")
          : res.detail || `${res.engineId || "ok"}`;
      setStatus(tr("optionsTestSuccess", { latency: res.latencyMs ?? 0, detail }), "ok");
    } else {
      setStatus(tr("optionsTestFailed", { error: res?.error || "Unknown error" }), "error");
    }
  } catch (err) {
    setStatus(tr("optionsTestFailed", { error: err?.message || String(err) }), "error");
  } finally {
    els.testBtn.disabled = false;
  }
});

els.exportBtn.addEventListener("click", () => {
  const payload = {
    exportedAt: new Date().toISOString(),
    schemaVersion: "v4.1",
    authorOverrides: latestOverrides,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "x-post-stamper-overrides.json";
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  setStatus(tr("optionsExported"), "ok");
});

els.importBtn.addEventListener("click", () => els.importFile.click());
els.importFile.addEventListener("change", async () => {
  const file = els.importFile.files?.[0];
  if (!file) return;
  try {
    if (file.size > MAX_IMPORT_BYTES) {
      setStatus(tr("optionsImportError"), "error");
      return;
    }
    const parsed = JSON.parse(await file.text());
    const overrides =
      parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? parsed.authorOverrides && typeof parsed.authorOverrides === "object"
          ? parsed.authorOverrides
          : parsed
        : null;
    if (!overrides || typeof overrides !== "object" || Array.isArray(overrides)) {
      setStatus(tr("optionsImportError"), "error");
      return;
    }
    const res = await EXT.runtime.sendMessage({
      type: "IMPORT_OVERRIDES",
      authorOverrides: overrides,
    });
    if (res?.ok) {
      renderOverridesList(res.authorOverrides);
      setStatus(tr("optionsImported", { count: res.imported }), "ok");
    } else {
      setStatus(res?.error || tr("optionsImportError"), "error");
    }
  } catch (_) {
    setStatus(tr("optionsImportError"), "error");
  } finally {
    els.importFile.value = "";
  }
});

loadOptions();
