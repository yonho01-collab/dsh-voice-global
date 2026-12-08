# 0.10.0 发布门禁清单

- 分支：`test/0.10.0-gate`（从 `main` 4595aa1 切出；不合并、不碰别人的分支）
- 门禁入口：`node test/gate-0.10.0.mjs`（一次跑五套，出汇总表与退出码）
- 规矩：返工冻结期内 `test/harness.mjs`、`test/pipeline.mjs`、`test/host.mjs` **只允许新增文件、不许改断言**。本门禁的增量全部在新文件里，没有动这三个。

## 1. 命令

```sh
# 全量门禁（推荐，CI 用它）
node test/gate-0.10.0.mjs

# 单独跑
node test/harness.mjs      # 契约层
node test/pipeline.mjs     # 时序层
node test/host.mjs         # 宿主半边
node test/errors.mjs       # C10 / C11 / C12 + M2 四类失败注入
node test/ui-visible.mjs   # R3 可见性（Range 测量）
```

`ui-visible` 的浏览器解析顺序：`VG_PLAYWRIGHT` / `VG_CHROME` → `require.resolve('playwright')` → `~/.npm/_npx/*/node_modules/playwright` + `~/Library/Caches/ms-playwright/chromium-*`。找不到时打印 `skip`（**未验证，不是通过**）并以 0 退出。

## 2. 门禁判据

| 套件 | 断言数 | 证明什么 | 通过标准 |
|---|---|---|---|
| `harness.mjs` | 53 | 模块注册、槽位、切句、朗读清洗、快捷键、条目身份 | 53/53 |
| `pipeline.mjs` | 109 | 端点、预识别、垫音、插话、挂断、计时、长通话残留 | 109/109 |
| `host.mjs` | 9 | 语音频道工作区创建/注册、语音栈缺失时退让并点名 | 9/9 |
| `errors.mjs`（新） | 50 + 3 skip | C10 保留 code/details 且出中文「环节+厂商+原因」；C11 四个 ref 常量与 describe 布尔；C12 自检不碰通话状态；M2 四类失败注入 | 0 fail；skip 必须写明原因 |
| `ui-visible.mjs`（新） | 10 | R3 AC1 错误整句可见、AC4 展开态状态行可见宽度 ≥120px、AC5 Range 可见文本、AC2 重试可点 | 0 fail |

门禁全绿 = `gate-0.10.0.mjs` 退出码 0（**且 skip 为 0**；有 skip 时脚本会单独提示，不算绿）。

## 3. 当前状态（基线：main 4595aa1 + 本分支新增测试）

| 套件 | 结果 | 结论 |
|---|---|---|
| harness | 53 ok / 0 fail | ✅ |
| pipeline | 109 ok / 0 fail | ✅ |
| host | 9 ok / 0 fail | ✅ |
| errors | 18 ok / 29 fail / 3 skip | ❌ 契约未实现 |
| ui-visible | 3 ok / 7 fail | ❌ BUG-05 仍在 |
| 合计 | **192 ok / 36 fail / 3 skip** | 门禁未通过 |

**关于「host 有 3 条历史失败」的核对**：main（4595aa1）与 `rework/T1-build`（31c8f28）上跑 `node test/host.mjs` 都是 **9 ok / 0 fail**。那 3 条来自 `24a65de` 之前的守卫实现（从插件 `node_modules` 解析语音行），`24a65de` 已改成按 loader 作用域解析并提交了 lockfile，所以现在不复现。门禁不把它们当「默认失败」吞掉；若以后再次出现，`gate-0.10.0.mjs` 会提示先核对 `index.js` 是否含该修复。

## 4. 失败项明细（这就是 0.10.0 要做完的事）

### C10 错误码契约（`test/errors.mjs`，映射表取 `docs/arch/PRD-REVIEW-0.10.0.md` §2.4）

| 用例 | 注入 | 期望文案 | 实测文案 | 结果 |
|---|---|---|---|---|
| C10-1 | `missing-credentials`（信封） | 识别 · 未配置语音凭据 | `voice-global: missing-credentials` | ❌ 拍平、英文 code、phase 仍是 listening |
| C10-2 | `provider-failed` + `rejected` | 识别 · 请求被拒绝（凭据或额度） | `voice-global: provider-failed` | ❌ details.reason 丢失 |
| C10-3 | `provider-failed` + `network`（抛错） | 识别 · 网络失败 | `provider-failed` | ❌ 只剩 code |
| C10-4 | `provider-failed` + `timeout`（抛错） | 识别 · 请求超时 | `provider-failed` | ❌ 与网络失败无法区分 |
| C10-5 | `provider-failed` + `protocol`（合成环节） | 合成 · 服务返回异常 | （空，phase=thinking） | ❌ 合成失败完全静默（A-5 的另一半） |
| C10-6 | `invalid-request` | 内部日志，不展示 | `voice-global: invalid-request` | ❌ 内部错误被展示给用户 |

### C11 凭据 ref（`test/errors.mjs`）

- 四个常量 `DEEPSEEK_API_KEY` / `SPEECH_API_KEY` / `SPEECH_APP_ID` / `SPEECH_ACCESS_TOKEN`：**均不存在**（无 `shared/constants.js`，源码里也没有）。
- 设置页在拿到 catalog 时没有调用 `credentials.describe()`：当前 ref 来自 `catalog.credentialRefs`（vendor 默认只有三个豆包 ref，没有 DeepSeek 的 Key），因此「已配置/未配置」对 DeepSeek 不可信。

### C12 自检隔离（`test/errors.mjs`）

- **skip**：0.10.0 的 R1 自检入口还没实现（设置页里没有「自检 / 试一句」按钮），无从断言「自检失败时 phase 不变」。
- 入口一落地，这条会自动开始跑：断言自检失败后 `channel.getSnapshot().phase` 仍是 `listening`、`error` 没被写入。

### R3 可见性（`test/ui-visible.mjs`）

| 断言 | 期望 | 实测 | 结果 |
|---|---|---|---|
| AC4 展开态状态行可见宽度 | ≥120px | **40px** | ❌ |
| AC1 错误时自动展开 | 从 compact 变 full | 仍是 **compact** | ❌ |
| AC1 错误文案整句可见 | 57 字全可见 | 只见 **3 字**（「麦克风」） | ❌ |
| AC2/A-3 重试入口 | 窗口里有「重试」 | 0 个 | ❌ |
| AC3 无英文阶段 token | 无 `microphone/asr/tts/Error:` | 无（本次文案是中文，恒真） | ✅ |
| AC4 长活动文本可见宽度 | ≥120px | **40px** | ❌ |
| AC5 长活动文本至少 12 字 | ≥12 | **3 字**（「深度求」） | ❌ |
| AC5 「环节+厂商+原因」可见 | 三段都可见 | 只见「识别 · 」 | ❌ |

> 可见宽度按元素 `clientWidth` 计算；可见文本用 `Range` 逐字取字形矩形、只统计落在裁剪框内的字符。省略号截掉的字符矩形在框外，因此不会被计入——这是和「只断言 textContent」的关键区别（BUG-05 的假通过就是这么来的）。

## 5. 谁负责什么

| 项 | 负责 | 门禁怎么变绿 |
|---|---|---|
| C10 保 code/details + 中文映射 | 全栈开发（T11 `shared/errors.js` + `unwrapRemote`） | `errors.mjs` 的 C10 六条从红转绿 |
| C10 的合成失败可见 | 全栈开发（R3 错误卡覆盖 tts 环节） | C10-5 从红转绿 |
| C11 四个 ref 常量 | 全栈开发（`shared/constants.js`） | C11 五条转绿 |
| C12 自检隔离 | 全栈开发（R1 自检入口） | skip 变断言并通过 |
| R3 可见性 / BUG-05 | 全栈开发 + 设计（错误卡形态） | `ui-visible.mjs` 10/10 |
| 真机项 | 用户（有 Key 后）+ 测试 | 见 `REAL-DEVICE-MINIMUM.md` |

## 6. 门禁自身的不做假通过约定

1. 找不到浏览器 → `skip`，stderr 写原因，退出码 0 但**不算通过**；汇总表会把 skip 数单列。
2. 设置页没调用 `describe()` 时，C11 的「不读凭据值」「覆盖四个 ref」两条**跳过**，不写成通过。
3. `invalid-request` 那条按映射表是「不展示」：断言的是「用户可见文案里不出现它」，不是「错误不产生」。
4. 错误文案的期望值全部抄自 §2.4 映射表，不自行发明措辞。
