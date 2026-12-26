import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

// Minimal fake browser globals so content.js exports pure test hooks without real DOM
globalThis.IntersectionObserver = class {
  observe() {}
  unobserve() {}
};
globalThis.MutationObserver = class {
  observe() {}
};

require("../src/shared/i18n.js");
require("../src/shared/handles.js");
require("../src/shared/decision-rules.js");
require("../src/content/content.js");

const hooks = globalThis.__XSTAMP_CONTENT_TEST_HOOKS;

function makeEl(tag, attrs = {}, text = "", children = []) {
  const el = {
    tagName: tag.toUpperCase(),
    attrs: { ...attrs },
    textContent: text,
    innerText: text,
    children,
    parentNode: null,
    classList: {
      set: new Set(String(attrs.class || "").split(/\s+/).filter(Boolean)),
      add(c) { this.set.add(c); },
      remove(c) { this.set.delete(c); },
      contains(c) { return this.set.has(c); },
    },
    getAttribute(k) { return this.attrs[k] ?? null; },
    closest(sel) {
      let cur = this;
      while (cur) {
        if (matchesSimple(cur, sel)) return cur;
        cur = cur.parentNode;
      }
      return null;
    },
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
    querySelectorAll(sel) {
      const out = [];
      const walk = (node) => {
        for (const ch of node.children || []) {
          if (matchesSimple(ch, sel)) out.push(ch);
          walk(ch);
        }
      };
      walk(this);
      return out;
    },
  };
  for (const ch of children) ch.parentNode = el;
  return el;
}

function matchesSimple(el, selectorList) {
  return selectorList.split(",").some((raw) => {
    const sel = raw.trim();
    if (!sel) return false;
    if (sel.startsWith(".")) return el.classList.contains(sel.slice(1));
    if (sel === 'a[href^="/"]') return el.tagName === "A" && String(el.getAttribute("href") || "").startsWith("/");
    if (sel === 'a[href*="/status/"]') return el.tagName === "A" && String(el.getAttribute("href") || "").includes("/status/");
    if (sel === "a[href]") return el.tagName === "A" && el.getAttribute("href") != null;
    if (sel === 'div[role="link"][tabindex="0"]') {
      return el.tagName === "DIV" && el.getAttribute("role") === "link" && el.getAttribute("tabindex") === "0";
    }
    if (sel === 'img[src*="pbs.twimg.com/profile_images/"]') {
      return el.tagName === "IMG" && String(el.getAttribute("src") || "").includes("pbs.twimg.com/profile_images/");
    }
    if (sel === 'div[dir="auto"]') return el.tagName === "DIV" && el.getAttribute("dir") === "auto";
    if (sel === "[data-post-avatar]") return el.getAttribute("data-post-avatar") !== null;
    const tid = sel.match(/^\[data-testid="([^"]+)"\]$/);
    if (tid) return el.getAttribute("data-testid") === tid[1];
    if (sel === "span" || sel === "div" || sel === "time" || sel === "video" || sel === "source") {
      return el.tagName === sel.toUpperCase();
    }
    return false;
  });
}

test("detectAdTweet flags promotedIndicator and Ad labels, NOT native video placementTracking", () => {
  const nativeVideoTweet = makeEl("article", { "data-testid": "tweet" }, "", [
    makeEl("div", { "data-testid": "placementTracking" }, "", [
      makeEl("div", { "data-testid": "videoPlayer" }, ""),
    ]),
    makeEl("div", { "data-testid": "tweetText" }, "Ad tech discussion in body text"),
  ]);
  assert.equal(hooks.detectAdTweet(nativeVideoTweet), false);

  const promotedTweet = makeEl("article", { "data-testid": "tweet" }, "", [
    makeEl("span", { "data-testid": "promotedIndicator" }, "Promoted"),
  ]);
  assert.equal(hooks.detectAdTweet(promotedTweet), true);

  const adLabelTweet = makeEl("article", { "data-testid": "tweet" }, "", [
    makeEl("span", {}, "Ad"),
  ]);
  assert.equal(hooks.detectAdTweet(adLabelTweet), true);
});

test("extractAuthorInfo cleans timestamps and detects gold org badge + quote source", () => {
  const userName = makeEl("div", { "data-testid": "User-Name" }, "Builder @builder · 3h", [
    makeEl("a", { href: "/builder" }, "Builder · 3h"),
    makeEl("svg", { "data-testid": "icon-verified", "aria-label": "Verified Organization" }, ""),
  ]);
  const quoteCard = makeEl("div", { role: "link", tabindex: "0" }, "", [
    makeEl("div", { "data-testid": "User-Name" }, "OpenAI @OpenAI", [
      makeEl("a", { href: "/OpenAI" }, "OpenAI"),
    ]),
    makeEl("a", { href: "/OpenAI/status/999888777" }, "link"),
  ]);
  const article = makeEl("article", { "data-testid": "tweet" }, "", [
    userName,
    makeEl("a", { href: "/builder/status/111222333" }, "", [makeEl("time", {}, "3h")]),
    quoteCard,
  ]);

  const info = hooks.extractAuthorInfo(article);
  assert.equal(info.authorHandle, "@builder");
  assert.equal(info.displayName, "Builder");
  assert.equal(info.isVerifiedOrg, true);

  const quoted = hooks.extractQuotedSourceInfo(article, "111222333");
  assert.equal(quoted.quotedAuthorHandle, "@OpenAI");
  assert.equal(quoted.quotedPostUrl, "https://x.com/OpenAI/status/999888777");
  assert.equal(quoted.quotedIsOfficial, true);
});

test("extractStructuredTextAndCards separates post text from a quoted Base UI card", () => {
  const quotedCard = makeEl("div", { role: "link", tabindex: "0" }, "", [
    makeEl("div", { "data-post-avatar": "true" }),
    makeEl("div", { dir: "auto" }, "Quoted post text"),
  ]);
  const article = makeEl("article", {}, "", [
    makeEl("div", { dir: "auto" }, "Main post text"),
    quotedCard,
  ]);

  assert.deepEqual(
    hooks.extractStructuredTextAndCards(article, "111222333", "", ""),
    { mainText: "Main post text", quotedText: "Quoted post text", cardText: "" },
  );
});

test("resolveAiTargetUrl cleanly interpolates preset templates and parseOpaqueLuminance ignores transparent alpha", () => {
  const url = hooks.resolveAiTargetUrl("https://x.com/OpenAI/status/12345");
  assert.equal(url, "https://chatgpt.com/?q=https%3A%2F%2Fx.com%2FOpenAI%2Fstatus%2F12345");

  assert.equal(hooks.parseOpaqueLuminance("rgba(0, 0, 0, 0)"), null);
  assert.equal(hooks.parseOpaqueLuminance("rgba(0, 0, 0, 0.02)"), null);
  assert.ok(hooks.parseOpaqueLuminance("rgb(255, 255, 255)") > 200);
  assert.ok(hooks.parseOpaqueLuminance("rgb(21, 32, 43)") < 50);
});

test("paid blue-check impersonator cannot spoof lab insider or official candidate via display name or handle keywords", () => {
  const impersonatorName = makeEl("div", { "data-testid": "User-Name" }, "OpenAI News @claude_tips_hq", [
    makeEl("a", { href: "/claude_tips_hq" }, "OpenAI News"),
    makeEl("svg", { "data-testid": "icon-verified", "aria-label": "Verified account" }, ""),
  ]);
  const impersonatorArticle = makeEl("article", { "data-testid": "tweet" }, "", [impersonatorName]);
  const fakeInfo = hooks.extractAuthorInfo(impersonatorArticle);
  assert.equal(fakeInfo.authorHandle, "@claude_tips_hq");
  assert.equal(fakeInfo.isVerifiedOrg, false);
  assert.equal(fakeInfo.isLabInsider, false);
  assert.equal(fakeInfo.isOfficialCandidate, false);

  // Genuine org-affiliated employee badge with org profile_images square avatar IS recognized
  const affiliateImg = makeEl("img", { src: "https://pbs.twimg.com/profile_images/123/openai.jpg" }, "");
  const affiliateLink = makeEl("a", { href: "/OpenAI" }, "", [affiliateImg]);
  const employeeName = makeEl("div", { "data-testid": "User-Name" }, "Alice @alice_eng", [
    makeEl("a", { href: "/alice_eng" }, "Alice"),
    makeEl("svg", { "data-testid": "icon-verified", "aria-label": "Verified account" }, ""),
    affiliateLink,
  ]);
  const employeeArticle = makeEl("article", { "data-testid": "tweet" }, "", [employeeName]);
  const realInfo = hooks.extractAuthorInfo(employeeArticle);
  assert.equal(realInfo.isLabInsider, true);
  assert.equal(realInfo.hasAffiliateBadge, true);
  assert.equal(realInfo.affiliatedOrgHandle, "@OpenAI");
});

test("outer Base UI post does not inherit author, statusId, ad flag, or Show More from quoted tweet card", () => {
  const quoteCard = makeEl("div", { role: "link", tabindex: "0" }, "", [
    makeEl("div", { "data-testid": "User-Name" }, "OpenAI @OpenAI", [
      makeEl("a", { href: "/OpenAI" }, "OpenAI"),
    ]),
    makeEl("a", { href: "/OpenAI/status/999000111" }, "", [makeEl("time", {}, "1h")]),
    makeEl("span", { "data-testid": "promotedIndicator" }, "Promoted"),
    makeEl("span", {}, "Show more"),
    makeEl("div", { dir: "auto" }, "Official release notes"),
  ]);
  const article = makeEl("article", {}, "", [
    makeEl("a", { href: "/hype_wrapper" }, "Hype Account"),
    makeEl("a", { href: "/hype_wrapper/status/222333444" }, "2m"),
    makeEl("div", { dir: "auto" }, "Insane!! Thoughts?"),
    quoteCard,
  ]);

  const author = hooks.extractAuthorInfo(article);
  assert.equal(author.authorHandle, "@hype_wrapper");
  assert.equal(author.isOfficialCandidate, false);

  const statusId = hooks.extractStatusId(article);
  assert.equal(statusId, "222333444");
  assert.equal(
    hooks.extractPostUrl(article, statusId, author.authorHandle),
    "https://x.com/hype_wrapper/status/222333444"
  );
  assert.equal(hooks.detectAdTweet(article), false);
  assert.equal(hooks.detectTruncatedLongPost(article), false);
});

test("detectAdTweet and detectTruncatedLongPost support multilingual X UI labels", () => {
  for (const label of ["廣告", "プロモーション", "광고", "Anzeige", "Sponsorisé", "Promocionado"]) {
    const adTweet = makeEl("article", { "data-testid": "tweet" }, "", [makeEl("span", {}, label)]);
    assert.equal(hooks.detectAdTweet(adTweet), true, `Expected ad label to match: ${label}`);
  }

  for (const label of ["顯示更多", "さらに表示", "더 보기", "Mehr anzeigen", "Voir plus", "Mostrar más"]) {
    const longTweet = makeEl("article", { "data-testid": "tweet" }, "", [makeEl("span", {}, label)]);
    assert.equal(hooks.detectTruncatedLongPost(longTweet), true, `Expected Show more label: ${label}`);
  }
});

test("isArticleRecycledForDifferentPost detects DOM reuse and buildCanonicalPostUrl sanitizes inputs", () => {
  const article = makeEl("article", { "data-testid": "tweet" }, "", [
    makeEl("a", { href: "/alice/status/555666777" }, "", [makeEl("time", {}, "5m")]),
  ]);
  assert.equal(hooks.isArticleRecycledForDifferentPost(article, "555666777"), false);
  assert.equal(hooks.isArticleRecycledForDifferentPost(article, "111222333"), true);
  assert.equal(hooks.isArticleRecycledForDifferentPost(article, "post_abc123"), true);

  assert.equal(
    hooks.buildCanonicalPostUrl("@@OpenAI", "12345"),
    "https://x.com/OpenAI/status/12345"
  );
  assert.equal(
    hooks.buildCanonicalPostUrl("../evil?x=1", "98765"),
    "https://x.com/i/status/98765"
  );
});
