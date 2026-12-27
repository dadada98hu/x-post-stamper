<div align="center">

<img src="src/icons/icon-128.png" width="72" alt="X 夸唧盖章图标" />

# X 夸唧盖章（X Post Stamper）

**刷 X 时自动把 AI 引流帖、二手蹭热度引用帖和诈骗帖压暗到 36%——同时保住被引用的原帖清晰可读、一键直跳。**

纯客户端 BYOK（支持本机免费 Ollama、OpenAI 兼容接口、Gemini Decisions 或纯离线规则），零中转服务器、零遥测、仅 2 项最小权限。

[![CI](https://github.com/dadada98hu/x-post-stamper/actions/workflows/ci.yml/badge.svg)](https://github.com/dadada98hu/x-post-stamper/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/dadada98hu/x-post-stamper?style=flat-square&color=0ea5e9)](https://github.com/dadada98hu/x-post-stamper/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue?style=flat-square)](LICENSE)
[![MV3](https://img.shields.io/badge/MV3-Chrome%20%7C%20Edge%20%7C%20Firefox%20%7C%20Safari-111827?style=flat-square)](#安装)
[![8 Languages](https://img.shields.io/badge/原生多语言-8%20种语言-8b5cf6?style=flat-square)](src/shared/i18n.js)

[项目主页与隐私说明](https://dadada98hu.github.io/x-post-stamper/) · [English](README.md) · [简体中文](README.zh-CN.md)

<br />

<img src="docs/assets/demo-preview.png" width="100%" alt="X 夸唧盖章时间线压暗与原帖保护演示" />

</div>

---

## 解决什么痛点？

刷 X 看技术动态，每天大半时间都在躲三种噪音：“评论 AI 私信发你神级提示词”的引流帖、套壳转述别人一手发布的二手引用帖，以及加密空投钓鱼。

- **噪音自动淡化到 36%**（鼠标移上去立刻恢复清晰）；
- **保护被引用的一手原帖**：压暗二手包装评论的同时，**原帖保持 100% 清晰**，旁边附带 `看 @原帖 ↗` 直跳胶囊；
- **`<5ms` 本地零消耗快通道**：内置常见工程团队、开源维护者与金标认证组织目录，直接放行不耗 API 额度；
- **零费用纯离线可选**：直连本机 **Ollama / LM Studio** 或选 **纯离线规则**，不填 Key、数据不出本机。

---

## 安装

> **免费官方商店进度**：Firefox Add-ons (AMO) 与 Microsoft Edge Add-ons 上架跟踪见 [#4](https://github.com/dadada98hu/x-post-stamper/issues/4)（过审后此处替换为商店一键安装徽章）。

从 [Releases](https://github.com/dadada98hu/x-post-stamper/releases) 下载对应 ZIP 包与 `SHA256SUMS.txt` 校验文件（分浏览器图文见[项目主页](https://dadada98hu.github.io/x-post-stamper/#install)）：

- **Microsoft Edge / Chrome / Brave / Arc**：解压 `x-post-stamper-v*-chrome.zip` → 打开 `edge://extensions` 或 `chrome://extensions` 开启开发者模式 → **加载已解压的扩展程序** → 选择目录。
- **Firefox**：解压 `x-post-stamper-v*-firefox.zip` → 打开 `about:debugging#/runtime/this-firefox` → **加载临时附加组件** → 选 `manifest.json`。
- **Safari（macOS / iOS / iPadOS · 0 警告转换）**：
  ```bash
  xcrun safari-web-extension-converter dist/safari --project-location ./safari-app --app-name "XPostStamper"
  ```
  `dist/safari` 内置完整 Retina 图标（`16–512 px`）与按需主机权限，在「Safari 浏览器 → 设置 → 扩展」启用后允许访问 `x.com` 即可（弹窗会自动检测权限并给出引导）。
- **从源码构建与测试**（Node.js 20+，零第三方运行依赖，无需 `npm install`，**46/46** 自动化单测全绿）：
  ```bash
  git clone https://github.com/dadada98hu/x-post-stamper.git
  cd x-post-stamper
  npm run verify
  ```

---

## 四种纯客户端引擎自由切换（零中转服务器）

| 引擎 | 默认 / 示例模型 | API Key | 费用与隐私 |
| :--- | :--- | :---: | :--- |
| **本机 Ollama / LM Studio** | `qwen2.5:7b`、`llama3.2` | 无需 | **0 元 · 100% 本机运行**（`localhost:11434`） |
| **纯离线本地规则** | 内置开源账号名录 + 广告识别 | 无需 | **0 元 · `<5ms` · 0 联网** |
| **OpenAI 及兼容接口** | `gpt-6-luna`、`gpt-5.4-mini`、OpenRouter、DeepSeek、Groq | 自填 Key | 高速分类模型自动设 `reasoning_effort: "none"`；强制推理模型（`gpt-6.3-astra`、`o3`）自动省略 `temperature` 防 400 |
| **Google Gemini Decisions** | `gemini-decision-2` | 免费 AI Studio Key | 0 输出 Token 校准评分（~300–600ms/3条）+ 可选低清小图校验 |

---

## 踩坑修出来的核心细节

- **反伪造与引用卡片隔离（`v4.3.3`）**：堵住蓝标昵称/账号冒充及非官方组织徽章提权漏洞（`isLabInsider` 仅信任核验过的官方组织账号），彻底隔离 Base UI 内嵌引用卡、转推横幅与详情焦点帖，避免跨帖元数据串味。
- **虚拟列表复用与缓存代际一致性（`v4.3.3`）**：修复 X 虚拟列表回收 DOM 节点（含无 `/status/` 链接的推广帖）时旧印章残留问题，飞行中实时刷新 DOM 引用并引入 `cacheEpoch` 自动重排，清缓存后绝不回写过期判词。
- **不误杀 X 原生视频**：X 把普通原生视频也包在 `[data-testid="placementTracking"]` 里，普通广告过滤器常误杀；本扩展改查真实推广标记。
- **双 DOM + 全主题与无障碍适配**：同时兼容经典 `article[data-testid="tweet"]` 与新版 Tailwind / Base UI 卡片，自动跟随浅色 / 暗蓝 / 纯黑主题与系统高对比度、降低透明度、减弱动态效果。
- **解析加固与安全重试**：精确区分真实安全拦截与 Key/配置/地区错误（杜绝 7 倍重试风暴），严格校验 `[POST_N]` ID 防止部分返回错位，并通过 `safeClampedNumber` 拦截 `null`/`""` 洗白诈骗分。
- **成人 / 敏感内容独立分类**：不把 18+ 内容误判为营销或诈骗（默认不自动掀开 X 的敏感遮罩，需手动开启）。
- **评分透视 + 博主记忆**：点击印章查看 6 维校准得分、复制原链接或一键丢进 ChatGPT / Claude / Perplexity / Gemini / 自定义 `{{url}}` 模板；长按 420ms 或右键即可永久信任/屏蔽该博主，支持 JSON 导入导出（2 MB 大小与 2,000 条上限保护）。

---

## 最小权限与安全底线

| 仅申请 2 项最小权限 | 绝不申请 |
| :--- | :--- |
| `storage`（本地设置、缓存与自填 Key） | ~~`tabs`~~ · ~~`cookies`~~ · ~~`history`~~ · ~~`nativeMessaging`~~ |
| `scripting`（按需重扫已打开的 `x.com` 标签页） | 零后端服务器 · 零埋点 · 零遥测 |

自定义 BYOK 接口按需申请单域名权限，远程 OpenAI 兼容网关强制 HTTPS，自定义跳转模板拦截 `javascript:` / `data:` / `file:` 等危险协议，兼容 Safari 省略可选 `sender.id` 时的发送者鉴权，错误日志自动脱敏 Key（详见 [SECURITY.md](SECURITY.md) 与 [苹果官方规范审计报告](docs/APPLE_AUDIT_REPORT.md)）。

内置 8 国语言原生界面，配 **46/46** 自动化测试套件覆盖 DOM 提取、反伪造、Provider 解析、资产完整性与 8 语一致性。欢迎提 PR 补充 [`src/shared/handles.js`](src/shared/handles.js) 中的优质工程账号或 `tests/dom-extraction.test.mjs` 边界样本（[CONTRIBUTING.md](CONTRIBUTING.md) · [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)）。[MIT License](LICENSE)。
