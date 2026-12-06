# 官方 Voice call 的静音补丁

截图里的通话卡片来自 `voice-call` 依赖的
`@deepseek-ai/dsh-client-ui-voice-conversation`，不是本仓库的
`dsh-voice-global` 窗口。这里记录给它补的「静音」改动，升级
`voice-call` 后需要重新打。

## 行为

- 通话卡片在「挂断语音通话」旁多一个麦克风按钮：静音 / 取消静音
- 静音只丢弃麦克风采集帧，不停止 AI 播放，也不取消已提交的 Agent 工作
- 静音时状态显示「已静音」，声条变淡；按钮变成「取消静音」
- 静音会丢掉当前半句话、取消正在进行的识别、重置 VAD
- 恢复后重新开始聆听

## 文件

```
~/.dsh/profiles/desktop/node_modules/voice-call/node_modules/
  @deepseek-ai/dsh-client-ui-voice-conversation/lib/client.js
```

## 重新应用

```bash
cd ~/.dsh/profiles/desktop/node_modules/voice-call/node_modules/@deepseek-ai/dsh-client-ui-voice-conversation
cp lib/client.js /tmp/voice-conversation-client.before-mute.js  # 先备份当前版本
patch -p0 < /Users/yonhochen/WorkSpace/dsh-voice-global/patches/voice-call-mute.patch
node --check lib/client.js
```

补丁头里的路径来自打补丁时的 `/tmp` 备份；如果 `patch` 不接受，用仓库的
`patches/voice-call-mute.patch` 手动对照应用，或直接让 agent 重打。

改完需要完整重启 DSH。`voice-call` 升级会覆盖这个文件，届时重跑即可。
