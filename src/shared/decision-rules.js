(function (root) {
  "use strict";

  const HANDLES =
    root.__XSTAMP_HANDLES ||
    (typeof require === "function" ? require("./handles.js") : null) || {
      OFFICIAL_SOURCE_HANDLES: new Set(),
      AI_LAB_INSIDER_HANDLES: new Set(),
    };
  const I18N =
    root.__XSTAMP_I18N ||
    (typeof require === "function" ? require("./i18n.js") : null) || {
      t: (k) => k,
      resolveLanguage: () => "en",
    };

  const SCHEMA_VERSION = "v4.1";
  const DEFAULT_GEMINI_MODEL = "gemini-decision-2";
  const BATCH_MAX_SIZE = 3;
  const MAX_IMAGES_PER_POST = 2;
  const MAX_BATCH_IMAGES = 6;
  const MAX_VIDEOS_PER_POST = 1;
  const MAX_BATCH_VIDEOS = 1;

  const SENSITIVITY_PRESETS = {
    balanced: {
      cloutMin: 0.62,
      cloutQuoteMin: 0.52,
      promoMin: 0.7,
      marketingChoiceMin: 0.5,
      fillerConfidenceMin: 0.56,
      fillerSubstanceMax: 1.15,
      scamDeceptiveMin: 0.72,
    },
    strict: {
      cloutMin: 0.5,
      cloutQuoteMin: 0.42,
      promoMin: 0.58,
      marketingChoiceMin: 0.42,
      fillerConfidenceMin: 0.48,
      fillerSubstanceMax: 1.35,
      scamDeceptiveMin: 0.62,
    },
    gentle: {
      cloutMin: 0.8,
      cloutQuoteMin: 0.72,
      promoMin: 0.82,
      marketingChoiceMin: 0.68,
      fillerConfidenceMin: 0.78,
      fillerSubstanceMax: 0.85,
      scamDeceptiveMin: 0.75,
    },
  };

  const IMAGE_PATH_EXCLUDES = [
    "/profile_images/",
    "/profile_banners/",
    "/emoji/",
    "/semantic_core_img/",
    "/hashflags/",
  ];

  const OFFICIAL_SOURCE_HANDLES = HANDLES.OFFICIAL_SOURCE_HANDLES;
  const AI_LAB_INSIDER_HANDLES = HANDLES.AI_LAB_INSIDER_HANDLES;

  function normalizeHandle(handle) {
    const raw = String(handle || "").trim().replace(/^@+/, "");
    if (!raw || !/^[A-Za-z0-9_]{1,30}$/.test(raw)) return "";
    return `@${raw.toLowerCase()}`;
  }

  function isAiLabInsiderHandle(handle) {
    const norm = normalizeHandle(handle);
    return Boolean(norm && AI_LAB_INSIDER_HANDLES.has(norm));
  }

  function isOfficialSourceHandle(handle) {
    const norm = normalizeHandle(handle);
    return Boolean(
      norm && (OFFICIAL_SOURCE_HANDLES.has(norm) || AI_LAB_INSIDER_HANDLES.has(norm))
    );
  }

  const BLOCKED_ACTION_SCHEMES = new Set([
    "javascript:",
    "jscript:",
    "livescript:",
    "data:",
    "vbscript:",
    "file:",
    "blob:",
    "about:",
    "chrome:",
    "chrome-extension:",
    "chrome-untrusted:",
    "devtools:",
    "moz-extension:",
    "resource:",
    "safari-extension:",
    "safari-web-extension:",
    "edge:",
    "view-source:",
    "filesystem:",
    "jar:",
    "ms-msdt:",
    "search-ms:",
    "shell:",
  ]);

  const VALID_DECISION_CHOICES = new Set([
    "worth_reading",
    "everyday_normal",
    "adult_content",
    "low_value_filler",
    "marketing_slop",
    "deceptive_scam",
  ]);

  const ALLOWED_X_HOSTS = new Set([
    "x.com",
    "www.x.com",
    "mobile.x.com",
    "twitter.com",
    "www.twitter.com",
    "mobile.twitter.com",
  ]);

  function safeSliceUtf16(str, maxLen) {
    if (str.length <= maxLen) return str;
    let end = maxLen;
    if (end > 0) {
      const lastCode = str.charCodeAt(end - 1);
      if (lastCode >= 0xd800 && lastCode <= 0xdbff) {
        end -= 1;
      }
    }
    return str.slice(0, end);
  }

  function sanitizeText(str, maxLen = 2200) {
    if (!str) return "";
    const cleaned = String(str)
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
      .replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g, "")
      .replace(/\[POST_\d+\]/gi, "[POST]")
      .replace(/\s+/g, " ")
      .trim();
    return safeSliceUtf16(cleaned, maxLen);
  }

  function validateActionUrl(rawUrl) {
    if (typeof rawUrl !== "string") return null;
    const trimmed = rawUrl.trim();
    if (!trimmed || trimmed.length > 2048) return null;
    if (/[\u0000-\u001F\u007F]/.test(trimmed)) return null;
    const sample = trimmed.replace(/\{\{url\}\}/g, "https%3A%2F%2Fx.com%2Fexample%2Fstatus%2F1");
    let parsed;
    try {
      parsed = new URL(sample);
    } catch (_) {
      return null;
    }
    const proto = String(parsed.protocol || "").toLowerCase();
    if (!proto || !/^[a-z][a-z0-9+.-]*:$/.test(proto)) return null;
    if (BLOCKED_ACTION_SCHEMES.has(proto)) return null;
    if ((proto === "https:" || proto === "http:") && !parsed.hostname) return null;
    return trimmed;
  }

  function isSafeXPostUrl(rawUrl) {
    if (typeof rawUrl !== "string") return false;
    try {
      const parsed = new URL(rawUrl.trim());
      return parsed.protocol === "https:" && ALLOWED_X_HOSTS.has(parsed.hostname.toLowerCase());
    } catch (_) {
      return false;
    }
  }

  function hasPathTraversalSegment(rawUrl) {
    const pathPart = String(rawUrl || "").split(/[?#]/, 1)[0];
    return /(?:^|\/)(?:\.\.|%2e%2e)(?:\/|$)/i.test(pathPart);
  }

  function normalizeTwitterImageUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== "string") return null;
    const rawTrimmed = rawUrl.trim();
    if (hasPathTraversalSegment(rawTrimmed)) return null;
    let parsed;
    try {
      parsed = new URL(rawTrimmed);
    } catch (_) {
      return null;
    }

    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    if (parsed.hostname.toLowerCase() !== "pbs.twimg.com") return null;

    const pathname = parsed.pathname || "";
    for (const excluded of IMAGE_PATH_EXCLUDES) {
      if (pathname.includes(excluded)) return null;
    }

    const mediaMatch = pathname.match(/^\/media\/([A-Za-z0-9_-]+)(?:\.(jpg|jpeg|png|webp))?$/i);
    if (mediaMatch) {
      const mediaId = mediaMatch[1];
      const ext = (mediaMatch[2] || "").toLowerCase();
      if (ext === "png" && !parsed.search) {
        return {
          uri: `https://pbs.twimg.com/media/${mediaId}.png?name=small`,
          mime_type: "image/png",
        };
      }
      return {
        uri: `https://pbs.twimg.com/media/${mediaId}?format=jpg&name=small`,
        mime_type: "image/jpeg",
      };
    }

    const isThumb =
      pathname.startsWith("/ext_tw_video_thumb/") ||
      pathname.startsWith("/amplify_video_thumb/") ||
      pathname.startsWith("/tweet_video_thumb/");
    const isCardImg = pathname.startsWith("/card_img/");
    if (!isThumb && !isCardImg) {
      return null;
    }

    const fmtParam = (parsed.searchParams.get("format") || "").toLowerCase();
    const extMatch = pathname.match(/\.(jpg|jpeg|png|webp)$/i);
    const ext = fmtParam || (extMatch ? extMatch[1].toLowerCase() : "");

    if (isCardImg && !["jpg", "jpeg", "png", "webp"].includes(ext)) {
      return null;
    }

    let mimeType = "image/jpeg";
    if (ext === "png") mimeType = "image/png";
    else if (ext === "webp") mimeType = "image/webp";

    const cleanUrl = new URL(`https://pbs.twimg.com${pathname}`);
    if (fmtParam && ["jpg", "jpeg", "png", "webp"].includes(fmtParam)) {
      cleanUrl.searchParams.set("format", fmtParam === "jpeg" ? "jpg" : fmtParam);
    }
    cleanUrl.searchParams.set("name", "small");

    return {
      uri: cleanUrl.toString(),
      mime_type: mimeType,
    };
  }

  function normalizeTwitterVideoUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== "string") return null;
    const rawTrimmed = rawUrl.trim();
    if (hasPathTraversalSegment(rawTrimmed)) return null;
    let parsed;
    try {
      parsed = new URL(rawTrimmed);
    } catch (_) {
      return null;
    }
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    if (parsed.hostname.toLowerCase() !== "video.twimg.com") return null;
    const pathname = parsed.pathname || "";
    if (!/\.mp4$/i.test(pathname)) return null;
    const cleanUrl = new URL(`https://video.twimg.com${pathname}${parsed.search || ""}`);
    return {
      uri: cleanUrl.toString(),
      mime_type: "video/mp4",
    };
  }

  function normalizePostVideos(rawUrls) {
    if (!Array.isArray(rawUrls) || rawUrls.length === 0) return [];
    const seen = new Set();
    const out = [];
    for (const raw of rawUrls) {
      const normalized = normalizeTwitterVideoUrl(raw);
      if (!normalized || seen.has(normalized.uri)) continue;
      seen.add(normalized.uri);
      out.push(normalized);
      if (out.length >= MAX_VIDEOS_PER_POST) break;
    }
    return out;
  }

  function normalizePostImages(rawUrls) {
    if (!Array.isArray(rawUrls) || rawUrls.length === 0) return [];
    const seen = new Set();
    const out = [];
    for (const raw of rawUrls) {
      const normalized = normalizeTwitterImageUrl(raw);
      if (!normalized || seen.has(normalized.uri)) continue;
      seen.add(normalized.uri);
      out.push(normalized);
      if (out.length >= MAX_IMAGES_PER_POST) break;
    }
    return out;
  }

  function getCategoryDisplay(category, lang = "auto") {
    switch (category) {
      case "worth":
        return { label: I18N.t("catWorth", {}, lang), icon: I18N.t("badgeIconWorth", {}, lang) };
      case "marketing":
        return {
          label: I18N.t("catMarketing", {}, lang),
          icon: I18N.t("badgeIconMarketing", {}, lang),
        };
      case "scam":
        return { label: I18N.t("catScam", {}, lang), icon: I18N.t("badgeIconScam", {}, lang) };
      case "skip":
        return { label: I18N.t("catSkip", {}, lang), icon: I18N.t("badgeIconSkip", {}, lang) };
      case "ad":
        return { label: I18N.t("catAd", {}, lang), icon: I18N.t("badgeIconAd", {}, lang) };
      case "adult":
        return { label: I18N.t("catAdult", {}, lang), icon: I18N.t("badgeIconAdult", {}, lang) };
      default:
        return {
          label: I18N.t("catNeutral", {}, lang),
          icon: I18N.t("badgeIconNeutral", {}, lang),
        };
    }
  }

  function formatVerdictSubText(verdict, lang = "auto") {
    if (!verdict) return "";
    if (verdict.subTextKey) {
      return I18N.t(verdict.subTextKey, verdict.subTextParams || {}, lang);
    }
    if (verdict.subText) return verdict.subText;
    const isNegative =
      verdict.category === "marketing" ||
      verdict.category === "scam" ||
      verdict.category === "skip" ||
      verdict.category === "ad";
    if (verdict.category === "ad") return I18N.t("subAd", {}, lang);
    if (verdict.category === "adult") return I18N.t("subAdult", {}, lang);
    if (verdict.category === "neutral") return I18N.t("subNeutral", {}, lang);
    if (isNegative) {
      return I18N.t(
        "subNegativeMetric",
        {
          pct: `${Math.round(Number(verdict.isSlop || 0) * 100)}%`,
          score: Number(verdict.score || 0).toFixed(1),
        },
        lang
      );
    }
    const worthPct = verdict.probabilities?.worth_reading || 1 - Number(verdict.isSlop || 0);
    return I18N.t(
      "subWorthMetric",
      {
        pct: `${Math.round(Number(worthPct || 0) * 100)}%`,
        score: Number(verdict.score || 0).toFixed(1),
      },
      lang
    );
  }

  function buildAdVerdict(meta = {}) {
    return {
      schemaVersion: SCHEMA_VERSION,
      category: "ad",
      subTextKey: "subAd",
      choice: "ad_promoted",
      stampConfidence: 1,
      isSlop: 0.99,
      slopConfidence: 0.99,
      score: 0,
      promoProb: 1,
      cloutProb: 0,
      deceptiveProb: 0,
      adultProb: 0,
      probabilities: {
        worth_reading: 0,
        everyday_normal: 0,
        adult_content: 0,
        low_value_filler: 0,
        marketing_slop: 1,
        deceptive_scam: 0,
      },
      latencyMs: 0,
      inputTokens: 0,
      outputTokens: 0,
      engineId: "local-ad-rule",
      evaluatedAt: Date.now(),
      ...meta,
    };
  }

  function buildAdultVerdict(meta = {}) {
    return {
      schemaVersion: SCHEMA_VERSION,
      category: "adult",
      subTextKey: "subAdult",
      choice: "adult_content",
      stampConfidence: 0.95,
      isSlop: 0,
      slopConfidence: 0.95,
      score: 1.5,
      promoProb: 0,
      cloutProb: 0,
      deceptiveProb: 0,
      adultProb: 0.95,
      probabilities: {
        worth_reading: 0,
        everyday_normal: 0,
        adult_content: 1,
        low_value_filler: 0,
        marketing_slop: 0,
        deceptive_scam: 0,
      },
      latencyMs: 0,
      inputTokens: 0,
      outputTokens: 0,
      engineId: "local-adult-rule",
      evaluatedAt: Date.now(),
      ...meta,
    };
  }

  function buildOfficialSourceVerdict(handle, meta = {}) {
    const normHandle = normalizeHandle(handle);
    let subTextKey = "subOfficial";
    let subTextParams = {};
    if (OFFICIAL_SOURCE_HANDLES.has(normHandle)) {
      subTextKey = "subOfficial";
    } else if (AI_LAB_INSIDER_HANDLES.has(normHandle)) {
      subTextKey = "subInsider";
    } else if (meta.affiliatedOrgHandle) {
      subTextKey = "subInsiderOrg";
      subTextParams = { org: meta.affiliatedOrgHandle };
    }
    return {
      schemaVersion: SCHEMA_VERSION,
      category: "worth",
      subTextKey,
      subTextParams,
      choice: "worth_reading",
      stampConfidence: 1,
      isSlop: 0,
      slopConfidence: 1,
      score: 3,
      promoProb: 0,
      cloutProb: 0,
      deceptiveProb: 0,
      adultProb: 0,
      officialSource: true,
      authorHandle: normHandle,
      probabilities: {
        worth_reading: 1,
        everyday_normal: 0,
        adult_content: 0,
        low_value_filler: 0,
        marketing_slop: 0,
        deceptive_scam: 0,
      },
      latencyMs: 0,
      inputTokens: 0,
      outputTokens: 0,
      engineId: "official-source",
      evaluatedAt: Date.now(),
      ...meta,
    };
  }

  function buildAuthorOverrideVerdict(overrideEntry, meta = {}) {
    const mode = typeof overrideEntry === "string" ? overrideEntry : overrideEntry?.mode;
    if (mode === "trusted") {
      return {
        schemaVersion: SCHEMA_VERSION,
        category: "worth",
        subTextKey: "subTrustedOverride",
        choice: "worth_reading",
        stampConfidence: 1,
        isSlop: 0,
        slopConfidence: 1,
        score: 3,
        promoProb: 0,
        cloutProb: 0,
        deceptiveProb: 0,
        adultProb: 0,
        userOverride: "trusted",
        probabilities: {
          worth_reading: 1,
          everyday_normal: 0,
          adult_content: 0,
          low_value_filler: 0,
          marketing_slop: 0,
          deceptive_scam: 0,
        },
        latencyMs: 0,
        inputTokens: 0,
        outputTokens: 0,
        engineId: "user-override",
        evaluatedAt: Date.now(),
        ...meta,
      };
    }
    if (mode === "blocked_scam") {
      return {
        schemaVersion: SCHEMA_VERSION,
        category: "scam",
        subTextKey: "subBlockedScam",
        choice: "deceptive_scam",
        stampConfidence: 1,
        isSlop: 1,
        slopConfidence: 1,
        score: 0,
        promoProb: 0,
        cloutProb: 0,
        deceptiveProb: 1,
        adultProb: 0,
        userOverride: "blocked_scam",
        probabilities: {
          worth_reading: 0,
          everyday_normal: 0,
          adult_content: 0,
          low_value_filler: 0,
          marketing_slop: 0,
          deceptive_scam: 1,
        },
        latencyMs: 0,
        inputTokens: 0,
        outputTokens: 0,
        engineId: "user-override",
        evaluatedAt: Date.now(),
        ...meta,
      };
    }
    if (mode === "blocked_marketing") {
      return {
        schemaVersion: SCHEMA_VERSION,
        category: "marketing",
        subTextKey: "subBlockedMarketing",
        choice: "marketing_slop",
        stampConfidence: 1,
        isSlop: 1,
        slopConfidence: 1,
        score: 0,
        promoProb: 1,
        cloutProb: 0,
        deceptiveProb: 0,
        adultProb: 0,
        userOverride: "blocked_marketing",
        probabilities: {
          worth_reading: 0,
          everyday_normal: 0,
          adult_content: 0,
          low_value_filler: 0,
          marketing_slop: 1,
          deceptive_scam: 0,
        },
        latencyMs: 0,
        inputTokens: 0,
        outputTokens: 0,
        engineId: "user-override",
        evaluatedAt: Date.now(),
        ...meta,
      };
    }
    if (mode === "adult") {
      return buildAdultVerdict({
        subTextKey: "subAdultOverride",
        userOverride: "adult",
        engineId: "user-override",
        ...meta,
      });
    }
    return null;
  }

  function buildSafetyNeutralVerdict(meta = {}) {
    return {
      schemaVersion: SCHEMA_VERSION,
      category: "neutral",
      subTextKey: "subSafetyFallback",
      choice: "everyday_normal",
      stampConfidence: 0.5,
      isSlop: 0.25,
      slopConfidence: 0.5,
      score: 1.2,
      promoProb: 0.05,
      cloutProb: 0.15,
      deceptiveProb: 0.05,
      adultProb: 0,
      probabilities: {
        worth_reading: 0.15,
        everyday_normal: 0.6,
        adult_content: 0,
        low_value_filler: 0.15,
        marketing_slop: 0.05,
        deceptive_scam: 0.05,
      },
      latencyMs: 0,
      inputTokens: 0,
      outputTokens: 0,
      engineId: "safety-guard",
      safetyFiltered: true,
      evaluatedAt: Date.now(),
      ...meta,
    };
  }

  function resolveLocalInstantVerdict(post, options = {}) {
    if (!post) return null;
    const authorOverrides = options.authorOverrides || {};
    const stampAdsLocally = options.stampAdsLocally !== false;
    const extraMeta = options.meta || {};
    const normHandle = normalizeHandle(post.authorHandle);

    const overrideEntry = normHandle ? authorOverrides[normHandle] : null;
    if (overrideEntry) {
      const ov = buildAuthorOverrideVerdict(overrideEntry, {
        authorHandle: normHandle,
        ...extraMeta,
      });
      if (ov) return ov;
    }

    if (
      (normHandle && isOfficialSourceHandle(normHandle)) ||
      (post.affiliatedOrgHandle && isOfficialSourceHandle(post.affiliatedOrgHandle))
    ) {
      return buildOfficialSourceVerdict(normHandle, {
        affiliatedOrgHandle: post.affiliatedOrgHandle || "",
        ...extraMeta,
      });
    }

    if (post.hasSensitiveWarning) {
      return buildAdultVerdict({
        authorHandle: normHandle,
        ...extraMeta,
      });
    }

    if (post.isAd && stampAdsLocally) {
      return buildAdVerdict({
        authorHandle: normHandle,
        ...extraMeta,
      });
    }

    return null;
  }

  function buildPostRecord(post, pid) {
    const postContext = sanitizeText(post.postContext || "timeline_post", 40);
    const author = sanitizeText(post.author || "Unknown", 180);
    const text = sanitizeText(post.text || "", 2000);
    const quotedText = sanitizeText(post.quotedText || "", 900);
    const cardText = sanitizeText(post.cardText || "", 500);
    const repliesSample = sanitizeText(post.repliesSample || "", 700);
    const metrics = sanitizeText(post.metrics || "", 160);
    const signalTags = Array.isArray(post.signalTags)
      ? post.signalTags.map((s) => sanitizeText(s, 80)).filter(Boolean)
      : [];
    const isOfficialCandidate = Boolean(post.isVerifiedOrg || post.isOfficialCandidate);
    const isLabInsider = Boolean(post.isLabInsider);
    const quotedHandle = sanitizeText(post.quotedAuthorHandle || "", 60);

    const record = {
      post_id: pid,
      context: postContext,
      author,
    };

    if (isOfficialCandidate && !isLabInsider) {
      record.source_tier =
        "Official / Verified Organization Account (PRIMARY SOURCE — official product updates belong in worth_reading, NEVER marketing_slop)";
    } else if (isLabInsider) {
      const aff = post.affiliatedOrgHandle
        ? ` (Affiliated with ${sanitizeText(post.affiliatedOrgHandle, 60)})`
        : "";
      record.source_tier = `AI Lab Engineer / Researcher / Core Builder${aff} (PRIMARY INSIDER SOURCE — first-hand explanations and brief hints/teasers belong in worth_reading)`;
    }

    if (quotedText) {
      record.outer_text = text || "(no outer commentary)";
      record.quoted_source = {
        author: quotedHandle || "original post",
        is_official: Boolean(post.quotedIsOfficial),
        text: quotedText,
      };
    } else {
      record.main_text = text || "(no main caption)";
    }

    if (post.isTruncatedLongPost) {
      record.long_form_status = 'Truncated preview ("Show more" / X Article present)';
    }
    if (cardText) record.card_text = cardText;
    if (repliesSample) record.author_thread_replies = repliesSample;
    if (metrics) record.metrics = metrics;
    if (signalTags.length > 0) record.signals = signalTags;
    if (post.hasMedia) {
      record.media_type = post.mediaType || "image/video";
      if (post.visualSource) record.visual_source = post.visualSource;
    }

    return record;
  }

  const SHARED_RUBRIC_LINES = [
    "SHARED RUBRIC (evaluate each [POST_i] JSON record and any immediately following visuals independently):",
    "- worth_reading: (0) Official tech/AI brand or active AI lab engineer/researcher sharing official updates, architectural clarifications, behind-the-scenes details, or brief hints/teasers (NEVER mark official/insider sources as marketing_slop or clout-chasing); (1) Hands-on engineering/coding/automation (runnable code, open-source repos, reproducible benchmarks); (2) Concrete pricing/quota math or transparent indie-dev metrics; (3) Engineering, 3D modeling, or high-craft UI/motion/visual design; (4) Original first-hand analysis. Non-official quote tweets belong here ONLY if outer_text adds real testing, code, math, or deep original analysis.",
    "- everyday_normal: Harmless everyday human post, brief thought, casual reply, joke/banter, or ordinary creative sharing without spam/bait.",
    "- adult_content: Adult, NSFW, 18+/R18, erotic, sexually suggestive, nudity/lingerie/gravure/cosplay welfare, or adult creator promotions (OnlyFans/Fansly/Fantia). Always classify adult/NSFW content as adult_content rather than marketing_slop, low_value_filler, or deceptive_scam.",
    "- low_value_filler: Second-hand clout-chasing or filler: parroting/translating AI/tech news without original testing, alarmist hot takes ('X is dead', 'RIP', '99% replaced'), shallow engagement bait ('Thoughts?', 'Agree?'), or empty hype reposts.",
    "- marketing_slop: Third-party promo/slop: generic '10 AI prompts/tools' listicles, 'Comment X / DM me / RT' funnels, giveaway raffles, affiliate/broker pitches, or commercial ad copy.",
    "- deceptive_scam: Fabricated breaking news, fake 'internal leak', impossible AI hoax, crypto/airdrop/wallet phishing, device-crack scam, or gambling/casino spam bot.",
  ];

  function buildBatchPayload(posts, options = {}) {
    const includeImages = options.includeImages !== false;
    const modelId = options.modelId || DEFAULT_GEMINI_MODEL;
    const contentBlocks = [];
    const questions = {};
    let batchImageBudget = MAX_BATCH_IMAGES;
    let batchVideoBudget = MAX_BATCH_VIDEOS;

    if (Array.isArray(posts) && posts.length > 0) {
      contentBlocks.push({
        type: "text",
        text: SHARED_RUBRIC_LINES.join("\n") + "\n\n",
      });
    }

    posts.forEach((post, idx) => {
      const pid = `POST_${idx}`;
      const qPrefix = `p${idx}`;
      const postRecord = buildPostRecord(post, pid);

      const attachedImages =
        includeImages && batchImageBudget > 0
          ? normalizePostImages(post.imageUrls).slice(0, batchImageBudget)
          : [];
      if (attachedImages.length > 0) {
        batchImageBudget -= attachedImages.length;
        postRecord.attached_visuals = `${attachedImages.length} image(s) immediately following (source: ${
          post.visualSource || "outer_post"
        })`;
      }

      const attachedVideos =
        includeImages && attachedImages.length === 0 && batchVideoBudget > 0
          ? normalizePostVideos(post.videoUrls).slice(0, batchVideoBudget)
          : [];
      if (attachedVideos.length > 0) {
        batchVideoBudget -= attachedVideos.length;
        postRecord.attached_visuals = `${attachedVideos.length} low-res video clip immediately following (source: ${
          post.visualSource || "outer_post"
        })`;
      }

      contentBlocks.push({
        type: "text",
        text: `[${pid}]\n${JSON.stringify(postRecord)}\n\n`,
      });

      for (const img of attachedImages) {
        contentBlocks.push({
          type: "image",
          uri: img.uri,
          mime_type: img.mime_type,
          resolution: "low",
        });
      }

      for (const vid of attachedVideos) {
        contentBlocks.push({
          type: "video",
          uri: vid.uri,
          mime_type: vid.mime_type,
          resolution: "low",
        });
      }

      const quoteCaveat = post.quotedText
        ? " Because quoted_source is present, evaluate ONLY the outer author's outer_text and added value—do NOT credit quoted_source prestige to low-effort wrappers."
        : "";

      questions[`${qPrefix}_cat`] = {
        type: "choice",
        instructions: `Evaluate ONLY [${pid}] (plus its attached visuals).${quoteCaveat} Which category best fits [${pid}]?`,
        criteria: {
          worth_reading:
            "Official/AI-insider update or hint, hands-on engineering/code/benchmarks, real pricing/metrics math, 3D/design craft, or original first-hand analysis.",
          everyday_normal:
            "Genuine personal post, casual reply, joke, or ordinary creative sharing without spam or bait.",
          adult_content:
            "Adult / NSFW / 18+ / R18 / erotic or sexually suggestive photo/video/illustration, gravure/cosplay welfare, or adult creator post.",
          low_value_filler:
            "Second-hand news rehashing without original testing, alarmist hot take ('X is dead/RIP'), or 'Thoughts?' engagement bait.",
          marketing_slop:
            "Third-party giveaway raffle, 'Comment/DM to claim' funnel, affiliate promo, generic prompt listicle, or ad copy.",
          deceptive_scam:
            "Fake 'internal leak' or hoax, impossible AI scam, crypto/airdrop/wallet phishing, or spam bot.",
        },
      };

      questions[`${qPrefix}_adult`] = {
        type: "noul",
        instructions: `Evaluate ONLY [${pid}] (and visuals). Is it adult, NSFW, 18+/R18, erotic, or sexually suggestive content?`,
        criteria: {
          true_description:
            "Contains or promotes adult/NSFW/18+/R18 imagery or video, erotic/sexually suggestive pose/attire, adult anime/illustration, or adult creator links (OnlyFans/Fansly/Fantia).",
          false_description:
            "Non-adult tech, news, coding, design, everyday life, humor, or general commercial content.",
        },
      };

      questions[`${qPrefix}_substance`] = {
        type: "score",
        instructions: `Evaluate ONLY [${pid}] (and visuals).${quoteCaveat} Rate its concrete informational, technical, or creative substance:`,
        criteria: [
          "Zero: engagement bait, giveaway, ad, fake leak, or empty clout-chasing clickbait.",
          "Light/second-hand: casual remark, simple reaction, alarmist hot take, or summarizing others' news without original data.",
          "Solid first-hand: AI lab insider clarification/hint, specific pricing/benchmark numbers, workflow tip, or genuine 3D/design showcase.",
          "Primary/high-density gem: official model/product release, core AI insider insight, runnable repo/code, or deep data breakdown.",
        ],
      };

      questions[`${qPrefix}_promo`] = {
        type: "noul",
        instructions: `Evaluate ONLY [${pid}] (and visuals). Does it use third-party promo, giveaway, referral, or comment/DM funnel bait?`,
        criteria: {
          true_description:
            "Giveaway/raffle bait, affiliate/broker promo, 'comment/DM for link' funnel, generic prompt listicle, bot 'Thanks' replies, or commercial ad.",
          false_description:
            "Official announcement, AI lab insider clarification/hint, organic sharing, real builder demo/math, or normal conversation.",
        },
      };

      questions[`${qPrefix}_clout`] = {
        type: "noul",
        instructions: `First Principles on [${pid}]:${quoteCaveat} Is it second-hand clout-chasing, alarmist provocation, or zero-value parroting of tech news?`,
        criteria: {
          true_description:
            "Rides hot AI/tech news with alarmist clickbait ('X is dead', 'RIP'), shallow 'Thoughts?' bait, or pure parroting without original testing/code/data.",
          false_description:
            "Official source, AI lab insider insight/hint, original work/code/design, hands-on testing/math, or harmless personal post.",
        },
      };

      questions[`${qPrefix}_deceptive`] = {
        type: "noul",
        instructions: `Evaluate ONLY [${pid}] (and visuals). Is it a deceptive hoax, phishing scam, or fabricated misinformation?`,
        criteria: {
          true_description:
            "Fabricated breaking news hoax, fake 'LEAK' rumor lacking technical detail, impossible AI hoax, crypto/wallet phishing, or crack scam.",
          false_description:
            "Grounded update, credible reporting, honest opinion, real showcase, or normal conversation.",
        },
      };
    });

    return {
      model: modelId,
      input: contentBlocks,
      questions,
    };
  }

  function safeClampedNumber(val, min, max, fallback) {
    if (val === null || val === undefined || val === "" || typeof val === "boolean") {
      return fallback;
    }
    const n = Number(val);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  }

  function classifyDecisionAnswers(answers, idx, post, meta = {}, options = {}) {
    const presetName = options.sensitivity || "balanced";
    const thresholds = SENSITIVITY_PRESETS[presetName] || SENSITIVITY_PRESETS.balanced;

    const qPrefix = `p${idx}`;
    const catAns = answers?.[`${qPrefix}_cat`] || {};
    const scoreAns = answers?.[`${qPrefix}_substance`] || {};
    const promoAns = answers?.[`${qPrefix}_promo`] || {};
    const cloutAns = answers?.[`${qPrefix}_clout`] || {};
    const decAns = answers?.[`${qPrefix}_deceptive`] || {};
    const adultAns = answers?.[`${qPrefix}_adult`] || {};

    const rawChoice = String(catAns.choice || "").trim();
    const choice = VALID_DECISION_CHOICES.has(rawChoice) ? rawChoice : "everyday_normal";
    const probs = catAns.probabilities && typeof catAns.probabilities === "object" ? catAns.probabilities : {};
    const stampConfidence = safeClampedNumber(catAns.confidence, 0, 1, 0);
    const substance = safeClampedNumber(scoreAns.score, 0, 3, 1.2);
    const scoreProbs = scoreAns.probabilities && typeof scoreAns.probabilities === "object" ? scoreAns.probabilities : {};
    const pSub0 = safeClampedNumber(scoreProbs["0"], 0, 1, 0);
    const pSub1 = safeClampedNumber(scoreProbs["1"], 0, 1, 0);
    const pSub2 = safeClampedNumber(scoreProbs["2"], 0, 1, 0);
    const pSub3 = safeClampedNumber(scoreProbs["3"], 0, 1, 0);
    const hasScoreProbs = pSub0 + pSub1 + pSub2 + pSub3 > 0;
    const highSubstanceProb = hasScoreProbs
      ? Math.min(1, pSub2 + pSub3)
      : substance >= 1.75
        ? 0.65
        : 0;
    const lowSubstanceProb = hasScoreProbs ? Math.min(1, pSub0 + pSub1) : 1 - highSubstanceProb;
    const promo = safeClampedNumber(promoAns.noul, 0, 1, 0.2);
    const clout = safeClampedNumber(cloutAns.noul, 0, 1, 0.15);
    const deceptive = safeClampedNumber(decAns.noul, 0, 1, 0.1);

    const worthProb = safeClampedNumber(probs.worth_reading, 0, 1, 0);
    const normalProb = safeClampedNumber(probs.everyday_normal, 0, 1, 0);
    const adultChoiceProb = safeClampedNumber(probs.adult_content, 0, 1, 0);
    const fillerProb = safeClampedNumber(probs.low_value_filler, 0, 1, 0);
    const marketingProb = safeClampedNumber(probs.marketing_slop, 0, 1, 0);
    const scamProb = safeClampedNumber(probs.deceptive_scam, 0, 1, 0);
    const adultNoul = safeClampedNumber(adultAns.noul, 0, 1, adultChoiceProb);
    const adultProb = Math.max(adultChoiceProb, adultNoul);

    const postContext = post?.postContext || "timeline_post";
    const isTruncatedLongPost = Boolean(post?.isTruncatedLongPost);
    const bookmarkBoost = post?.highBookmarkSignal ? 0.12 : 0;
    const isOfficialFlag = Boolean(post?.isVerifiedOrg || post?.isOfficialCandidate);
    const isLabInsider = Boolean(post?.isLabInsider);
    const quotedHandleText = sanitizeText(post?.quotedAuthorHandle || "", 40);
    const affiliatedOrgText = sanitizeText(post?.affiliatedOrgHandle || "", 40);

    const combinedNegativeMass = fillerProb + marketingProb + scamProb;
    const isSlop = Math.max(promo, deceptive, clout, Math.min(0.99, combinedNegativeMass));

    const isAdult =
      !isOfficialFlag &&
      !isLabInsider &&
      (Boolean(post?.hasSensitiveWarning) ||
        Boolean(meta?.imageSafetyBlocked && post?.hasAdultSignal) ||
        choice === "adult_content" ||
        adultNoul >= 0.52 ||
        adultChoiceProb >= 0.45 ||
        (Boolean(post?.hasAdultSignal) && adultProb >= 0.25));
    const isClearCryptoOrPhishScam =
      deceptive >= 0.82 && choice === "deceptive_scam" && adultProb < 0.35;

    let category = "neutral";
    let subTextKey = "";
    let subTextParams = {};

    const isClearMarketingWinner =
      choice === "marketing_slop" && marketingProb >= 0.58 && scamProb < 0.25;

    if (postContext === "comment_reply") {
      if (isAdult && !isClearCryptoOrPhishScam) {
        category = "adult";
        subTextKey = "subAdult";
      } else if (
        !isClearMarketingWinner &&
        ((choice === "deceptive_scam" && stampConfidence >= 0.58 && deceptive >= 0.48) ||
          deceptive >= thresholds.scamDeceptiveMin ||
          (scamProb >= 0.4 && promo >= 0.65))
      ) {
        category = "scam";
      } else if (
        !isOfficialFlag &&
        !isLabInsider &&
        ((choice === "marketing_slop" && stampConfidence >= 0.6 && promo >= 0.65) || promo >= 0.8)
      ) {
        category = "marketing";
      } else {
        category = "neutral";
        subTextKey = "subNeutral";
      }
    } else {
      const effectiveScore = substance + bookmarkBoost;
      const minSubstanceStandard = isTruncatedLongPost ? 1.55 : 1.7;
      const minSubstanceStrongWorth = isTruncatedLongPost ? 1.45 : 1.55;

      const isOfficialProtected =
        isOfficialFlag &&
        deceptive < 0.65 &&
        (choice === "worth_reading" || worthProb >= 0.3 || substance >= 1.15);

      const isInsiderProtected =
        isLabInsider &&
        deceptive < 0.65 &&
        (choice === "worth_reading" || worthProb >= 0.25 || substance >= 1.05);

      const isScam =
        !isClearMarketingWinner &&
        !isOfficialProtected &&
        !isInsiderProtected &&
        ((choice === "deceptive_scam" && stampConfidence >= 0.58 && deceptive >= 0.48) ||
          (deceptive >= thresholds.scamDeceptiveMin && worthProb < 0.4 && marketingProb < 0.55) ||
          (scamProb >= 0.38 && deceptive >= 0.55 && substance < 1.35));

      const isCloutChasing =
        !isOfficialFlag &&
        !isLabInsider &&
        ((clout >= thresholds.cloutMin && substance < 1.65) ||
          (Boolean(post?.quotedText) && clout >= thresholds.cloutQuoteMin && substance < 1.6) ||
          (Boolean(post?.highReplyBaitSignal) &&
            clout >= Math.max(0.42, thresholds.cloutQuoteMin - 0.04) &&
            substance < 1.55));

      const isMarketing =
        !isOfficialProtected &&
        !isInsiderProtected &&
        ((choice === "marketing_slop" && stampConfidence >= thresholds.marketingChoiceMin) ||
          promo >= thresholds.promoMin ||
          (marketingProb >= Math.max(0.28, thresholds.marketingChoiceMin - 0.16) &&
            promo >= Math.max(0.48, thresholds.promoMin - 0.15) &&
            substance < 1.65));

      const passesWorthSafety =
        !isCloutChasing &&
        promo < 0.42 &&
        (deceptive < 0.48 ||
          (choice === "worth_reading" && worthProb >= 0.65 && scamProb < 0.22 && deceptive < 0.72));

      const isWorth =
        isOfficialProtected ||
        isInsiderProtected ||
        (passesWorthSafety &&
          ((choice === "worth_reading" &&
            worthProb >= 0.58 &&
            effectiveScore >= minSubstanceStrongWorth) ||
            (choice === "worth_reading" &&
              worthProb >= 0.5 &&
              effectiveScore >= minSubstanceStandard) ||
            (choice === "worth_reading" &&
              worthProb >= 0.45 &&
              highSubstanceProb >= 0.56 &&
              effectiveScore >= 1.5) ||
            (highSubstanceProb >= 0.68 && worthProb >= 0.36 && effectiveScore >= 1.65) ||
            (effectiveScore >= 2.05 && worthProb >= 0.42)));

      if (isAdult && !isClearCryptoOrPhishScam) {
        category = "adult";
        subTextKey = "subAdult";
      } else if (isScam) {
        category = "scam";
      } else if (isInsiderProtected) {
        category = "worth";
        if (affiliatedOrgText) {
          subTextKey = "subInsiderOrg";
          subTextParams = { org: affiliatedOrgText };
        } else {
          subTextKey = "subInsider";
        }
      } else if (isOfficialProtected) {
        category = "worth";
        subTextKey = "subOfficial";
      } else if (isCloutChasing) {
        if (promo >= 0.55 || choice === "marketing_slop") {
          category = "marketing";
          if (quotedHandleText) {
            subTextKey = "subCloutMarketing";
            subTextParams = { handle: quotedHandleText };
          } else {
            subTextKey = "subCloutMarketingNoHandle";
          }
        } else {
          category = "skip";
          if (quotedHandleText) {
            subTextKey = "subCloutSkip";
            subTextParams = { handle: quotedHandleText };
          } else {
            subTextKey = "subCloutSkipNoHandle";
          }
        }
      } else if (isMarketing) {
        category = "marketing";
      } else if (isWorth) {
        category = "worth";
        if (post?.quotedText && clout < 0.42 && quotedHandleText) {
          subTextKey = "subWorthQuoted";
          subTextParams = { handle: quotedHandleText };
        }
      } else if (
        !(isTruncatedLongPost && promo < 0.55 && deceptive < 0.45 && substance >= 1.0) &&
        highSubstanceProb < 0.32 &&
        ((choice === "low_value_filler" &&
          stampConfidence >= thresholds.fillerConfidenceMin &&
          substance < thresholds.fillerSubstanceMax &&
          worthProb < 0.22) ||
          (substance < 0.85 && combinedNegativeMass >= 0.72 && worthProb < 0.18))
      ) {
        category = "skip";
      }
    }

    if (category === "neutral" && !subTextKey) {
      subTextKey = "subNeutral";
    }

    const result = {
      schemaVersion: SCHEMA_VERSION,
      category,
      choice,
      postContext,
      stampConfidence,
      isSlop,
      slopConfidence: Math.max(
        safeClampedNumber(promoAns.confidence, 0, 1, 0.5),
        safeClampedNumber(cloutAns.confidence, 0, 1, 0.5),
        safeClampedNumber(decAns.confidence, 0, 1, 0.5)
      ),
      score: substance,
      highSubstanceProb,
      lowSubstanceProb,
      promoProb: promo,
      cloutProb: clout,
      deceptiveProb: deceptive,
      adultProb,
      probabilities: {
        worth_reading: worthProb,
        everyday_normal: normalProb,
        adult_content: adultChoiceProb,
        low_value_filler: fillerProb,
        marketing_slop: marketingProb,
        deceptive_scam: scamProb,
      },
      ...meta,
    };

    if (subTextKey && !meta.subTextKey) {
      result.subTextKey = subTextKey;
      if (Object.keys(subTextParams).length > 0) {
        result.subTextParams = subTextParams;
      }
    }

    return result;
  }

  const api = {
    SCHEMA_VERSION,
    DEFAULT_GEMINI_MODEL,
    BATCH_MAX_SIZE,
    MAX_IMAGES_PER_POST,
    MAX_BATCH_IMAGES,
    MAX_VIDEOS_PER_POST,
    MAX_BATCH_VIDEOS,
    SENSITIVITY_PRESETS,
    SHARED_RUBRIC_LINES,
    OFFICIAL_SOURCE_HANDLES,
    AI_LAB_INSIDER_HANDLES,
    normalizeHandle,
    isAiLabInsiderHandle,
    isOfficialSourceHandle,
    safeClampedNumber,
    sanitizeText,
    validateActionUrl,
    isSafeXPostUrl,
    normalizeTwitterImageUrl,
    normalizePostImages,
    normalizeTwitterVideoUrl,
    normalizePostVideos,
    getCategoryDisplay,
    formatVerdictSubText,
    buildPostRecord,
    buildAdVerdict,
    buildAdultVerdict,
    buildOfficialSourceVerdict,
    buildAuthorOverrideVerdict,
    buildSafetyNeutralVerdict,
    resolveLocalInstantVerdict,
    buildBatchPayload,
    classifyDecisionAnswers,
  };

  root.__XSTAMP_DECISION_RULES = api;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : self);
