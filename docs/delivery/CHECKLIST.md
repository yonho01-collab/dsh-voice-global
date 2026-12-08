# 上线清单

每次发版照抄一份，勾完再打 tag。任何一项不满足，**停**。

## A. 发版前

- [ ] `main` 干净：`git status --short` 为空
- [ ] **`npm test` 退出码 0**（2026-12-08 实测：main 上 171 项 ok）
- [ ] **`npm run test:ui` 真的跑了**，输出里没有 `skipped:`（`playwright@1.65.2` 已锁进 devDependencies；本机 65 项 ok）
- [ ] 0.10.0 有构建层时：`npm run build` 后 `git diff --exit-code -- client.js` 为空
- [ ] 版本号与 `CHANGELOG.md` 新增条目一致
- [ ] 版本号符合 semver：行为变更 → minor；纯修复 → patch
- [ ] **回滚目标存在**：上一个版本在 GitHub Release 上有 tarball（当前 `v0.9.0` 没有，见 [ROLLBACK.md](ROLLBACK.md) 第四节）
- [ ] 0.10.0 专属：M2 四类失败注入通过（测试出结论）
- [ ] 0.10.0 专属：设计稿与实现 1:1 核对通过（D8）
- [ ] 0.10.0 专属：真机只覆盖「无 Key 失败路径」，CHANGELOG 的「未验收」写清（D10）

## B. 发版中

- [ ] 本地 `npm ci` → `npm pack` → `bash scripts/verify-release.sh` 通过
- [ ] tag 是 annotated：`git tag -a vX.Y.Z -m "vX.Y.Z"`
- [ ] tag 打在 `main` 的提交上
- [ ] CI 两个 job 都绿；`ui` job 若是跳过，**不算绿**，要在记录里写明

## C. 发版后（10 分钟内）

- [ ] Release 上有三个资产：`dsh-voice-global-X.Y.Z.tgz`、`dsh-voice-global.tgz`、`SHA256SUMS.txt`
- [ ] `SHA256SUMS.txt` 与本机 `shasum -a 256` 一致
- [ ] 用 `latest` 链接在干净 profile 里装一遍能装上
- [ ] 装完版本号对：`grep -m1 '"version"' ~/.dsh/profiles/desktop/node_modules/dsh-voice-global/package.json`
- [ ] 重启后侧栏有电话图标，能打通一通
- [ ] `latest` 已指到新版本

## D. 本次版本变更点（发版时填）

| 项 | 内容 |
| --- | --- |
| 版本 | |
| tag | |
| sha256 | |
| 主要变更 | |
| 未验收项 | |
| 回滚目标 | |

## E. 本次（0.10.0 RC）状态

只出 RC，**不发布**（PRD D9）。所以：

- [x] 版本号保持 `0.9.0`，没有改成 0.10.0
- [x] 没有打任何 tag
- [x] 没有建 Release
- [x] 没有推远端
- [ ] 门禁未通过，原因见 [RELEASE-0.10.0.md](RELEASE-0.10.0.md) §5
