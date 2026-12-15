<div align="center">

<img src="src/icons/icon-128.png" width="76" alt="X 夸唧盖章 图标" />

# X 夸唧盖章（X Post Stamper）

**面向 X（Twitter）的实时 AI 营销号、二手蹭热度与诈骗帖鉴定器——默认采用 Google Gemini Decisions API（0 输出 Token 校准评估），同时支持 OpenAI 兼容接口与本地 Ollama 离线隐私运行。**

[English](README.md) · [简体中文](README.zh-CN.md)

<br />

<img src="docs/assets/demo-preview.png" width="100%" alt="X 夸唧盖章 v4.0 界面演示" />

</div>

---

## 为什么做这个工具？

现在刷 X（Twitter）最大的痛点，是高价值的一手工程干货经常被三类噪音淹没：
1. **AI 营销号与引流漏斗**：“再见视频剪辑！10 个必看提示词，关注并评论 `AI` 私信发你！”
2. **二手蹭热度引用帖**：“99% 程序员要失业了，你怎么看？💀”——外层毫无新增价值，只靠蹭官方大厂原帖引战。
3. **虚假泄密与加密钓鱼**：编造“内部泄露”、空投钱包钓鱼与评论区灌水机器人。

**X 夸唧盖章** 在你刷时间线时自动完成多维概率校准，给每条推文“夸唧”盖上高辨识度视觉印章：负面水帖自动半透明降噪（鼠标悬停立刻恢复清晰），引用帖内的**一手原帖保持高亮可读**并附带一键直达原帖按钮。

---

## 核心特性（v4.1 全球 8 语开源版）

- **原生支持世界 8 大语言**：内置 **English / 简体中文 / 繁體中文 / 日本語 / 한국어 / Deutsch / Français / Español** 全量地道本地化（CI 强验 8 语 100% 键值与占位符零偏差），自动匹配浏览器地区语言并支持设置页一键切换。

- **0 输出 Token 校准引擎（`gemini-decision-1`）**：默认对接 Google Gemini Decisions API，无需慢速生成长 JSON 文本，单遍前向计算即可同时输出 6 维校准概率（分类、0–3 干货实质分、营销引流率、二手蹭热度率、虚假诈骗率、成人内容），并支持云端直拉低清图/视频封面（0 本机上行流量），免费 AI Studio Key 即可跑通。
- **多模型 BYOK 自由切换**：
  - **Google Gemini Decisions API**（推荐默认 · 0 输出 Token · 免费层可用）
  - **OpenAI 兼容接口**（OpenAI / OpenRouter / DeepSeek / Groq 等任意 `/v1/chat/completions` 网关）
  - **本地 Ollama / LM Studio**（无需 API Key，100% 本地隐私运行）
  - **纯本地规则模式**（零 API 调用，内置官方一手源头名录 + 广告本地秒判 + 博主黑白名单记忆）
- **第一性原理一手源头保护**：内置 AI 实验室、开源项目与核心研发名录（[`src/shared/handles.js`](src/shared/handles.js)）+ X 金标认证组织 / 机构关联小方标自动识别，0 Token 毫秒级绿灯放行；对二手蹭热度引用帖自动降噪外层并保留内层原帖清晰度，提供 **`看 @xxx 原帖 ↗`** 无刷新秒跳。
- **双栈 DOM 兼容与视觉打磨**：同时兼容传统 `data-testid="tweet"` 与 X 新版 Tailwind/Base UI 前端；修复原生视频被误判为广告的常见坑；自动同步 X 浅色 / 暗蓝 / 纯黑主题；点击印章弹出多维评分卡并支持一键复制或跳入 ChatGPT / Claude / Perplexity / 自定义 URL 模板（`{{url}}`）；长按或右键印章即可永久记忆博主偏好（支持 JSON 导入导出）。
- **零第三方依赖、最小权限、跨浏览器分发**：仅申请 `storage`、`tabs`、`scripting` 三项最小权限，绝不索要 `cookies` 或私密接口；一套源码直接构建 Chrome / Edge / Brave / Firefox / Safari（macOS & iOS/iPadOS）扩展包。

---

## 30 秒安装使用

需要 Node.js 20+（零第三方依赖，无需 `npm install`）：

```bash
git clone https://github.com/dadada98hu/x-post-stamper.git
cd x-post-stamper
npm run verify
```

构建产物位于 `dist/` 目录：
- **Chrome / Edge / Brave / Arc**：打开 `chrome://extensions` 开启开发者模式 → 加载已解压扩展 → 选择 `dist/chrome` → 点击扩展图标进入 **设置与 API Key**，填入免费 [Google AI Studio Key](https://aistudio.google.com/apikey) 或切换 **本地 Ollama**，点击 **测试连通性** 即可生效。
- **Firefox**：打开 `about:debugging#/runtime/this-firefox` → 加载临时附加组件 → 选择 `dist/firefox/manifest.json`。
- **Safari（macOS / iOS / iPadOS）**：
  ```bash
  xcrun safari-web-extension-converter dist/safari --project-location ./safari-app --app-name "XPostStamper"
  ```
  在 Xcode 中编译运行即可（0 警告通过转换）。

---

## 欢迎贡献

欢迎提交 PR 扩充 [`src/shared/handles.js`](src/shared/handles.js) 中的官方工程/开源主创名录，或补充更多语言包与 DOM 兼容测试用例，详见 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 开源协议

[MIT License](LICENSE)
