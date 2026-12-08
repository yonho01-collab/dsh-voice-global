# 评审记录 · 返工第一批（T1 构建 / T2 vendor patch / T10 文档）

- 评审对象：分支 `rework/T1-build`，顶端 `a8f5ead`（含 `061adf9` T1、`8e5e3e6` T2、`e9c5347` T10、`cb73c9b` 固定 esbuild）
- 评审人：架构师
- 评审方式：干净 clone 到 `/tmp` + `npm ci` + `npm run build` + `npm test` 全量重跑；逐条核对 C1-C8 契约；核对 `test/` 未被改；核验 vendor patch 双向往返
- **结论：返工**（2 条必须改，都是文档级，不涉及代码逻辑）

---

## 一、我自己跑出来的结果（不采信汇报，只看实测）

| 检查 | 结果 |
| --- | --- |
| 干净 clone + `npm ci` | 通过（esbuild postinstall 有 npm warn，但二进制就位，不影响构建） |
| `npm run check` | 通过 |
| `npm run build` | `built client.js from src/index.js (186919 bytes)` |
| build 后 `git diff -- client.js` | 空 —— 提交的产物确实与源码同步 |
| `git status --porcelain` | 空 —— 安装与构建没污染工作区 |
| `npm test` | **171 条 ok，0 条 FAIL**，三段 `all checks passed` 齐全 |
| `test/` 相对 main 的 diff | 空 —— 三个护栏测试一行未改 ✔ |
| `src/index.js` vs `aee7d18:client.js` | **字节一致**（`cmp` 通过）—— 真搬家，没顺手改逻辑 ✔ |
| `cordis.patch.yml` | 未在 diff 里 ✔ |
| `package.json` 的 `dsh.client.inject` / `exports` / `bundle.patch` | 全部未动 ✔ |
| 产物内 C3-C7 字符串 | `dsh.voice-global.settings/window/debug`、`语音频道`、4 个 window 事件名、3 个槽位名全部在 ✔ |
| 产物形态 | 首行 `window.__ModuleLoader__.load({ id: "dsh-voice-global", factory(require) {`，无 `export`，尾部闭合正常；`node --check client.js` 通过 ✔ |
| `requireN` 残留 | 无 ✔ |
| package-lock 的 esbuild 平台包 | 26 个平台全在（含 `linux-x64`）—— 这条很关键，只锁本机包的话 CI 的 ubuntu 上 `npm ci` 会挂，实测没有这个坑 ✔ |
| vendor patch 往返 | revert → pristine（`d5a83f8…`）→ apply → 与提交值一致，`git status` 干净；连跑 3 个往返仍干净，幂等成立 ✔ |

**C9 决定已生效**：麦克风错误未被拆分，分支里没有顺手改行为。

## 二、必须改

### B1 `patches/voice-call-mute.patch` 被删了，但文档还在指着它

删除本身是对的（它指向 `/Users/yonhochen/.dsh/profiles/...` 的另一个包，跟 vendor 对不上）。问题是删了没清引用：

- `CHANGELOG.md:128`：「官方 `voice-call` 面板的麦克风静音补丁（见 `patches/voice-call-mute.patch`）」
- `docs/VOICE-CALL-MUTE.md:28`：`patch -p0 < /Users/yonhochen/WorkSpace/dsh-voice-global/patches/voice-call-mute.patch`
- `docs/VOICE-CALL-MUTE.md:33`：「`patches/voice-call-mute.patch` 手动对照应用」

用户照这份文档操作会直接走到不存在的文件，而且里面还写着别人机器的绝对路径。**这正是 T10 在别的文档里刚修掉的那类「死路」，本批自己又新引入了一处。**
修法（二选一，倾向前者）：删掉 `docs/VOICE-CALL-MUTE.md`（它描述的是对 `voice-call` 依赖的补丁，本插件已自带静音，README 也建议卸载 `voice-call`），`CHANGELOG.md:128` 改成「该补丁已随 0.x 移除，本插件自带静音」；或者把 patch 文件恢复并改成可复现的形式。

### B2 T10 的 `catalog` 行没删（我的增补晚于你的提交，不算你的错，但本批要一起收掉）

我后来补的范围是「README 排错表 4 行 → 3 行」，实际落点有两处，都还在：

- `README.md:116`：`报错会带阶段标签（speech / catalog / session / microphone）`
- `docs/DETAIL.md:34`：表格行 `| catalog | 语音服务连上了，但读配置失败 |`

代码里只有 3 处 `report()`（`src/index.js:1149/1193/1207/1933`），`catalog` 从不进 `phase='error'`。删掉这两处对 `catalog` 阶段标签的描述即可（设置页自己的 `failure` 文案不动）。

## 三、建议改（不阻塞合并，下一批一起做）

| 编号 | 位置 | 问题与改法 |
| --- | --- | --- |
| N1 | `scripts/build.mjs` 里 `code.replace(/\brequire\d+\b/g, 'require')` | 全局无锚点改写。当前产物没有残留、有守卫、有测试，所以不出错；但拆模块后若 esbuild 在另一个作用域也生成 `require2`，会被一起改成 `require`，可能造成重复声明（语法错）或静默遮蔽。改成锚定 factory 签名：`code.replace(/\bfactory\(require\d+\)/, 'factory(require)')`，并断言只匹配到一次；守卫也应扫全部被打包的源码，而不只是入口 |
| N2 | 仓库根 | 产物 `client.js` 现在带 6000 行 diff，T4-T8 的评审会被噪音淹没。加 `.gitattributes`：`client.js linguist-generated=true -diff`，产物同步由 CI 那条 `git diff --exit-code` 兜底 |
| N3 | `package.json` | 缺 `"engines": { "node": ">=22" }`。`.nvmrc` 只在有 nvm 的环境生效，本地 Node 20 会直接 `ReferenceError`（`Promise.withResolvers`）。加一行让它在 npm 层早失败 |
| N4 | `THIRD_PARTY_NOTICES.md` | 补一句事实：「正向（官方 0.3.10 发布构建 → patched）未校验，取决于上游构建排版；反向（vendor → pristine）逐字节精确」。别让下一个人误以为双向都可复现 |
| N5 | `package.json` 的 `check` | 加 `node --check client.js`。产物是提交物，语法坏在工作区里比在 CI 里更贵 |

## 四、不批的请求（说明原因，免得再提）

1. **不改 `test/harness.mjs` 的抠函数方式**。你担心的是「esbuild 改排版 → 冻结测试因排版变红」。现在 esbuild 已固定 `0.28.2` + lockfile，这条风险已经收敛；改的是护栏本身，收益不抵风险。真要做，放到构建升级的大版本单独排期，且必须同时改 `harness` 与 `pipeline` 两处。
2. **不换「自定义拼接构建」保注释**。产物不需要人读，`src/` 才是人读的地方。而且你汇报的「JSDoc 一条不剩」不准确：实测产物保留了 90 个 `/**` 块，源码是 236 个，丢失约六成，不是全部。既然不是全丢，就更没有理由为此换构建。
3. **现在不上 eslint**。同意你的判断：5000 行既有代码会先红一片。等 T3/T8 拆完再上。

## 五、`docs/arch` 的行号口径（我改，已在本文件同一提交里说明）

`client.js` 自 `061adf9` 起是**产物**。文档里所有 `client.js:行号` 一律按 `src/index.js` 读（两者在 T1 时字节一致，按 `src/` 读的定位仍然准确）。T4/T8 之后的引用改用符号名，不再写行号。

---

## 六、复审（第二轮）：**可合并**

- 复审对象：分支 `rework/batch1-fixups` 顶端 `4ffa8ee`（含 `dbdd946` merge、`f72e4b1` B1、`4ffa8ee` N1-N5）
- 复审方式：干净 clone 全量重跑

| 检查 | 结果 |
| --- | --- |
| `npm ci` / `npm run check` / `npm run build` | 通过，产物 186919 字节 |
| `git diff --exit-code -- client.js` | 退出码 0（产物与源码同步） |
| `git status --porcelain` | 空 |
| `npm test` | 通过，171 条 ok / 0 FAIL |
| `test/` 相对 main | 未改 ✔ |
| `cordis.patch.yml`、`package.json` 的 `dsh` 块 | 未动 ✔ |
| B1 悬空引用 | `VOICE-CALL-MUTE` / `voice-call-mute` 全仓库（除本评审记录）已无引用 ✔ |
| B2 `catalog` 行 | README:116 已是 3 项；DETAIL 阶段表 3 行，无 `catalog` ✔ |
| N1 构建守卫 | 从唯一 `factory(requireN)` 签名取别名；守卫扫 `metafile.inputs` 全部源码；断言只有 1 个 `factory(require)`、无 `requireN` 残留 ✔ |
| N2 `.gitattributes` | 独立实验确认 `-diff` 不改变 `git diff --exit-code` 语义：改一字节 exit 1，恢复 exit 0；`git diff --stat` 仍以 `Bin` 形式显示 ✔ |
| N3 `engines` | `>=22` ✔ |
| N4 第三方声明 | 补「反向逐字节精确、正向未校验」✔ |
| N5 `check` | 已含 `node --check client.js` ✔ |

**结论：可合并。** 无必须改项。

### 关于 B2 的事实更正

`31c8f28`（23:10:45 落地 B2）早于我提交评审的时间（830f8fd，23:13:06），但我是先读树、后写评审，读的是 `a8f5ead`（23:10:09）。**责任在我**：评审没有锁 commit，对「分支」而不是「某个提交」做了结论。以后评审结论必须写明所依据的确切提交号，并在提交评审前 `git fetch` 一次。B2 本身是真问题（在 `a8f5ead` 上确实存在），只是在写评审时已被修掉。

### 唯一残留（可以不管）

`scripts/build.mjs` 里拿到别名后仍做一次无作用域限制的全局替换（`new RegExp(alias, 'g')`）。因为守卫已保证所有被打包源码不含 `requireN`、且断言只有 1 个 `factory(require)`、esbuild 版本已固定，残留风险可忽略。真要收紧，只需把替换限定在签名那一处。
