# 环境与依赖

## 构建 / CI 环境

| 项 | 值 | 说明 |
| --- | --- | --- |
| Node | **26**（见 `.nvmrc`） | CI 用 `actions/setup-node` 读 `.nvmrc`；本地 26.13.1 |
| npm | 11.x | 用 `npm ci`（有 lockfile）/ `npm pack` |
| 编译步骤 | **0.10.0 起有** | `src/index.js` 经 esbuild 产出单文件 `client.js`；`main`（0.9.0）上还没有这层 |
| 浏览器测试 | `playwright` **1.65.2**（devDependencies，`--save-exact`） | `npm run test:ui` 需要；CI 里再跑 `npx playwright install --with-deps chromium` |
| OS | Linux（CI）/ macOS（开发） | `scripts/verify-release.sh` 和 `test:ui` 两种都跑得动 |

装依赖 + 构建：

```sh
npm ci --no-audit --no-fund
npm run build          # 仅 0.10.0 起的分支有；main 上没有这个脚本
npm run check          # 语法检查，同上
```

`client.js` 是**产物**，不是手写文件。改了 `src/index.js` 必须重新 `npm run build` 并一起提交，CI 有一条检查在盯这个（`git diff --exit-code -- client.js`）。

三个依赖是 `file:` 指向 `vendor/` 的本地包，随仓库一起提交，不走 npm registry：

| 依赖 | 提供什么 |
| --- | --- |
| `@deepseek-ai/dsh-voice-speech-doubao` | 语音服务行（ASR / TTS） |
| `@deepseek-ai/dsh-personal-agent` | 会话能力 |
| `@deepseek-ai/dsh-client-ui-voice-conversation` | 通话客户端 UI |

**注意**：`vendor/` 必须被提交进仓库，否则 `npm install` 会失败。CI 里有一道检查，`npm install` 之后工作区必须干净。

## 运行环境（用户机器）

| 项 | 要求 |
| --- | --- |
| DSH | 桌面端，或 `dsh` CLI（本机 0.2.2-rc.5） |
| profile | 默认 `desktop` |
| 显示器 / 麦克风 | 通话需要麦克风权限（macOS：系统设置 → 隐私与安全性 → 麦克风） |

## 凭据清单（只写名字，值一律不进仓库、不进日志）

语音服务是用户自己的账号付费，插件不自带任何凭据。以下按 DSH 的凭据引用名（credential ref）列出：

| 凭据名 | 用途 | 何时必填 |
| --- | --- | --- |
| `DEEPSEEK_API_KEY` | 复用 Harness 已有的 Key，走 DeepSeek 语音 | 默认厂商是 `deepseek`，**不填则首次通话静默失败** |
| `SPEECH_API_KEY` | 豆包语音 API Key（新控制台） | 切到豆包时，与下面二选一 |
| `SPEECH_APP_ID` + `SPEECH_ACCESS_TOKEN` | 豆包旧控制台凭据 | 同上，二选一 |

配置入口：DSH 设置 → `dsh-voice-global` → 语音服务 → 填完点「应用」（存进宿主凭据库，不落本仓库）。

**最小可运行路径**：只配 `DEEPSEEK_API_KEY`，其余默认值都不用动。

## 本机存储（回滚 / 排障时不要误删）

| 内容 | 位置 |
| --- | --- |
| 插件设置、窗口位置 | 浏览器 `localStorage`：`dsh.voice-global.settings`、`dsh.voice-global.window` |
| 通话记录（全局通话） | `~/Documents/deepseek-harness/语音频道`（不可写时回落 `~/Documents/DeepSeek Harness/语音频道` → `~/.dsh/voice-global/语音频道`） |
| 插件本体 | `~/.dsh/profiles/desktop/node_modules/dsh-voice-global` |

## 仅测试用的环境变量

`test:ui`（`test/ui-smoke.mjs`）需要真实浏览器。CI 里会跑；本地没装浏览器时允许 skip，但 skip 的条目在汇总里逐条列出，CI 里 skip 直接判失败。

浏览器解析顺序（`test/ui-smoke.mjs` 内实现，不再依赖任何机器的绝对路径）：

| 要找的东西 | 顺序 |
| --- | --- |
| Playwright 模块 | `VG_PLAYWRIGHT` → 本仓库 `node_modules`（`require.resolve`）→ `~/.npm/_npx/*/node_modules/playwright` |
| Chromium | `VG_CHROME` → Playwright 自带 `chromium.executablePath()` → `ms-playwright` 缓存（macOS `~/Library/Caches/ms-playwright`，Linux `~/.cache/ms-playwright`） |

其他变量：`VG_URL`、`VG_COOKIE`、`VG_PRESET`、`VG_TURNS`、`VG_CLIENT`（`VG_CLIENT` 在 `test/pipeline.mjs` 里用来对比旧版 `client.js`）。

装浏览器：

```sh
npx playwright install chromium
```
