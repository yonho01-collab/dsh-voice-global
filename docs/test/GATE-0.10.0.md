# 0.10.0 发布门禁清单

- 分支：`test/0.10.0-gate`（从 `main` 4595aa1 切出；不合并 main、不 push、不碰业务代码）
- 门禁入口：`node test/gate-0.10.0.mjs`（一次跑五套，出汇总表与退出码）
- 规矩：返工冻结期内 `test/harness.mjs`、`test/pipeline.mjs`、`test/host.mjs` **只允许新增文件、不许改断言**。本门禁的增量全部在新文件里。

## 1. 命令

```sh
node test/gate-0.10.0.mjs   # 全量门禁（推荐，CI 用它）

node test/harness.mjs       # 契约层
node test/pipeline.mjs      # 时序层
node test/host.mjs          # 宿主半边
node test/errors.mjs        # C10 / C11 / C12 + M2 四类失败注入
node test/ui-visible.mjs    # R3 可见性（Range 测量）
```

`ui-visible` 的浏览器解析顺序：`VG_PLAYWRIGHT` / `VG_CHROME` → `require.resolve('playwright')` → `~/.npm/_npx/*/node_modules/playwright` + `~/Library/Caches/ms-playwright/chromium-*`。找不到时打印 `skip`（**未验证，不是通过**）。

## 2. 门禁判据

| 套件 | 断言数 | 证明什么 | 通过标准 |
|---|---|---|---|
| `harness.mjs` | 53 | 模块注册、槽位、切句、朗读清洗、快捷键、条目身份 | 53/53 |
| `pipeline.mjs` | 109 | 端点、预识别、垫音、插话、挂断、计时、长通话残留 | 109/109 |
| `host.mjs` | 9 | 语音频道工作区创建/注册、语音栈缺失时退让并点名 | 9/9 |
| `errors.mjs`（新） | 63 | C10 保留 code/details 且出中文「环节+原因」；C11 四个 ref 常量与 describe 布尔；C12 自检不碰通话状态；M2 四类失败注入 | 0 fail，**0 skip** |
| `ui-visible.mjs`（新） | 10 | R3 AC1 错误整句可见、AC4 展开态状态行可见宽度 ≥120px、AC5 Range 可见文本、AC2 重试可点 | 10/10 |

**skip 不算通过**：`gate-0.10.0.mjs` 现在只要 `fail>0` **或** `skip>0` 就返回 1。跳过项必须逐条补成断言，或由 Chief 签字保留。

## 3. 当前状态

跑在两处代码上（同一套测试）：

| 套件 | main 4595aa1（旧实现） | rework/batch7 d08ed85（C10/C11/R1 已落） |
|---|---|---|
| harness | 53 ok / 0 fail | 53 ok / 0 fail |
| pipeline | 109 ok / 0 fail | 109 ok / 0 fail |
| host | 9 ok / 0 fail | 9 ok / 0 fail |
| errors | **24 ok / 29 fail / 1 skip** | **63 ok / 0 fail / 0 skip** |
| ui-visible | 3 ok / 7 fail | 3 ok / 7 fail（R3 未做） |
| 合计 | **198 ok / 36 fail / 1 skip** | **237 ok / 7 fail / 0 skip** |

C10 分支上唯一还红的是 `ui-visible`（R3 错误卡与 BUG-05 还没做），这是下一批的事。

**关于「host 有 3 条历史失败」**：main（4595aa1）与 `rework/T1-build`（31c8f28）上 `node test/host.mjs` 都是 9 ok / 0 fail。那 3 条来自 `24a65de` 之前的守卫，已被该提交修掉，现在不复现；门禁不把它当默认失败，`gate` 里留了提示：host 再红先核对 `index.js` 是否含该修复。

## 4. 桩的局限与修法（本轮修掉，防止再把桩缺陷当成实现缺陷）

上一版门禁有 5 处桩错误，导致 5 条用例「红得没有意义」、1 条长期 skip：

| # | 桩的问题 | 后果 | 修法 |
|---|---|---|---|
| 1 | `makeChannel` 覆写 `openSession` 时没订阅 `binding.eventSource` | `binding.settle()` 到不了通道，phase 停在 thinking，**根本不会调 synthesize** | 订阅事件窗口并挂上 `unsubscribeWindow`，与 `pipeline.mjs` 的 `makeChannel` 一致 |
| 2 | React stub 的 `useEffect` 是空函数 | 设置页 `load()` 不执行，`credentials.describe()` 永不调用 | effect 排队 + `flushEffects()` 手动执行 |
| 3 | `createElement` 丢弃 children，且把 `makeSettingsPage(ctx)` 当成元素用 | 语音卡是**子组件**，它的 `useEffect(load)` 从来没被排队；`page(ctx)` 返回的是**组件函数**，不调用就不执行 hooks | `createElement` 保留 `{type, props, children}`；递归渲染函数组件；先 `SettingsPage({})` 再渲染 |
| 4 | 远端服务直接挂 `ctx.remote.voiceSpeech` | `remoteService()` 读的是 `ctx.remote.namespaces`，返回 null → `load()` 提前 return | 用 `namespaces: Map([['voiceSpeech', { service }]])` |
| 5 | 元素遍历只走宿主节点（div/button），遇到 `{ type: function }` 就停 | 设置页的「试一句」在语音卡子组件里，遍历永远看不到它 → C12 长期 skip | `collectClickables()` 对函数组件递归求值（同时排队 effect），再在返回的树里找 `onClick` 按钮 |

另外补了一条**证据型断言**：C10-5 除了看文案，还断言 `speech.calls.synthesize > 0`——避免「桩没走到 synthesize」被误读成「合成失败静默」。

修桩前后（同一份断言、不降标准）：

| 代码 | 修桩前 | 修桩后 |
|---|---|---|
| main（旧实现） | 18 ok / 29 fail / 3 skip | **24 ok / 29 fail / 1 skip** |
| rework/batch4（C10） | 46 ok / 5 fail / 3 skip | **58 ok / 0 fail / 1 skip** |
| rework/batch7（+R1 自检） | 58 ok / 0 fail / 1 skip | **63 ok / 0 fail / 0 skip** |

修桩后旧实现多红了 6 条（不是新标准），其中就包括 C10-5 的 4 条——原来它们因为「没走到合成」而红得没有意义，现在是「走到了、但合成失败对用户静默」这条真 bug。

## 5. 断言与 C10 新契约的对齐检查

全栈当前把 `snapshot.error` 从字符串换成对象 `{ code, details, stage, reason, message }`，用户文案从 `errorText()` 取。门禁里没有任何一条按旧字符串形态写死：

| 断言 | 兼容做法 |
|---|---|
| 取用户可见文案 | `visibleErrorText()` 依次试 `snapshot.error`（字符串旧形态）/ `snapshot.errorMessage` / `snapshot.error.message`（新形态）/ `snapshot.errorCard.message` |
| 保留 code + details | `findCodeHolder()` 在快照里深度找「同时有 `code` 和对象型 `details`」的节点，不依赖字段路径 |
| 中文环节 / 原因 | 断言文案**包含** §2.4 的中文环节与原因子串（`识别`、`未配置语音凭据` …），不比对完整句式 |
| 禁止拍平 | 断言文案里不出现英文 stage token，也不出现远程原始 code 字面量（`missing-credentials` / `provider-failed` / …） |
| invalid-request | 按映射表「不展示」：断言用户可见文案为空、不出现该 code |
| C11 | 同时接受 `shared/constants.js` 与 `src/shared/constants.js` 两种源码布局；describe 用假 credentials 只回布尔 |

对齐后在 `rework/batch4` 上实测通过的文案（来自门禁输出）：
`识别失败 · 未配置语音凭据`、`识别失败 · 请求被拒绝（凭据或额度）`、`识别失败 · 网络失败`、`识别失败 · 请求超时`、`合成失败 · 服务返回异常`。

## 6. 剩余 skip：0

R1 自检入口落地后，C12 已经变成真断言，不再 skip。它现在断言这 5 件事：

| 断言 | 证明什么 |
|---|---|
| 点「试一句」不抛异常 | 按钮真的可点，不是死 UI |
| `synthesize` 调用数 > 0 | 自检真的发起了合成请求，不是空按钮 |
| 通话 `phase` 保持不变 | C12：自检不把正在进行的通话打成 error |
| 通话 `error` 前后一致 | 自检失败不往通话错误里写东西 |
| `sessionId` 前后一致 | 自检不新建/切换通话会话 |

做法：`collectClickables()` 递归求值函数组件拿到真实按钮的 `onClick`；自检失败用假 speech 注入（`provider-failed` + `rejected`），不碰真实 Key、不碰麦克风。

> 在旧实现（main 4595aa1）上跑同一套测试，C12 仍是 skip，但理由变成可核对的「设置页里找不到自检按钮（找到的按钮：豆包 / DeepSeek / … / 应用）」，证明遍历是真进到子组件了，只是那时确实没有这个入口。

## 7. 门禁现在能证明什么 / 不能证明什么

**能证明**
- C10：六种远程失败（信封与抛错两种形态）都保留 `code`+`details`，用户文案是中文「环节+原因」，不出现英文 code / stage / `Error:`；`invalid-request` 不展示给用户。
- M2：凭据无效、额度/频率受限、网络失败、请求超时四类都有独立注入用例，且每条都验证「文案 + 结构化错误」。
- C11：四个 ref 常量存在；设置页用 `describe()` 读布尔、不读值，且覆盖 `DEEPSEEK_API_KEY`。
- 合成环节的失败是**真的走到了 synthesize 之后**才判定（有 `synthesize > 0` 证据）。
- 时序/契约/宿主半边没有回归（harness 53、pipeline 109、host 9 全绿）。
- BUG-05 与 R3 的可见性有量化门槛：可见宽度、Range 可见字符、自动展开、重试入口。
- C12：点「试一句」真的发起合成（`synthesize > 0`），失败时通话 `phase` / `error` / `sessionId` 全部不变。

**不能证明**
- 真实厂商的失败形态：门禁用的是按 §2.4 构造的假 Remote 错误；真实豆包/DeepSeek 的 `code`/`details` 是否长这样，要等有 Key 的真机（见 `REAL-DEVICE-MINIMUM.md` A3–A5）。
- 真实麦克风与回声：`errors.mjs` 打桩麦克风，`ui-visible.mjs` 只验渲染。
- 成功路径：合成自检成功、首响、音色切换都要真 Key。
- 真实字体下的排版：无头浏览器字体与桌面端不同，可见宽度要在真机复核一次。

## 8. 谁负责什么

| 项 | 负责 | 门禁怎么变绿 |
|---|---|---|
| C10 / M2 | 全栈开发（T11 `shared/errors.js` + `unwrapRemote`） | ✅ 已在 `rework/batch4` 转绿 |
| C11 | 全栈开发（`shared/constants.js`） | ✅ 已转绿 |
| R3 / BUG-05 | 全栈开发 + 设计（错误卡形态） | `ui-visible.mjs` 10/10（当前 3/10） |
| C12 | 全栈开发（R1 自检入口） | ✅ 已转绿（batch7 起） |
| 真机项 | 用户（有 Key 后）+ 测试 | 见 `REAL-DEVICE-MINIMUM.md` |
