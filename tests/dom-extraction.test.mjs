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
