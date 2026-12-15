<div align="center">

<img src="src/icons/icon-128.png" width="72" alt="X 夸唧盖章图标" />

# X 夸唧盖章（X Post Stamper）

给 X（Twitter）时间线实时鉴定 AI 营销号、二手蹭热度引用帖和诈骗帖的浏览器扩展。支持 Gemini Decisions（0 输出 Token）、OpenAI 兼容接口或本地 Ollama。

[![CI](https://github.com/dadada98hu/x-post-stamper/actions/workflows/ci.yml/badge.svg)](https://github.com/dadada98hu/x-post-stamper/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue?style=flat-square)](LICENSE)
[![Manifest V3](https://img.shields.io/badge/MV3-Chrome%20%7C%20Firefox%20%7C%20Safari-0ea5e9?style=flat-square)](#安装)
[![8 Languages](https://img.shields.io/badge/原生多语言-8%20种语言-8b5cf6?style=flat-square)](src/shared/i18n.js)

[English](README.md) · [简体中文](README.zh-CN.md)

<br />

<img src="docs/assets/demo-preview.png" width="100%" alt="X 夸唧盖章界面演示" />

</div>

---

## 为什么写这个插件

平时刷 X 看技术动态，大部分时间都在躲三种帖：“评论 AI 私信发你 10 个神级提示词”的引流帖、套着别人一手发布公告的二手蹭热度引用帖，还有各种加密空投钓鱼。

这个插件会在推文滚进视野时自动分批评分盖章：噪音帖淡化到 36% 不透明度（鼠标移上去恢复清晰），如果是蹭热度引用帖，**里面被引用的原帖会保持正常清晰度**，旁边附带一个 `看 @原帖 ↗` 按钮直接跳过去。

## 主要特性

- **默认 0 输出 Token 评分（`gemini-decision-1`）**：调用 Google Gemini Decisions API，不用让模型慢慢吐一大段 JSON，单次 prefill 直接给出 6 个维度概率（分类、0–3 干货度、营销率、蹭热度率、欺诈率、成人内容），用免费 Google AI Studio Key 就能跑；开启看图时只传 Twitter CDN 低清小图链接，不消耗本机上传带宽，单条触发 400 安全拦截会自动拆批改纯文本重试。
- **支持自由切换模型后端**：除 Gemini Decisions 外，也可直接填任意 OpenAI 兼容接口（OpenAI / OpenRouter / DeepSeek / Groq），或者连本机 Ollama / LM Studio 离线隐私运行，甚至纯开本地规则模式（零 API 请求）。
- **几个踩坑修出来的细节**：
  - 内置常见工程团队、开源项目名录（[`src/shared/handles.js`](src/shared/handles.js)）与金标认证组织识别，本地 `<5ms` 直接放行不耗额度；
  - 避开了 X 把普通原生视频也包在 `[data-testid="placementTracking"]` 里导致误判广告的坑；
  - 同时适配 X 旧版 `data-testid="tweet"` 和新版 Tailwind / Base UI DOM，自动跟随浅色/暗蓝/纯黑主题；
  - 点击印章看 6 维得分、复制链接或一键丢进 ChatGPT / Claude / Perplexity / 自定义 URL 模板（`{{url}}`）；长按或右键印章可记住该博主偏好并支持 JSON 导入导出。
- **8 种语言原生适配**：内置 English / 简体中文 / 繁體中文 / 日本語 / 한국어 / Deutsch / Français / Español，跟随浏览器自动切换，也可在设置页手选。

## 安装

需要 Node.js 20+（零第三方运行依赖，不用 `npm install`）：

```bash
git clone https://github.com/dadada98hu/x-post-stamper.git
cd x-post-stamper
npm run verify
```

也可以直接从 [Releases](https://github.com/dadada98hu/x-post-stamper/releases) 下载打好的 Chrome / Firefox / Safari ZIP 包。

- **Chrome / Edge / Brave / Arc**：打开 `chrome://extensions` 开启开发者模式 → 加载已解压的扩展程序 → 选择 `dist/chrome`，在扩展设置里填免费 [Google AI Studio Key](https://aistudio.google.com/apikey) 或切到本地 Ollama。
- **Firefox**：打开 `about:debugging#/runtime/this-firefox` → 加载临时附加组件 → 选 `dist/firefox/manifest.json`。
- **Safari（macOS / iOS / iPadOS）**：
  ```bash
  xcrun safari-web-extension-converter dist/safari --project-location ./safari-app --app-name "XPostStamper"
  ```

## 权限与说明

- 仅申请 `storage`、`tabs`、`scripting`，不碰 `cookies`、`history` 和 `nativeMessaging`。
- 100% 浏览器本地运行，无中转服务器、无埋点，API Key 不暴露给 `x.com` 页面脚本。
- X 前端 DOM 经常做 A/B 改版，如果碰到某些推文提取异常欢迎提 Issue 贴 HTML 片段。

欢迎提 PR 补充 [`src/shared/handles.js`](src/shared/handles.js) 中的优质工程/开源账号或新测试用例，详见 [CONTRIBUTING.md](CONTRIBUTING.md)。[MIT License](LICENSE)。
