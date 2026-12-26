(() => {
  if (globalThis.__xPostStamperLoaded) return;
  globalThis.__xPostStamperLoaded = true;

  const EXT = globalThis.browser || globalThis.chrome;
  const RULES = globalThis.__XSTAMP_DECISION_RULES;
  const I18N = globalThis.__XSTAMP_I18N || { t: (k) => k };
  const BATCH_MAX_SIZE = RULES?.BATCH_MAX_SIZE || 3;
  const DEBOUNCE_MS = 70;
  const MUTATION_DEBOUNCE_MS = 60;
  const MAX_CONCURRENT_BATCHES = 2;
  const DOM_BATCH_SIZE = 20;
  const LONG_PRESS_MS = 420;
  const LONG_PRESS_MOVE_PX = 10;
  const EVAL_MSG_TIMEOUT_MS = 22000;
  const LOCAL_MAX_CACHE_ENTRIES = 1000;

  const TWEET_ARTICLE_SELECTOR =
    'article[data-testid="tweet"], article:has([data-post-avatar]), article:has(a[href*="/status/"])';
  const EMBEDDED_CARD_SELECTOR =
    'div[role="link"][tabindex="0"], [data-testid="card.wrapper"], .xstamp-wrapper';
  const IS_REAL_DOM = typeof globalThis.Node !== "undefined";
  const RESERVED_X_PATHS = new Set([
    "home",
    "explore",
    "notifications",
    "messages",
    "i",
    "search",
    "settings",
    "compose",
  ]);
  const AD_EXACT_LABELS = new Set([
    "Ad",
    "Promoted",
    "广告",
    "推广",
    "廣告",
    "推廣",
    "プロモーション",
    "広告",
    "광고",
    "프로모션",
    "Anzeige",
    "Gesponsert",
    "Sponsorisé",
    "Publicité",
    "Anuncio",
    "Promocionado",
  ]);
  const SHOW_MORE_LABELS = new Set([
    "Show more",
    "Read more",
    "显示更多",
    "顯示更多",
    "さらに表示",
    "더 보기",
    "Mehr anzeigen",
    "Voir plus",
    "Mostrar más",
  ]);

  const AI_PRESET_TEMPLATES = {
    chatgpt: "https://chatgpt.com/?q={{url}}",
    claude: "https://claude.ai/new?q={{url}}",
    perplexity: "https://www.perplexity.ai/?q={{url}}",
    gemini: "https://gemini.google.com/app",
  };

  let currentSettings = {
    enabled: true,
    dimNegative: true,
    showPositiveStamp: true,
    stampAdsLocally: true,
    neverDimAdult: true,
    autoUnmaskAdult: false,
    language: "auto",
    clickAction: "inspect",
    aiDestinationPreset: "chatgpt",
    customActionUrl: "https://chatgpt.com/?q={{url}}",
    hasApiKey: false,
  };
  let currentOverrides = {};

  const pendingMap = new Map();
  const inFlightIds = new Set();
  const inFlightArticlesById = new Map();
  const stampedElements = new WeakMap();
  const extractedPostCache = new WeakMap();
  const localVerdictCache = new Map();
  const localSignatureCache = new Map();

  let flushTimer = null;
  let mutationTimer = null;
  let liveRegionTimer = null;
  let activeBatchWorkers = 0;
  let lastScrollTime = 0;
  let activeOverlayEl = null;
  let activeBackdropEl = null;
  let activeTriggerEl = null;
  let liveRegionEl = null;
  let overlaySeq = 0;

  function announceStatus(text) {
    if (!IS_REAL_DOM || !text) return;
    if (!liveRegionEl || !liveRegionEl.isConnected) {
      liveRegionEl = document.createElement("div");
      liveRegionEl.className = "xstamp-sr-only";
      liveRegionEl.setAttribute("role", "status");
      liveRegionEl.setAttribute("aria-live", "polite");
      liveRegionEl.setAttribute("aria-atomic", "true");
      (document.body || document.documentElement)?.appendChild(liveRegionEl);
    }
    if (liveRegionTimer) clearTimeout(liveRegionTimer);
    liveRegionEl.textContent = "";
    liveRegionTimer = setTimeout(() => {
      liveRegionTimer = null;
      if (liveRegionEl) liveRegionEl.textContent = String(text);
    }, 16);
  }

  function tr(key, params) {
    return I18N.t(key, params, currentSettings.language || "auto");
  }

  function readNodeText(el) {
    if (!el) return "";
    if (!IS_REAL_DOM) return el.innerText || el.textContent || "";
    return el.textContent || "";
  }

  function isIPadOrIOSEnvironment() {
    const ua = globalThis.navigator?.userAgent || "";
    if (/iPad|iPhone|iPod/.test(ua)) return true;
    return (
      globalThis.navigator?.platform === "MacIntel" &&
      Number(globalThis.navigator?.maxTouchPoints || 0) > 1
    );
  }

  function parseOpaqueLuminance(bgString) {
    const m = String(bgString || "").match(
      /rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([0-9.]+))?\s*\)/i
    );
    if (!m) return null;
    const alpha = m[4] !== undefined ? Number(m[4]) : 1;
    if (!Number.isFinite(alpha) || alpha <= 0.05) return null;
    return 0.299 * Number(m[1]) + 0.587 * Number(m[2]) + 0.114 * Number(m[3]);
  }

  function syncXPageTheme() {
    if (!IS_REAL_DOM || !document?.documentElement) return;
    try {
      const bodyLum = document.body
        ? parseOpaqueLuminance(globalThis.getComputedStyle?.(document.body)?.backgroundColor)
        : null;
      const htmlLum = parseOpaqueLuminance(
        globalThis.getComputedStyle?.(document.documentElement)?.backgroundColor
      );
      const lum = bodyLum !== null ? bodyLum : htmlLum;
      if (lum !== null) {
        document.documentElement.dataset.xstampTheme = lum < 128 ? "dark" : "light";
      } else {
        const prefersDark = Boolean(
          globalThis.matchMedia?.("(prefers-color-scheme: dark)")?.matches
        );
        document.documentElement.dataset.xstampTheme = prefersDark ? "dark" : "light";
      }
    } catch (_) {}
  }

  function isTweetArticleElement(el) {
    if (!el) return false;
    if (el.getAttribute?.("data-testid") === "tweet") return true;
    return Boolean(el.querySelector?.('[data-post-avatar], a[href*="/status/"]'));
  }

  function queryTweetArticles(skipObserved = false) {
    if (typeof document.getElementsByTagName === "function") {
      const live = document.getElementsByTagName("article");
      const out = [];
      for (let i = 0; i < live.length; i++) {
        const el = live[i];
        if (skipObserved && el.dataset?.xstampObserved === "1") continue;
        if (isTweetArticleElement(el)) out.push(el);
      }
      return out;
    }
    const all = document.querySelectorAll(TWEET_ARTICLE_SELECTOR);
    if (!skipObserved) return all;
    const out = [];
    for (const el of all) {
      if (el.dataset?.xstampObserved !== "1") out.push(el);
    }
    return out;
  }

  function hashString(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(36);
  }

  function normalizeAuthorHandle(raw) {
    if (RULES?.normalizeHandle) return RULES.normalizeHandle(raw);
    const cleaned = String(raw || "").trim().replace(/^@+/, "");
    return cleaned ? `@${cleaned.toLowerCase()}` : "";
  }

  function extractHandle(rootEl) {
    if (!rootEl) return "";
    const links = rootEl.querySelectorAll('a[href^="/"]');
    for (const a of links) {
      const href = a.getAttribute("href") || "";
      const match = href.match(/^\/([A-Za-z0-9_]{1,30})$/);
      if (match && !RESERVED_X_PATHS.has(match[1].toLowerCase())) {
        return "@" + match[1];
      }
    }
    const match = readNodeText(rootEl).match(/@[A-Za-z0-9_]{1,30}/);
    return match ? match[0] : "";
  }

  function cleanDisplayNameText(rawText, handle) {
    let text = String(rawText || "").replace(/\s+/g, " ").trim();
    if (handle) {
      text = text.replace(
        new RegExp(handle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "ig"),
        " "
      );
    }
    text = text
      .replace(
        /\s*[·•]\s*(?:\d+\s*(?:s|m|h|d|秒|分钟|小时|天)|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+\d{1,2}(?:,\s*\d{4})?|\d{1,2}月\d{1,2}日(?:\s*\d{4}年)?|\d{4}年\d{1,2}月\d{1,2}日).*$/i,
        ""
      )
      .replace(/\s*[·•]\s*$/, "")
      .replace(/\s+/g, " ")
      .trim();
    return text;
  }

  function detectOfficialAuthorSignals(article, authorRoot, authorHandle) {
    const scope = authorRoot || article;
    let isVerifiedOrg = false;
    let hasAffiliateBadge = false;
    let affiliatedOrgHandle = "";
    const normAuthor = normalizeAuthorHandle(authorHandle);

    if (scope) {
      const verifiedNodes = scope.querySelectorAll('[data-testid="icon-verified"], svg[aria-label]');
      for (const node of verifiedNodes) {
        if (!authorRoot && node.closest?.(EMBEDDED_CARD_SELECTOR)) continue;
        const testId = node.getAttribute?.("data-testid") || "";
        const aria = (node.getAttribute?.("aria-label") || "").toLowerCase();
        const title = (node.getAttribute?.("title") || "").toLowerCase();
        const combinedLabel = `${aria} ${title}`;

        if (
          /verified organization|verified government|gold|business|official|认证组织|官方组织|金色|已認證組織|認証済み組織|인증된 조직|verifizierte organisation|organisation certifiée|organización verificada/.test(
            combinedLabel
          )
        ) {
          isVerifiedOrg = true;
          break;
        }
        if (testId === "icon-verified" && node.querySelector) {
          if (node.querySelector("linearGradient, stop")) {
            isVerifiedOrg = true;
            break;
          }
          const colorNodes = node.querySelectorAll("[fill], [stop-color]");
          for (const cn of colorNodes) {
            const fill = (cn.getAttribute?.("fill") || "").toLowerCase();
            const stop = (cn.getAttribute?.("stop-color") || "").toLowerCase();
            if (
              /#(?:e2b719|f4af28|f5c542|d4af37|ffe066|ffd700|eab308|ca8a04)/i.test(fill) ||
              /#(?:e2b719|f4af28|f5c542|d4af37|ffe066|ffd700|eab308|ca8a04)/i.test(stop)
            ) {
              isVerifiedOrg = true;
              break;
            }
          }
          if (isVerifiedOrg) break;
        }
      }

      if (!isVerifiedOrg) {
        const orgHintEl = scope.querySelector(
          '[aria-label*="Verified Organization"], [aria-label*="认证组织"], [aria-label*="已認證組織"], [aria-label*="認証済み組織"], a[href*="/verified-orgs"]'
        );
        if (orgHintEl && (authorRoot || !orgHintEl.closest?.(EMBEDDED_CARD_SELECTOR))) {
          isVerifiedOrg = true;
        }
      }

      // Only trust an org-affiliation badge inside an explicit author header when the
      // affiliated organization itself is in our curated official primary-source directory.
      if (authorRoot) {
        const orgLinks = authorRoot.querySelectorAll('a[href^="/"]');
        for (const a of orgLinks) {
          if (
            a.closest?.(
              '.xstamp-wrapper, [data-testid="Tweet-User-Avatar"], [data-post-avatar]'
            )
          ) {
            continue;
          }
          const href = a.getAttribute("href") || "";
          const m = href.match(/^\/([A-Za-z0-9_]{1,30})$/);
          if (!m || RESERVED_X_PATHS.has(m[1].toLowerCase())) continue;
          const candidateOrg = "@" + m[1];
          if (candidateOrg.toLowerCase() === normAuthor) continue;

          const hasOrgAvatarImg = Boolean(
            a.querySelector?.('img[src*="pbs.twimg.com/profile_images/"]')
          );
          if (!hasOrgAvatarImg) continue;
          if (RULES?.isOfficialSourceHandle?.(candidateOrg)) {
            hasAffiliateBadge = true;
            affiliatedOrgHandle = candidateOrg;
            break;
          }
        }
      }
    }

    const isKnownOfficial = Boolean(RULES?.isOfficialSourceHandle?.(authorHandle));
    const isKnownInsider = Boolean(RULES?.isAiLabInsiderHandle?.(authorHandle));

    // Only trust curated handles, Verified Organizations (gold badge), or genuine
    // curated-org employee affiliate badges — never arbitrary org badges or blue-check names.
    const isLabInsider = isKnownInsider || hasAffiliateBadge;
    const isOfficialCandidate = isKnownOfficial || isVerifiedOrg || isLabInsider;

    return {
      isVerifiedOrg,
      isOfficialCandidate,
      isLabInsider,
      hasAffiliateBadge,
      affiliatedOrgHandle,
    };
  }

  function extractAuthorInfo(article) {
    let legacyUserNameEl = null;
    for (const candidate of article.querySelectorAll('[data-testid="User-Name"]')) {
      if (candidate.closest?.(EMBEDDED_CARD_SELECTOR)) continue;
      legacyUserNameEl = candidate;
      break;
    }
    if (legacyUserNameEl) {
      const rawText = readNodeText(legacyUserNameEl).replace(/\s+/g, " ").trim();
      const handle = extractHandle(legacyUserNameEl);
      let displayName = "";
      const nameLinks = legacyUserNameEl.querySelectorAll('a[href^="/"]');
      for (const a of nameLinks) {
        const href = a.getAttribute("href") || "";
        if (!/^\/[A-Za-z0-9_]{1,30}$/.test(href)) continue;
        const txt = cleanDisplayNameText(readNodeText(a), handle);
        if (txt && !txt.startsWith("@")) {
          displayName = txt;
          break;
        }
      }
      if (!displayName) displayName = cleanDisplayNameText(rawText, handle);
      const author = [displayName, handle].filter(Boolean).join(" ") || "Unknown";
      const signals = detectOfficialAuthorSignals(article, legacyUserNameEl, handle);
      return {
        author,
        displayName: displayName || handle || "Unknown",
        authorHandle: handle,
        ...signals,
      };
    }

    let authorHandle = "";
    let displayName = "";
    const links = article.querySelectorAll('a[href^="/"]');
    for (const a of links) {
      if (
        a.closest?.(
          `${EMBEDDED_CARD_SELECTOR}, [data-testid="socialContext"], [data-testid="tweetText"]`
        )
      ) {
        continue;
      }
      const href = a.getAttribute("href") || "";
      const match = href.match(/^\/([A-Za-z0-9_]{1,30})$/);
      if (!match || RESERVED_X_PATHS.has(match[1].toLowerCase())) continue;
      if (!authorHandle) authorHandle = "@" + match[1];
      if (a.closest?.("[data-post-avatar]")) continue;
      const txt = cleanDisplayNameText(readNodeText(a), authorHandle);
      if (txt && !txt.startsWith("@") && !displayName) displayName = txt;
      if (authorHandle && displayName) break;
    }

    const cleanName = cleanDisplayNameText(displayName, authorHandle);
    const author = [cleanName, authorHandle].filter(Boolean).join(" ") || "Unknown";
    const signals = detectOfficialAuthorSignals(article, null, authorHandle);
    return {
      author,
      displayName: cleanName || authorHandle || "Unknown",
      authorHandle,
      ...signals,
    };
  }

  function detectAdTweet(article) {
    // Intentionally avoid [data-testid="placementTracking"], which also wraps all native videos on X
    for (const promoEl of article.querySelectorAll('[data-testid="promotedIndicator"]')) {
      if (!promoEl.closest?.(EMBEDDED_CARD_SELECTOR)) return true;
    }
    const leaves = article.querySelectorAll("span, div");
    for (const el of leaves) {
      if (el.children.length > 0) continue;
      const txt = (el.textContent || "").trim();
      if (!txt || txt.length > 64) continue;
      const isAdLabel =
        AD_EXACT_LABELS.has(txt) ||
        /^(?:Promoted by\b|由\s*.+\s*(?:推广|推廣)$)/i.test(txt);
      if (!isAdLabel) continue;
      if (
        el.closest?.(
          `${EMBEDDED_CARD_SELECTOR}, [data-testid="tweetText"], [data-testid="User-Name"]`
        )
      ) {
        continue;
      }
      return true;
    }
    return false;
  }

  function findDirectStatusLink(article, expectedId = "") {
    if (!article) return { handle: "", statusId: "", anchorEl: null, href: "" };
    const wantId = expectedId && /^\d+$/.test(String(expectedId)) ? String(expectedId) : "";
    const statusRegex = /\/([A-Za-z0-9_]{1,30})\/status\/(\d+)/;

    for (const timeEl of article.querySelectorAll("time")) {
      if (timeEl.closest?.(EMBEDDED_CARD_SELECTOR)) continue;
      const timeLinkEl = timeEl.closest?.('a[href*="/status/"]');
      if (timeLinkEl) {
        const href = timeLinkEl.getAttribute("href") || "";
        const m = href.match(statusRegex);
        if (m && (!wantId || m[2] === wantId)) {
          return { handle: m[1], statusId: m[2], anchorEl: timeLinkEl, href };
        }
      }
    }

    let firstMatch = null;
    for (const a of article.querySelectorAll('a[href*="/status/"]')) {
      if (a.closest?.(EMBEDDED_CARD_SELECTOR)) continue;
      const href = a.getAttribute("href") || "";
      const m = href.match(statusRegex);
      if (!m) continue;
      if (wantId) {
        if (m[2] !== wantId) continue;
        if (m[1].toLowerCase() !== "i") {
          return { handle: m[1], statusId: m[2], anchorEl: a, href };
        }
        if (!firstMatch) firstMatch = { handle: m[1], statusId: m[2], anchorEl: a, href };
      } else {
        if (m[1].toLowerCase() !== "i") {
          return { handle: m[1], statusId: m[2], anchorEl: a, href };
        }
        if (!firstMatch) firstMatch = { handle: m[1], statusId: m[2], anchorEl: a, href };
      }
    }
    if (firstMatch) return firstMatch;

    if (!wantId) {
      const replyAnchor = article.querySelector(
        '[data-engagement-action="reply"] a[href*="in_reply_to="]'
      );
      if (replyAnchor && !replyAnchor.closest?.(EMBEDDED_CARD_SELECTOR)) {
        const href = replyAnchor.getAttribute("href") || "";
        const m = href.match(/in_reply_to=(\d+)/);
        if (m) return { handle: "", statusId: m[1], anchorEl: replyAnchor, href };
      }
    }
    return { handle: "", statusId: "", anchorEl: null, href: "" };
  }

  function extractDirectStatusId(article) {
    return findDirectStatusLink(article).statusId;
  }

  function extractStatusId(article) {
    const directId = extractDirectStatusId(article);
    if (directId) return directId;

    const pathname = globalThis.location?.pathname || "";
    const pathMatch = pathname.match(/^\/([A-Za-z0-9_]{1,30})\/status\/(\d+)/i);
    if (pathMatch) {
      const pathHandle = pathMatch[1].toLowerCase();
      const focalId = pathMatch[2];
      const info = extractAuthorInfo(article);
      const artHandle = (info.authorHandle || "").replace(/^@+/, "").toLowerCase();
      if (pathHandle !== "i" && artHandle && artHandle !== pathHandle) {
        return "";
      }
      const allTweets = Array.from(queryTweetArticles());
      const anotherHasFocal = allTweets.some(
        (other) => other !== article && extractDirectStatusId(other) === focalId
      );
      if (anotherHasFocal) return "";
      const isFirstArticle = allTweets[0] === article;
      if ((pathHandle !== "i" && artHandle && artHandle === pathHandle) || isFirstArticle) {
        return focalId;
      }
    }
    return "";
  }

  function isArticleRecycledForDifferentPost(article, expectedPostId, expectedHandle = "") {
    if (!article || !expectedPostId) return false;
    const expectedStr = String(expectedPostId);
    const currentId = extractDirectStatusId(article);
    if (currentId) {
      return currentId !== expectedStr;
    }
    // Recycled into a promoted card ad without a /status/ permalink
    if (/^\d+$/.test(expectedStr) && detectAdTweet(article)) {
      return true;
    }
    const normExpectedHandle = normalizeAuthorHandle(expectedHandle);
    if (normExpectedHandle) {
      const curHandle = normalizeAuthorHandle(extractAuthorInfo(article).authorHandle);
      if (curHandle && curHandle !== normExpectedHandle) return true;
    }
    return false;
  }

  function buildCanonicalPostUrl(handle, statusId) {
    const rawHandle = String(handle || "").replace(/^@+/, "").trim();
    const cleanHandle = /^[A-Za-z0-9_]{1,30}$/.test(rawHandle) ? rawHandle : "i";
    const cleanId = String(statusId || "").replace(/[^\d]/g, "");
    return `https://x.com/${cleanHandle}/status/${cleanId}`;
  }

  function extractPostUrl(article, id, authorHandle) {
    const hasNumericId = Boolean(id && /^\d+$/.test(String(id)));
    const direct = findDirectStatusLink(article, hasNumericId ? String(id) : "");
    if (direct.statusId) {
      const handle = direct.handle && direct.handle.toLowerCase() !== "i" ? direct.handle : authorHandle || direct.handle;
      return buildCanonicalPostUrl(handle, direct.statusId);
    }
    if (hasNumericId) return buildCanonicalPostUrl(authorHandle, String(id));
    return globalThis.location?.href || "";
  }

  function isInsideQuoteContainer(node, article, mainStatusId) {
    if (!node || !node.closest) return false;
    const linkCard = node.closest('div[role="link"][tabindex="0"]');
    if (!linkCard || linkCard === article) return false;
    if (linkCard.closest?.('[data-testid="card.wrapper"]')) return false;
    if (linkCard.querySelector('[data-testid="User-Name"], [data-post-avatar]')) return true;
    const nestedStatus = linkCard.querySelector('a[href*="/status/"]');
    if (nestedStatus) {
      const m = (nestedStatus.getAttribute("href") || "").match(/\/status\/(\d+)/);
      if (m && (!mainStatusId || m[1] !== String(mainStatusId))) return true;
    }
    return false;
  }

  function extractQuotedSourceInfo(article, mainStatusId) {
    let quotedAuthorHandle = "";
    let quotedPostUrl = "";
    let hasQuoteCardDom = false;
    const statusRegex =
      /(?:https?:\/\/(?:mobile\.|www\.)?(?:x|twitter)\.com)?\/([A-Za-z0-9_]{1,30})\/status\/(\d+)/i;

    const inspectAnchorForStatus = (a) => {
      if (!a || a.closest?.(".xstamp-wrapper")) return null;
      const candidates = [
        a.getAttribute?.("href") || "",
        a.getAttribute?.("title") || "",
        a.getAttribute?.("aria-label") || "",
        a.textContent || "",
      ];
      for (const raw of candidates) {
        const m = String(raw).match(statusRegex);
        if (m && (!mainStatusId || m[2] !== String(mainStatusId))) {
          return { handle: m[1], statusId: m[2] };
        }
      }
      return null;
    };

    const linkCards = article.querySelectorAll('div[role="link"][tabindex="0"]');
    for (const card of linkCards) {
      if (card === article || card.closest?.('[data-testid="card.wrapper"]')) continue;
      const hasNestedUser = Boolean(
        card.querySelector('[data-testid="User-Name"], [data-post-avatar]')
      );
      const nestedAnchors = card.querySelectorAll("a[href]");
      let foundNestedStatus = false;
      for (const a of nestedAnchors) {
        const hit = inspectAnchorForStatus(a);
        if (hit) {
          foundNestedStatus = true;
          if (!quotedPostUrl) quotedPostUrl = buildCanonicalPostUrl(hit.handle, hit.statusId);
          if (hit.handle.toLowerCase() !== "i" && !quotedAuthorHandle) {
            quotedAuthorHandle = "@" + hit.handle;
          }
        }
      }
      if (!hasNestedUser && !foundNestedStatus) continue;

      hasQuoteCardDom = true;
      card.classList?.add?.("xstamp-quote-source");
      if (!quotedAuthorHandle) {
        const qUserName = card.querySelector('[data-testid="User-Name"]');
        const extracted = extractHandle(qUserName || card);
        if (extracted) quotedAuthorHandle = extracted;
      }
      break;
    }

    if (!quotedPostUrl) {
      for (const a of article.querySelectorAll("a[href]")) {
        const hit = inspectAnchorForStatus(a);
        if (hit) {
          quotedPostUrl = buildCanonicalPostUrl(hit.handle, hit.statusId);
          if (hit.handle.toLowerCase() !== "i" && !quotedAuthorHandle) {
            quotedAuthorHandle = "@" + hit.handle;
          }
          break;
        }
      }
    }

    if (!quotedPostUrl && hasQuoteCardDom && quotedAuthorHandle) {
      quotedPostUrl = `https://x.com/${quotedAuthorHandle.replace(/^@/, "")}`;
    }

    const quotedIsOfficial = Boolean(
      quotedAuthorHandle && RULES?.isOfficialSourceHandle?.(quotedAuthorHandle)
    );
    return { quotedAuthorHandle, quotedPostUrl, quotedIsOfficial, hasQuoteCardDom };
  }

  function extractStructuredTextAndCards(article, mainStatusId, displayName, authorHandle) {
    const cleanText = (el) => readNodeText(el).replace(/\s+/g, " ").trim();
    const tweetTextNodes = Array.from(article.querySelectorAll('[data-testid="tweetText"]')).filter(
      (el) => !el.closest?.('.xstamp-wrapper, [data-testid="card.wrapper"]')
    );

    let mainText = "";
    const quotedParts = [];

    if (tweetTextNodes.length > 0) {
      const outerTexts = [];
      for (const el of tweetTextNodes) {
        const txt = cleanText(el);
        if (!txt) continue;
        if (isInsideQuoteContainer(el, article, mainStatusId)) {
          const qContainer = el.closest('div[role="link"][tabindex="0"]');
          const qAuthorEl = qContainer?.querySelector('[data-testid="User-Name"]');
          const qAuthor = qAuthorEl ? cleanText(qAuthorEl) : "";
          quotedParts.push(qAuthor ? `${qAuthor}: ${txt}` : txt);
        } else {
          outerTexts.push(txt);
        }
      }
      if (outerTexts.length > 0) {
        mainText = outerTexts[0];
        if (outerTexts.length > 1) quotedParts.push(...outerTexts.slice(1));
      }
    } else {
      const dirNodes = Array.from(article.querySelectorAll('div[dir="auto"]'));
      const outerCandidates = [];
      const quoteCandidates = [];
      const normDisplay = (displayName || "").toLowerCase();
      const normHandle = (authorHandle || "").toLowerCase();

      for (const el of dirNodes) {
        if (
          el.closest?.(
            '.xstamp-wrapper, [data-testid="User-Name"], [data-testid="socialContext"], [data-post-avatar], [data-testid="card.wrapper"], header, nav, [role="group"], button, [role="button"], a[href]'
          )
        ) {
          continue;
        }
        if (el.querySelector?.('div[dir="auto"]')) continue;
        const txt = cleanText(el);
        if (!txt) continue;
        const lower = txt.toLowerCase();
        if (
          lower === normHandle ||
          (normDisplay && lower === normDisplay) ||
          lower === "ad" ||
          lower === "promoted" ||
          txt === "广告" ||
          txt === "推广" ||
          lower === "show more" ||
          txt === "显示更多" ||
          /reposted$|转帖了$|已转帖$/i.test(txt)
        ) {
          continue;
        }
        if (isInsideQuoteContainer(el, article, mainStatusId)) {
          quoteCandidates.push(txt);
        } else {
          outerCandidates.push(txt);
        }
      }
      if (outerCandidates.length > 0) {
        mainText = outerCandidates[0];
        if (outerCandidates.length > 1) quotedParts.push(...outerCandidates.slice(1));
      }
      if (quoteCandidates.length > 0) quotedParts.push(...quoteCandidates);
    }

    const cardEl = article.querySelector('[data-testid="card.wrapper"]');
    const cardText = cardEl ? cleanText(cardEl) : "";
    return { mainText, quotedText: quotedParts.filter(Boolean).join(" / "), cardText };
  }

  function detectTruncatedLongPost(article) {
    const longFormSelectors =
      '[data-testid="tweet-text-show-more-link"], [data-testid="longformRichTextComponent"], [data-testid="twitterArticleReadView"], [data-testid="twitter-article-title"]';
    for (const el of article.querySelectorAll(longFormSelectors)) {
      if (el.closest?.(EMBEDDED_CARD_SELECTOR)) continue;
      return true;
    }
    for (const el of article.querySelectorAll('a, button, [role="button"], span')) {
      const txt = (el.textContent || "").trim();
      if (!SHOW_MORE_LABELS.has(txt)) continue;
      if (el.closest?.(EMBEDDED_CARD_SELECTOR)) continue;
      return true;
    }
    return false;
  }

  function parseCompactCount(raw) {
    if (!raw) return 0;
    const cleaned = String(raw).replace(/,/g, "").trim();
    const match = cleaned.match(/(\d+(?:\.\d+)?)\s*([KkMmBbWw万亿]?)/);
    if (!match) return 0;
    const base = parseFloat(match[1]);
    if (!Number.isFinite(base)) return 0;
    const unit = match[2];
    if (unit === "K" || unit === "k") return Math.round(base * 1000);
    if (unit === "M" || unit === "m") return Math.round(base * 1000000);
    if (unit === "B" || unit === "b") return Math.round(base * 1000000000);
    if (unit === "W" || unit === "w" || unit === "万") return Math.round(base * 10000);
    if (unit === "亿") return Math.round(base * 100000000);
    return Math.round(base);
  }

  function extractEngagementSignals(article) {
    const pickMetric = (tid) => {
      const node = article.querySelector(
        `[data-testid="${tid}"], [data-engagement-action="${tid}"]`
      );
      if (!node) return { raw: "", count: 0 };
      const text = readNodeText(node).replace(/\s+/g, " ").trim();
      if (text) return { raw: text, count: parseCompactCount(text) };
      const aria = (node.getAttribute?.("aria-label") || "").trim();
      const m = aria.match(/^(\d[\d.,]*\s*[KkMmWw万亿]?)/);
      return m ? { raw: m[1].trim(), count: parseCompactCount(m[1]) } : { raw: "", count: 0 };
    };

    const reply = pickMetric("reply");
    const retweet = pickMetric("retweet");
    const like = pickMetric("like");
    const bookmark = pickMetric("bookmark");

    const metricsParts = [
      reply.raw && `replies:${reply.raw}`,
      retweet.raw && `reposts:${retweet.raw}`,
      like.raw && `likes:${like.raw}`,
      bookmark.raw && `bookmarks:${bookmark.raw}`,
    ].filter(Boolean);

    const bookmarkRatio = like.count > 0 ? bookmark.count / like.count : 0;
    const replyRatio = like.count > 0 ? reply.count / like.count : 0;
    if (like.count >= 10 && bookmark.count > 0) {
      metricsParts.push(`bookmark_pct:${Math.round(bookmarkRatio * 100)}%`);
    }
    if (like.count >= 10 && reply.count > 0) {
      metricsParts.push(`reply_like_ratio:${replyRatio.toFixed(2)}`);
    }

    const highBookmarkSignal = (like.count >= 15 && bookmarkRatio >= 0.2) || bookmark.count >= 50;
    const highReplyBaitSignal = like.count >= 25 && reply.count > like.count * 0.85;
    const signalTags = [];
    if (highBookmarkSignal) signalTags.push("high_bookmark_save_ratio (strong reference value)");
    if (highReplyBaitSignal) signalTags.push("high_reply_to_like_ratio (possible comment-bait)");

    return {
      metrics: metricsParts.join(" "),
      highBookmarkSignal,
      highReplyBaitSignal,
      signalTags,
    };
  }

  function extractTweetImageUrls(article, mainStatusId) {
    const outerRawUrls = [];
    const quotedRawUrls = [];
    for (const img of article.querySelectorAll('img[src*="pbs.twimg.com/"]')) {
      if (img.closest?.('.xstamp-wrapper, [data-post-avatar], [data-testid="Tweet-User-Avatar"]')) {
        continue;
      }
      const src = img.getAttribute("src") || img.src || "";
      if (!src) continue;
      if (isInsideQuoteContainer(img, article, mainStatusId)) quotedRawUrls.push(src);
      else outerRawUrls.push(src);
    }
    for (const v of article.querySelectorAll('video[poster*="pbs.twimg.com/"]')) {
      const poster = v.getAttribute("poster") || "";
      if (!poster) continue;
      if (isInsideQuoteContainer(v, article, mainStatusId)) quotedRawUrls.push(poster);
      else outerRawUrls.push(poster);
    }

    const normalizeList = (list) =>
      RULES?.normalizePostImages ? RULES.normalizePostImages(list).map((x) => x.uri) : list.slice(0, 2);

    const outerImages = normalizeList(outerRawUrls);
    if (outerImages.length > 0) return { imageUrls: outerImages, visualSource: "outer_post" };
    const quotedImages = normalizeList(quotedRawUrls);
    if (quotedImages.length > 0) return { imageUrls: quotedImages, visualSource: "quoted_post" };
    return { imageUrls: [], visualSource: "" };
  }

  function extractTweetVideoUrls(article, mainStatusId) {
    const outerRawVideos = [];
    const quotedRawVideos = [];
    for (const el of article.querySelectorAll("video, source")) {
      if (el.tagName?.toLowerCase() === "source" && !el.closest?.("video")) continue;
      const src = el.getAttribute?.("src") || el.src || "";
      if (!src || !src.includes("video.twimg.com/")) continue;
      if (isInsideQuoteContainer(el, article, mainStatusId)) quotedRawVideos.push(src);
      else outerRawVideos.push(src);
    }
    const normalizeList = (list) =>
      RULES?.normalizePostVideos ? RULES.normalizePostVideos(list).map((x) => x.uri) : list.slice(0, 1);

    const outerVideos = normalizeList(outerRawVideos);
    if (outerVideos.length > 0) return { videoUrls: outerVideos, videoVisualSource: "outer_post" };
    const quotedVideos = normalizeList(quotedRawVideos);
    if (quotedVideos.length > 0) return { videoUrls: quotedVideos, videoVisualSource: "quoted_post" };
    return { videoUrls: [], videoVisualSource: "" };
  }

  function detectPostContext(article, id, authorHandle) {
    const pathname = globalThis.location?.pathname || "";
    const focalMatch = pathname.match(/\/status\/(\d+)/);
    if (!focalMatch) return "timeline_post";
    const focalId = focalMatch[1];
    if (String(id) === focalId) return "focal_post";

    const allTweets = Array.from(queryTweetArticles());
    const focalIndex = allTweets.findIndex((a) => extractStatusId(a) === focalId);
    const myIndex = allTweets.indexOf(article);

    let focalHandle = "";
    if (focalIndex !== -1) {
      focalHandle = extractAuthorInfo(allTweets[focalIndex]).authorHandle || "";
    }
    if (!focalHandle) {
      const userMatch = pathname.match(/^\/([A-Za-z0-9_]{1,30})\/status\/\d+/);
      if (userMatch && userMatch[1].toLowerCase() !== "i") focalHandle = "@" + userMatch[1];
    }

    if (focalIndex !== -1 && myIndex !== -1 && myIndex < focalIndex) return "thread_parent";
    if (authorHandle && focalHandle && authorHandle.toLowerCase() === focalHandle.toLowerCase()) {
      return "author_thread";
    }
    return "comment_reply";
  }

  function collectAuthorThreadReplies(focalArticle, authorHandle) {
    if (!globalThis.location?.pathname?.includes("/status/") || !authorHandle) return "";
    const allTweets = Array.from(queryTweetArticles());
    const focalIdx = allTweets.indexOf(focalArticle);
    if (focalIdx === -1) return "";
    const samples = [];
    for (let i = focalIdx + 1; i < allTweets.length && samples.length < 6; i++) {
      const candidate = allTweets[i];
      const { authorHandle: handle, displayName } = extractAuthorInfo(candidate);
      if (handle && handle.toLowerCase() === authorHandle.toLowerCase()) {
        const extracted = extractStructuredTextAndCards(
          candidate,
          extractStatusId(candidate),
          displayName,
          handle
        );
        if (extracted.mainText) samples.push(extracted.mainText.slice(0, 160));
      }
    }
    return samples.join(" | ");
  }

  function detectAdultContentSignals(article, mainText, quotedText, cardText, authorRaw) {
    let hasSensitiveWarning = false;
    if (article?.querySelector?.('[data-testid="sensitiveMediaWarning"]')) {
      hasSensitiveWarning = true;
    } else if (article?.querySelectorAll) {
      const warningRegex =
        /Content warning:\s*(?:Adult content|Nudity|Sexual|Sensitive|Graphic)|(?:内容警告|內容警告)[：:]\s*(?:成人内容|成人內容|裸露|色情|敏感)|(?:This media may contain sensitive material|此媒体可能包含敏感内容|此媒體可能包含敏感內容)/i;
      for (const el of article.querySelectorAll("span, div")) {
        if (el.children && el.children.length > 0) continue;
        const txt = (el.textContent || "").trim();
        if (!txt || txt.length < 10 || txt.length > 160 || !warningRegex.test(txt)) continue;
        if (el.closest?.('.xstamp-wrapper, [data-testid="tweetText"], [data-testid="User-Name"]')) {
          continue;
        }
        hasSensitiveWarning = true;
        break;
      }
    }
    const adultText = [authorRaw, mainText, quotedText, cardText].filter(Boolean).join(" ");
    const adultKeywordRegex =
      /🔞|\b(?:NSFW|R-?18|onlyfans\.com|fansly\.com|fantia\.jp|dlsite\.com)\b|(?:^|[^A-Za-z0-9_])18\+(?![A-Za-z0-9_])|(?:#(?:nsfw|r18|裏垢|裏垢女子))|(?:福利姬|私房福利|擦边|裏垢)/i;
    return {
      hasSensitiveWarning,
      hasAdultSignal: hasSensitiveWarning || adultKeywordRegex.test(adultText),
    };
  }

  function unmaskAdultContentInArticle(article) {
    if (!article) return;
    article.classList.remove("xstamp-dimmed");
    if (currentSettings.neverDimAdult !== false) {
      article.classList.add("xstamp-adult");
    } else {
      article.classList.remove("xstamp-adult");
    }
    if (!currentSettings.autoUnmaskAdult) return;

    const revealBtnRegex = /^(?:Show|View|显示|查看|顯示|檢視|表示|보기|Show media|显示媒体|顯示媒體|メディアを表示|미디어 보기)$/i;
    for (const container of article.querySelectorAll('[data-testid="sensitiveMediaWarning"]')) {
      for (const btn of container.querySelectorAll('button, [role="button"]')) {
        const txt = (btn.textContent || "").trim();
        const aria = (btn.getAttribute?.("aria-label") || "").trim();
        if ((revealBtnRegex.test(txt) || revealBtnRegex.test(aria)) && btn.dataset?.xstampUnmasked !== "1") {
          if (btn.dataset) btn.dataset.xstampUnmasked = "1";
          try { btn.click?.(); } catch (_) {}
        }
      }
    }
  }

  function extractPostData(article) {
    const authorInfo = extractAuthorInfo(article);
    const isAd = detectAdTweet(article);
    let id = extractStatusId(article);
    const { mainText, quotedText, cardText } = extractStructuredTextAndCards(
      article,
      id,
      authorInfo.displayName,
      authorInfo.authorHandle
    );
    const quoted = extractQuotedSourceInfo(article, id);

    if (!id) {
      const seed = `${authorInfo.authorHandle || authorInfo.author}::${mainText.slice(0, 100)}::${quotedText.slice(0, 60)}::${cardText.slice(0, 60)}`;
      if (!seed.replace(/:/g, "").trim()) return null;
      id = `${isAd ? "ad" : "post"}_${hashString(seed)}`;
    }

    const { imageUrls, visualSource: imgVisualSource } = extractTweetImageUrls(article, id);
    const { videoUrls, videoVisualSource } = extractTweetVideoUrls(article, id);
    const visualSource = imgVisualSource || videoVisualSource || "";
    const hasPhoto = Boolean(
      imageUrls.length > 0 ||
        article.querySelector('[data-testid="tweetPhoto"], a[href*="/photo/"], img[src*="pbs.twimg.com/media/"]')
    );
    const hasVideo = Boolean(
      videoUrls.length > 0 || article.querySelector('[data-testid="videoPlayer"], video, a[href*="/video/"]')
    );
    const { hasSensitiveWarning, hasAdultSignal } = detectAdultContentSignals(
      article,
      mainText,
      quotedText,
      cardText,
      authorInfo.author
    );

    if (!isAd && !hasSensitiveWarning && !mainText && !quotedText && !cardText && !hasPhoto && !hasVideo) {
      return null;
    }

    const postContext = detectPostContext(article, id, authorInfo.authorHandle);
    const repliesSample =
      postContext === "focal_post" ? collectAuthorThreadReplies(article, authorInfo.authorHandle) : "";
    const isTruncatedLongPost = detectTruncatedLongPost(article);
    const engagement = extractEngagementSignals(article);
    const signalTags = [...engagement.signalTags];
    if (hasAdultSignal) signalTags.push("adult_nsfw_signal_present");

    return {
      id,
      url: extractPostUrl(article, id, authorInfo.authorHandle),
      postContext,
      ...authorInfo,
      text: mainText,
      quotedText,
      ...quoted,
      cardText,
      repliesSample,
      metrics: engagement.metrics,
      highBookmarkSignal: engagement.highBookmarkSignal,
      highReplyBaitSignal: engagement.highReplyBaitSignal,
      signalTags,
      hasSensitiveWarning,
      hasAdultSignal,
      isTruncatedLongPost,
      isAd,
      hasMedia: hasPhoto || hasVideo,
      mediaType: hasVideo ? "video" : hasPhoto ? "image" : "",
      visualSource,
      imageUrls,
      videoUrls,
    };
  }

  function removePendingBadge(article) {
    article.querySelector(":scope > .xstamp-pending")?.remove();
  }

  function computeSafeRightOffset(article) {
    const ar = article.getBoundingClientRect();
    if (!ar.width) return 78;
    const isCompact = ar.width <= 520;
    let maxRightOccupied = isCompact ? 46 : 64;
    for (const btn of article.querySelectorAll('button, [role="button"]')) {
      if (btn.closest?.('.xstamp-wrapper, [role="group"]')) continue;
      const r = btn.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) continue;
      const topOffset = r.top - ar.top;
      const fromRight = ar.right - r.left;
      if (topOffset >= 0 && topOffset < 46 && fromRight > 0 && fromRight < 220) {
        if (fromRight > maxRightOccupied) maxRightOccupied = fromRight;
      }
    }
    const rawOffset = Math.round(maxRightOccupied + (isCompact ? 6 : 12));
    if (isCompact && ar.width >= 260) {
      return Math.min(rawOffset, Math.max(52, Math.round(ar.width * 0.34)));
    }
    return rawOffset;
  }

  function setPendingBadge(article, precomputedRightPx = null) {
    if (
      article.querySelector(":scope > .xstamp-pending") ||
      article.querySelector(":scope > .xstamp-wrapper")
    ) {
      return;
    }
    const rightPx =
      typeof precomputedRightPx === "number" ? precomputedRightPx : computeSafeRightOffset(article);
    article.classList.add("xstamp-host");
    const el = document.createElement("div");
    el.className = "xstamp-pending";
    el.style.right = `${rightPx}px`;
    const dot = document.createElement("span");
    dot.className = "xstamp-pending-dot";
    const label = document.createElement("span");
    label.textContent = tr("pendingLabel");
    el.appendChild(dot);
    el.appendChild(label);
    article.appendChild(el);
  }

  async function sendRuntimeMessage(payload, timeoutMs = EVAL_MSG_TIMEOUT_MS) {
    const runtime = (EXT || globalThis.browser || globalThis.chrome)?.runtime;
    const sendFn = runtime?.sendMessage;
    if (typeof sendFn !== "function") throw new Error("runtime.sendMessage unavailable");
    let timer = null;
    try {
      return await Promise.race([
        new Promise((resolve, reject) => {
          try {
            Promise.resolve(sendFn.call(runtime, payload)).then(resolve, reject);
          } catch (err) {
            reject(err);
          }
        }),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error("runtime.sendMessage timeout")), timeoutMs);
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  function closeActiveOverlay(restoreFocus = false) {
    const prevTrigger = activeTriggerEl;
    activeTriggerEl = null;
    if (prevTrigger?.setAttribute) {
      prevTrigger.setAttribute("aria-expanded", "false");
    }
    if (activeOverlayEl) {
      activeOverlayEl.remove();
      activeOverlayEl = null;
    }
    if (activeBackdropEl) {
      activeBackdropEl.remove();
      activeBackdropEl = null;
    }
    if (restoreFocus && prevTrigger?.isConnected && typeof prevTrigger.focus === "function") {
      try {
        prevTrigger.focus({ preventScroll: true });
      } catch (_) {}
    }
  }

  function resolveAiTargetUrl(canonicalUrl) {
    const safeCanonical = String(canonicalUrl || "").trim();
    const preset = currentSettings.aiDestinationPreset || "chatgpt";
    const template =
      preset === "custom"
        ? String(currentSettings.customActionUrl || "").trim()
        : AI_PRESET_TEMPLATES[preset] || AI_PRESET_TEMPLATES.chatgpt;
    if (!template) {
      if (!safeCanonical) return null;
      return RULES?.isSafeXPostUrl
        ? RULES.isSafeXPostUrl(safeCanonical)
          ? safeCanonical
          : null
        : RULES?.validateActionUrl
          ? RULES.validateActionUrl(safeCanonical)
          : safeCanonical;
    }
    const validTemplate = RULES?.validateActionUrl ? RULES.validateActionUrl(template) : template;
    if (!validTemplate) return null;
    const encoded = encodeURIComponent(safeCanonical);
    const resolved = validTemplate.includes("{{url}}")
      ? validTemplate.replace(/\{\{url\}\}/g, () => encoded)
      : validTemplate;
    return RULES?.validateActionUrl ? RULES.validateActionUrl(resolved) : resolved;
  }

  function showLaunchFeedback(triggerEl, labelKey) {
    const msg = tr(labelKey);
    announceStatus(msg);
    if (!triggerEl?.classList?.contains("xstamp-badge")) return;
    if (triggerEl.__xstampFeedbackTimer) clearTimeout(triggerEl.__xstampFeedbackTimer);
    const subEl = triggerEl.querySelector(".xstamp-sub");
    if (subEl && triggerEl.dataset.origSub === undefined) {
      triggerEl.dataset.origSub = subEl.textContent || "";
    }
    triggerEl.classList.add("xstamp-badge--launched");
    if (subEl) subEl.textContent = msg;
    triggerEl.__xstampFeedbackTimer = setTimeout(() => {
      triggerEl.classList.remove("xstamp-badge--launched");
      if (subEl && triggerEl.dataset.origSub !== undefined) {
        subEl.textContent = triggerEl.dataset.origSub;
      }
      triggerEl.__xstampFeedbackTimer = null;
    }, 1400);
  }

  function copyPostUrl(canonicalUrl, triggerEl) {
    try {
      globalThis.navigator?.clipboard?.writeText?.(canonicalUrl)?.catch?.(() => {});
    } catch (_) {}
    showLaunchFeedback(triggerEl, "feedbackCopied");
  }

  function openPostInConfiguredAi(canonicalUrl, triggerEl) {
    const targetUrl = resolveAiTargetUrl(canonicalUrl);
    if (!targetUrl) {
      showLaunchFeedback(triggerEl, "feedbackBlockedUrl");
      return;
    }
    try {
      globalThis.navigator?.clipboard?.writeText?.(`${canonicalUrl}\n\n`)?.catch?.(() => {});
    } catch (_) {}
    const isCustomScheme = !/^https?:\/\//i.test(targetUrl);
    const a = document.createElement("a");
    a.href = targetUrl;
    if (!isCustomScheme) {
      a.target = "_blank";
      a.rel = "noopener noreferrer";
    }
    a.style.display = "none";
    (document.body || document.documentElement).appendChild(a);
    a.click();
    a.remove();
    showLaunchFeedback(triggerEl, "feedbackOpened");
  }

  function openQuotedSource(article, post) {
    const beforeHref = globalThis.location?.href || "";
    let navigated = false;
    let quoteCard = article?.querySelector?.(".xstamp-quote-source") || null;
    if (!quoteCard && article?.querySelectorAll) {
      for (const candidate of article.querySelectorAll('div[role="link"][tabindex="0"]')) {
        if (candidate !== article && !candidate.closest?.('[data-testid="card.wrapper"]')) {
          quoteCard = candidate;
          break;
        }
      }
    }
    if (quoteCard && quoteCard !== article && !quoteCard.closest?.('[data-testid="card.wrapper"]')) {
      const clickTarget =
        quoteCard.querySelector?.('[data-testid="tweetText"]') ||
        quoteCard.querySelector?.("time") ||
        quoteCard;
      try { clickTarget.click?.(); } catch (_) {}
      if ((globalThis.location?.href || "") !== beforeHref) navigated = true;
    }
    const safeQuotedUrl =
      post?.quotedPostUrl && (!RULES?.isSafeXPostUrl || RULES.isSafeXPostUrl(post.quotedPostUrl))
        ? post.quotedPostUrl
        : null;
    if (!navigated && safeQuotedUrl) {
      setTimeout(() => {
        if ((globalThis.location?.href || "") === beforeHref) {
          globalThis.location?.assign?.(safeQuotedUrl);
        }
      }, 90);
    }
  }

  function positionFloatingCard(card, triggerEl, fallbackWidth, fallbackHeight) {
    const vw = globalThis.innerWidth || 1024;
    const vh = globalThis.innerHeight || 768;
    const measured = card.getBoundingClientRect?.();
    const width = measured && measured.width > 0 ? measured.width : fallbackWidth;
    const height = measured && measured.height > 0 ? measured.height : fallbackHeight;
    const rect = triggerEl.getBoundingClientRect();
    const left = Math.max(10, Math.min(vw - width - 10, (rect.right || 220) - width));
    const top =
      (rect.bottom || 100) + height + 12 <= vh
        ? (rect.bottom || 100) + 6
        : Math.max(10, (rect.top || 100) - height - 6);
    card.style.left = `${Math.round(left)}px`;
    card.style.top = `${Math.round(top)}px`;
  }

  function bindDialogFocusTrap(container) {
    container.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        closeActiveOverlay(true);
        return;
      }
      if (e.key !== "Tab") return;
      const focusables = Array.from(
        container.querySelectorAll('button:not([disabled]), [tabindex]:not([tabindex="-1"])')
      );
      if (focusables.length === 0) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    });
  }

  function openScoreInspector(triggerEl, article, post, verdict) {
    closeActiveOverlay(false);
    const vw = globalThis.innerWidth || 1024;
    const useMobileSheet = isIPadOrIOSEnvironment() && vw <= 520;
    const titleId = `xstamp-inspector-title-${++overlaySeq}`;

    const card = document.createElement("div");
    card.className = useMobileSheet
      ? "xstamp-inspector xstamp-inspector--sheet"
      : "xstamp-inspector";
    card.setAttribute("role", "dialog");
    card.setAttribute("aria-labelledby", titleId);
    if (useMobileSheet) card.setAttribute("aria-modal", "true");
    card.setAttribute("tabindex", "-1");

    const top = document.createElement("div");
    top.className = "xstamp-inspector-top";
    const title = document.createElement("div");
    title.id = titleId;
    title.className = "xstamp-inspector-title";
    const disp = RULES.getCategoryDisplay(verdict.category, currentSettings.language);
    const titleIcon = document.createElement("span");
    titleIcon.setAttribute("aria-hidden", "true");
    titleIcon.textContent = `${disp.icon} `;
    const titleText = document.createElement("span");
    titleText.textContent = disp.label;
    title.appendChild(titleIcon);
    title.appendChild(titleText);
    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "xstamp-inspector-close";
    closeBtn.setAttribute("aria-label", tr("inspectorClose"));
    closeBtn.textContent = "×";
    closeBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      closeActiveOverlay(true);
    });
    top.appendChild(title);
    top.appendChild(closeBtn);
    card.appendChild(top);

    const meters = document.createElement("div");
    meters.className = "xstamp-meter-list";
    const meterDefs = [
      {
        label: tr("inspectorSubstance"),
        valText: `${Number(verdict.score || 0).toFixed(2)} / 3.0`,
        pct: Math.min(100, Math.max(0, (Number(verdict.score || 0) / 3) * 100)),
        color: "#22c55e",
      },
      {
        label: tr("inspectorPromo"),
        valText: `${Math.round(Number(verdict.promoProb || 0) * 100)}%`,
        pct: Math.min(100, Math.round(Number(verdict.promoProb || 0) * 100)),
        color: "#ef4444",
      },
      {
        label: tr("inspectorClout"),
        valText: `${Math.round(Number(verdict.cloutProb || 0) * 100)}%`,
        pct: Math.min(100, Math.round(Number(verdict.cloutProb || 0) * 100)),
        color: "#f59e0b",
      },
      {
        label: tr("inspectorDeceptive"),
        valText: `${Math.round(Number(verdict.deceptiveProb || 0) * 100)}%`,
        pct: Math.min(100, Math.round(Number(verdict.deceptiveProb || 0) * 100)),
        color: "#dc2626",
      },
    ];
    for (const m of meterDefs) {
      const row = document.createElement("div");
      row.className = "xstamp-meter-row";
      const head = document.createElement("div");
      head.className = "xstamp-meter-head";
      const lbl = document.createElement("span");
      lbl.textContent = m.label;
      const val = document.createElement("strong");
      val.textContent = m.valText;
      head.appendChild(lbl);
      head.appendChild(val);
      const track = document.createElement("div");
      track.className = "xstamp-meter-track";
      const fill = document.createElement("div");
      fill.className = "xstamp-meter-fill";
      fill.style.width = `${m.pct}%`;
      fill.style.background = m.color;
      track.appendChild(fill);
      row.appendChild(head);
      row.appendChild(track);
      meters.appendChild(row);
    }
    card.appendChild(meters);

    const meta = document.createElement("div");
    meta.className = "xstamp-inspector-meta";
    const engineSpan = document.createElement("span");
    const latTxt = verdict.latencyMs ? ` · ${verdict.latencyMs}\u00A0ms` : "";
    engineSpan.textContent = `${verdict.engineId || "local"}${latTxt}`;
    const tokSpan = document.createElement("span");
    const inTok = Number(verdict.inputTokens || 0);
    const outTok = Number(verdict.outputTokens || 0);
    tokSpan.textContent =
      outTok === 0
        ? tr("inspectorZeroOut", { inTokens: inTok })
        : tr("inspectorOutTokens", { inTokens: inTok, outTokens: outTok });
    meta.appendChild(engineSpan);
    meta.appendChild(tokSpan);
    card.appendChild(meta);

    const actions = document.createElement("div");
    actions.className = "xstamp-inspector-actions";
    const canonicalUrl = post?.url || extractPostUrl(article, post?.id, post?.authorHandle);

    const copyBtn = document.createElement("button");
    copyBtn.type = "button";
    copyBtn.className = "xstamp-inspector-btn";
    copyBtn.textContent = tr("inspectorCopyUrl");
    copyBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      copyPostUrl(canonicalUrl, triggerEl);
      closeActiveOverlay();
    });

    const aiBtn = document.createElement("button");
    aiBtn.type = "button";
    aiBtn.className = "xstamp-inspector-btn xstamp-inspector-btn--primary";
    aiBtn.textContent = tr("inspectorAskAi");
    aiBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      openPostInConfiguredAi(canonicalUrl, triggerEl);
      closeActiveOverlay();
    });

    const overrideBtn = document.createElement("button");
    overrideBtn.type = "button";
    overrideBtn.className = "xstamp-inspector-btn";
    overrideBtn.textContent = tr("inspectorOverrideBtn");
    overrideBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      openOverrideMenu(triggerEl, article, post, verdict);
    });

    const rescanBtn = document.createElement("button");
    rescanBtn.type = "button";
    rescanBtn.className = "xstamp-inspector-btn";
    rescanBtn.textContent = tr("inspectorRescanBtn");
    rescanBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      closeActiveOverlay();
      evaluateSinglePost(article, post, true);
    });

    actions.appendChild(copyBtn);
    actions.appendChild(aiBtn);
    actions.appendChild(overrideBtn);
    actions.appendChild(rescanBtn);
    card.appendChild(actions);

    card.addEventListener("pointerdown", (e) => e.stopPropagation());
    card.addEventListener("click", (e) => e.stopPropagation());
    bindDialogFocusTrap(card);

    const hostRoot = document.body || document.documentElement;
    if (useMobileSheet) {
      const backdrop = document.createElement("div");
      backdrop.className = "xstamp-override-backdrop";
      backdrop.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        closeActiveOverlay(true);
      });
      hostRoot.appendChild(backdrop);
      activeBackdropEl = backdrop;
    }
    hostRoot.appendChild(card);
    activeOverlayEl = card;
    activeTriggerEl = triggerEl;
    triggerEl?.setAttribute?.("aria-expanded", "true");
    if (!useMobileSheet) {
      positionFloatingCard(card, triggerEl, 288, 250);
    }
    try {
      closeBtn.focus({ preventScroll: true });
    } catch (_) {}
  }

  async function applyAuthorOverrideAction(article, post, mode) {
    const normHandle = normalizeAuthorHandle(post?.authorHandle);
    const cleanName = String(post?.displayName || post?.author || "").slice(0, 80);
    closeActiveOverlay();

    if (normHandle) {
      if (mode === "auto") delete currentOverrides[normHandle];
      else currentOverrides[normHandle] = { mode, displayName: cleanName, updatedAt: Date.now() };
      for (const [k, v] of localVerdictCache.entries()) {
        if (normalizeAuthorHandle(v?.authorHandle) === normHandle) {
          localVerdictCache.delete(k);
        }
      }
      for (const [sig, v] of localSignatureCache.entries()) {
        if (normalizeAuthorHandle(v?.authorHandle) === normHandle || sig.startsWith(`${normHandle}::`)) {
          localSignatureCache.delete(sig);
        }
      }
    }
    if (post?.id) localVerdictCache.delete(post.id);
    const postSig = buildPostSignature(post);
    if (postSig) localSignatureCache.delete(postSig);

    if (mode === "auto") {
      const articlesToReset = [article];
      if (normHandle) {
        for (const a of queryTweetArticles()) {
          if (a === article) continue;
          const rec = stampedElements.get(a);
          if (rec && normalizeAuthorHandle(rec.post?.authorHandle) === normHandle) {
            articlesToReset.push(a);
          }
        }
      }
      for (const a of articlesToReset) {
        resetArticleStampState(a);
      }
    } else if (!normHandle && RULES?.buildAuthorOverrideVerdict) {
      const singleVerdict = RULES.buildAuthorOverrideVerdict(mode, { authorHandle: "" });
      if (singleVerdict && article.isConnected) {
        applyVerdictToArticle(article, post, singleVerdict);
      }
    }
    refreshAllRenderedStamps();

    try {
      const res = await sendRuntimeMessage(
        {
          type: "SET_AUTHOR_OVERRIDE",
          handle: normHandle,
          mode,
          displayName: cleanName,
          postId: post?.id || "",
        },
        2000
      );
      if (res?.ok && res.authorOverrides) currentOverrides = res.authorOverrides;
    } catch (_) {}

    if (mode === "auto" && post?.id && article.isConnected) {
      await evaluateSinglePost(article, post, true);
      if (normHandle) scanVisibleArticles();
    }
  }

  function openOverrideMenu(triggerEl, article, post, currentVerdict) {
    closeActiveOverlay(false);
    const normHandle = normalizeAuthorHandle(post?.authorHandle);
    const activeMode =
      (normHandle && currentOverrides[normHandle]?.mode) || currentVerdict?.userOverride || "auto";
    const vw = globalThis.innerWidth || 1024;
    const useMobileSheet = isIPadOrIOSEnvironment() && vw <= 520;
    const headerId = `xstamp-menu-header-${++overlaySeq}`;

    const menu = document.createElement("div");
    menu.className = useMobileSheet
      ? "xstamp-override-menu xstamp-override-menu--sheet"
      : "xstamp-override-menu";
    menu.setAttribute("role", "menu");
    menu.setAttribute("aria-labelledby", headerId);

    const header = document.createElement("div");
    header.id = headerId;
    header.className = "xstamp-override-header";
    header.textContent = normHandle
      ? tr("menuHeaderAuthor", { handle: normHandle })
      : tr("menuHeaderSingle");
    menu.appendChild(header);

    const menuButtons = [];
    const hasQuotedSource = Boolean(post?.quotedPostUrl || post?.hasQuoteCardDom);
    if (hasQuotedSource) {
      const srcBtn = document.createElement("button");
      srcBtn.type = "button";
      srcBtn.setAttribute("role", "menuitem");
      srcBtn.className = "xstamp-override-opt xstamp-override-opt--source";
      const iconSpan = document.createElement("span");
      iconSpan.className = "xstamp-override-opt-icon";
      iconSpan.setAttribute("aria-hidden", "true");
      iconSpan.textContent = "↗";
      const labelSpan = document.createElement("span");
      labelSpan.textContent = post.quotedAuthorHandle
        ? tr("menuJumpQuoted", { handle: post.quotedAuthorHandle })
        : tr("menuJumpQuotedGeneric");
      srcBtn.appendChild(iconSpan);
      srcBtn.appendChild(labelSpan);
      srcBtn.addEventListener("pointerdown", (e) => e.stopPropagation());
      srcBtn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        closeActiveOverlay(false);
        openQuotedSource(article, post);
      });
      menu.appendChild(srcBtn);
      menuButtons.push(srcBtn);
    }

    const options = [
      { mode: "trusted", icon: "✓", cls: "xstamp-override-opt--worth", label: tr("menuOptTrusted") },
      { mode: "adult", icon: "18", cls: "xstamp-override-opt--adult", label: tr("menuOptAdult") },
      { mode: "blocked_marketing", icon: "!", cls: "xstamp-override-opt--marketing", label: tr("menuOptMarketing") },
      { mode: "blocked_scam", icon: "✕", cls: "xstamp-override-opt--scam", label: tr("menuOptScam") },
      { mode: "auto", icon: "↺", cls: "xstamp-override-opt--auto", label: tr("menuOptAuto") },
    ];

    let initialFocusBtn = null;
    for (const opt of options) {
      const btn = document.createElement("button");
      btn.type = "button";
      const isSelected = activeMode === opt.mode;
      btn.setAttribute("role", "menuitemradio");
      btn.setAttribute("aria-checked", isSelected ? "true" : "false");
      btn.className = `xstamp-override-opt ${opt.cls}${isSelected ? " is-active" : ""}`;
      btn.setAttribute("data-override-mode", opt.mode);
      const iconSpan = document.createElement("span");
      iconSpan.className = "xstamp-override-opt-icon";
      iconSpan.setAttribute("aria-hidden", "true");
      iconSpan.textContent = opt.icon;
      const labelSpan = document.createElement("span");
      labelSpan.textContent = opt.label;
      btn.appendChild(iconSpan);
      btn.appendChild(labelSpan);
      btn.addEventListener("pointerdown", (e) => e.stopPropagation());
      btn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        applyAuthorOverrideAction(article, post, opt.mode);
      });
      menu.appendChild(btn);
      menuButtons.push(btn);
      if (isSelected) initialFocusBtn = btn;
    }

    menu.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        closeActiveOverlay(true);
        return;
      }
      if (menuButtons.length === 0) return;
      const idx = menuButtons.indexOf(document.activeElement);
      if (e.key === "ArrowDown") {
        e.preventDefault();
        e.stopPropagation();
        menuButtons[(idx + 1 + menuButtons.length) % menuButtons.length].focus();
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        e.stopPropagation();
        menuButtons[(idx - 1 + menuButtons.length) % menuButtons.length].focus();
      } else if (e.key === "Home") {
        e.preventDefault();
        e.stopPropagation();
        menuButtons[0].focus();
      } else if (e.key === "End") {
        e.preventDefault();
        e.stopPropagation();
        menuButtons[menuButtons.length - 1].focus();
      } else if (e.key === "Tab") {
        e.preventDefault();
        e.stopPropagation();
        closeActiveOverlay(true);
      }
    });

    menu.addEventListener("click", (e) => e.stopPropagation());
    menu.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      e.stopPropagation();
    });

    const hostRoot = document.body || document.documentElement;
    if (useMobileSheet) {
      const backdrop = document.createElement("div");
      backdrop.className = "xstamp-override-backdrop";
      backdrop.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        closeActiveOverlay(true);
      });
      hostRoot.appendChild(backdrop);
      activeBackdropEl = backdrop;
    }
    hostRoot.appendChild(menu);
    activeOverlayEl = menu;
    activeTriggerEl = triggerEl;
    triggerEl?.setAttribute?.("aria-expanded", "true");
    if (!useMobileSheet) {
      positionFloatingCard(menu, triggerEl, 244, hasQuotedSource ? 264 : 228);
    }
    try {
      (initialFocusBtn || menuButtons[0])?.focus({ preventScroll: true });
    } catch (_) {}
  }

  function handleStampClick(triggerEl, article, post, verdict) {
    const canonicalUrl = post?.url || extractPostUrl(article, post?.id, post?.authorHandle);
    const mode = currentSettings.clickAction || "inspect";
    if (mode === "copy") {
      copyPostUrl(canonicalUrl, triggerEl);
    } else if (mode === "open_ai") {
      openPostInConfiguredAi(canonicalUrl, triggerEl);
    } else {
      openScoreInspector(triggerEl, article, post, verdict);
    }
  }

  function bindStampInteractions(targetEl, article, post, verdict) {
    let pressTimer = null;
    let startX = 0;
    let startY = 0;
    let longPressTriggered = false;
    let suppressClickUntil = 0;

    const clearPress = () => {
      if (pressTimer) {
        clearTimeout(pressTimer);
        pressTimer = null;
      }
      targetEl.classList.remove("xstamp-pressing");
    };

    targetEl.addEventListener("pointerdown", (e) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      e.stopPropagation();
      clearPress();
      longPressTriggered = false;
      startX = Number(e.clientX || 0);
      startY = Number(e.clientY || 0);
      targetEl.classList.add("xstamp-pressing");
      pressTimer = setTimeout(() => {
        pressTimer = null;
        longPressTriggered = true;
        suppressClickUntil = Date.now() + 900;
        targetEl.classList.remove("xstamp-pressing");
        openOverrideMenu(targetEl, article, post, verdict);
      }, LONG_PRESS_MS);
    });

    targetEl.addEventListener("pointermove", (e) => {
      if (!pressTimer) return;
      if (Math.hypot(Number(e.clientX || 0) - startX, Number(e.clientY || 0) - startY) > LONG_PRESS_MOVE_PX) {
        clearPress();
      }
    });

    targetEl.addEventListener("pointerup", (e) => {
      clearPress();
      if (longPressTriggered) {
        e.preventDefault();
        e.stopPropagation();
      }
    });

    targetEl.addEventListener("pointercancel", clearPress);
    targetEl.addEventListener("pointerleave", clearPress);

    targetEl.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      e.stopPropagation();
      clearPress();
      openOverrideMenu(targetEl, article, post, verdict);
    });

    targetEl.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (longPressTriggered || Date.now() < suppressClickUntil) {
        longPressTriggered = false;
        return;
      }
      closeActiveOverlay();
      handleStampClick(targetEl, article, post, verdict);
    });

    targetEl.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        e.stopPropagation();
        if (e.shiftKey) openOverrideMenu(targetEl, article, post, verdict);
        else handleStampClick(targetEl, article, post, verdict);
      }
    });
  }

  function resetArticleStampState(article) {
    if (!article) return;
    if (article.dataset) {
      delete article.dataset.xstampObserved;
      delete article.dataset.xstampPostId;
      delete article.dataset.xstampAuthorHandle;
    }
    stampedElements.delete(article);
    extractedPostCache.delete(article);
    article.querySelector?.(":scope > .xstamp-wrapper")?.remove?.();
    removePendingBadge(article);
    article.classList?.remove?.("xstamp-dimmed", "xstamp-adult");
    for (const q of article.querySelectorAll?.(".xstamp-quote-source") || []) {
      q.classList?.remove?.("xstamp-quote-source");
    }
  }

  function applyVerdictToArticle(article, post, baseVerdict, precomputedSafeRight = null) {
    if (
      !article ||
      article.isConnected === false ||
      isArticleRecycledForDifferentPost(article, post?.id, post?.authorHandle)
    ) {
      return;
    }
    removePendingBadge(article);
    article.querySelector(":scope > .xstamp-wrapper")?.remove();

    const normHandle = normalizeAuthorHandle(post?.authorHandle);
    let verdict = baseVerdict;
    if (normHandle && currentOverrides[normHandle] && RULES?.buildAuthorOverrideVerdict) {
      const ov = RULES.buildAuthorOverrideVerdict(currentOverrides[normHandle], {
        authorHandle: normHandle,
        cached: true,
      });
      if (ov) verdict = ov;
    } else if (
      !verdict?.userOverride &&
      ((normHandle && RULES?.isOfficialSourceHandle?.(normHandle)) ||
        (post?.affiliatedOrgHandle && RULES?.isOfficialSourceHandle?.(post.affiliatedOrgHandle))) &&
      RULES?.buildOfficialSourceVerdict
    ) {
      verdict = RULES.buildOfficialSourceVerdict(normHandle, {
        affiliatedOrgHandle: post?.affiliatedOrgHandle || "",
        cached: Boolean(baseVerdict?.cached),
      });
    }

    const directLink = findDirectStatusLink(article);
    stampedElements.set(article, {
      id: post.id,
      authorHandle: normHandle,
      statusAnchorEl: directLink.anchorEl,
      statusHref: directLink.href,
      post,
      verdict,
    });
    extractedPostCache.delete(article);
    if (post?.id && verdict && !verdict.userOverride) {
      saveVerdictToLocalCaches(post, verdict);
    }

    const isNegative =
      verdict.category === "marketing" ||
      verdict.category === "scam" ||
      verdict.category === "skip" ||
      verdict.category === "ad";

    if (!currentSettings.enabled) {
      article.classList.remove("xstamp-dimmed", "xstamp-adult");
      return;
    }

    if (verdict.category === "adult") {
      unmaskAdultContentInArticle(article);
    } else {
      article.classList.remove("xstamp-adult");
      if (isNegative && currentSettings.dimNegative) article.classList.add("xstamp-dimmed");
      else article.classList.remove("xstamp-dimmed");
    }

    const safeRight = precomputedSafeRight || `${computeSafeRightOffset(article)}px`;
    const hidePositive =
      verdict.category === "worth" &&
      !currentSettings.showPositiveStamp &&
      !verdict.userOverride &&
      !verdict.officialSource;

    const renderCategory = hidePositive ? "neutral" : verdict.category;
    const disp = RULES.getCategoryDisplay(renderCategory, currentSettings.language);
    const subText = hidePositive
      ? tr("subNeutral")
      : RULES.formatVerdictSubText(verdict, currentSettings.language);

    article.classList.add("xstamp-host");

    const wrapper = document.createElement("div");
    wrapper.className = "xstamp-wrapper";
    wrapper.style.right = safeRight;

    const badge = document.createElement("div");
    const slamClass = verdict.cached ? "" : " xstamp-badge--slam";
    badge.className = `xstamp-badge xstamp-badge--${renderCategory}${slamClass}`;
    badge.title = tr("stampTooltip");
    badge.setAttribute("role", "button");
    badge.setAttribute("tabindex", "0");
    badge.setAttribute("aria-haspopup", "dialog");
    badge.setAttribute("aria-expanded", "false");

    const iconEl = document.createElement("span");
    iconEl.className = "xstamp-icon";
    iconEl.setAttribute("aria-hidden", "true");
    iconEl.textContent = disp.icon;

    const textGroup = document.createElement("div");
    textGroup.className = "xstamp-text-group";

    const titleEl = document.createElement("span");
    titleEl.className = "xstamp-title";
    titleEl.textContent = disp.label;

    const subEl = document.createElement("span");
    subEl.className = "xstamp-sub";
    subEl.textContent = subText;

    textGroup.appendChild(titleEl);
    textGroup.appendChild(subEl);
    badge.appendChild(iconEl);
    badge.appendChild(textGroup);
    bindStampInteractions(badge, article, post, verdict);

    if (
      (verdict.category === "skip" || verdict.category === "marketing") &&
      (post?.quotedPostUrl || post?.hasQuoteCardDom)
    ) {
      const sourcePill = document.createElement("button");
      sourcePill.type = "button";
      sourcePill.className = "xstamp-source-pill";
      sourcePill.setAttribute("data-source-url", post.quotedPostUrl || "");
      sourcePill.textContent = post.quotedAuthorHandle
        ? tr("sourcePillWithHandle", { handle: post.quotedAuthorHandle })
        : tr("sourcePillGeneric");
      sourcePill.title = tr("sourcePillTitle");
      sourcePill.addEventListener("pointerdown", (e) => e.stopPropagation());
      sourcePill.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        closeActiveOverlay();
        openQuotedSource(article, post);
      });
      wrapper.appendChild(sourcePill);
    }

    wrapper.appendChild(badge);
    article.appendChild(wrapper);
  }

  async function applyVerdictBatch(items) {
    const batchSize = isIPadOrIOSEnvironment() ? 6 : DOM_BATCH_SIZE;
    for (let i = 0; i < items.length; i += batchSize) {
      const slice = items.slice(i, i + batchSize);
      await new Promise((resolve) =>
        requestAnimationFrame(() => {
          const safeRights = slice.map((item) =>
            item.article.isConnected ? `${computeSafeRightOffset(item.article)}px` : "78px"
          );
          for (let j = 0; j < slice.length; j++) {
            const item = slice[j];
            if (
              item.article.isConnected &&
              !isArticleRecycledForDifferentPost(item.article, item.post?.id, item.post?.authorHandle)
            ) {
              applyVerdictToArticle(item.article, item.post, item.verdict, safeRights[j]);
            }
          }
          resolve();
        })
      );
      if (globalThis.scheduler?.yield) await scheduler.yield();
    }
  }

  function pruneCacheMap(cacheMap) {
    while (cacheMap.size > LOCAL_MAX_CACHE_ENTRIES) {
      const oldestKey = cacheMap.keys().next().value;
      if (oldestKey === undefined) break;
      cacheMap.delete(oldestKey);
    }
  }

  function buildPostSignature(post) {
    if (!post) return "";
    const handle = normalizeAuthorHandle(post.authorHandle);
    const mainText = String(post.text || "").replace(/\s+/g, " ").trim().slice(0, 100);
    const quotedText = String(post.quotedText || "").replace(/\s+/g, " ").trim().slice(0, 60);
    const cardText = String(post.cardText || "").replace(/\s+/g, " ").trim().slice(0, 60);
    if (!mainText && !quotedText && !cardText) return "";
    return `${handle}::${mainText}::${quotedText}::${cardText}`;
  }

  function saveVerdictToLocalCaches(post, verdict) {
    if (!verdict || typeof verdict !== "object") return;
    const cachedVerdict = { ...verdict, cached: true };
    if (post?.id) localVerdictCache.set(post.id, cachedVerdict);
    const sig = buildPostSignature(post);
    if (sig) localSignatureCache.set(sig, cachedVerdict);
    pruneCacheMap(localVerdictCache);
    pruneCacheMap(localSignatureCache);
  }

  function warmLocalCacheFromSnapshot(snapshotObj) {
    if (!snapshotObj || typeof snapshotObj !== "object") return;
    for (const [id, verdict] of Object.entries(snapshotObj)) {
      if (id && verdict && typeof verdict === "object") {
        localVerdictCache.set(id, { ...verdict, cached: true });
      }
    }
    pruneCacheMap(localVerdictCache);
  }

  function tryResolveInstantVerdict(post) {
    if (!post?.id) return null;
    const localRuleVerdict = RULES?.resolveLocalInstantVerdict?.(post, {
      authorOverrides: currentOverrides,
      stampAdsLocally: currentSettings.stampAdsLocally,
    });
    if (localRuleVerdict) return localRuleVerdict;
    if (localVerdictCache.has(post.id)) {
      return { ...localVerdictCache.get(post.id), cached: true };
    }
    const sig = buildPostSignature(post);
    if (sig && localSignatureCache.has(sig)) {
      return { ...localSignatureCache.get(sig), cached: true };
    }
    return null;
  }

  async function requestTweetEvaluation(posts, forceRefresh = false) {
    const payload = forceRefresh
      ? { type: "EVALUATE_TWEETS", posts, forceRefresh: true }
      : { type: "EVALUATE_TWEETS", posts };
    const res = await sendRuntimeMessage(payload, EVAL_MSG_TIMEOUT_MS);
    if (res?.ok) {
      if (res.settings) currentSettings = { ...currentSettings, ...res.settings };
      if (res.authorOverrides) currentOverrides = res.authorOverrides;
      if (res.results) warmLocalCacheFromSnapshot(res.results);
    }
    return res;
  }

  function resolveLiveArticleForPost(origArticle, postId, authorHandle = "") {
    if (origArticle?.isConnected && !isArticleRecycledForDifferentPost(origArticle, postId, authorHandle)) {
      return origArticle;
    }
    const replacement = inFlightArticlesById.get(postId);
    if (
      replacement?.isConnected &&
      !stampedElements.has(replacement) &&
      !isArticleRecycledForDifferentPost(replacement, postId, authorHandle)
    ) {
      return replacement;
    }
    return null;
  }

  function safeRemovePendingBadge(article, post) {
    if (
      article?.isConnected &&
      !isArticleRecycledForDifferentPost(article, post?.id, post?.authorHandle)
    ) {
      removePendingBadge(article);
    }
  }

  function requeueStaleArticles(entries) {
    if (!currentSettings.enabled || !Array.isArray(entries) || entries.length === 0) return;
    let resetAny = false;
    for (const { article, post } of entries) {
      if (!article?.isConnected || stampedElements.has(article)) continue;
      if (isArticleRecycledForDifferentPost(article, post?.id, post?.authorHandle)) continue;
      resetArticleStampState(article);
      resetAny = true;
    }
    if (resetAny) scanVisibleArticles();
  }

  async function evaluateSinglePost(article, post, forceRefresh = false) {
    if (!post?.id || inFlightIds.has(post.id)) return;
    inFlightIds.add(post.id);
    if (currentSettings.hasApiKey) setPendingBadge(article);
    let staleEntries = null;
    try {
      const res = await requestTweetEvaluation([post], forceRefresh);
      if (res?.stale) {
        safeRemovePendingBadge(article, post);
        const live = resolveLiveArticleForPost(article, post.id, post.authorHandle);
        if (live) staleEntries = [{ article: live, post }];
        return;
      }
      const verdict = res?.ok ? res.results?.[post.id] : null;
      const targetArticle = resolveLiveArticleForPost(article, post.id, post.authorHandle);
      if (verdict && targetArticle) {
        await applyVerdictBatch([{ article: targetArticle, post, verdict }]);
      } else {
        safeRemovePendingBadge(article, post);
      }
    } catch (_) {
      safeRemovePendingBadge(article, post);
    } finally {
      inFlightIds.delete(post.id);
      inFlightArticlesById.delete(post.id);
      if (staleEntries) requeueStaleArticles(staleEntries);
    }
  }

  async function runBatchWorker(posts, articleLookup) {
    let staleEntries = null;
    try {
      const res = await requestTweetEvaluation(posts, false);
      if (res?.stale) {
        staleEntries = [];
        for (const post of posts) {
          const item = articleLookup.get(post.id);
          if (item) safeRemovePendingBadge(item.article, post);
          const live = resolveLiveArticleForPost(item?.article, post.id, post.authorHandle);
          if (live) staleEntries.push({ article: live, post });
        }
        return;
      }
      const toRender = [];
      for (const post of posts) {
        const item = articleLookup.get(post.id);
        if (!item) continue;
        const verdict = res?.ok ? res.results?.[post.id] : null;
        const targetArticle = resolveLiveArticleForPost(item.article, post.id, post.authorHandle);
        if (verdict && targetArticle) {
          toRender.push({ article: targetArticle, post, verdict });
        } else {
          safeRemovePendingBadge(item.article, post);
        }
      }
      if (toRender.length > 0) await applyVerdictBatch(toRender);
    } catch (_) {
      for (const post of posts) {
        const item = articleLookup.get(post.id);
        if (item) safeRemovePendingBadge(item.article, post);
      }
    } finally {
      for (const post of posts) {
        inFlightIds.delete(post.id);
        inFlightArticlesById.delete(post.id);
      }
      activeBatchWorkers = Math.max(0, activeBatchWorkers - 1);
      if (staleEntries && staleEntries.length > 0) {
        requeueStaleArticles(staleEntries);
      }
      if (pendingMap.size > 0 && currentSettings.enabled) {
        scheduleFlush(pendingMap.size >= BATCH_MAX_SIZE);
      }
    }
  }

  function flushPendingQueue() {
    if (flushTimer) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    if (!currentSettings.enabled || pendingMap.size === 0) {
      pendingMap.clear();
      return;
    }

    // Evict detached or recycled DOM articles immediately to avoid memory retention during fast scroll
    for (const [id, item] of pendingMap.entries()) {
      if (
        !item?.article?.isConnected ||
        stampedElements.has(item.article) ||
        isArticleRecycledForDifferentPost(item.article, id, item.post?.authorHandle)
      ) {
        pendingMap.delete(id);
      }
    }
    if (pendingMap.size === 0) return;

    while (activeBatchWorkers < MAX_CONCURRENT_BATCHES && pendingMap.size > 0) {
      const posts = [];
      const articleLookup = new Map();
      const instantItems = [];
      const pendingBadgeItems = [];
      const vh = Number(globalThis.innerHeight || 900);
      const entriesList = Array.from(pendingMap.entries());
      const inViewRankMap = new Map();
      for (const [id, item] of entriesList) {
        const r = item?.article?.getBoundingClientRect?.();
        inViewRankMap.set(id, r ? (r.top <= vh + 400 && r.bottom >= -200 ? 0 : 1) : 1);
      }
      const orderedEntries = entriesList.sort(
        (a, b) => (inViewRankMap.get(a[0]) ?? 1) - (inViewRankMap.get(b[0]) ?? 1)
      );

      for (const [id, item] of orderedEntries) {
        if (!pendingMap.has(id)) continue;
        pendingMap.delete(id);
        if (!item.article.isConnected || inFlightIds.has(id) || stampedElements.has(item.article)) {
          continue;
        }
        const instant = tryResolveInstantVerdict(item.post);
        if (instant) {
          instantItems.push({ article: item.article, post: item.post, verdict: instant });
          continue;
        }
        if (!currentSettings.hasApiKey) continue;
        inFlightIds.add(id);
        posts.push(item.post);
        articleLookup.set(id, item);
        pendingBadgeItems.push(item.article);
        if (posts.length >= BATCH_MAX_SIZE) break;
      }

      if (pendingBadgeItems.length > 0) {
        const pendingRights = pendingBadgeItems.map((art) => computeSafeRightOffset(art));
        for (let i = 0; i < pendingBadgeItems.length; i++) {
          setPendingBadge(pendingBadgeItems[i], pendingRights[i]);
        }
      }
      if (instantItems.length > 0) applyVerdictBatch(instantItems);
      if (posts.length === 0) continue;

      activeBatchWorkers += 1;
      runBatchWorker(posts, articleLookup);
    }
  }

  function scheduleFlush(immediate = false) {
    if (!currentSettings.enabled) return;
    if (immediate || pendingMap.size >= BATCH_MAX_SIZE) {
      flushPendingQueue();
      return;
    }
    if (flushTimer) return;
    flushTimer = setTimeout(flushPendingQueue, DEBOUNCE_MS);
  }

  const intersectionObserver = new IntersectionObserver(
    (entries) => {
      if (!currentSettings.enabled) return;
      const instantItems = [];
      let queuedAny = false;

      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const article = entry.target;
        intersectionObserver.unobserve(article);
        if (stampedElements.has(article)) continue;
        const post = extractedPostCache.get(article) || extractPostData(article);
        extractedPostCache.delete(article);
        if (!post) {
          // Skeleton / hydrating article had no extractable content yet; allow MutationObserver retry
          if (article.dataset) {
            delete article.dataset.xstampObserved;
            delete article.dataset.xstampPostId;
            delete article.dataset.xstampAuthorHandle;
          }
          continue;
        }
        if (inFlightIds.has(post.id)) {
          inFlightArticlesById.set(post.id, article);
          continue;
        }
        if (pendingMap.has(post.id)) {
          // Update queued entry to point at the newly mounted live article element
          pendingMap.set(post.id, { article, post });
          continue;
        }

        const instant = tryResolveInstantVerdict(post);
        if (instant) {
          instantItems.push({ article, post, verdict: instant });
          continue;
        }
        if (!currentSettings.hasApiKey) continue;

        pendingMap.set(post.id, { article, post });
        queuedAny = true;
      }

      if (instantItems.length > 0) {
        requestAnimationFrame(() => {
          const connected = instantItems.filter(
            (item) => item.article.isConnected && !stampedElements.has(item.article)
          );
          if (connected.length === 0) return;
          const safeRights = connected.map((item) => `${computeSafeRightOffset(item.article)}px`);
          for (let i = 0; i < connected.length; i++) {
            const item = connected[i];
            applyVerdictToArticle(item.article, item.post, item.verdict, safeRights[i]);
          }
        });
      }

      if (queuedAny) scheduleFlush(pendingMap.size >= BATCH_MAX_SIZE);
    },
    { rootMargin: "900px 0px", threshold: 0.01 }
  );

  function scanVisibleArticles() {
    if (!currentSettings.enabled) return;
    syncXPageTheme();
    const allArticles = queryTweetArticles(false);
    const instantItems = [];
    for (const article of allArticles) {
      const existingRecord = stampedElements.get(article);
      if (existingRecord) {
        // O(1) fast path: if the cached permalink anchor is still connected with the same href, skip full DOM walk
        if (
          existingRecord.statusAnchorEl?.isConnected &&
          existingRecord.statusHref &&
          existingRecord.statusAnchorEl.getAttribute?.("href") === existingRecord.statusHref
        ) {
          continue;
        }
        if (
          isArticleRecycledForDifferentPost(
            article,
            existingRecord.id,
            existingRecord.authorHandle
          )
        ) {
          resetArticleStampState(article);
        } else {
          continue;
        }
      } else if (article.dataset?.xstampObserved === "1") {
        const observedId = article.dataset.xstampPostId;
        const observedHandle = article.dataset.xstampAuthorHandle || "";
        if (observedId && isArticleRecycledForDifferentPost(article, observedId, observedHandle)) {
          resetArticleStampState(article);
        } else {
          continue;
        }
      }

      const post = extractPostData(article);
      if (!post) continue;

      if (article.dataset) {
        article.dataset.xstampObserved = "1";
        article.dataset.xstampPostId = post.id;
        article.dataset.xstampAuthorHandle = normalizeAuthorHandle(post.authorHandle);
      }
      const instant = tryResolveInstantVerdict(post);
      if (instant) {
        instantItems.push({ article, post, verdict: instant });
        continue;
      }
      extractedPostCache.set(article, post);
      intersectionObserver.observe(article);
    }
    if (instantItems.length > 0) {
      const safeRights = instantItems.map((item) => `${computeSafeRightOffset(item.article)}px`);
      for (let i = 0; i < instantItems.length; i++) {
        const item = instantItems[i];
        applyVerdictToArticle(item.article, item.post, item.verdict, safeRights[i]);
      }
    }
  }

  function refreshAllRenderedStamps() {
    const items = [];
    for (const article of queryTweetArticles()) {
      const record = stampedElements.get(article);
      if (record) {
        items.push({ article, post: record.post, verdict: { ...record.verdict, cached: true } });
      }
    }
    if (items.length > 0) applyVerdictBatch(items);
  }

  const SELF_MUTATION_CLASSES = [
    "xstamp-wrapper",
    "xstamp-pending",
    "xstamp-override-menu",
    "xstamp-override-backdrop",
    "xstamp-inspector",
    "xstamp-sr-only",
  ];

  function isOnlySelfMutation(mutations) {
    if (!Array.isArray(mutations) || mutations.length === 0) return false;
    for (const m of mutations) {
      if (m.type !== "childList") return false;
      const t = m.target;
      if (t?.classList && SELF_MUTATION_CLASSES.some((c) => t.classList.contains(c))) continue;
      const checkList = (list) => {
        if (!list) return true;
        for (const n of list) {
          if (!n) continue;
          if (!n.classList || !SELF_MUTATION_CLASSES.some((c) => n.classList.contains(c))) {
            return false;
          }
        }
        return true;
      };
      if (!checkList(m.addedNodes) || !checkList(m.removedNodes)) return false;
    }
    return true;
  }

  const domObserver = new MutationObserver((mutations) => {
    if (isOnlySelfMutation(mutations)) return;
    if (mutationTimer) return;
    const isActivelyScrolling = isIPadOrIOSEnvironment() && Date.now() - lastScrollTime < 160;
    mutationTimer = setTimeout(() => {
      mutationTimer = null;
      scanVisibleArticles();
    }, isActivelyScrolling ? 130 : MUTATION_DEBOUNCE_MS);
  });

  if (typeof globalThis.addEventListener === "function") {
    globalThis.addEventListener(
      "scroll",
      () => {
        lastScrollTime = Date.now();
        if (activeOverlayEl && activeTriggerEl && !activeTriggerEl.isConnected) {
          closeActiveOverlay(false);
        }
      },
      { passive: true }
    );
  }

  if (typeof globalThis.document?.addEventListener === "function") {
    document.addEventListener("pointerdown", (e) => {
      if (activeOverlayEl && !activeOverlayEl.contains(e.target)) closeActiveOverlay(false);
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && activeOverlayEl) {
        e.preventDefault();
        e.stopPropagation();
        closeActiveOverlay(true);
      }
    });
  }

  EXT?.runtime?.onMessage?.addListener((message, _sender, sendResponse) => {
    (async () => {
      if (!message) {
        sendResponse({ ok: false });
        return;
      }
      if (message.type === "SETTINGS_UPDATED" && message.settings) {
        const prevEnabled = currentSettings.enabled;
        const prevHasKey = currentSettings.hasApiKey;
        currentSettings = { ...currentSettings, ...message.settings };
        if (!currentSettings.enabled) {
          closeActiveOverlay(false);
          pendingMap.clear();
          inFlightArticlesById.clear();
          for (const article of queryTweetArticles()) {
            removePendingBadge(article);
            article.querySelector(":scope > .xstamp-wrapper")?.remove();
            article.classList.remove("xstamp-dimmed", "xstamp-adult");
            for (const q of article.querySelectorAll(".xstamp-quote-source")) {
              q.classList.remove("xstamp-quote-source");
            }
          }
          sendResponse({ ok: true });
          return;
        }
        if (message.cacheInvalidated) {
          closeActiveOverlay(false);
          pendingMap.clear();
          localVerdictCache.clear();
          localSignatureCache.clear();
          for (const article of queryTweetArticles()) {
            resetArticleStampState(article);
          }
          scanVisibleArticles();
          sendResponse({ ok: true });
          return;
        }
        refreshAllRenderedStamps();
        if ((!prevEnabled && currentSettings.enabled) || (!prevHasKey && currentSettings.hasApiKey)) {
          for (const article of queryTweetArticles()) {
            if (!stampedElements.has(article)) delete article.dataset.xstampObserved;
          }
        }
        scanVisibleArticles();
        sendResponse({ ok: true });
        return;
      }
      if (message.type === "AUTHOR_OVERRIDES_UPDATED") {
        const prevOverrides = currentOverrides;
        currentOverrides = message.authorOverrides || {};
        localVerdictCache.clear();
        localSignatureCache.clear();
        const toRescan = [];
        for (const article of queryTweetArticles()) {
          extractedPostCache.delete(article);
          const record = stampedElements.get(article);
          if (!record) continue;
          const h = normalizeAuthorHandle(record.post?.authorHandle);
          const hadOverride = Boolean((h && prevOverrides[h]) || record.verdict?.userOverride);
          const hasOverrideNow = Boolean(h && currentOverrides[h]);
          if (hadOverride && !hasOverrideNow) {
            resetArticleStampState(article);
            toRescan.push(article);
          }
        }
        refreshAllRenderedStamps();
        if (toRescan.length > 0) scanVisibleArticles();
        sendResponse({ ok: true });
        return;
      }
      if (message.type === "RESCAN_PAGE") {
        closeActiveOverlay();
        pendingMap.clear();
        inFlightArticlesById.clear();
        localVerdictCache.clear();
        localSignatureCache.clear();
        const articles = queryTweetArticles();
        for (const article of articles) {
          resetArticleStampState(article);
        }
        scanVisibleArticles();
        sendResponse({ ok: true, count: articles.length });
        return;
      }
      sendResponse({ ok: false });
    })();
    return true;
  });

  async function init() {
    syncXPageTheme();
    try {
      globalThis.matchMedia?.("(prefers-color-scheme: dark)")?.addEventListener?.("change", syncXPageTheme);
    } catch (_) {}
    try {
      const res = await sendRuntimeMessage({ type: "GET_STATE" }, 3500);
      if (res?.ok) {
        if (res.settings) currentSettings = { ...currentSettings, ...res.settings };
        if (typeof res.hasApiKey === "boolean") currentSettings.hasApiKey = res.hasApiKey;
        if (res.authorOverrides) currentOverrides = res.authorOverrides;
        if (res.stampCache) warmLocalCacheFromSnapshot(res.stampCache);
      }
    } catch (_) {}

    scanVisibleArticles();
    if (document.body) {
      domObserver.observe(document.body, { childList: true, subtree: true });
    }
  }

  // Export pure helpers for unit testing in Node.js without altering browser runtime
  globalThis.__XSTAMP_CONTENT_TEST_HOOKS = {
    extractAuthorInfo,
    detectAdTweet,
    detectTruncatedLongPost,
    extractStatusId,
    isArticleRecycledForDifferentPost,
    buildCanonicalPostUrl,
    extractPostUrl,
    extractQuotedSourceInfo,
    extractStructuredTextAndCards,
    extractEngagementSignals,
    extractPostData,
    resolveAiTargetUrl,
    parseOpaqueLuminance,
    _queueRuntime: {
      scanVisibleArticles,
      flushPendingQueue,
      resetArticleStampState,
      setSettings: (patch) => {
        currentSettings = { ...currentSettings, ...patch };
      },
      clearCaches: () => {
        pendingMap.clear();
        inFlightIds.clear();
        inFlightArticlesById.clear();
        localVerdictCache.clear();
        localSignatureCache.clear();
      },
      getStamped: (article) => stampedElements.get(article),
      getPendingEntry: (id) => pendingMap.get(id),
      isInFlight: (id) => inFlightIds.has(id),
    },
  };

  if (IS_REAL_DOM) {
    init();
  }
})();
