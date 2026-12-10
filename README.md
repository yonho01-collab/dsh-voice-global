# 全局语音频道 · dsh-voice-global

一个 DSH 插件：在**任意界面**上随时开口说话。想在某个对话里用嘴补充，就在那个对话里打——话落在那个对话自己的上下文；想离手布置任务，就打通全局的「语音频道」，切页面也不中断。

> 本插件**接管了官方 `voice-call` 插件的位置**，并把它拆成两套互不干扰的通话：
>
> - **会话内通话**——在任意对话里点输入框的电话，通话就绑在**这个对话本身**：复用当前会话、不新建任何东西，说出来的内容直接落进这个对话的本地上下文。适合边看上下文边用嘴补充。
> - **全局通话**——侧栏「语音通话」入口、`⌥V`、右下角浮窗走的是这一套，所有全局通话都落在独立的「语音频道」会话里，切换对话、开插件页都不中断。适合像打电话一样布置和跟进任务。
>
> 只有一个麦克风，所以两套互斥：已经有一通在跑时，另一处拨号会被拒绝并提示先挂断。装好本插件后可以直接卸载 `voice-call`。

![输入框里的电话按钮](docs/ui-composer.png)

![语音通话条（展开对话）](docs/ui-call.png)

![语音通话条（一条状态）](docs/ui-call-compact.png)

![设置页](docs/ui-settings.png)

## 现在的样子

- **对话内通话**（会话内）：每个对话的输入框右侧（模型名旁边，原来 `voice-call` 那个电话的位置）有一个电话图标。点一下，**输入框原地展开成通话面板**——顶部状态 + 计时，中间最近一句「你 / AI」，底部静音 / 播放 / 挂断，外观和全局通话条是同一套三段结构；挂断后恢复成输入框。这通电话**绑定在当前这个对话上**：不新建会话、不写「语音频道」、不改当前会话标题、也不弹右下角浮窗，说的话直接进这个对话的本地上下文
- **左侧栏入口**：「＋ 新对话」下方一个小电话图标，点一下直接开麦；通话中显示计时，再点把通话窗口拉回前台
- **语音通话条**：300 宽、跟 DSH 同一套卡片语言的浮条，默认贴在右下角。只有一条状态（状态点、状态文字、计时），点 ⌄ 才展开出「你 / AI」最近两句；支持图钉（默认钉在右下角，拖动即取消）、可收起成 38px 小胶囊；皮肤跟随 DSH 主题（可在设置里固定浅色 / 深色）
- **一套设置页**：语音服务、通用设置、高级设置三段，皮肤、自动静音、快捷键、音量都在通用设置
- **全局通话记录**：每次**全局**通话在侧栏「语音频道」文件夹里生成一个带日期时间的会话，按时间排序，点开就能回看那一轮的上下文。会话内的通话不产生新会话，记录就在那个对话自己的历史里
- 自动断句：说完停顿一下自动识别并发送
- 回答按句流式播报，可以开口打断
- 语音识别 / 合成直接复用 profile 里已启用的语音服务（豆包或 DeepSeek）
- `⌥V`（Alt+V）仍然可以随时开始/挂断

## 依赖

- DSH 桌面端（Web 客户端形态，0.2.x）
- 麦克风权限
- 语音服务凭据（二选一）：
  - **DeepSeek**：复用 Harness 已保存的 `DEEPSEEK_API_KEY`
  - **豆包 / 火山引擎**：填写自己的 API Key，或旧控制台 App ID + Access Token

这个 bundle **自带语音服务**（随包携带 MIT 许可的 `@deepseek-ai/dsh-voice-speech-doubao`、
`@deepseek-ai/dsh-personal-agent` 和官方通话客户端），不再要求单独安装 `voice-call`。
本插件**不自带任何 ASR/TTS 凭据或共享密钥**，费用由你自己的服务商账号承担。

## 安装

**从 GitHub（推荐）**

在 DSH 里：**插件 → 添加插件**，输入：

```
github:yonho01-collab/dsh-voice-global
```

也可以把仓库拉下来，用本地路径安装（不依赖任何已发布的 Release 资产）：

```sh
git clone https://github.com/yonho01-collab/dsh-voice-global.git
cd dsh-voice-global
dsh plugin --profile desktop add "$PWD"
```

> 从 **0.10.0** 起有可用的发布包了。要装发布版，用下面这条（永远指向最新版，不用改版本号）：
>
> ```sh
> dsh plugin --profile desktop add https://github.com/yonho01-collab/dsh-voice-global/releases/latest/download/dsh-voice-global.tgz
> ```
>
> 要固定版本或回滚，换成带 tag 的形式：`.../releases/download/<tag>/dsh-voice-global-<版本号>.tgz`，例如
> `.../releases/download/v0.10.0/dsh-voice-global-0.10.0.tgz`、回滚用 `.../releases/download/v0.9.0/dsh-voice-global-0.9.0.tgz`。
>
> 回滚后**别只看插件列表里的版本号**：0.10.0 RC 时期的包也写成过 `0.9.0`。装完用 `shasum -a 256 ~/.dsh/profiles/desktop/node_modules/dsh-voice-global/client.js` 核对。

**在 DSH 界面里装本地目录**


在 DSH 里：**插件 → 添加插件 → 本地目录**，选这个仓库的目录。

或者用 `plugin_manager`：

```json
{ "action": "install_bundle", "target": "/绝对路径/dsh-voice-global" }
```

装好后**重启一次应用**（Host 半边要创建「语音频道」工作区文件夹），之后刷新页面即可在左侧栏「＋ 新对话」下方看到电话图标。插件市场收录后，也可以直接在 **DSH 市场** 搜索安装。

Host 会在 `~/Documents/deepseek-harness/语音频道` 创建并注册这个文件夹；如果该目录不可写，会依次回落到 `~/Documents/DeepSeek Harness/语音频道`、`~/.dsh/voice-global/语音频道`。都失败时通话仍可用，只是历史会话留在默认工作区。

## 配置

装好后打开 **设置 → dsh-voice-global**，只有一个页面，从上到下是：

1. **语音服务**：状态、识别/合成厂商、豆包凭据（API Key 或旧控制台 App ID + Access Token）。点「应用」保存到宿主凭据库，DeepSeek 复用 Harness 的 API Key。
2. **通话参数**：下面这张表，保存在本机浏览器。

**通话参数（可改，存在本机浏览器）**：

| 字段 | 默认值 | 作用 |
| --- | --- | --- |
| 快捷键 | `Alt+V` | 开始/挂断，写法如 `Alt+V`、`Meta+Shift+V` |
| 会话名 | 语音频道 | 会话标题里的主题词；标题格式是「时间 · 摘要」，第一句后摘要会替换它 |
| 断句静音（毫秒） | 400 | 说完停顿多久算一句结束 |
| 预识别静音（毫秒） | 250 | 静音到这么久就先把已录到的音频送去识别；0 关闭 |
| 慢回复垫音（毫秒） | 2800 | 只在每通电话的第一轮、模型这么久没出字时才垫一句；每通换一句，后续轮次保持安静，0 关闭 |
| 收音阈值 | 0.012 | 越小越灵敏，环境吵就调大 |
| 最短说话（毫秒） | 200 | 播报时开口多久才触发打断 |
| 单句最长字符 | 600 | 一句太长就切开再合成 |
| 第一句开口字符 | 10 | 第一句攒到这么长就按逗号切开先念，不用等句号；0 恢复等句号 |
| 外观皮肤 | 跟随 DSH 主题 | 跟随 DSH 主题 / 始终浅色 / 始终深色；通话条不再放切换按钮，改在设置里 |
| 播放音量 | 1 | 只影响本客户端播放 |
| AI 工作时自动静音 | 开启 | 思考、跑工具时自动关麦，这期间说的话不会送去识别；AI 开口播报时让开麦克风，可以直接开口打断；轮次结束或需要你回答时自动打开；点窗口里的「自动静音」可临时开麦 |
| 麦克风 | 系统默认 | 有多路输入时指定具体设备 |
| 会话预设 | 空 | 填 `voice` 用只读预设（需先安装）|

默认值刻意和语音服务出厂的阈值一致，所以不改也等于沿用原配置。点「恢复默认」清掉覆盖。

底层存储：设置和工作区/窗口位置都在本机浏览器的 `localStorage`（`dsh.voice-global.settings`、`dsh.voice-global.window`）；通话记录本身是 DSH 会话。

## 怎么用

1. 点左侧栏「＋ 新对话」下方的**电话图标**（或按 `⌥V`）开始，首次会请求麦克风权限
2. 手机样式窗口出现在右下，直接说话；停顿约 0.4 秒自动发送
3. AI 回答时可以直接开口打断；窗口里可以静音麦克风、静音播放，对话区始终展开可滚动
4. 按住状态条可以拖动换位置（拖动即取消钉定）；点 ⌄ 展开对话、点「−」收起成小胶囊；红色电话挂断
5. 每通**全局**电话都会在侧栏「语音频道」文件夹里留下一个「语音频道 · 12-06 18:21」会话，点开可回看上下文；在对话里打的电话不新建会话，内容进那个对话本身

窗口位置和收起状态会记住；通话计时从接通开始，挂断后保留在最后一个会话里。

## 状态与排错

报错会带阶段标签（`microphone` / `speech` / `session`），先看标签再看下表。

**打开调试追踪**：在浏览器控制台执行 `localStorage.setItem('dsh.voice-global.debug', '1')` 后刷新，插件会：

- 把每个激活阶段记到 `__vgTrace`（`apply:start`、`slot:registered`、`session:retain-failed` 等）
- 把通话实例暴露为 `__vgChannel`，可以直接查看 `__vgChannel.getSnapshot()` 的当前状态

正式使用不需要它；排查完用 `localStorage.removeItem('dsh.voice-global.debug')` 关掉。

| 现象 | 先看 |
| --- | --- |
| 圆钮没出现 | 插件是否启用；是否刷新过页面 |
| 「没有找到语音服务插件」 | 本 bundle 的语音服务行是否挂载；重启应用后看「设置 → dsh-voice-global」是否显示可用 |
| 能识别但没声音 | TTS 凭据、音量滑块、输出设备 |
| 有声音但识别失败 | ASR 凭据与服务开通、网络 |
| 环境噪声频繁打断 | 用耳机；在设置 → dsh-voice-global 里调高「收音阈值」或「最短说话」 |
| 说完没反应 | 看状态是否停在「思考中」：识别可能没返回文本（合成音、太吵）；`microphone` 前缀表示设备权限 |
| 卡片一直停在「回答中」 | 已内置回收：最后一段音频播完立刻回到「在听」，另有轮询兜底；两分钟无响应会报超时并释放音频 |
| 全局通话多一个会话 | 正常：每次全局通话在「语音频道」文件夹里新建带时间的会话；会话内通话不会新建 |
| 提示「正在另一通通话中」 | 正常：只有一个麦克风，先挂断正在进行的通话再拨号 |

## 实现

| 文件 | 职责 |
| --- | --- |
| `index.js` | Host 半边：创建并注册「语音频道」工作区文件夹（`workspaceRegistry`） |
| `client.js` | 侧栏入口、语音通话条（compact / full 两档、图钉、胶囊）、独立语音服务设置页、麦克风采集与 VAD、WAV 编码、预识别、按时间会话提交、并行合成、按序播放 |
| `cordis.patch.yml` | 插入语音服务三行（与 `voice-call` 同 id，避免重复挂载）+ 本插件行 |
| `vendor/` | 随包携带的 MIT 许可语音服务包（豆包 ASR/TTS、personal-agent、官方通话客户端），见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) |

浏览器侧只用 Client 模块表里的 React，不额外打包依赖。侧栏入口走 `sidebar.session.action`
HOC 槽位；通话窗口是 `document.body` 上的 fixed 层（`shell.overlay` 会被会话列盖住）。
Workspace 通过 `ctx.workspaces` 读取；全局通话走 `ctx.sessions.create({ workspaceId })` 每通新建，会话内通话则用 `ctx.sessions.retain(当前会话)` 直接借用
新建一个，标题为「语音频道 · MM-DD HH:MM」。

语音调用走
`ctx.remote.voiceSpeech`（`catalog` / `transcribe` / `synthesize`），
会话走 `ctx.sessions.create` + `retain` + `session.prompt`，
回复从 `binding.eventSource` 的 `text-delta` 流里取。

链路本身的时序优化（麦克风优先启动、断句期预识别、并行合成、垫音缓存、
打断静音、端内延迟拆分）见 [docs/OPTIMIZATION.md](docs/OPTIMIZATION.md)。

## 实现要点（改代码前先看）

浏览器模块表有几个坑，踩过一次就别再踩：

1. **`inject` 必须是模块级静态导出**。动态插件运行时只读模块导出的 `inject`，不会看 `apply` 函数上的属性；写成 `apply.inject = [...]` 等于没声明，插件根本不会激活。
2. **`require` 只能同步取模块表里已有的包**，不能像 Node 那样按子路径 import；`require.async` 只在启动图里有对应的行时可用。
3. **Remote 方法返回的是信封**，`synthesize` 返回的是流句柄——先 `unwrap()` 再 `for await`，否则音频永远进不了播放。
4. **事件窗口会重放**：同一段回答先以 `append` 到达，`settle-assistant` 时又重放一次，所以按条目 id 去重，否则同一句话念两遍。

## 已知限制

- 采用「说完再识别」，不是逐字实时转写（与上游 ASR 形态一致）
- 语音会话默认沿用 profile 的默认预设，工具权限和普通会话一样；只读预设见上一节（与 `voice-call` 有冲突）
- 通话条是桌面浮窗（300 宽，一条状态或展开对话），不是真正的手机全屏来电界面
- 窗口位置/收起状态存在本机浏览器，不同浏览器不共享
- 一次只能有一通电话：会话内通话和全局通话互斥，共用一个麦克风
- 「语音频道」工作区需要重启一次应用才会创建；创建失败时历史会话回落到默认工作区，不会影响通话
- 外放打断采用保守门槛（2× 房间阈值 + 240 ms），很吵的房间里可能要说得更响
- 自动化验证覆盖不到「真人对着麦克风说话」这一段，需要在真实客户端里试
- 本 README 里出现的延迟数字全部是确定性模拟，不是真机测量；真机体感仍未验收

## 轻模式（可选）：没有任何工具的语音预设

默认的语音会话沿用当前默认预设，工具权限和普通会话一样。想让它彻底碰不了文件，用同级的 `dsh-voice-preset` 目录：那是一个完整的预设包，只含一条说话人设，没有 fs / bash / 搜索工具。

**注意一个已知问题**：这个预设和 `voice-call` 插件同属一个 profile 时会被停用——`voice-call` 判定 `preset-voice` 这个 Loader 行不是它的配置，回写自己的配置时把整行删掉了。所以当前推荐做法是：

1. 在普通会话里让语音频道跑默认预设（工具权限和普通会话一致，但不会动你正在用的那个会话）
2. 真要只读，需要先把 `voice-call` 换成不管理预设行的版本，或者把预设行改成它认得的形式

装预设包的步骤（供调整后使用）：**插件 → 添加插件 → 本地目录** 选 `dsh-voice-preset`，再到 **设置 → dsh-voice-global** 把「会话预设」填 `voice`。

**注意**：预设只在**新建**语音会话时生效。全局语音频道每拨一次都会新建一个会话，改完设置挂断再拨一次就生效；会话内通话沿用该会话原本的预设，改设置不会影响它。

## 测试

```sh
npm test
```

`test/harness.mjs` 在桩浏览器里加载 `client.js`，驱动 `apply`，渲染两个 slot 贡献，并覆盖断句切分、清洗、快捷键与事件去重。不启动 DSH，也不碰麦克风。

`test/host.mjs` 用临时 HOME 跑 Host 半边，确认只创建/注册一次「语音频道」工作区，且已有工作区不会被重复创建。

`test/ui-smoke.mjs` 用真实 Chromium 加载 `client.js` 和 `attachDock`，断言通话窗口的显示/收起、
拖拽、计时、静音、对话区、错误态与销毁，并生成 `docs/ui-call.png`。需要 Playwright 和 Chromium，没有时自动跳过：

```sh
npm run test:ui
```

`test/pipeline.mjs` 用可控延迟的假语音服务驱动真实 `VoiceChannel`，跑完整回合并断言：启动不被会话阻塞、预识别缩短「断句 → 提示词」、首句按子句先合成、第二句并行预取且播放有序、垫音来自缓存、打断后旧回答漏音为 0；此外还覆盖噪声房间断句、首轮会话未就绪、外放回声不误打断、挂断时在途识别/播放、连打六轮的计时器残留。它同时打印一组模拟延迟，改链路前后可以对照；`VG_CLIENT=/path/to/saved-client.js` 可以拿旧版本跑同一组场景。

## 路线

- [x] 手机样式通话窗口 + 侧栏入口 + 按时间的「语音频道」文件夹（见 [docs/UI.md](docs/UI.md)）
- [x] 端内延迟拆分 + 预识别 + 并行合成 + 垫音缓存（见 [docs/OPTIMIZATION.md](docs/OPTIMIZATION.md)）
- [x] 串行链路的局部最优：房间噪声断句、识别/会话重叠、挂断收尾、外放打断门槛（去留与天花板见 [docs/ROUTE-REVIEW.md](docs/ROUTE-REVIEW.md)）
- [ ] 真实麦克风下的延迟验收（需要桌面端真人）
- [ ] 只读/无工具的通话预设，彻底不动文件
- [ ] 浮层可拖动、可折叠成极小状态点
- [ ] 通话中显示实时字幕
- [ ] 支持多语种与音色切换

## License

MIT

---

## 验证状态（给接手的人）

| 环节 | 验证方式 | 结论 |
| --- | --- | --- |
| 浮层挂载与设置页 | 真实桌面端页面 | 通过（`slot:registered`） |
| 快捷键开关通话 | 真实页面派发按键 | 通过（⌥V 起停，无关键不误触） |
| 独立语音会话 | 真实页面 | 通过（与工作会话不同，工作会话选中状态不变） |
| 断句与录音长度 | 真实音频管线 + 22800Hz 合成音 | 通过（静音 604ms 截断，单句上限 14s） |
| 识别 → 会话 → 回答 | 真实页面 + 语音服务 | 通过（"Hello." → "Hello! How can I help you today?"） |
| 回答合成与播放 | 真实页面 | 通过（音频入队，状态到「回答中」再回「在听」） |
| **真人对着麦克风说话** | **需要真实客户端** | **未验证** |

最后一项只有一个原因：自动化浏览器跑在一台没有音频输入设备的机器上，`getUserMedia` 拿不到真实采样。代码侧的每一段都用等价手段打通过，但按"端到端"的严格标准，这一格必须由真人在真实客户端里填。

---

## 一个必须知道的坑：语音包位置

`voice-call` 把 `@deepseek-ai/dsh-voice-speech-doubao` 装在自己的嵌套 `node_modules` 里，而 profile 的 `cordis.patch.yml` 是从 **profile 根目录**加载这一行的。结果 Host 端一直解析不到它，语音服务静默不启动，任何依赖它的插件都会表现为「找不到语音服务」。

修复：把语音包提升到 profile 顶层（用 `link:` 指向 voice-call 里的那份）：

```json
"@deepseek-ai/dsh-voice-speech-doubao": "link:./node_modules/voice-call/node_modules/@deepseek-ai/dsh-voice-speech-doubao"
```

装完必须完全重启应用。验证方式：插件管理器里 `include:voice-speech-doubao` 的 `fiberPhase` 要显示 `active`。

## 为什么通话按钮曾经“看不见”

DSH 的 `shell.overlay` slot 渲染在 `AppFrame` 的浮层里（`.overlayLayer { z-index: 20 }`），而会话正文所在的列会盖在它上面。结果：按钮在 DOM 里、坐标也对，但只要有聊天记录就既看不见也点不到。

修法：通话面板不再走 slot，而是由 `attachDock()` 直接在 `document.body` 上挂一层 `position: fixed; inset: 0; z-index: 2147483647` 的透明层，面板放在右下角。设置页仍然走 `settings.section`，它没有层叠问题。

## 验证方法（无需真人）

Chromium 可以把一个 WAV 当作麦克风输入，因此整条链路可以自动验证：

```bash
chrome --use-fake-ui-for-media-stream \
       --use-file-for-fake-audio-capture=/tmp/speech.wav
```

注意假设备会大幅衰减音量（满刻度文件测出来只有约 0.0015 RMS），所以验证时把「收音阈值」调到 0.0008 左右；真人真机保持默认 0.012 即可。

## 界面

| 待机 | 你在说 | AI 说话中 |
|---|---|---|
| ![待机](docs/ui-idle.png) | ![你在说](docs/ui-active.png) | ![AI 说话中](docs/ui-speaking.png) |

状态点会变颜色：蓝色在听、橙色你在说、绿色 AI 说话中、红色出错。

## 自动化端到端验证

```bash
VG_URL="http://127.0.0.1:<端口>/" VG_COOKIE="<dsh-auth cookie>" node test/e2e-turn.mjs
```

脚本会从已挂载的语音服务合成一段真实语音，升采样到采集率后逐帧推给 `channel.onFrame`，再推 1.5 秒静音。一次运行覆盖：断句 → 识别 → 语音会话 → 模型回答 → 流式合成 → 播报队列 → 回到聆听。可选的 `VG_CHROME` / `VG_PLAYWRIGHT` 指定浏览器与 Playwright 位置。

最近一次结果：识别「你好，你能听到我说话吗？」完全正确，回答进入 13 段音频队列，状态回到「在听」。

## 延迟实测

三段耗时决定了「说完 → 听到第一声回答」：

| 阶段 | 旧链路 | 现在 |
|---|---|---|
| 静音断句 | 0.6 秒（可调） | 同左，但断句期间已提前开始识别 |
| 说完 → 提示词发出 | 识别整段耗时 | 识别耗时 − 预识别窗口（常见省 250–450 ms） |
| 模型首句 | 约 1.4–2.0 秒 | 同左，但 1.5 秒就有缓场词，不再死寂 |
| 首段语音合成 | 约 0.5 秒 | 首句按逗号提前合成；后续句子并行预取 |
| 房间噪声高于阈值 | 开空轮，撞单句上限才收尾（模拟 4836 ms） | 按房间底噪自适应，317 ms 收尾 |
| 首轮会话还在开 | 识别要等会话（模拟 903 ms 才开始） | 识别与会话并行，提示词 508 ms 发出 |

`npm test` 的模拟链路（识别 350 ms、合成首包 120 ms、会话创建 500 ms）给出：

```
listening after click        41 ms (session delay was 500 ms)
end-of-speech -> prompt      baseline 358 ms   optimized 196 ms
end-of-speech -> first audio 307 ms (model 150 ms + TTS first chunk 120 ms)
slow-model filler            201 ms after prompt (target 200 ms, cached)
noisy-room close             317 ms after speech (silence target 300, noise above threshold)
1st question (slow session)  prompt 508 ms / first audio 654 ms after speech
echo-safe barge-in           interrupt after 243 ms (echo 1.4x threshold did not trigger)
```

这是回归对照，不是真机承诺；脚本里没有任何真实麦克风、真实 ASR/TTS 或网络。真实体感请在桌面端打开调试开关跑一轮，面板「⋯」里会显示
上一轮「首响 x.x 秒 · 识别 / 模型 / 合成」的拆分；按拆分决定调哪个参数：

- 识别占比高：把「断句静音」调到 400–500，或保留默认 250 的「预识别静音」
- 模型占比高：把「慢回复垫音」保持在 2800，或把「最多念几句」调到 1–2
- 合成占比高：把「第一句开口字符」保持 14（或改小），别把「单句最长字符」调太大

## 音色设置是怎么生效的

语音服务没有「修改配置」的远程接口，所以本插件不走 Host 配置：通话合成时把音色、语速、音调、语气**放进每次 synthesize 请求**（`voice` 字段），Host 的语音配置保持不动。

已验证：设置里选小何 / Vivi / 云舟 / 小天，请求里就是对应 `speaker`；同一句话用两个音色合成，返回音频长度不同（74704 vs 75208 字节），说明服务端确实按参数换了声音。

## 场景测试

除了一次完整回合，还有两个场景脚本：

```bash
# 插话打断：说到一半被打断，必须停下并进入新一轮
VG_URL=... VG_COOKIE=... node test/e2e-barge-in.mjs

# 全局快捷键：按对了要起通话，按错了不能有反应
VG_URL=... VG_COOKIE=... node test/e2e-hotkey.mjs
```

最近一次结果：
- 插话：说话中 → `interrupted` → 麦克风接管 → 新一轮播了 9 段音频 → 回到在听
- 快捷键：Alt+X 无反应，Alt+V 进入启动流程

## 口语风格从哪来

预设里的提示词不是自己编的：主体取自 DSH 官方语音通话使用的
`personalAgent.catalog().callPrompt`（"先直接回答核心问题，默认每次说 1–3 句……"），
再补两条本插件需要的约定：这段文字来自用户说话、回答会被朗读，因此不要讨论媒介、不要用 emoji 和 Markdown。

官方提示词通过 `ctx.remote.personalAgent.catalog()` 就能读到，升级 DSH 后可以对比一下有没有变化。

## 口语风格不用自己写

`ctx.remote.personalAgent.call(sessionId, signal)` 返回一个流：**流开着的时候，Host 就认为这个会话在通话中**，并自动注入产品自带的通话提示词。本插件在通话开始时打开这个流、挂断时销毁它，所以：

- 不需要安装任何预设
- 不需要重启才生效
- 语音会话仍然使用普通 Agent（工具和权限都在），只是提示词变成口语模式

验证（同一句话、同一个实例）：

| 条件 | 回答 |
|---|---|
| 有通话通道 | 能听到你说话，很清楚。需要我帮你做什么？ |
| 之前没有通道 | 我这边收到的是文字，你说话的内容如果被转成了文字…… |

## 输入框电话按钮与「语音输入」插槽

输入框右侧那一个按钮来自单值插槽 `conversation.input.activity`。历史上有两样东西抢它：

| 能力 | 归属（本插件接管后） |
| --- | --- |
| 输入框电话按钮 | **本插件**（`dsh-voice-global`） |
| 输入框麦克风听写 | 实验性语音输入插件（`@deepseek-ai/dsh-experimental-voice-input-bundle`），默认停用，`ui-voice-input` 那一行留作占位 |
| 语音服务 `voiceSpeech`、通话通道 | 本 bundle 自带（与 voice-call 同 id 的 row，不会重复挂载） |
| 开始/挂断通话 | 输入框电话按钮 + 侧栏电话图标 + 手机窗口（`⌥V` 仍然可用） |

单值插槽同一优先级只允许一个占用者，后注册的那个会抛错。本插件对此做了两件事：在**自己的子上下文**里注册，冲突时只丢掉这个按钮、不拖垮侧栏和设置；以及默认**晚于**语音输入注册，让麦克风听写保留优先权。反过来说，如果麦克风听写是在页面加载**之后**才启用的，它可能抢不到位置——这时收起本插件的电话按钮（设置里的开关会随改动即时生效）或刷新页面即可。

所以：

- 想用**电话**（默认）：保持 `ui-voice-input` 停用，输入框里就是本插件的电话按钮。
- 想用**麦克风听写**：启用 `ui-voice-input`，电话按钮会自动让位；侧栏入口、手机窗口和 `⌥V` 不受影响。
- 不想在输入框看到电话：设置 → dsh-voice-global → 关掉「对话里的电话按钮」。
