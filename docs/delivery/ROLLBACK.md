# 回滚方案

回滚只动插件和代码，**不动用户数据**。

三条路，按「有多急」选：

| 场景 | 走哪条 | 耗时 |
| --- | --- | --- |
| 用户机器上插件坏了，要马上能用 | 一、重装上一个版本 | 2 分钟 |
| 发布出去的新版有严重 bug | 二、仓库级回退并发补丁版 | 15 分钟 |
| 只是某个产物文件坏了（`client.js`） | 三、恢复 `client.js` | 5 分钟 |

---

## 一、重装上一个版本（最快，用户侧）

### 1.1 本机有仓库（今天就能用）

```sh
cd /Users/bytedance/.dsh/bot/workspace/dsh-voice-global

# 1. 看有哪些版本可退
git tag --sort=-v:refname | head -5

# 2. 切到上一个版本
git checkout v0.9.0

# 3. 用它装进 profile（会覆盖当前版本）
dsh plugin --profile desktop add /Users/bytedance/.dsh/bot/workspace/dsh-voice-global

# 4. 确认版本
grep -m1 '"version"' ~/.dsh/profiles/desktop/node_modules/dsh-voice-global/package.json

# 5. 重启 DSH 桌面端（Host 半边要重挂语音服务行）
```

切回开发分支别忘了：`git checkout main`（或对应工作分支）。

### 1.2 用 Release tarball（用户机器没有仓库时）

```sh
dsh plugin --profile desktop add \
  https://github.com/yonho01-collab/dsh-voice-global/releases/download/<tag>/dsh-voice-global-<版本>.tgz
```

**这条今天不可用**：GitHub 上只有 `v0.4.2`、`v0.5.0` 两个 tarball，`v0.9.0` 没有。
0.10.0 上线前必须补上 `v0.9.0` 的 Release 资产，否则这条回滚路径不存在（见第四节）。

### 1.3 回滚完必须验证

只看版本号不算回滚成功，必须打一通：

1. 重启后左侧栏「＋ 新对话」下方有电话图标
2. 点电话 → 能授权麦克风 → 说一句 → 能听到回答
3. 设置 → `dsh-voice-global` 打得开、能保存

## 二、仓库级回退（发布后发现严重 bug）

```sh
git checkout main && git pull

# 优先 revert，保留历史；不要 force push 到 main
git log --oneline -10                 # 找到出问题的提交
git revert <提交号>
git push origin main

# 然后按 RELEASE-0.10.0.md 发一个补丁版本（如 0.10.1）
```

**不要**：`git push --force`、删旧 tag、改已发布的 tag。tag 是对外承诺，删了「可复现安装」就没了。

## 三、恢复 `client.js`

0.10.0 起 `client.js` 是 `src/index.js` 经 esbuild 生成的产物。它坏了、或者和源码不同步时：

```sh
git checkout v0.9.0 -- client.js

# 确认只改了这一个文件
git status --porcelain

# 用这个产物把测试跑一遍
npm test
npm run test:ui
```

两个坑：

1. **恢复后不要再跑 `npm run build`** —— 会立刻用 `src/` 里的新代码把旧产物覆盖掉。要长期停在旧产物上，得把 `src/index.js` 也回退到同一版本。
2. CI 里有「产物必须与源码同步」的检查（`git diff --exit-code -- client.js`），单独恢复产物会让 CI 红。这是**故意的**：它提醒你这个状态不能发版，只能临时救火。

提交时把意图写清楚：

```sh
git commit -m "fix: 临时回退 client.js 到 v0.9.0（产物级救火，源码待修）"
```

## 四、补历史 Release（缺口，需用户确认）

要让 1.2 那条命令可用，得给 `v0.9.0` 补一个 Release：

```sh
git checkout v0.9.0
npm ci --no-audit --no-fund
npm test
mkdir -p dist && npm pack --pack-destination dist
VER=$(node -p "require('./package.json').version")
cp "dist/dsh-voice-global-$VER.tgz" dist/dsh-voice-global.tgz
bash scripts/verify-release.sh dist/dsh-voice-global.tgz "$VER"
gh release create "v$VER" "dist/dsh-voice-global-$VER.tgz" --title "v$VER" --generate-notes --verify-tag
```

两个前提：**用户明确同意**（往公开仓库加资产），以及如实记录当时的测试状态。

## 五、回滚决策线

| 现象 | 动作 |
| --- | --- |
| 装完 DSH 打不开 / 崩 | 立刻卸载 + 重装上一个版本 |
| 电话点了没反应、麦克风不弹窗 | 回退上一版；旧版正常就是新版回归 |
| 能通话但识别/合成全失败 | 先查凭据（`DEEPSEEK_API_KEY` / `SPEECH_*`），回滚解决不了 |
| 只是某个设置项行为变了 | 不回滚，记进 CHANGELOG 下个补丁修 |
| `client.js` 和 `src/` 不同步 | 走第三节，别急着发版 |

## 六、卸载（插件把应用搞崩时）

```sh
dsh plugin --profile desktop remove dsh-voice-global
# 重启 DSH 桌面端，再刷新页面
```

卸载**不会**删：`localStorage` 里的 `dsh.voice-global.settings` / `dsh.voice-global.window`，以及 `~/Documents/deepseek-harness/语音频道` 里的通话记录（那是普通 DSH 会话）。

不要为了「清干净」去删这两个，删了设置和通话历史就没了，而且和修 bug 无关。
