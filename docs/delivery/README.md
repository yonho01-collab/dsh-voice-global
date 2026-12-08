# dsh-voice-global · 交付规范

这个目录回答四件事：**装什么、怎么发、发完怎么确认、出事怎么退**。

| 文档 | 什么时候看 |
| --- | --- |
| [RELEASE-0.10.0.md](RELEASE-0.10.0.md) | 做 0.10.0 RC、版本号 / CHANGELOG / 产物、当前阻塞项 |
| [ENVIRONMENT.md](ENVIRONMENT.md) | 换机器、排查「为什么跑不起来」、确认要哪些 Key |
| [DEPLOY.md](DEPLOY.md) | 发版、装给用户、升级 |
| [CHECKLIST.md](CHECKLIST.md) | 每次发版照着勾 |
| [ROLLBACK.md](ROLLBACK.md) | 线上出问题，要退回去 |

## 现状（2026-12-08）

| 项 | 状态 |
| --- | --- |
| `npm test`（契约 / 链路 / Host） | ✅ main 全绿，171 项 ok，退出码 0 |
| `npm run test:ui`（Playwright 通话窗口） | ✅ **真跑**：`playwright@1.65.2` 锁在 devDependencies，本机 65 项 ok / 0 失败；跳过时汇总单列 5 项且 CI 判失败 |
| CI | ✅ `.github/workflows/ci.yml`：PR + push main，两个 job（core / ui），ui 跳过会显式告警而不是装通过 |
| 0.10.0 版本号 | 未改，仍是 `0.9.0`（D9） |
| tag / Release | 未打、未建（D9） |
| 可回滚的上一版 | ❌ 只有 `v0.4.2`、`v0.5.0` 有 tarball，`v0.9.0` 没有 |

## 规则

1. **测试不绿不发版。** `skipped` 不是绿。
2. **没有回滚目标不发版。** 上一个版本得能在 Release 上装回来。
3. **发布动作等人确认。** 打 tag、建 Release、推远端，都是对外动作。
4. **密钥不进仓库、不进日志。** 凭据名见 [ENVIRONMENT.md](ENVIRONMENT.md)。
