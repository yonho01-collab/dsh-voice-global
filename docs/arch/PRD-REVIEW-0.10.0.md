# 架构评审 · PRD v0.2（0.10.0 范围）技术落位

- 评审对象：`docs/prd/PRD.md` v0.2（分支 `docs/prd-voice-global`，`cd2b473` + `7cfe5b0`）、`docs/prd/DECISIONS-0.10.0.md`
- 评审人：架构师
- 依据：`src/index.js`（0.9.0 源码基线，`client.js` 自 T1 起是产物，本文所有 `client.js:行号` 按 `src/index.js` 读）、`vendor/dsh-voice-speech-doubao/lib/index.js` 0.3.10、`test/pipeline.mjs`
- 结论：**0.10.0 可以按 PRD §6 的范围做，但有一处需求必须改（R1 的识别自检），新增三条契约，C1-C8 一条都不用动。**

---

## 1. 结论摘要

1. **设置页可以直接调 `synthesize` 做自检，不需要新增任何 Host 能力，也不需要改 `dsh.client.inject`。** 但必须先修一个客户端缺陷：现在的 `unwrap()` 会把远程错误 code 拍平成字符串，自检拿不到「原因」，R3 的「不出现英文环节 token」也做不到。
2. **DeepSeek 无 Key 时走 Remote（WebSocket `voiceSpeech` 命名空间），错误码 `voice-speech/missing-credentials`。** 合成路径在生成器里 throw，所以必须在 `for await` 里 catch，不能只 try 调用。
3. **R1 的识别自检（回录一段音频）在 0.10.0 做不了可信交付**：没有可用 Key（D10）就没有任何成功态可验证。建议 0.10.0 只做合成自检，识别自检顺延到 0.11.0——**这是需要产品改需求的一条**，替代方案见 §5.3。
4. 分支 `fix/p0-voice-settings`（`046d51c`）**不建议 rebase 保留，作为参考实现保存**，理由见 §6。

---

## 2. 可行性问题（逐条给代码依据）

### 2.1 设置页能否直接调 `synthesize` / `transcribe` 做自检？

**能，且现有代码已经具备全部条件。**

| 条件 | 现状 | 依据 |
| --- | --- | --- |
| 拿得到语音服务 | 客户端已有 `remoteService(ctx, 'voiceSpeech')`，从 `ctx.remote.namespaces` 表里读已挂载实例 | `src/index.js:28-39` |
| 不需要新的 inject 声明 | 不必往 `inject` 里加 `remote.voiceSpeech`——那条路在客户端挂载晚时会一直 pending（0.9.0 踩过，注释在 `src/index.js:22-27`）。走 namespaces 表即可，**C1/C8 不动** | 同上 |
| `synthesize` 可独立调用 | 它不需要会话、不需要通话、不需要麦克风；只要求 `text` 非空且不超过 `maxTextLength`（默认 600） | `vendor/…/lib/index.js:690-700` |
| `transcribe` 可独立调用 | 注释明确写「without submitting to an Agent」；只要求一段规范 16 kHz 单声道 PCM16 WAV | `vendor/…/lib/index.js:650-688`、校验在 `102-114` |
| 音频工具齐全 | 播放用 PCM 解码、重采样、WAV 编码都在同一模块里：`floatOfPcm16`（`256-269`）、`resample`（`271-290`）、`wavOf`（`292-323`）——`wavOf` 产出的头部与宿主 `recordingPcm` 的校验逐字段一致 | 两边对照 |
| 播放不需要通话 | 点按钮即用户手势，`sharedAudioContext()`（`203-212`）可直接建上下文播一段 | 同上 |

**代价：一个必须先修的前置缺陷。** 现在的 `unwrap()`（`src/index.js:350-357`）在信封 `ok:false` 时只抛 `new Error('voice-global: ' + code)`——code 被拼进 message，`details` 丢失。后果：

- 自检只能显示「voice-global: voice-speech/provider-failed」，做不到 R1 要求的「环节 + 厂商 + 原因」；
- R3 AC3「错误卡里不出现英文 stage token」直接违反（`voice-speech/...` 是英文 token）。

**做法**：新增 `unwrapRemote()`（或原地改造 `unwrap`，保留旧调用点行为），抛出带 `code` / `details` 的错误对象。这是 0.10.0 的第一块砖，R1 和 R3 共用。

### 2.2 凭据解析路径

解析全在 **Host 侧**，前端只写 ref、只读 `describe()` 的布尔结果，值永不回显：

| 厂商 | 解析调用 | ref 名（config 默认值） | 失败错误 |
| --- | --- | --- | --- |
| DeepSeek | `ctx.credentials.resolve(credentialRef(config.deepseekApiKeyEnv))`（`vendor/…/798`） | `DEEPSEEK_API_KEY`（`557`） | `voice-speech/missing-credentials` |
| 豆包 | 先 `resolve(apiKeyEnv)`，没有再取 `appIdEnv` + `accessTokenEnv` 一对（`vendor/…/802-811`） | `SPEECH_API_KEY` / `SPEECH_APP_ID` / `SPEECH_ACCESS_TOKEN`（`577-579`） | 同上 |

**但有一个缺口**：`catalog()` 只回豆包三个 ref（`vendor/…/631-635`），**没有回 DeepSeek 的 ref 名**。所以设置页现在只能判断豆包是否已配置（`src/index.js:4344-4352`），判断不了 DeepSeek。

三个选项：

- **A（0.10.0 推荐）**：客户端把 `DEEPSEEK_API_KEY` 作为常量（和 `VOICE_WORKSPACE_TITLE` 一样收进 `shared/constants.js`，见 C11），`describe(['DEEPSEEK_API_KEY'])` 判断是否已配置；读不到就当「未知」显示，不冒充。
- B：给 vendor 的 `catalog()` 加一个 `deepseekApiKeyRef` 字段（第二个 vendor patch）。更正确，但 0.10.0 是 RC，尽量少碰第三方包，放 0.11.0。
- C：靠自检失败反推。做不到——D4 要求打开页面就显示「已保存 · 未验证」，不能等用户点。

选 A。风险：若某 profile 改过 `deepseekApiKeyEnv`（该字段没有任何 UI 暴露，只能改配置文件），会显示「不含已配置」→ 用户点自检仍能成功。属可接受的降级。

### 2.3 DeepSeek 无 Key 时自检报什么、走哪条通道

- **通道**：Remote（认证 WebSocket 上的 `voiceSpeech` 命名空间），不是 HTTP 路由。前端拿到的可能是两种形态之一：调用即返回 `{ok:false, error}` 信封，或在 `for await` 迭代时抛错。
- **合成**：`deepseekAuth('tts')` → 无 value → `new RemoteError('voice-speech/missing-credentials', 'Configure your DeepSeek API key in Harness credentials.', { operation: 'tts' })`（`vendor/…/797-800`）。因为 `synthesize` 是异步生成器，**这个错误在第一次 `iterator.next()` 时才出现**（`vendor/…/756` 的 `if (state.failure !== void 0) throw state.failure`），所以自检的 try 必须包住整个 `for await`，只包调用的写法会漏。
- **识别**：`transcribe` 是普通 async，直接 reject，同一错误码（`656-666` → `deepseekAuth('asr')`）。
- **错误码全集**（`vendor/…/812-825`）：

| code | details | 来源 |
| --- | --- | --- |
| `voice-speech/missing-credentials` | `{ operation: 'asr'\|'tts' }` | 凭据未配置 |
| `voice-speech/provider-failed` | `{ operation, reason: 'network'\|'protocol'\|'rejected'\|'timeout' }` | 厂商拒绝/网络/协议/超时 |
| `voice-speech/invalid-request` | `{ reason: 'audio'\|'text'\|'voice' }` | 本地参数问题（自检自己的 bug） |
| 普通 `Error` | — | 调用方取消（`caller.aborted`）或服务卸载 |

`reason='rejected'` 是厂商把 HTTP 拒绝（错 Key、额度耗尽）压成的统一值（`148-161`），**不要再往细里猜**——猜额度还是猜 Key 都不可靠，UI 文案应写「请求被拒绝（凭据或额度）」。

### 2.4 错误码 → 三态 → 中文原因（R1 与 R3 的共同映射表）

| 错误 | 三态 | 环节标签 | 原因文案 | 下一步动作 |
| --- | --- | --- | --- | --- |
| `missing-credentials` + `operation:'tts'` | 未配置 | 合成 | 未配置语音凭据 | 打开凭据输入 / 去 Harness 设置 |
| `missing-credentials` + `operation:'asr'` | 未配置 | 识别 | 未配置语音凭据 | 同上 |
| `provider-failed` + `rejected` | 未验证（失败） | 合成/识别 | 请求被拒绝（凭据或额度） | 检查 Key 与控制台开通 |
| `provider-failed` + `network` | 未验证（失败） | 同上 | 网络失败 | 重试 |
| `provider-failed` + `timeout` | 未验证（失败） | 同上 | 请求超时 | 重试 |
| `provider-failed` + `protocol` | 未验证（失败） | 同上 | 服务返回异常 | 重试 / 反馈 |
| `invalid-request` | 不算用户错误 | — | （内部日志，不展示） | — |
| 普通 Error（已取消） | 保持原状态 | — | 不展示 | — |

---

## 3. 契约增量

### 3.1 C1-C8 一条都不用动

逐条核对：`dsh.client.inject` 不变（§2.1，走 namespaces 表）；`cordis.patch.yml` 不变（不新增插件行）；localStorage 三个 key 不变（自检结果**不持久化**，只存在于打开期间——参考实现也是这么做的）；`DEFAULT_SETTINGS` 25 个字段不变（不新增设置项）；Workspace 标题不变；四个 window 事件名不变（设置页与通话在同一模块，不需要总线）；三个槽位名不变（错误卡画在既有 dock 内部，不开新槽位）。

### 3.2 新增三条（需通知测试，属 REWORK-PLAN §3.1 的通知范围）

编号从 **C10** 起（C9 已被「麦克风 stage 不拆」占用，且已决定不采用，避免复用编号）。

**C10 · 语音错误码契约**
客户端拿到远程失败时必须保留 `code` 与 `details`，不得拍平成字符串。
- 输入：Remote 失败（信封 `{ok:false}` 或迭代中抛错）
- 输出：`{ code: string, details: { operation?, reason? }, message: string }`
- 禁止：`unwrap()` 现有的 `new Error('voice-global: ' + code)` 写法（`src/index.js:350-357`）
- 消费方：R1 自检结果、R3 错误卡、`shared/errors.js` 的映射表（§2.4）

**C11 · 凭据 ref 契约**
`DEEPSEEK_API_KEY` / `SPEECH_API_KEY` / `SPEECH_APP_ID` / `SPEECH_ACCESS_TOKEN` 四个 ref 名是前端常量（收进 `shared/constants.js`），来源是 vendor config 默认值；前端只用 `credentials.describe([...])` 读布尔，永不读值。

**C12 · 自检不得进入通话状态**
自检结果只写设置页本地 state，**不得**调用 `channel.report()` 或修改 `phase`/`error`（`src/index.js:1217-1223` 的 `report()` 会把正在进行的通话打成 `phase='error'`）。自检可以建自己的 `AudioContext` 播一段，但不碰 `VoiceChannel` 的任何字段。

---

## 4. R1/R2/R3/R8 落位（怎么排，才不在 0.10.0 返工第二次）

### 4.1 核心判断：T8 只拆不改，R2/R3 排在 T8 之后、但落在 T8 拆出的文件边界上

REWORK-PLAN 给 T8 定的验收是「行为不变」，R2（合并保存）、R3（错误卡）都是行为变更。混在 T8 里会让 T8 的验收标准自相矛盾，所以：

- **T8 只做结构**：设置页按「一张卡一个文件」拆（`ui/settings/page.js` + `cards/speech.js` / `params.js` / `vad.js` / `device.js` / `advanced.js`），dock 按 `ui/dock/bar.js` / `pill.js` / `error-card.js` 拆。**这条要补进 T8 的执行细节**（原文只写了「各自成文件」）。
- **R2 在 T8 之后单独提交**，只改 `cards/speech.js` + `page.js`（保存聚合在一个提交里），改动面从现在的 400 行缩到一个文件。若反过来（先做 R2 再等 T8 拆），这 400 行会被拆一遍，等于写两次。
- **R3 同理**：`shared/errors.js`（映射表）+ 只改 `ui/dock/error-card.js` 和 `ui/composer.js` 的错误渲染。BTW BUG-05 的宽度修复落在 T8 拆出的 `ui/styles.js`。
- **R1 与 T8 并行、在 T8 后接入**：新增两个文件 `speech/selfcheck.js`（纯逻辑，可单测，不碰 DOM）与 `ui/settings/cards/selfcheck.js`（渲染）。纯逻辑与 UI 分离后，D10 缺 Key 也不影响自动化验证（§5.2）。

### 4.2 落位表

| 需求 | 落点 | 时机 | 为什么不是别的时机 |
| --- | --- | --- | --- |
| R1 三态 + 合成自检 | 前置：C10 的 `unwrapRemote` + `shared/errors.js`；主体：`speech/selfcheck.js` + `cards/selfcheck.js` + `cards/speech.js` 页头状态 | T8 之后 | 依赖 T8 拆出的 `cards/speech.js`；`unwrapRemote` 必须最先做，否则自检没有原因可显示 |
| R1 的识别自检 | **0.10.0 不做**（见 §5.3） | 0.11.0 | 无 Key 无法验证成功态 |
| R2 单一保存 | `cards/speech.js` + `page.js` + `shared/settings.js` 的写入合并 | T8 之后，独立提交 | 行为变更，不能进 T8 |
| R3 错误卡 | `shared/errors.js` + `ui/dock/error-card.js` + `ui/composer.js` + `ui/styles.js`（BUG-05） | T8 之后 | 渲染文件在 T8 才存在 |
| R8 文档 | **并进 T10b**（见 4.3） | 立即（不等 T8） | 纯文档，与代码无冲突 |
| R4/R5/R7/R9 | 均为 T8 拆出文件之上的增量 | 0.11/0.12 | 拆分时不预留出口就要二次拆 |

### 4.3 R8 与 T10 合并的做法

T10 已在 `rework/T1-build` 完成：`dsh.voice-global.session` 假 key、窗口尺寸口径、ROUTE-REVIEW 行号。剩余的合并成一次 **T10b** 提交：

| 项 | 现状 | T10b 动作 |
| --- | --- | --- |
| `catalog` 错误阶段 | README:116 + DETAIL:34 仍在（我在第一批评审里叫它 B2） | 删两处，排错表改 3 行 |
| 设置分组 | USAGE:45/51 写「通用/高级」，实际五张卡 | 按实际五卡改写 |
| 音色归属 | USAGE:53 / DETAIL:22-23 与实现不一致（在「设备与声音」） | 对齐 |
| 会话标题口径 | README:110「12-06 18:21 · 通话摘要」vs README:149「语音频道 · MM-DD HH:MM」 | 统一到后者 |
| 「恢复默认」文案 | 点下去即 `localStorage.removeItem`，旁边写「点保存生效」（`src/index.js:4684-4686`） | **不放进 T10b**，随 R2 一起改（要改的是行为，不是文案） |

T10b 的验收 = R8 的 AC（「仓库内不再出现 catalog 错误阶段 / 275×495 / dsh.voice-global.session」+「排错表阶段与 `report()` 一致」）。

### 4.4 建议新增两个 0.10.0 任务（不进返工 T1-T10，避免违反「返工不加功能」）

- **T11 `shared/errors.js` + `unwrapRemote`**：C10 的落地，纯函数 + 单测（6 种错误 → 6 条文案），R1/R3 共用。**这是 0.10.0 的第一块砖。**
- **T12 `speech/selfcheck.js`**：合成自检的纯逻辑（输入 fake speech，输出三态 + 原因），单测覆盖成功/无凭据/拒绝/网络/超时/空音频 6 条。

---

## 5. 风险与应对

### 5.1 计费（D6）

自检真发一次 `synthesize`。文案必须写清「会消耗一次合成额度」，且**不自动跑**。建议：自检报告区默认显示「未自检」，只有点了才发请求；失败重试算第二次请求，按钮文案在失败后改成「重新自检」以示再次计费。

### 5.2 D10 无 Key 下怎么证明自检是对的

真机只能覆盖失败路径（无 Key → `missing-credentials` → 「未配置」），这没问题。**成功态靠 stub 覆盖**：`test/pipeline.mjs:171-217` 的 `makeSpeech()` 已经返回 `{ok:true, value: stream}` 形态，加一个 `test/selfcheck.mjs`（属 REWORK-PLAN §6 白名单已登记的测试文件）就能覆盖成功、无凭据、rejected、network、timeout、空音频六条。**所以「无 Key」不等于「自检逻辑不可验证」**，只是真机成功态未验收——这一点要在交付说明里写清楚，别写成「自检已验证」。

### 5.3 R1 的识别自检：0.10.0 做不了可信交付（需产品改需求）

PRD R1.2 与 AC2 要求「识别、合成两条独立结果」。技术上有三条路，代价差别很大：

| 方案 | 做法 | 问题 |
| --- | --- | --- |
| B 回环自检 | 合成一句 → 重采样成 16k WAV → 再送给 `transcribe` | 不依赖麦克风，但要两次真实请求两次计费；合成音的识别率未知（数字/英文尤其不稳）；**无 Key 时成功路径完全不可验证**，等于交付未验证代码 |
| C 随包音频 fixture | 内联一段 1.5 秒人声 WAV（base64 约 64KB）打进产物 | 产物从 187KB 涨到 ~250KB；fixture 还得先真机录一次 |
| **A 只做合成自检（推荐）** | 识别自检位显示「需要 Key 与一段录音，0.11.0 提供」 | 需要把 R1.2/AC2 改成「合成自检优先，识别自检顺延」 |

**建议 A**：0.10.0 是 RC，且 D10 明确没有可用 Key。R1 的核心价值是「不再冒充已连接、失败能说出原因」，这一点合成自检 + 三态已经能达成；识别自检在有 Key 的环境里才能验证，硬塞进 0.10.0 只会交付一段没人验证过的代码。若产品坚持两条都做，选 B 不要选 C（C 的产物膨胀和内联音频不值得）。

### 5.4 R2 的核心难点：保存是跨两个存储的「半事务」

一次保存要写三类东西：宿主凭据（`credentials.set`）、语音服务配置（`formRef.current.update()`，异步接受/拒绝，`src/index.js:4386-4398`）、本机偏好（`localStorage`）。现在的实现是三处各自成败，会出现「Key 存了、厂商没生效」的静默半成功。

**契约建议（属 R2 自己的验收，不改 C1-C12）**：保存必须按顺序执行「凭据 → 厂商 → 偏好」，前一步失败即停、保留已成功部分的回执，并在页头写明「已保存 2/3：厂商未生效」。**不要**做成「要么全成要么全回滚」——凭据无法回滚（值不回显，回滚等于删掉用户 Key，比半成功更糟）。

### 5.5 其他

- 自检本地超时设 15s（远端 `timeoutMs` 默认 60s，别让用户等 60 秒）。
- 自检期间禁用保存按钮（参考实现已这么做），避免「正在验证的配置被改掉」。
- R3 AC5 的可见宽度断言用 `Range` 测量，不用 `textContent`——这条 PRD 已经写对，测试照着做即可。

---

## 6. 分支 `fix/p0-voice-settings`（`046d51c`）评估：**作为参考实现丢弃，不 rebase**

### 6.1 结论

不合入、不 rebase；把这个提交打一个参考 tag（`ref/p0-voice-settings`）保留，0.10.0 按 T8 之后的目录结构重写。**但它有参考价值，不要删分支。**

### 6.2 理由

1. **rebase 在机制上不成立。** 它改的是 `client.js`（+572/-60），而 `client.js` 自 T1（`061adf9`）起是 esbuild 产物（4383 行、注释被重排、内容由 `src/index.js` 生成）。rebase 到现在的 main 会在整个文件上冲突；唯一可行的是把 diff 手工搬进 `src/index.js`——那已经不是 rebase，是重写。
2. **时序上违反两条已定纪律。** `rework/T1-build` 之后 T1-T9 的门禁是「行为不变」，PRD §4 也写死「返工期间不加功能」。这个分支在返工尚未合并时改了三处行为（状态文案、合并保存、错误卡）。
3. **结构上会被 T8 重写一遍。** 它在 5000 行单文件里实现 R1-R3，而 T8 之后设置页是 `ui/settings/cards/*.js`。先合并它的 572 行，T8 就要把这 572 行再拆一次——这正是 PRD 要避免的二次返工。
4. **质量上未经评审且有一处实质缺陷。** 它自己写了 `openSpeechStream()` 保留信封错误（思路对，与我的 C10 同向），但读的是 `failure.data`，而 DSH 的 `RemoteError` 把附加信息放在 **`details`**（`code` / `details` / `isDSHRemoteError`）；`data` 恒为 undefined，分类退化成对英文 message 做正则匹配。这个错误在重写时要避开——C10 要写死字段名。
5. **它主动放弃了识别自检**（注释：「Recognition cannot be checked here (there is no microphone and no recording)」），与 §5.3 我的结论一致——这说明该结论不是拍脑袋，但结论本身要写进 PRD，不能只躺在代码注释里。

### 6.3 值得抄进设计稿/新实现的 6 处细节

1. 页头状态由 `asrProvider`/`ttsProvider` 推导，不再写死「豆包」（`046d51c` 第一段 hunk）
2. 未自检时明确显示「已保存 · 未验证」，并在自检说明里写「结果只保留在这次打开里」（对应 D4、C12 的不持久化）
3. 「试一句」按钮的 busy / disabled 态，以及 `dirtyCount > 0` 时禁止自检
4. 自检只判「首个 chunk 有 audio」，不校验音频内容——正确，避免把格式差异当失败
5. 失败后按钮文案改「重新自检」——隐含二次计费提示，符合 D6
6. 错误卡「重试」不新建通话（R3 AC2 的语义）

---

## 7. 0.10.0 最小可行实现步骤（每步可独立验收）

> 前置：`rework/T1-build` 合入（含 T10 的大部分）→ 再按 T3/T8 完成结构拆分。以下步骤在 T8 之后开始。

| # | 步骤 | 产出 | 验收 |
| --- | --- | --- | --- |
| 1 | **T10b** 文档收尾（§4.3 五项里除「恢复默认」） | 一次 docs 提交 | grep 无 catalog 阶段 / 275×495 / `dsh.voice-global.session`；npm test 全过 |
| 2 | **T11** `unwrapRemote` + `shared/errors.js` | 纯函数 + `test/errors.mjs` | 6 种输入 → 6 条中文文案；旧 `unwrap` 调用点行为不变 |
| 3 | **T12** `speech/selfcheck.js` | 纯逻辑 + `test/selfcheck.mjs` | 成功/无凭据/rejected/network/timeout/空音频 6 条全过（用 `makeSpeech` stub） |
| 4 | 设置页状态三态（R1.1/R1.4） | `cards/speech.js` 页头 + C11 的四个 ref | 无 Key profile 打开不出现「已连接」；DeepSeek 已配置显示「已保存 · 未验证」 |
| 5 | 「试一句」自检 UI（R1.2/R1.3） | `cards/selfcheck.js` + 播一遍 + 计费文案 | 点一次 10s 内出结果；失败显示「环节 + 厂商 + 原因」；不触碰通话状态（C12） |
| 6 | R2 单一保存 | `page.js` + `cards/speech.js` | 改厂商+Key+音色 → 一次保存三处生效；页头一个主按钮；未保存提示；半成功有回执 |
| 7 | R3 错误卡 + BUG-05 | `shared/errors.js` 消费方 + `ui/dock/error-card.js` + `ui/styles.js` | 拒绝麦克风能读完完整下一步；错误卡无英文 token；可见宽度 ≥120px（Range 测量） |
| 8 | RC 收尾（D9） | 版本号、CHANGELOG、`verify-release.sh` | `npm test` + `test:ui` 全过；**不打 tag、不发布**；交付说明如实写「真机仅覆盖无 Key 失败路径」 |

**关键路径**：1 → 2 → 3 → 4/5 → 6 → 7 → 8。步骤 2 是唯一「看起来不面向用户但必须先做」的一步，跳过它 R1 和 R3 都做不出原因文案。

---

## 8. 附：与既有文档的口径

- 本文所有 `client.js:行号` 按 `src/index.js` 读（两者在 T1 时字节一致）。PRD 正文引用的 `client.js:4430`、`4535`、`4368-4412` 等行号同此口径，均可在 `src/index.js` 对应位置核实——我抽查了 `4435`（页头写死「豆包 · 已连接」）、`4344`（只 describe 豆包三个 ref）、`4684-4686`（恢复默认点击即落盘却写「点保存生效」）、`1806-1815`（latency 只进快照不渲染），**均与 PRD 描述一致**。
- `docs/USAGE.md:60`「默认 2 句」确实过期（`DEFAULT_SETTINGS.maxSpokenSentences = 0`），与 R6 描述一致。
- 本评审新增的 T11/T12 已登记进 `REWORK-PLAN` **§5.1「0.10.0 前置任务」**（不混进 T1-T10 返工表，两者互不打扰）：
  T11 纯新增、不改既有调用点，T12 未被 UI 引用前不产生运行时影响，因此在返工期间落地不违反「返工不加功能」；
  0.10.0 的关键路径仍是「T8 完成 → R1/R2/R3 接入 UI」，T11/T12 在 T8 之前完成，不拖关键路径。
