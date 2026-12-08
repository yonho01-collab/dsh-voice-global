# 架构 / 代码评审 · dsh-voice-global 0.9.0

- 评审对象：`aee7d18`（`main`，v0.9.0）
- 评审人：架构师
- 评审方式：读全量源码 + 跑测试（`node test/harness.mjs`、`test/pipeline.mjs`、`test/host.mjs` 全过，65+91+6 条断言）
- 结论：**可发布，架构返工**

分界线说明：作为单人自用插件，0.9.0 的完成度和测试纪律已经够；作为要多人接手、继续长功能的项目，**先补工程化，再谈新功能**。下文「必须改」三条是同一个根因：没有构建层，所有代码被迫塞进一个文件。

---

## 一、必须改

### M1 `client.js` 单文件 4967 行，`VoiceChannel` 是 2060 行的上帝类

- `client.js:570-2633`，`VoiceChannel` 一个类约 2060 行、80 个方法，同时负责九件事：麦克风采集、VAD 断点、ASR、TTS 队列、播放调度、会话生命周期、会话命名、事件窗口聚合、静音状态。
- 同一文件里还有约 430 行 CSS 字符串（`client.js:2659-3085`）和三个 React 页面（`makeComposerEntry` / `makeSidebarEntry` / `makeSettingsPage`）。
- 为什么错：任何改动都要在 5000 行里定位；状态散在构造函数约 50 个字段里，进函数前无法知道哪些会被改。0.8.2 那个「面板引用了从未定义过的 `--vgp-*` 变量，样式全部算空值」的 bug（见 CHANGELOG 0.8.2）就是这个结构的必然产物——CSS 在字符串里，没有任何工具能静态发现未定义变量。

### M2 `vendor/` 里的第三方包被手改，且没有可复现的 patch

- `vendor/dsh-client-ui-voice-conversation/lib/client.js:3331-3336` 有明显人工插桩：

  ```js
  // Patched by dsh-voice-global: ... Keep the mount, drop the seat.
  void VoiceConversation;
  ```

- 但 `THIRD_PARTY_NOTICES.md` 写的是「used without modification except for the voice-call client slot patch described in the README (not included in the vendored copies)」——**声明与事实不符**。
- 而仓库里唯一的 patch `patches/voice-call-mute.patch` 改的是另一个路径（`/Users/yonhochen/.dsh/profiles/desktop/node_modules/...`，还带绝对本机路径），与 vendor 里这处改动**完全对不上**，也无法 `git apply`。
- 为什么错：三条后果——① 上游发布新版无法升级（重装 vendor 就丢改动，且没人知道要补哪一行）；② 别人拿到仓库无法复现出同等行为；③ 第三方许可声明不准确。

### M3 零工程化：无构建、无 lockfile、无 CI

- 仓库根目录没有 `.github`、没有 `tsconfig.json`、没有 eslint/prettier 配置、没有 `package-lock.json`；`package.json` 没有 `build` 脚本，`dependencies` 全部指向 `file:vendor/*`。
- 运行时解析靠 `index.js:105-127` 的 `speechResolvableHere()`（`createRequire` + 两条 `resolve` 路径）兜底——这段代码之所以存在，就是因为装起来的形态不确定。
- 为什么错：换机器、重装、升级 DSH 之后能不能起来，靠运气而不是靠锁；M1/M2 也正是「没有构建层」的连带结果。

> 平台约束（改法前提）：DSH 客户端 loader 一个插件只加载一个文件，`require` 只能取模块表里的包，不能 `import './audio.js'`。所以**不能直接拆文件**——必须先加 esbuild 构建步骤，源码拆模块、产物仍是单文件 `client.js`。M1 和 M3 是同一件事的两面。

---

## 二、建议改

| 编号 | 位置 | 问题 |
| --- | --- | --- |
| S1 | `client.js:611` vs `client.js:582` | 录音状态存了两份：`this.recording` 与 `this.state.recording`，靠 `1724/1856/2537/2570` 四处处手写同步。漏一处 UI 就骗人 |
| S2 | `client.js:606`、`client.js:626` | `this.interrupted = false` 在构造函数里写了两遍，读代码的人会以为有语义差别 |
| S3 | `client.js:1101-2003`、`2439` | `callGeneration` 的「过期即返回」判断写了 19 行（11 处 `generation !== this.callGeneration` + 6 处 `stale()`，含 1 处定义）。这是必然会漏的写法，应收敛为一个 guard 对象 |
| S4 | `index.js:26` / `client.js:47` | 宿主与客户端各写一份魔法字符串 `VOICE_WORKSPACE_TITLE = '语音频道'`，靠人肉对齐 |
| S5 | `client.js:3432/3858/4237` | 两个 UI 根之间用 `window` 上的 CustomEvent 当总线（`settings-changed` / `entry-failed` / `show-window` / `skin-changed`），没有类型、没有注册表，谁少监听就静默失效；composer 入口还要 250ms × 40 次轮询抢 seat（`4873-4880`） |
| S6 | 全文 205 处 | i18n 是内联 `t('中文','English')`，而 `locale/zh.json` 只有 1 个 meta key。加一门语言要动 205 处代码 |
| S7 | README 160-170 | 「浏览器模块表坑」四条（inject 必须静态导出、require 不能取子路径、Remote 返回信封、事件窗口会重放）全靠文档和人的记性。这四条应该落成 lint 规则或一层薄 shim |
| S8 | `README.md:191` | 教用户清 `dsh.voice-global.session`，但代码里只有 `.settings` / `.window` / `.debug`，这个 key 不存在 |
| S9 | README / `docs/DETAIL.md` | 同一窗口两处尺寸：README 说通话条 300 宽，DETAIL 说 275×495 |
| S10 | `docs/ROUTE-REVIEW.md` | 正文写死行号（`client.js:1165` 等），当前实际位置已漂移到 1626 等。文档要么不写行号，要么改成符号名 |
| S11 | `README.md` 排错表 vs `client.js:1149/1193/1207/1933` | README 列了 4 个错误阶段，代码只 `report()` 出 3 个（`microphone`/`speech`/`session`），`catalog` 从不进 `phase='error'`。**决定：删文档那行，不补实现**（见 REWORK-PLAN §3.3） |

---

## 三、可以不管

- `index.js:79-92` `missingSpeechPackage()` 靠 `MODULE_NOT_FOUND` 错误信息里匹配包名。脆，但只是「别把宿主带崩」的兜底，有 fallback、注释也承认了，值这个复杂度。
- `client.js` 末尾生产代码里为测试导出 `globalThis.__VG_TEST__`。不干净，但无实际风险，拆模块后可自然收敛。
- `client.js` 约 `4400` 行 `setTimeout(() => setNote(''), 1600)` 卸载后未清理。一次告警级别。

---

## 四、做得好的部分（返工时不要丢掉）

1. **测试是真测试**：`test/pipeline.mjs:20` 加载真实 `client.js`，用假音频/假语音服务跑完整轮次，断言首响时延、回声不自触发、挂断后无残留（`residue {jobs:0, phase:"listening"}`）。这是返工唯一的护栏，**重构期间一行不许改**。
2. **凭据处理干净**：走宿主 `remote.credentials`，`type=password`，保存后清 draft，不落 localStorage。
3. **宿主守卫用心**：`index.js` 的 speech guard 有兜底、有日志、失败就退，不连累整个 Harness。
4. **资源释放对称**：`client.js:4272-4278` 的 disposer 把 keydown / resize / 三个 CustomEvent / themeObserver / layer 全清了。
5. **文档诚实**：`docs/ROUTE-REVIEW.md` 敢承认「这不是真通话，是 1.5-2 秒串行流水线，哪一层都没有并行余地」；README 明确写「延迟数字全是模拟，真机体感未验收」。这种自评质量比多数团队高。

---

## 五、过程问题

- 128 个 commit 全部直推 `main`，无分支、无 PR、单作者，一个版本一个 commit（平均 +239 行/次）。
- 多人接手前必须先定分支规约，否则第一天就互相覆盖。规约见 `docs/arch/REWORK-PLAN.md` 附录。
