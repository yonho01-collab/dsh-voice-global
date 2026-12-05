# 全局语音频道 · dsh-voice-global

一个 DSH 插件：在**任意界面**上随时开口说话，通话跑在一个**独立的语音会话**里，不会打断你正在干活的那个会话。

> 和官方的 `voice-call` 插件的区别：`voice-call` 的电话按钮长在会话输入框里，通话绑定「你正打开的那个会话」。这个插件把入口提到窗口级浮层，通话挂在自己的隐藏会话上——你切到别的会话、打开插件页、看设置，通话都还在。

## 现在的样子

- 窗口右下角一个悬浮圆钮，`⌥V`（Alt+V）随时开关
- 自动断句：说完停顿一下自动识别并发送
- 回答按句流式播报，可以开口打断
- 面板里能看到你说了什么、AI 答了什么，音量可调
- 语音识别 / 合成直接复用 profile 里已启用的语音服务（豆包或 DeepSeek）

## 依赖

- DSH 桌面端（Web 客户端形态）
- profile 里已启用的语音服务插件，提供 `voiceSpeech`：
  例如 `voice-call`（自带 `@deepseek-ai/dsh-voice-speech-doubao`）。
  没装的话浮层会提示「没有找到语音服务插件」。
- 麦克风权限

本插件**不自带** ASR/TTS 凭据，也不含任何共享密钥。

## 安装

在 DSH 里：**插件 → 添加插件 → 本地目录**，选这个仓库的目录。

或者用 `plugin_manager`：

```json
{ "action": "install_bundle", "target": "/绝对路径/dsh-voice-global" }
```

装好后刷新页面，右下角出现圆钮。

## 配置

装好后打开 **设置 → 语音频道**，页面分两块：

**上半是语音服务状态（只读）**：是否可用、识别/合成厂商、当前音色、合成采样率。这几项属于语音服务插件，改在 **设置 → 语音通话**。

**下半是通话参数（可改，存在本机浏览器）**：

| 字段 | 默认值 | 作用 |
| --- | --- | --- |
| 快捷键 | `Alt+V` | 开始/挂断，写法如 `Alt+V`、`Meta+Shift+V` |
| 会话名 | 语音频道 | 首次创建时给侧栏里那个会话改名 |
| 断句静音（毫秒） | 900 | 说完停顿多久算一句结束 |
| 收音阈值 | 0.012 | 越小越灵敏，环境吵就调大 |
| 最短说话（毫秒） | 200 | 播报时开口多久才触发打断 |
| 单句最长字符 | 600 | 一句太长就切开再合成 |
| 播放音量 | 1 | 只影响本客户端播放 |
| 麦克风 | 系统默认 | 有多路输入时指定具体设备 |
| 会话预设 | 空 | 填 `voice` 用只读预设（需先安装）|

默认值刻意和语音服务出厂的阈值一致，所以不改也等于沿用原配置。点「恢复默认」清掉覆盖。

底层存储：`localStorage` 的 `dsh.voice-global.settings`；语音会话 id 在 `dsh.voice-global.session`。

## 怎么用

1. 点圆钮（或按 `⌥V`）开始，首次会请求麦克风权限
2. 直接说话，停顿约 1 秒后自动发送
3. AI 回答时可以直接开口打断
4. 再按 `⌥V` 或点挂断结束

语音会写进侧栏里一个叫「语音频道」的会话，历史可以回看。

## 状态与排错

报错会带阶段标签（`speech` / `catalog` / `session` / `microphone`），先看标签再看下表。

**打开调试追踪**：在浏览器控制台执行 `localStorage.setItem('dsh.voice-global.debug', '1')` 后刷新，插件会：

- 把每个激活阶段记到 `__vgTrace`（`apply:start`、`slot:registered`、`session:retain-failed` 等）
- 把通话实例暴露为 `__vgChannel`，可以直接查看 `__vgChannel.getSnapshot()` 的当前状态

正式使用不需要它；排查完用 `localStorage.removeItem('dsh.voice-global.debug')` 关掉。

| 现象 | 先看 |
| --- | --- |
| 圆钮没出现 | 插件是否启用；是否刷新过页面 |
| 「没有找到语音服务插件」 | profile 里是否有语音服务（如 `voice-call`）并已启用 |
| 能识别但没声音 | TTS 凭据、音量滑块、输出设备 |
| 有声音但识别失败 | ASR 凭据与服务开通、网络 |
| 环境噪声频繁打断 | 用耳机；在设置 → 语音频道里调高「收音阈值」或「最短说话」 |
| 说完没反应 | 看状态是否停在「思考中」：识别可能没返回文本（合成音、太吵）；`microphone` 前缀表示设备权限 |
| 卡片一直停在「回答中」 | 已内置回收：播完 250ms 内自动回到「在听」，两分钟无响应会报超时并释放音频 |
| 每试一次多一个会话 | 已修：插件固定复用同一个语音会话身份 |

## 实现

| 文件 | 职责 |
| --- | --- |
| `index.js` | Host 半边，空实现（能力全在浏览器侧） |
| `client.js` | 浮层 UI、麦克风采集与 VAD、WAV 编码、识别、会话提交、流式合成与播放 |
| `cordis.patch.yml` | 把插件行插进 profile |

浏览器侧只用 Client 模块表里的 React，不额外打包依赖。语音调用走
`ctx.remote.voiceSpeech`（`catalog` / `transcribe` / `synthesize`），
会话走 `ctx.sessions.create` + `retain` + `session.prompt`，
回复从 `binding.eventSource` 的 `text-delta` 流里取。

## 实现要点（改代码前先看）

浏览器模块表有几个坑，踩过一次就别再踩：

1. **`inject` 必须是模块级静态导出**。动态插件运行时只读模块导出的 `inject`，不会看 `apply` 函数上的属性；写成 `apply.inject = [...]` 等于没声明，插件根本不会激活。
2. **`require` 只能同步取模块表里已有的包**，不能像 Node 那样按子路径 import；`require.async` 只在启动图里有对应的行时可用。
3. **Remote 方法返回的是信封**，`synthesize` 返回的是流句柄——先 `unwrap()` 再 `for await`，否则音频永远进不了播放。
4. **事件窗口会重放**：同一段回答先以 `append` 到达，`settle-assistant` 时又重放一次，所以按条目 id 去重，否则同一句话念两遍。

## 已知限制

- 采用「说完再识别」，不是逐字实时转写（与上游 ASR 形态一致）
- 语音会话默认沿用 profile 的默认预设，工具权限和普通会话一样；只读预设见上一节（与 `voice-call` 有冲突）
- 浮层位置固定在右下，暂不支持拖动
- 一次只有一个语音频道
- 自动化验证覆盖不到「真人对着麦克风说话」这一段，需要在真实客户端里试

## 轻模式（可选）：没有任何工具的语音预设

默认的语音会话沿用当前默认预设，工具权限和普通会话一样。想让它彻底碰不了文件，用同级的 `dsh-voice-preset` 目录：那是一个完整的预设包，只含一条说话人设，没有 fs / bash / 搜索工具。

**注意一个已知问题**：这个预设和 `voice-call` 插件同属一个 profile 时会被停用——`voice-call` 判定 `preset-voice` 这个 Loader 行不是它的配置，回写自己的配置时把整行删掉了。所以当前推荐做法是：

1. 在普通会话里让语音频道跑默认预设（工具权限和普通会话一致，但不会动你正在用的那个会话）
2. 真要只读，需要先把 `voice-call` 换成不管理预设行的版本，或者把预设行改成它认得的形式

装预设包的步骤（供调整后使用）：**插件 → 添加插件 → 本地目录** 选 `dsh-voice-preset`，再到 **设置 → 语音频道** 把「会话预设」填 `voice`。

**注意**：预设只在**新建**语音会话时生效。已有的语音会话想换，把设置里「会话名」改一下，或清掉浏览器里 `dsh.voice-global.session` 再开一次通话。

## 测试

```sh
npm test
```

`test/harness.mjs` 在桩浏览器里加载 `client.js`，驱动 `apply`，渲染两个 slot 贡献，并覆盖断句切分与快捷键匹配。不启动 DSH，也不碰麦克风。

## 路线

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

## 自动化端到端验证

```bash
VG_URL="http://127.0.0.1:<端口>/" VG_COOKIE="<dsh-auth cookie>" node test/e2e-turn.mjs
```

脚本会从已挂载的语音服务合成一段真实语音，升采样到采集率后逐帧推给 `channel.onFrame`，再推 1.5 秒静音。一次运行覆盖：断句 → 识别 → 语音会话 → 模型回答 → 流式合成 → 播报队列 → 回到聆听。可选的 `VG_CHROME` / `VG_PLAYWRIGHT` 指定浏览器与 Playwright 位置。

最近一次结果：识别「你好，你能听到我说话吗？」完全正确，回答进入 13 段音频队列，状态回到「在听」。
