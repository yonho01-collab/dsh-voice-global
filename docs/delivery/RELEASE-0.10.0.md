# 0.10.0 发布候选（RC）流程

> **本文只写「怎么做 RC、怎么验」，一件发布动作都没有执行。**
> 当前仓库版本号仍是 `0.9.0`，没有 tag、没有 Release、没有推送。

## 0. 本版明确不做（PRD D9）

| 不做 | 说明 |
| --- | --- |
| 不改版本号到 `0.10.0` | 除非用户明确确认 |
| 不打 tag | 包括 `v0.10.0`、`rc` 之类的 tag |
| 不建 GitHub Release | 公开仓库，一建就是对外动作 |
| 不写安装引导 | README 的安装段这一版不动 |
| 不推远端 | 本次交付只提交到 `delivery/0.10.0-rc` 分支 |

## 1. 版本号怎么改（确认后才做）

```sh
cd /Users/bytedance/.dsh/bot/workspace/dsh-voice-global
git checkout main && git pull

# 只改版本号，不自动打 tag —— 打 tag 就是发布，必须单独确认
npm version 0.10.0 --no-git-tag-version
```

改完核对两处，别漏：

```sh
node -p "require('./package.json').version"        # 期望 0.10.0
grep -rn "0\.9\.0" README.md docs/*.md | head      # 文档里写死版本号的地方
```

`package-lock.json` 里的 version 字段会跟着变，一起提交。

## 2. CHANGELOG 怎么生成

没有全自动生成，命令只负责收集素材，条目手写：

```sh
# 上一版到现在的提交（合并提交跳过）
git log --oneline --no-merges v0.9.0..HEAD

# 按文件看改了哪些用户可见的东西
git diff --stat v0.9.0..HEAD -- client.js src/ locale/ README.md
```

写进 `CHANGELOG.md` 顶部，格式固定：

```markdown
## 0.10.0 (2026-12-XX) · 未发布 · RC

### 修复
- R1 设置页状态改成可验证：「已保存 · 未验证」+ 自检入口
- R2 合并成一个保存动作，不再出现两个按钮各存一半
- R3 失败时强制展开错误卡：环节 / 厂商 / 原因 / 重试
- R8 文档与实现对齐（含排错表、设置项名称）

### 未验收
- 真机仅覆盖「无 Key 失败路径」（D10）；有 Key 的正常路径待补
- M2 四类失败注入：见 docs/test/
```

规则：一条对应一个 R（R1 / R2 / R3 / R8）；写用户能感知的变化，不写「重构了 XX」。

## 3. 产物怎么出

```sh
cd /Users/bytedance/.dsh/bot/workspace/dsh-voice-global
npm ci --no-audit --no-fund

# 0.10.0 起 client.js 由 src/index.js 经 esbuild 生成（main 上还没有这一步，会提示 missing script）
npm run build

npm test                       # 必须退出码 0

mkdir -p dist
npm pack --pack-destination dist
VER=$(node -p "require('./package.json').version")
cp "dist/dsh-voice-global-$VER.tgz" dist/dsh-voice-global.tgz

bash scripts/verify-release.sh dist/dsh-voice-global.tgz "$VER"

shasum -a 256 dist/*.tgz
```

`dist/` 和 `*.tgz` 已在 `.gitignore` 里，产物不进仓库。

## 4. 门禁怎么跑、现在什么状态

| 门禁（PRD §6） | 命令 | 当前状态 |
| --- | --- | --- |
| `npm test` | `npm test` | **main 全绿**：171 项 ok，退出码 0（2026-12-08 实测） |
| `test:ui` | `npm run test:ui` | **只能 skip**：仓库没有 `playwright` 依赖，脚本打印 `skipped:` 后退出 0 |
| M2 四类失败注入 | 测试分支 `test/0.10.0-gate` | 未验证（不是交付的活） |
| 设计稿与实现 1:1 | 人工核对 | 未验证（D8） |
| 真机「无 Key 失败路径」 | 手工 | 未验证（D10） |

**RC 的判定**：前两条必须**真绿**（不是 skip），后三条由测试 / 设计出结论，并写进 CHANGELOG 的「未验收」段。

## 5. 阻塞项：现在还不能发

1. **`test:ui` 是假绿。** `test/ui-smoke.mjs` 在拿不到 Playwright 时打印 `skipped:` 并 `exit 0`，所以「`npm test && npm run test:ui` 都过」在今天什么也没证明。`playwright` 不在 `devDependencies`，脚本还硬编码了 macOS 路径（`VG_PLAYWRIGHT` 默认指向 `/Users/yonhochen/...`）。
   → 解法：把 `playwright` 加进 devDependencies，CI 里用 `npx playwright install chromium` 并显式设 `VG_PLAYWRIGHT` / `VG_CHROME`。CI 已经写好这条路径（`.github/workflows/ci.yml` 的 `ui` job），缺的只是这个依赖。
2. **0.10.0 的代码还不在 `main` 上。** 返工在 `rework/T1-build`（构建层、vendor patch、状态契约）。在 `main` 上跑出来的绿，不能代表 0.10.0。
3. **没有可回滚的上一版。** GitHub Release 只有 `v0.4.2`、`v0.5.0` 两个 tarball，`v0.9.0` 没有。要能「退回去」，得先给 `v0.9.0` 补一个 Release 资产 —— 对外动作，要用户确认。见 [ROLLBACK.md](ROLLBACK.md)。
4. **三条验收没有结论**（M2 注入 / 设计 1:1 / 真机无 Key 路径）。交付不出这个结论，也不替它写「通过」。

## 6. 真正发布时的动作（等用户确认，交付不代做）

```sh
# 1. 该版本的一切已合并到 main 且 CI 全绿
git checkout main && git pull

# 2. 打 annotated tag
git tag -a v0.10.0 -m "v0.10.0"
git push origin main v0.10.0

# 3. 建 Release 并上传 dist/ 里的三个文件
gh release create v0.10.0 \
  dist/dsh-voice-global-0.10.0.tgz \
  dist/dsh-voice-global.tgz \
  dist/SHA256SUMS.txt \
  --title v0.10.0 --generate-notes
```

第 2、3 步都在 `delivery/0.10.0-rc` 之外执行，且必须用户确认后由人执行。
