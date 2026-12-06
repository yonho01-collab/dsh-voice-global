# 阶段性冻结记录 · dsh-voice-global

冻结时间：2026-12-06 11:19（Asia/Shanghai）
冻结人：DSH 会话 lead
状态：**冻结，不再扩展或优化**；真实麦克风下的延迟/打断/稳定性尚未验收。

> **2026-12-06 更新：已解除冻结。** 用户要求继续优化整体链路（延迟与合成），
> 本文件保留为冻结点快照。优化内容、模拟数据和仍未验收的项目见
> [docs/OPTIMIZATION.md](docs/OPTIMIZATION.md)；验证方式为 `npm test`
> （静态契约 + 模拟链路）。

---

## 1. 版本与提交号

| 项 | 值 |
|---|---|
| 仓库 | https://github.com/yonho01-collab/dsh-voice-global（私有） |
| 分支 | `main` |
| 冻结提交 | `1780bdfd6d0c745b76e48c8bd0a526e4c93e7f04` |
| 提交信息 | `feat: keep the call alive while the answer is slow` |
| 冻结标签 | `freeze-2026-12-06`（已推送到 origin，指向上述提交） |
| 本记录文件 | `FREEZE.md`；其提交号见 `git log -1 -- FREEZE.md` |
| 工作区状态 | 干净，无未提交改动，无未推送提交 |
| 未完成任务 | 无（本会话无共享任务板条目、无后台作业） |

源码归档（冻结时快照）：

```
freeze/2026-12-06-voice-global/source/dsh-voice-global-1780bdf.tar.gz
sha256: b96fa927abf1dcefe51d1f47b7a1670f171e51e3a0c89cac3e5e7792e007a14c
```

## 2. 安装版本

| 项 | 值 |
|---|---|
| DeepSeek Harness 应用版本 | 0.2.2-rc.5（CFBundleVersion 同） |
| profile | `~/.dsh/profiles/desktop` |
| `dsh-voice-global` | `link:~/Documents/deepseek-harness/default-workspace/dsh-voice-global` |
| `voice-call` | `0.3.10` |
| `@deepseek-ai/dsh-voice-speech-doubao` | `link:./node_modules/voice-call/node_modules/@deepseek-ai/dsh-voice-speech-doubao`（提升到 profile 顶层，见 §6） |
| bundle 列表 | 已包含 `dsh-voice-global` |

安装形态是 **link（符号链接）**，不是拷贝：改仓库文件后**刷新页面**即可生效，不需要重新安装。

运行期插件行状态（冻结时）：

| 插件行 | 状态 |
|---|---|
| `include:voice-global` | active |
| `include:voice-speech-doubao` | active |
| `include:personal-agent` | active |
| `include:client-ui-voice-conversation` | active |
| `include:ui-voice-input` | **disabled**（与 voice-call 抢同一插槽，见 §6） |

## 3. 脱敏配置

```
freeze/2026-12-06-voice-global/config/cordis.patch.yml           # profile 补丁，凭据值已替换为 <redacted>
freeze/2026-12-06-voice-global/config/profile-package.excerpt.json  # profile 依赖与 bundle 片段
```

说明：

- 原始文件在 `~/.dsh/profiles/desktop/cordis.patch.yml`（304 行）。冻结时对其做了密钥扫描：**没有发现字面量凭据**，只出现 `apiKeyEnv: ZAI_API_KEY` / `ARK_API_KEY` 这类**环境变量名**，因此副本是结构性拷贝，未做占位替换；扫描脚本的误报（`requiresReasoningContentOnAssistantMessages` 这类长标识符）已人工确认为非密钥。
- 真实凭据保存在宿主凭据库，不在这两个文件里，本记录不做任何导出。
- 插件自身设置存在**浏览器 localStorage**（键前缀 `dsh.voice-global`），不在 profile 中；新浏览器实例读到的值为空，会回落到源码默认值：

```json
{ "hotkey": "Alt+V", "sessionTitle": "语音频道", "volume": 1, "silenceMs": 500,
  "threshold": 0.012, "minSpeechMs": 200, "maxUtteranceMs": 14000, "maxChars": 600,
  "maxSpokenSentences": 2, "inputDevice": "", "agentPreset": "", "speaker": "",
  "speechRate": 0, "pitch": 0, "style": "natural" }
```

## 4. 已验证功能（附证据来源）

以下均为本会话内实际跑过的验证，不是推断。

| 功能 | 结论 | 证据 |
|---|---|---|
| 浮层不被会话正文遮挡 | 通过 | 按钮 `elementFromPoint` 命中自身；截图 `docs/ui-*.png`；根因是 overlay 层 z-index 20 被正文覆盖，改为 body 级 fixed 层 |
| 全局快捷键 | 通过 | `test/e2e-hotkey.mjs`：Alt+X 无反应，Alt+V 进入启动流程 |
| 麦克风帧 → 断句 → 识别 | 通过 | 合成语音 PCM 经 `onFrame` 推进：识别「你好，你能听到我说话吗？」完全正确 |
| 识别 → 会话 → 回答 → 播报 → 回聆听 | 通过 | `test/e2e-turn.mjs`：phases `thinking → speaking → listening`，10~23 段音频入队 |
| 连续多轮对话 | 通过 | `VG_TURNS=2` 两轮均 settled |
| 开口打断 | 通过 | 说话中被打断后 `interrupted` 为真、进入新一轮、播放停止；另一轮实测打断后 4 秒内零新增音频 |
| 通话计时 | 通过 | 计时 1/2/3 秒递增，挂断后冻结 |
| 音色/语速/语气设置生效 | 通过 | 请求带 `voice{speaker,speechRate,pitch,style}`；两个音色合成同一句音频长度不同（74704 vs 75208 字节） |
| 口语短答风格 | 通过 | 开 `personalAgent.call()` 通道后回答为「能听到，很清楚。需要我帮你做什么？」这类短句 |
| 挂断关闭通话通道 | 通过 | 挂断后 `presence:false`、通道中止、状态回 idle |
| 设置页持久化 | 通过 | 设置写入 localStorage 并在重开页面后读取 |

## 5. 未完成 / 未验收（不得视为已交付）

1. **真实麦克风下的验收未做**：延迟、打断手感、长时间稳定性均由用户主观判断，尚未确认。自动化环境没有真实输入设备（`getUserMedia` 返回 `NotAllowedError`），只能用合成音频注入。
2. **延迟指标为分段测量**：说过 → 首段语音约 2~3 秒（断句 500ms + 识别与模型首句约 2 秒 + 首段合成约 0.5 秒）。**真实环境下的体感延迟未测。**
3. **新会话首轮偶发超时**：个别新会话第一次提问超过 10 秒才出文字，已加 4 秒兜底口语（「嗯，我看一下。」），但根因未定位（怀疑与 `personalAgent.call` 握手时序或模型首包有关）。
4. **打断的长期稳定性未压测**：只验证了单次打断与一次连续两轮，未做长时间反复打断。
5. **语音识别/合成厂商切换无法在本插件内完成**：客户端只有 `voiceSpeech{catalog,transcribe,synthesize}`，无写配置接口，只能在官方「设置 → 语音通话」里改。
6. **与「语音输入」插件互斥**：二者抢同一单值插槽，同时启用会导致 `voiceSpeech` 挂载失败；当前选择停用 `ui-voice-input`，代价是输入框听写按钮消失。
7. **设置页部分项未在真机逐项回归**：麦克风设备切换、语气切换只验证了参数透传，未逐项听感确认。

## 6. 冻结时的已知结构性事实（供后续对照）

- **层叠**：`shell.overlay` 在 `AppFrame` 里是 `z-index:20`，会话列会盖住它。本插件因此改为 `document.body` 上的 fixed 层（`z-index:2147483647`）。
- **依赖提升**：`voice-call` 把 `dsh-voice-speech-doubao` 装在自己的嵌套 `node_modules`，而 profile 从根目录加载该行，导致 Host 端曾静默不启动。修复方式是把包用 `link:` 提升到 profile 顶层。
- **插槽冲突**：`voice-call` 与 `@deepseek-ai/dsh-experimental-client-ui-voice-input` 都注册 `conversation.input.activity`（单值、同优先级），后注册者抛错并中止挂载。当前通过停用 `ui-voice-input` 解决。
- **口语风格来源**：不靠自定义预设，而是调用 `ctx.remote.personalAgent.call(sessionId, signal)` 打开通话流，由 Host 注入产品自带通话提示词。

## 7. 启动步骤

1. 打开 DeepSeek Harness 桌面应用，等页面加载完成。
2. 页面右下角出现蓝色「语音通话」按钮（或按 `⌥V`）。
3. 首次使用需在系统设置 → 隐私与安全性 → 麦克风里勾选 DeepSeek Harness。
4. 点按钮 → 允许麦克风 → 直接说话；红色按钮或再按 `⌥V` 挂断。

命令行验证（需自备端口与鉴权 cookie）：

```bash
cd ~/Documents/deepseek-harness/default-workspace/dsh-voice-global
npm test                                        # 单元/契约检查
VG_URL="http://127.0.0.1:<端口>/" VG_COOKIE="<dsh-auth cookie>" node test/e2e-turn.mjs
VG_URL="..." VG_COOKIE="..." node test/e2e-barge-in.mjs
VG_URL="..." VG_COOKIE="..." node test/e2e-hotkey.mjs
```

## 8. 恢复步骤（从冻结点回到可运行状态）

1. 取源码：

```bash
git clone https://github.com/yonho01-collab/dsh-voice-global.git
cd dsh-voice-global && git checkout freeze-2026-12-06
# 或用归档：tar -xzf source/dsh-voice-global-1780bdf.tar.gz
```

2. 安装到 profile（保持 link 形态，便于继续改）：

```bash
cd ~/.dsh/profiles/desktop
# package.json 的 dependencies 加：
#   "dsh-voice-global": "link:<源码绝对路径>"
# dsh.profile.bundles 追加 "dsh-voice-global"
pnpm install --no-frozen-lockfile
```

3. 确保语音包提升到顶层（否则通话报「没有找到语音服务插件」）：

```json
"@deepseek-ai/dsh-voice-speech-doubao": "link:./node_modules/voice-call/node_modules/@deepseek-ai/dsh-voice-speech-doubao"
```

4. 停用一个抢插槽的插件（否则 `voiceSpeech` 可能挂不上）：在 profile 补丁里给 `ui-voice-input` 加 `disabled: true`，或停用 `voice-call`（二者只能留一个）。

5. 完全重启应用，打开插件管理器确认：`voice-speech-doubao`、`personal-agent`、`client-ui-voice-conversation`、`voice-global` 均为 `active`。

6. 打开页面看右下角按钮是否出现；点开若无报错即恢复完成。

## 9. 本次冻结**没有**做的事

- 没有删除或改动任何现有插件行（`ui-voice-input` 仅置为 disabled，可随时改回）。
- 没有清理历史提交、会话记录或语音会话数据。
- 没有继续新增功能或做性能优化。
- 没有导出任何真实凭据。

## 10. 下一步（冻结后另开）

用**独立的火山引擎 RTC Demo** 做对照实验：在同一台机器、同一网络下测真实端到端延迟与打断表现，与本插件现在的「识别+模型+合成」串联方案对比，判断是否换技术路线。
