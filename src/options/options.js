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
    openaiModel: els.openaiModel.value.trim() || "gpt-4.1-mini",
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
  els.overridesContainer.innerHTML = "";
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
    pill.className = `override-pill override-pill--${mode}`;
    pill.textContent = mode;
    meta.appendChild(strong);
    meta.appendChild(pill);

    const removeBtn = document.createElement("button");
    removeBtn.type = "button";
    removeBtn.className = "btn-small";
    removeBtn.textContent = "Remove";
    removeBtn.addEventListener("click", async () => {
      const res = await chrome.runtime.sendMessage({
        type: "SET_AUTHOR_OVERRIDE",
        handle,
        mode: "auto",
      });
      if (res?.ok) renderOverridesList(res.authorOverrides);
    });

    row.appendChild(meta);
    row.appendChild(removeBtn);
    els.overridesContainer.appendChild(row);
  }
}

async function loadOptions() {
  const res = await chrome.runtime.sendMessage({ type: "GET_STATE" });
  if (!res?.ok) return;
  const s = res.settings;
  currentLang = s.language || "auto";
  els.pageTitle.textContent = tr("optionsPageTitle");
  els.heroSub.textContent = tr("optionsHeroSub");

  els.languageSelect.value = s.language || "auto";
  els.providerSelect.value = s.provider || "gemini_decisions";
  els.geminiApiKey.value = s.geminiApiKey || "";
  els.multimodalEnabled.checked = s.multimodalEnabled !== false;
  els.openaiBaseUrl.value = s.openaiBaseUrl || "https://api.openai.com/v1";
  els.openaiModel.value = s.openaiModel || "gpt-4.1-mini";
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

  syncProviderVisibility();
  syncCustomUrlVisibility();
  renderOverridesList(res.authorOverrides);
}

function wirePasswordToggle(inputEl, btnEl) {
  btnEl.addEventListener("click", () => {
    const showing = inputEl.type === "text";
    inputEl.type = showing ? "password" : "text";
    btnEl.textContent = showing ? "Show" : "Hide";
  });
}

wirePasswordToggle(els.geminiApiKey, els.toggleGeminiKey);
wirePasswordToggle(els.openaiApiKey, els.toggleOpenaiKey);

els.providerSelect.addEventListener("change", syncProviderVisibility);
els.aiPresetSelect.addEventListener("change", syncCustomUrlVisibility);

async function ensureOriginPermission(rawUrl) {
  if (!chrome?.permissions?.request || !rawUrl) return;
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== "https:" && u.protocol !== "http:") return;
    await chrome.permissions.request({ origins: [`${u.origin}/*`] });
  } catch (_) {}
}

els.saveBtn.addEventListener("click", async () => {
  const settings = collectSettingsFromForm();
  if (settings.provider === "openai_compatible") {
    await ensureOriginPermission(settings.openaiBaseUrl);
  } else if (settings.provider === "ollama") {
    await ensureOriginPermission(settings.ollamaBaseUrl);
  }
  currentLang = settings.language;
  const res = await chrome.runtime.sendMessage({ type: "UPDATE_SETTINGS", settings });
  if (res?.ok) {
    els.pageTitle.textContent = tr("optionsPageTitle");
    els.heroSub.textContent = tr("optionsHeroSub");
    setStatus(tr("optionsSaved"), "ok");
  } else {
    setStatus(res?.error || "Save failed", "error");
  }
});

els.testBtn.addEventListener("click", async () => {
  const settings = collectSettingsFromForm();
  if (settings.provider === "openai_compatible") {
    await ensureOriginPermission(settings.openaiBaseUrl);
  } else if (settings.provider === "ollama") {
    await ensureOriginPermission(settings.ollamaBaseUrl);
  }
  setStatus(tr("optionsTesting"), "muted");
  els.testBtn.disabled = true;
  try {
    const res = await chrome.runtime.sendMessage({ type: "TEST_CONNECTION", settings });
    if (res?.ok) {
      setStatus(tr("optionsTestSuccess", { latency: res.latencyMs, detail: res.detail }), "ok");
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
    schemaVersion: "v4.0",
    authorOverrides: latestOverrides,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "x-post-stamper-overrides.json";
  a.click();
  URL.revokeObjectURL(url);
  setStatus(tr("optionsExported"), "ok");
});

els.importBtn.addEventListener("click", () => els.importFile.click());
els.importFile.addEventListener("change", async () => {
  const file = els.importFile.files?.[0];
  if (!file) return;
  try {
    const parsed = JSON.parse(await file.text());
    const overrides = parsed?.authorOverrides || parsed;
    const res = await chrome.runtime.sendMessage({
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
