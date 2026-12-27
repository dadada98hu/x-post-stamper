const EXT = globalThis.browser || globalThis.chrome;
const I18N = globalThis.__XSTAMP_I18N;
let currentLang = "auto";

const els = {
  appName: document.getElementById("appName"),
  engineStatus: document.getElementById("engineStatus"),
  statusPill: document.getElementById("statusPill"),
  siteAccessBanner: document.getElementById("siteAccessBanner"),
  siteAccessText: document.getElementById("siteAccessText"),
  siteAccessBtn: document.getElementById("siteAccessBtn"),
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

function getExtensionVersion() {
  try {
    return EXT?.runtime?.getManifest?.()?.version || "4.3.3";
  } catch (_) {
    return "4.3.3";
  }
}

function formatCompact(num) {
  const n = Number(num || 0);
  if (!Number.isFinite(n)) return "0";
  const locale = I18N.resolveLanguage(currentLang);
  try {
    if (n >= 10000) {
      return new Intl.NumberFormat(locale, {
        notation: "compact",
        maximumFractionDigits: 1,
      }).format(n);
    }
    return new Intl.NumberFormat(locale).format(n);
  } catch (_) {
    if (n >= 10000) return `${(n / 1000).toFixed(1)}k`;
    return String(n);
  }
}

function providerLabel(provider) {
  if (provider === "openai_compatible") return tr("providerOpenAI");
  if (provider === "ollama") return tr("providerOllama");
  if (provider === "local_only") return tr("providerLocalOnly");
  return tr("providerGemini");
}

function renderEngineSubtitle(provider) {
  els.engineStatus.replaceChildren();
  els.engineStatus.appendChild(document.createTextNode(`${providerLabel(provider)} `));
  const verSpan = document.createElement("span");
  verSpan.className = "subtitle-ver";
  verSpan.textContent = `·\u00A0v${getExtensionVersion()}`;
  els.engineStatus.appendChild(verSpan);
}

function applyLabels() {
  const resolved = I18N.resolveLanguage(currentLang);
  document.documentElement.lang = resolved;
  document.title = tr("appName");

  els.appName.textContent = tr("appName");
  els.siteAccessText.textContent = tr("popupSiteAccessBanner");
  els.siteAccessBtn.textContent = tr("popupSiteAccessBtn");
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

async function checkSiteAccessBanner() {
  if (!EXT?.permissions?.contains) {
    els.siteAccessBanner.hidden = true;
    return;
  }
  try {
    const granted = await EXT.permissions.contains({ origins: ["https://x.com/*"] });
    els.siteAccessBanner.hidden = Boolean(granted);
  } catch (_) {
    els.siteAccessBanner.hidden = true;
  }
}

function renderState(res) {
  if (!res?.ok) return;
  const { settings, stats, cacheSize, hasApiKey, overrideCounts } = res;
  currentLang = settings.language || "auto";
  applyLabels();

  renderEngineSubtitle(settings.provider);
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
  const latencyTxt = stats.lastLatencyMs ? ` · ${stats.lastLatencyMs}\u00A0ms` : "";
  els.footerNote.textContent =
    tr("popupFooterSummary", { cache: cacheSize || 0, trusted, blocked }) + latencyTxt;
  els.clearOverridesBtn.disabled = trusted + blocked + Number(overrideCounts?.adult || 0) === 0;
}

async function notifyActiveXTabs(message) {
  if (!EXT?.tabs?.query) return;
  try {
    const tabs = await EXT.tabs.query({ url: ["https://x.com/*", "https://twitter.com/*"] });
    for (const tab of tabs) {
      if (!tab.id) continue;
      try {
        await EXT.tabs.sendMessage(tab.id, message);
      } catch (_) {}
    }
  } catch (_) {}
}

async function loadState() {
  applyLabels();
  renderEngineSubtitle("gemini_decisions");
  els.statusPill.className = "status-pill status-pill--muted";
  els.statusPill.textContent = tr("badgeOfflineMode");
  els.footerNote.textContent = tr("popupFooterSummary", { cache: 0, trusted: 0, blocked: 0 });
  await checkSiteAccessBanner();
  if (!EXT?.runtime?.sendMessage) return;
  try {
    const res = await EXT.runtime.sendMessage({ type: "GET_STATE" });
    if (res?.ok) {
      renderState(res);
    } else {
      els.footerNote.textContent = tr("popupLoadError");
    }
  } catch (_) {
    els.footerNote.textContent = tr("popupLoadError");
  }
}

async function onToggleChange() {
  if (!EXT?.runtime?.sendMessage) return;
  try {
    const res = await EXT.runtime.sendMessage({
      type: "UPDATE_SETTINGS",
      settings: {
        enabled: els.toggleEnabled.checked,
        dimNegative: els.toggleDimNegative.checked,
        showPositiveStamp: els.toggleShowPositive.checked,
      },
    });
    if (res?.ok) await loadState();
  } catch (_) {}
}

async function openOptions() {
  try {
    if (EXT?.runtime?.openOptionsPage) {
      await EXT.runtime.openOptionsPage();
    } else if (EXT?.tabs?.create && EXT?.runtime?.getURL) {
      await EXT.tabs.create({ url: EXT.runtime.getURL("options/options.html") });
    } else if (EXT?.runtime?.sendMessage) {
      await EXT.runtime.sendMessage({ type: "OPEN_OPTIONS" });
    }
  } catch (_) {
    if (EXT?.tabs?.create && EXT?.runtime?.getURL) {
      EXT.tabs.create({ url: EXT.runtime.getURL("options/options.html") });
    }
  }
}

els.toggleEnabled.addEventListener("change", onToggleChange);
els.toggleDimNegative.addEventListener("change", onToggleChange);
els.toggleShowPositive.addEventListener("change", onToggleChange);
els.openOptionsBtn.addEventListener("click", openOptions);
els.setupBannerBtn.addEventListener("click", openOptions);

els.siteAccessBtn.addEventListener("click", async () => {
  if (!EXT?.permissions?.request) return;
  try {
    const granted = await EXT.permissions.request({
      origins: ["https://x.com/*", "https://twitter.com/*"],
    });
    if (granted) {
      els.siteAccessBanner.hidden = true;
      await notifyActiveXTabs({ type: "RESCAN_PAGE" });
    }
  } catch (_) {}
});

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
  if (!EXT?.runtime?.sendMessage) return;
  els.clearCacheBtn.disabled = true;
  try {
    const res = await EXT.runtime.sendMessage({ type: "CLEAR_CACHE", resetStats: false });
    if (!res?.ok) {
      els.footerNote.textContent = tr("popupLoadError");
      return;
    }
    await notifyActiveXTabs({ type: "RESCAN_PAGE" });
    await loadState();
  } catch (_) {
    els.footerNote.textContent = tr("popupLoadError");
  } finally {
    els.clearCacheBtn.disabled = false;
  }
});

els.clearOverridesBtn.addEventListener("click", async () => {
  if (!EXT?.runtime?.sendMessage) return;
  els.clearOverridesBtn.disabled = true;
  let succeeded = false;
  try {
    const res = await EXT.runtime.sendMessage({ type: "CLEAR_AUTHOR_OVERRIDES" });
    if (!res?.ok) {
      els.footerNote.textContent = tr("popupLoadError");
      return;
    }
    succeeded = true;
    await loadState();
  } catch (_) {
    els.footerNote.textContent = tr("popupLoadError");
  } finally {
    if (!succeeded) els.clearOverridesBtn.disabled = false;
  }
});

loadState();
