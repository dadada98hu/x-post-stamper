const I18N = globalThis.__XSTAMP_I18N;
let currentLang = "auto";

const els = {
  appName: document.getElementById("appName"),
  engineStatus: document.getElementById("engineStatus"),
  statusPill: document.getElementById("statusPill"),
  setupBanner: document.getElementById("setupBanner"),
  setupBannerText: document.getElementById("setupBannerText"),
  setupBannerBtn: document.getElementById("setupBannerBtn"),
  todayFlagged: document.getElementById("todayFlagged"),
  totalScanned: document.getElementById("totalScanned"),
  totalTokens: document.getElementById("totalTokens"),
  lblTodayFlagged: document.getElementById("lblTodayFlagged"),
  lblTotalScanned: document.getElementById("lblTotalScanned"),
  lblTotalTokens: document.getElementById("lblTotalTokens"),
  lblChipMarketing: document.getElementById("lblChipMarketing"),
  lblChipScam: document.getElementById("lblChipScam"),
  lblChipSkip: document.getElementById("lblChipSkip"),
  lblChipWorth: document.getElementById("lblChipWorth"),
  lblChipAdult: document.getElementById("lblChipAdult"),
  marketingCount: document.getElementById("marketingCount"),
  scamCount: document.getElementById("scamCount"),
  skipCount: document.getElementById("skipCount"),
  worthCount: document.getElementById("worthCount"),
  adultCount: document.getElementById("adultCount"),
  lblToggleEnabled: document.getElementById("lblToggleEnabled"),
  descToggleEnabled: document.getElementById("descToggleEnabled"),
  lblToggleDim: document.getElementById("lblToggleDim"),
  descToggleDim: document.getElementById("descToggleDim"),
  lblTogglePositive: document.getElementById("lblTogglePositive"),
  descTogglePositive: document.getElementById("descTogglePositive"),
  toggleEnabled: document.getElementById("toggleEnabled"),
  toggleDimNegative: document.getElementById("toggleDimNegative"),
  toggleShowPositive: document.getElementById("toggleShowPositive"),
  openOptionsBtn: document.getElementById("openOptionsBtn"),
  rescanBtn: document.getElementById("rescanBtn"),
  clearCacheBtn: document.getElementById("clearCacheBtn"),
  clearOverridesBtn: document.getElementById("clearOverridesBtn"),
  footerNote: document.getElementById("footerNote"),
};

function tr(key, params) {
  return I18N.t(key, params, currentLang);
}

function formatCompact(num) {
  const n = Number(num || 0);
  if (n >= 10000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}

function providerLabel(provider) {
  if (provider === "openai_compatible") return tr("providerOpenAI");
  if (provider === "ollama") return tr("providerOllama");
  if (provider === "local_only") return tr("providerLocalOnly");
  return tr("providerGemini");
}

function applyLabels() {
  els.appName.textContent = tr("appName");
  els.setupBannerText.textContent = tr("popupSetupBanner");
  els.setupBannerBtn.textContent = tr("popupSetupCta");
  els.lblTodayFlagged.textContent = tr("popupTodayFlagged");
  els.lblTotalScanned.textContent = tr("popupTotalScanned");
  els.lblTotalTokens.textContent = tr("popupInputTokens");
  els.lblChipMarketing.textContent = tr("popupChipMarketing");
  els.lblChipScam.textContent = tr("popupChipScam");
  els.lblChipSkip.textContent = tr("popupChipSkip");
  els.lblChipWorth.textContent = tr("popupChipWorth");
  els.lblChipAdult.textContent = tr("popupChipAdult");
  els.lblToggleEnabled.textContent = tr("popupToggleEnabledTitle");
  els.descToggleEnabled.textContent = tr("popupToggleEnabledDesc");
  els.lblToggleDim.textContent = tr("popupToggleDimTitle");
  els.descToggleDim.textContent = tr("popupToggleDimDesc");
  els.lblTogglePositive.textContent = tr("popupTogglePositiveTitle");
  els.descTogglePositive.textContent = tr("popupTogglePositiveDesc");
  els.openOptionsBtn.textContent = tr("popupOpenSettingsBtn");
  els.rescanBtn.textContent = tr("popupRescanBtn");
  els.clearCacheBtn.textContent = tr("popupClearCacheBtn");
  els.clearOverridesBtn.textContent = tr("popupResetOverrides");
}

function renderState(res) {
  if (!res?.ok) return;
  const { settings, stats, cacheSize, hasApiKey, overrideCounts } = res;
  currentLang = settings.language || "auto";
  applyLabels();

  els.engineStatus.textContent = `${providerLabel(settings.provider)} · v4.0`;
  els.statusPill.className = "status-pill";
  if (settings.provider === "local_only") {
    els.statusPill.textContent = tr("badgeOfflineMode");
    els.statusPill.classList.add("status-pill--muted");
    els.setupBanner.hidden = true;
  } else if (hasApiKey) {
    els.statusPill.textContent = tr("badgeApiReady");
    els.setupBanner.hidden = true;
  } else {
    els.statusPill.textContent = tr("badgeNeedsKey");
    els.statusPill.classList.add("status-pill--warn");
    els.setupBanner.hidden = false;
  }

  els.todayFlagged.textContent = formatCompact(stats.todayFlagged);
  els.totalScanned.textContent = formatCompact(stats.totalScanned);
  els.totalTokens.textContent = formatCompact(stats.totalInputTokens);
  els.marketingCount.textContent = formatCompact(stats.marketingCount);
  els.scamCount.textContent = formatCompact(stats.scamCount);
  els.skipCount.textContent = formatCompact(stats.skipCount);
  els.worthCount.textContent = formatCompact(stats.worthCount);
  els.adultCount.textContent = formatCompact(stats.adultCount);

  els.toggleEnabled.checked = Boolean(settings.enabled);
  els.toggleDimNegative.checked = Boolean(settings.dimNegative);
  els.toggleShowPositive.checked = Boolean(settings.showPositiveStamp);

  const trusted = Number(overrideCounts?.trusted || 0);
  const blocked = Number(overrideCounts?.blocked || 0);
  const latencyTxt = stats.lastLatencyMs ? ` · ${stats.lastLatencyMs}ms` : "";
  els.footerNote.textContent =
    tr("popupFooterSummary", { cache: cacheSize || 0, trusted, blocked }) + latencyTxt;
  els.clearOverridesBtn.disabled = trusted + blocked + Number(overrideCounts?.adult || 0) === 0;
}

async function notifyActiveXTabs(message) {
  const tabs = await chrome.tabs.query({ url: ["https://x.com/*", "https://twitter.com/*"] });
  for (const tab of tabs) {
    try {
      await chrome.tabs.sendMessage(tab.id, message);
    } catch (_) {}
  }
}

async function loadState() {
  const res = await chrome.runtime.sendMessage({ type: "GET_STATE" });
  renderState(res);
}

async function onToggleChange() {
  const res = await chrome.runtime.sendMessage({
    type: "UPDATE_SETTINGS",
    settings: {
      enabled: els.toggleEnabled.checked,
      dimNegative: els.toggleDimNegative.checked,
      showPositiveStamp: els.toggleShowPositive.checked,
    },
  });
  if (res?.ok) await loadState();
}

function openOptions() {
  if (chrome.runtime.openOptionsPage) {
    chrome.runtime.openOptionsPage();
  } else {
    chrome.runtime.sendMessage({ type: "OPEN_OPTIONS" });
  }
}

els.toggleEnabled.addEventListener("change", onToggleChange);
els.toggleDimNegative.addEventListener("change", onToggleChange);
els.toggleShowPositive.addEventListener("change", onToggleChange);
els.openOptionsBtn.addEventListener("click", openOptions);
els.setupBannerBtn.addEventListener("click", openOptions);

els.rescanBtn.addEventListener("click", async () => {
  els.rescanBtn.disabled = true;
  els.rescanBtn.textContent = tr("popupRescanning");
  try {
    await notifyActiveXTabs({ type: "RESCAN_PAGE" });
    setTimeout(loadState, 500);
  } finally {
    setTimeout(() => {
      els.rescanBtn.disabled = false;
      els.rescanBtn.textContent = tr("popupRescanBtn");
    }, 500);
  }
});

els.clearCacheBtn.addEventListener("click", async () => {
  await chrome.runtime.sendMessage({ type: "CLEAR_CACHE", resetStats: false });
  await notifyActiveXTabs({ type: "RESCAN_PAGE" });
  await loadState();
});

els.clearOverridesBtn.addEventListener("click", async () => {
  els.clearOverridesBtn.disabled = true;
  await chrome.runtime.sendMessage({ type: "CLEAR_AUTHOR_OVERRIDES" });
  await loadState();
});

loadState();
