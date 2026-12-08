# 部署步骤

这个项目「部署」= 发一个 GitHub Release（公开仓库，任何人照 README 装）。没有服务器、没有数据库、没有容器。

> **0.10.0 只做到 RC，不发布**（PRD D9）。这一版的版本号、CHANGELOG、打包、门禁、阻塞项，全部见 [RELEASE-0.10.0.md](RELEASE-0.10.0.md)。本文是「真要发版时」的通用步骤。

## 一、发版（维护者）

前提：`main` 是绿的，`CHECKLIST.md` 勾完了。

```sh
# 0. 工作区干净、在 main 上
git checkout main && git pull
git status --short          # 必须为空

# 1. 改版本号（两处要一致）
npm version 0.9.1 --no-git-tag-version
# 手写 CHANGELOG.md 一条

# 2. 本地先跑一遍门禁
npm ci --no-audit --no-fund
npm run build                              # 仅 0.10.0 起的分支有；main 上没有
npm test                                   # 必须退出码 0
npm run test:ui                            # 输出里不能有 skipped:
mkdir -p dist && npm pack --pack-destination dist
VER=$(node -p "require('./package.json').version")
cp "dist/dsh-voice-global-$VER.tgz" dist/dsh-voice-global.tgz
bash scripts/verify-release.sh dist/dsh-voice-global.tgz "$VER"
shasum -a 256 dist/*.tgz

# 3. 提交并打 tag（annotated）
git add -A
git commit -m "release: $VER"
git push origin main
git tag -a "v$VER" -m "v$VER"
git push origin "v$VER"
```

推完 tag，**目前没有自动发版 workflow**（tag 触发的自动化要单独评审后加）。建 Release 手动做：

```sh
gh release create "v$VER" \
  "dist/dsh-voice-global-$VER.tgz" \
  "dist/dsh-voice-global.tgz" \
  "dist/SHA256SUMS.txt" \
  --title "v$VER" --generate-notes --verify-tag
```

Release 上应该有这三个文件：

- `dsh-voice-global-<版本>.tgz`（固定到某个版本用）
- `dsh-voice-global.tgz`（**固定文件名**，永远指向最新版，README 用它）
- `SHA256SUMS.txt`

看结果：

```sh
gh release view "v$VER" --json tagName,assets --jq '.'
gh release list --limit 5
```

## 二、装给用户（安装 / 升级是同一个命令）

**推荐 —— 永远拿最新 Release：**

```sh
dsh plugin --profile desktop add https://github.com/yonho01-collab/dsh-voice-global/releases/latest/download/dsh-voice-global.tgz
```

**固定到某个版本（可复现）：**

```sh
dsh plugin --profile desktop add https://github.com/yonho01-collab/dsh-voice-global/releases/download/v0.9.1/dsh-voice-global-0.9.1.tgz
```

**开发用（装当前目录，会跟本地改动）：**

```sh
dsh plugin --profile desktop add /绝对路径/dsh-voice-global
```

装完**必须重启一次 DSH 桌面端**（Host 半边要创建「语音频道」工作区文件夹），再刷新页面。

## 三、部署后怎么确认活着（三步，缺一不可）

1. **入口在**：左侧栏「＋ 新对话」下方出现电话图标（或 `⌥V` 有反应）
2. **版本对**：
   ```sh
   grep -m1 '"version"' ~/.dsh/profiles/desktop/node_modules/dsh-voice-global/package.json
   ```
   与刚发布的版本一致
3. **能打一通**：点电话 → 授权麦克风 → 说一句 → 状态从「在听」走到「识别中」→「…中」→ 听到回答

第 3 步失败时先看凭据：设置 → `dsh-voice-global` → 语音服务。默认厂商是 `deepseek`，没有 `DEEPSEEK_API_KEY` 的用户会在这一步静默无反应（已知问题 A-5）。

## 四、注意

- **不要把 `github:yonho01-collab/dsh-voice-global` 当发布通道**：那条路装的是 `main` 最新提交，等于让用户跑未发版的代码。README 里保留它是为了让没看文档的人有个入口，但对外公布版本号时一律用 Release tarball。
- 发版后 `latest/download/dsh-voice-global.tgz` 会自动跟着变，README 的命令不需要改，**也不要**再改回写死版本号。
