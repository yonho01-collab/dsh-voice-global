# 返工方案 · dsh-voice-global

配套评审：`docs/arch/ARCH-REVIEW-0.9.0.md`（编号 M1-M3 / S1-S11 在本文被引用）
分批评审记录：`docs/arch/REVIEW-BATCH1.md`（T1/T2/T10）

> **行号口径（重要）**：`client.js` 自 T1（`061adf9`）起是构建产物，本文所有 `client.js:行号` 一律按 `src/index.js` 读——T1 时两者字节一致，定位仍然准确。T4/T8 之后改成符号名，不再写行号。

## 1. 目标与边界

**目标**：让这个仓库能被多人同时改而不打架，让 `VoiceChannel` 能被读懂。功能一行不加。

**不做**：不改任何用户可感知行为；不动对外契约（见 §3）；不重写 UI；不优化延迟（延迟是另一条线，见 `docs/ROUTE-REVIEW.md`）。

**验收总纲**：`npm test` 的三个测试文件在重构期间**一行都不许改**，且必须一直全过。它们加载的是真实 `client.js`（`test/pipeline.mjs:20`），是这次返工唯一的护栏。

## 2. 技术选型

### 2.1 构建
esbuild，单条命令产出 `client.js`。理由：产物形态已被 DSH loader 定死（一个文件 + `window.__ModuleLoader__.load`），esbuild 无需配置且 10ms 级，不为构建引入第二个工具链。

### 2.2 语言
保持 JS + JSDoc，不上 TypeScript。理由：现有代码已写满 JSDoc；引入 TS 会让这次返工从「拆文件」变成「迁语言」，两件事必须分开做。

### 2.3 校验
eslint（只开 `no-unused-vars` / `no-undef` / `no-dupe-class-members` 三类真会出错的规则）+ `node --check`。不引入格式化争议。

### 2.4 0.10.0 已决口径（D14 / D15）

**D14 · M2 的失败注入从四类合并为三条。** 原「豆包 Key 错」与「额度不可用」合并成一条，因为客户端**无法区分**：vendor 把厂商拒绝统一压成 `provider-failed` + `reason:'rejected'`（`vendor/…/812-825`、`148-161`），错 Key、额度耗尽、资源未开通在响应里是同一个信号。硬拆成两条只能靠文案猜，属于假精度。

合并后的 M2 注入清单（三条）：

| # | 注入 | 期望可见结果 |
| --- | --- | --- |
| 1 | 凭据被拒 / 额度不可用（合成） | 「合成 · <厂商> · 请求被拒绝（凭据或额度）」 |
| 2 | 麦克风拒绝 | 「麦克风 · 未授权」+ `[打开系统设置]` |
| 3 | 会话创建失败 | 「会话 · <原因>」+ `[重试]` |

`voice-speech/invalid-request`（本地参数问题）不进 M2——那是自检自身的 bug，不是用户环境失败。

**D15 · 自检的验收必须区分 stub 与真机。** 合成自检的成功态只能用 stub 证明（`test/selfcheck.mjs` 用 `makeSpeech()` 造 `{ok:true, value:stream}`）；D10 下真机只覆盖失败路径（无 Key → `missing-credentials`）。因此验收记录（`docs/test/TEST-REPORT.md`、RC 说明、交付说明）**必须逐条标注 `[stub]` 或 `[真机]`，不得出现不区分来源的「自检已验证」措辞**；这条进 RC 门禁。

连带影响：PRD 的 R1-AC3（「自检通过后第一通电话能识别且能播报」）在 0.10.0 记为「`[stub]` 通过 / 真机待有 Key 后补」。

## 3. 契约（先定死，再开工）

### 3.1 对外冻结契约 —— 改任何一条都必须先发通知

| # | 项 | 当前值 | 为什么不能动 |
| --- | --- | --- | --- |
| C1 | `package.json` → `dsh.client.inject` | `['@deepseek-ai/dsh-client-ui-layout', '@deepseek-ai/dsh-api-remotes', '@deepseek-ai/dsh-api-session-controller', '@deepseek-ai/dsh-api-workspace-controller']` | 少一个客户端就不激活 |
| C2 | `cordis.patch.yml` 四条 row id | `voice-speech-doubao` / `personal-agent` / `client-ui-voice-conversation` / `voice-global` | id 与 `voice-call` 对齐，改了就变成同一份语音服务挂两遍 |
| C3 | localStorage key | `dsh.voice-global.settings` / `.window` / `.debug` | 改了用户偏好全丢 |
| C4 | `DEFAULT_SETTINGS` 字段名 | 25 个字段 + `spokenCapVersion`（见 §4） | 改名 = 用户已存设置静默失效 |
| C5 | Workspace 标题 | `语音频道` | 改了老会话不在同一目录，历史割裂 |
| C6 | 4 个 window 事件名 | `voice-global:settings-changed` / `:entry-failed` / `:show-window` / `:skin-changed` | 三个 UI 根靠它联动，改名后是静默失效不是报错 |
| C7 | 3 个槽位名 | `conversation.input.activity` / `sidebar.session.action` / `settings.section` | 宿主侧契约 |
| C8 | 客户端 `inject` 声明 | `['slots', 'sessions', 'remote', 'remote.credentials']` | 少了拿不到服务 |

### 3.2 内部模块契约 —— 返工要产出的边界

产物仍是单文件 `client.js`（构建后）。源码目录：

```
src/
  index.js              # 入口：__ModuleLoader__.load 包装、apply、inject 声明
  shared/
    constants.js        # C3/C5/C6/C7 全部常量，唯一来源（宿主 index.js 从这里 re-export）
    settings.js         # DEFAULT_SETTINGS、loadSettings、saveSettings、迁移逻辑
  audio/
    context.js          # sharedAudioContext、resample、wavOf、wavOfFrames、loudness
    capture.js          # openMicrophone：麦克风 → onFrame 回调
    endpoint.js         # ★ 纯函数断点检测（见下）
    speaker.js          # Speaker 播放队列（现有 461-568 原样搬出）
  speech/
    asr.js              # recognize + 投机识别（maybeSpeculate/dropSpeculation）
    tts.js              # 分句、合成任务队列、pump/playJobs
  text/sentences.js     # splitSentences / speakable / speakableSentence
  session/
    generation.js       # ★ 代际守卫（见下）
    lifecycle.js        # openSession / attachSession / 改名 / workspace 解析
  state/channel.js      # VoiceChannel：只剩状态 + 对外 API，不含音频/网络细节
  ui/
    styles.js           # 约 430 行 CSS 字符串
    dock.js             # attachDock
    composer.js         # makeComposerEntry
    sidebar.js          # makeSidebarEntry
    settings/           # makeSettingsPage / makeServiceSettingsPage
  bus.js                # ★ 类型化事件总线（见下）
scripts/build.mjs
```

**★ 三个新模块的接口必须先落，开发按签名写：**

```js
// src/audio/endpoint.js —— 纯函数，不碰 DOM/AudioContext，可单测
export function createEndpointDetector(options)
// options: { silenceMs, minSpeechMs, maxUtteranceMs, calibrationMs,
//            onsetRatio, releaseRatio, bargeInRatio, noiseAlpha }
// 返回 { push({ level, nowMs }) -> { event, voicedMs, silentMs, level },
//        reset(nowMs), get noiseFloor() }
// event ∈ 'none' | 'onset' | 'release' | 'endpoint' | 'barge-in' | 'max-length'
// 现 onFrame()（client.js:1626-1722）里的 6 个阈值判断全部搬进来，
// 外面只负责「收到 event 后做什么」。

// src/session/generation.js —— 取代 19 行手写代际判断
export function createGeneration()
// 返回 { next() -> token, current, token.isStale() }
// 用法：const token = gen.next(); ... await x; if (token.isStale()) return;

// src/bus.js —— 取代散落的 window.addEventListener
export const BUS = { settingsChanged: 'voice-global:settings-changed', /* …C6 四条 */ }
export function createBus(target = window)
// 返回 { emit(name, payload), on(name, listener) -> dispose }
// 事件名必须是 C6 里的字符串，一个都不许改。
```

### 3.3 状态契约 —— 每个交互状态对应什么数据、什么错误

UI 只从 `getSnapshot()` 读这五个字段决定显示：`phase` / `stage` / `error` / `truncated` / 四个静音标志位（`micMuted` `autoMuted` `speakerMuted` `agentActive`）。下表是完整取值域，**重构后必须一一等同**（T7 验收逐行对照这张表）。

| 交互状态 | phase | stage | 关键字段 | 用户看到 | 退出条件 |
| --- | --- | --- | --- | --- | --- |
| 待机（空态） | `idle` | `''` | — | 入口按钮 / 操作提示 | 拨号 |
| 拨号中（加载） | `starting` | `''` | `waitedMs` | 计时 + 连接中 | 开麦成功 → `listening`；失败 → `error` |
| 听着（就绪） | `listening` | `''` | `level` | 波形 | 检测到说话 → `recording=true`（仍是 `listening`） |
| 识别中（加载） | `listening` | `transcribing` | `userText` | 「正在识别 Ns」 | 出转写 → `sent` / `queued` |
| 排队中（加载） | `listening` | `queued` | — | 「等上一轮回答完」 | 上一轮结束 |
| 思考中（加载） | `thinking` | `sent` | `activity` `agentActive` `agentMs` | 当前工具名 / 深度求索中 | 首字到达 → `speaking` |
| 说话中 | `speaking` | `''` | `assistantText` `level` | 字幕 + 波形 | 播完 → `listening` |
| 被打断 | `listening` | `''` | `interrupted`（读后即清） | 无额外提示 | 下一轮 submit |
| 静音（无权限/自动） | 任意 | 不变 | `micMuted` / `autoMuted` | 麦克风图标变静音态，自动静音为琥珀色角标 | 解除静音 |
| 错误 | `error` | `microphone` \| `speech` \| `session` | `error` = `"<stage> · <detail>"` | 「阶段 · 详情」 | 挂断或重拨 |
| 超长（截断） | 任意 | 不变 | `truncated=true` | 提示已截断 | 下一轮开始清零（`client.js:1981`） |

**超长与无权限的定性（重要，别在实现里改动）：**

- **超长不是错误**。两条上限各自独立：`maxUtteranceMs=14000` 到时强制封口（走正常识别流程），`maxChars=600` 截断转写并置 `truncated=true`（`client.js:2290`）。两者都不进 `phase='error'`，也不弹错误文案。
- **空转写不是错误**。识别结果为空或全是语气词（`speakable()` 判空）时直接回 `listening`，不提交、不报错。
- **麦克风无权限目前不是独立状态**：`NotAllowedError`（没权限）和 `NotFoundError`/`OverconstrainedError`（没设备）都进 `report('microphone')`，只是文案不同（`client.js:1136-1150`）。UI 拿不到「该去系统设置开权限」还是「该换设备」的区别。

**两处契约缺口的处理决定（2026-12-08，用户拍板）：**

1. **C9 不采用 —— 记录：决定不拆。** 麦克风 `NotAllowedError`（无权限）与 `NotFoundError`/`OverconstrainedError`（无设备）继续共用 `stage='microphone'`，只靠文案区分。理由：本次返工只搬家不改行为，拆状态属于新功能，单独排期。**后续谁再提这件事，先看这条记录，不要当成遗漏重新提。** 要拆的话节奏是：先改本文件 §3.3 和 C9，再改实现，最后加两条测试断言。
2. **`catalog` 阶段：删文档，不补实现。** README 排错表从 4 行改成 3 行（`microphone` / `speech` / `session`），因为代码里只有这三处 `report()`（`client.js:1149/1193/1207/1933`），`catalog` 从未进过 `phase='error'`。归入 T10 执行。

### 3.4 契约增量（0.10.0 功能期，需通知测试）

0.10.0 的界面需求（R1 自检 / R2 单一保存 / R3 错误卡）**不需要改 C1-C8 任何一条**：语音服务走 `ctx.remote.namespaces` 表（`remoteService()`），不新增 inject；不新增 localStorage key（自检结果不持久化）；不新增设置项；不开新槽位。
新增的三条是内部契约，详见 `docs/arch/PRD-REVIEW-0.10.0.md` §3：

- **C10 语音错误码契约**：客户端必须保留远程失败的 `code` 与 `details`（DSH 信封字段是 `details`，不是 `data`），禁止现有 `unwrap()` 的拍平写法（`src/index.js:350-357`）。
- **C11 凭据 ref 契约**：`DEEPSEEK_API_KEY` / `SPEECH_API_KEY` / `SPEECH_APP_ID` / `SPEECH_ACCESS_TOKEN` 作常量收进 `shared/constants.js`；前端只 `describe()` 读布尔，永不读值。
- **C12 自检不得进入通话状态**：自检只写设置页本地 state，禁止调用 `channel.report()` 或改 `phase`/`error`。

## 4. 数据模型

唯一持久化数据在 `localStorage['dsh.voice-global.settings']`，一个平铺对象，25 个字段：

| 分组 | 字段 | 类型 | 默认 |
| --- | --- | --- | --- |
| 入口 | `hotkey` / `composerEntry` / `sessionTitle` / `agentPreset` | string / bool / string / string | `Alt+V` / `true` / `语音频道` / `''` |
| 断句 | `silenceMs` / `threshold` / `minSpeechMs` / `maxUtteranceMs` / `maxChars` | number ×5 | `400` / `0.012` / `200` / `14000` / `600` |
| 提速 | `firstChunkChars` / `prefillSilenceMs` / `fillerDelayMs` | number ×3 | `10` / `250` / `2800` |
| 播报 | `maxSpokenSentences` / `speaker` / `speechRate` / `pitch` / `style` / `volume` | number / string / number / number / string / number | `0` / `''` / `0` / `0` / `natural` / `1` |
| 设备与外观 | `inputDevice` / `skin` / `autoMuteWhileThinking` | string / string / bool | `''` / `auto` / `true` |
| 版本位 | `spokenCapVersion` | number | 缺省 |

- 迁移规则（`client.js:105-109` 附近）：`spokenCapVersion !== 2 && maxSpokenSentences === 2` → 视为 `0`；用户手动改过该项后写 `spokenCapVersion = 2`，此后不再迁移。**这条规则原样保留**，返工不许顺手「简化」掉。
- 窗口位置 `localStorage['dsh.voice-global.window']`：`{ x, y, minimized }`。
- 无服务端数据，无数据库。

## 5. 任务拆分（每个一个人能独立做完）

| # | 任务 | 依赖 | 改动面 | 验收 |
| --- | --- | --- | --- | --- |
| **T1** | 加构建：`scripts/build.mjs`（esbuild 打 `src/index.js` → `client.js`）+ `npm run build` + `package-lock.json` + `.github/workflows/ci.yml`（install → build → 断言产物与提交一致 → `npm test`） | — | 新增 | `npm run build` 后 `git diff --exit-code client.js` 为空 |
| **T2** | 把 `vendor/` 的手改还原成可复现 patch：重新生成 `patches/`（对 `vendor/dsh-client-ui-voice-conversation/lib/client.js` 的 `void VoiceConversation` 处），写清 base 版本 0.3.10；`THIRD_PARTY_NOTICES.md` 改成符合事实的表述；删掉带绝对路径的旧 patch | — | `patches/`、`THIRD_PARTY_NOTICES.md` | 干净 clone + `npm ci` + `npm run build` 得到与当前 vendor 一致的文件 |
| **T3** | `shared/constants.js` + `bus.js`：C3/C5/C6/C7 收敛成常量；`src/index.js` 的 `inject` 与 `index.js`（宿主）共用 `VOICE_WORKSPACE_TITLE` | T1 | 小 | 全文 grep 不到裸字符串 `'语音频道'` 与 `'voice-global:` |
| **T4** | `audio/endpoint.js`：把 `onFrame`（`client.js:1626-1722`）的阈值决策抽成纯函数 + 新增 `test/endpoint.mjs`（覆盖安静房/吵闹房/回声/超长） | T1 | 中 | 新测试全过，且 pipeline.mjs 的断点相关断言一行不改仍全过 |
| **T5** | `audio/speaker.js` + `speech/tts.js`：Speaker 类原样搬出；合成队列（`speak`/`wakeJob`/`nextChunk`/`pumpSpeech`/`startJob`/`playJobs`）搬出 | T1 | 中 | pipeline.mjs 的「10~23 段音频入队」「打断后不再播」断言全过 |
| **T6** | `session/generation.js` + `session/lifecycle.js`：19 行代际判断换 `token.isStale()`；会话开/挂/改名搬出 | T3 | 中 | 「挂断后仍在说」类断言全过；grep 不到 `callGeneration` |
| **T7** | `state/channel.js` 瘦身：`VoiceChannel` 只留状态 + 对外 API（`start/stop/subscribe/getSnapshot/setMicMuted/setSpeakerMuted/setVolume/toggleMicMute`），所有采集/网络/播放细节改为调用上面几个模块 | T4,T5,T6 | 大 | `VoiceChannel` ≤ 800 行；pipeline.mjs 全过 |
| **T8** | `ui/` 拆分：CSS 进 `ui/styles.js`；`attachDock`/`makeComposerEntry`/`makeSidebarEntry` 各自成文件；设置页按**一张卡一个文件**拆（`ui/settings/page.js` + `cards/speech.js`/`params.js`/`vad.js`/`device.js`/`advanced.js`），dock 按 `ui/dock/bar.js`/`pill.js`/`error-card.js` 拆（**0.10.0 的 R1/R2/R3 只改这几个文件，拆不到这个粒度就要二次返工**） | T3 | 大 | `npm run test:ui` 全过；`src/index.js` 里 CSS 字面量消失；设置页与 dock 的文件边界与上面一致 |
| **T9** | 状态单源：删 `this.state.recording` 与 `this.recording` 中的一份，统一从 snapshot 派生；删重复的 `this.interrupted = false`（`606`/`626`） | T7 | 小 | 定时器/静音相关断言全过 |
| **T10** | 文档对齐：修 `README.md:191` 不存在的 `dsh.voice-global.session`；统一窗口尺寸口径；`docs/ROUTE-REVIEW.md` 行号改符号名；`README.md` 排错表 4 行 → 3 行（删 `catalog`） | — | 小 | 按 README 步骤不会走到死路；排错表与 `report()` 的实际阶段一致 |

**关键路径**：T1 → T3 → T6 → T7。T2、T10 全程可并行；T4/T5/T8 在 T1 之后可并行。

### 5.1 0.10.0 前置任务（登记在此，避免挂在 T1-T10 之外没人跟）

T11/T12 **是 0.10.0 的前置，但不属于返工**。它们不改任何用户可见行为（T11 纯新增模块，T12 在 UI 引用前不生效），所以在 T1-T10 期间落地**不违反 §1「返工不加功能」**——真正的行为变更发生在 R1/R2/R3 的 UI 接入，那一步依赖 T8。

| # | 任务 | 依赖 | 改动面 | 验收 | 为什么不算返工 |
| --- | --- | --- | --- | --- | --- |
| **T11** | `shared/errors.js` + `unwrapRemote()`：C10 落地。错误码 → 「环节 + 厂商 + 原因 + 下一步」的纯映射表；`unwrapRemote` 保留 `code`/`details` | T3 | 新增 | `test/errors.mjs` 覆盖 6 类错误；既有调用点行为不变 | 纯新增文件；**不修改既有 `unwrap()` 调用点**，所以与 T7/T8 并行不冲突 |
| **T12** | `speech/selfcheck.js`：R1 自检的纯逻辑（输入 fake speech，输出三态 + 原因），不碰 DOM、不碰 `VoiceChannel` | T11 | 新增 | `test/selfcheck.mjs` 覆盖成功/无凭据/rejected/network/timeout/空音频 6 条；C12（不写通话状态）由用例断言 | 未被 UI 引用前不产生任何运行时影响 |

**0.10.0 的关键路径**：T8 完成 → R1/R2/R3 接入 UI。T11/T12 在 T8 之前即可完成，**不拖关键路径**。登记进本表的原因是：它们挂着 C10/C12 与两份新测试文件，不登记就会变成没人跟的孤儿任务。

**建议排期**：T1+T2+T10（第一批，一天）→ T3+T4+T5+T8（第二批）→ T6 → T7 → T9。

## 6. 施工纪律

1. **一个任务一个分支一个 PR**，分支名 `rework/T{编号}-{简述}`，从 `main` 切，合并前必须 rebase。
2. **测试文件采用白名单：护栏只读，新增须登记。**
   - **护栏只读**：`test/harness.mjs`、`test/pipeline.mjs`、`test/host.mjs` 的**既有断言一条都不许改**——包括为了让测试通过而改期望值。任何这类 PR 直接打回。
   - **允许新增的测试文件（白名单，每条对应一份契约或一条需求）**：
     | 文件 | 对应 | 引入任务 |
     | --- | --- | --- |
     | `test/endpoint.mjs` | 断点纯函数（§3.2） | T4 |
     | `test/errors.mjs` | C10 错误码映射 | T11（0.10.0） |
     | `test/selfcheck.mjs` | R1 自检纯逻辑 + C12 | T12（0.10.0） |
     | `test/ui-visible.mjs` | BUG-05 可见文本 / 可见宽度 ≥120px | R3（0.10.0） |
     | `test/gate-0.10.0.mjs` | 0.10.0 门禁汇总入口 | 0.10.0 收尾 |
   - **门禁脚本不算业务代码**：`test/gate-*.mjs` 是验收编排，可以随契约演进修改；但它只能串联既有断言或调用白名单内的测试，**不得内联改写护栏测试的断言**。
   - 白名单外的测试文件：先在本条登记（写清对应哪条契约/需求），再提 PR。
3. **每批提交必须说明「行为未变」的证据**：`npm test` 输出 + （UI 相关）`npm run test:ui` 输出。
4. **T4 之后**，断点阈值的任何调整都必须先改 `test/endpoint.mjs` 的期望值再改实现，不许反过来。
5. 对外契约 C1-C8（§3.1）与内部契约 C10-C12（§3.4）任何一条要改，必须在本文件里改档并通知全栈和测试，不许在代码里悄悄改。
6. **状态契约（§3.3）是 T7 的验收标准**：`getSnapshot()` 的 `phase`/`stage`/`error`/`truncated` 取值域与表格逐行对照，多一个少一个都算行为变更。
7. C9 已决定不拆（见 §3.3 决策记录），T8 **不要顺手拆**麦克风错误状态；`catalog` 行由 T10 从 README 删掉，实现里不要新增该阶段。

## 7. 附录：分支规约（团队协作）

- `main` 受保护，只接受 PR，不直推。
- 分支：`feat/<主题>`、`fix/<主题>`、`rework/T<n>-<主题>`、`docs/<主题>`。
- 提交信息：`<type>: <一句话>`（type ∈ feat/fix/docs/refactor/test/chore），正文写「改了什么、为什么、怎么验证」。
- 评审门禁（由架构师执行）：`npm test` 全过 + 契约 C1-C8 未被改动 + 没有为了让测试过而改测试。三条全满足才给「可合并」，否则「返工」。
- 一版本一 tag（`v0.9.0` 起），tag 前必须跑一次 `test:ui` 和真机最小集（`docs/ACCEPTANCE.md`）。
