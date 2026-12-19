/**
 * The snapshot shape every consumer expects from a channel that is idle.
 */
export const IDLE_SNAPSHOT = Object.freeze({
  phase: 'idle', level: 0, userText: '', assistantText: '', error: null,
  sessionId: null, duration: 0, recording: false, stage: '', activity: '',
  agentActive: false, agentMs: 0, waitedMs: 0, micMuted: false, speakerMuted: false, autoMuted: false,
  speakingKind: '',
})

