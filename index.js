/**
 * Host half of dsh-voice-global.
 *
 * The browser module owns the dock, the microphone pipeline and the voice
 * session. This half contributes one thing the browser cannot: a system-prompt
 * section for the voice sessions only, so the model answers in short spoken
 * language instead of writing markdown essays at a phone call.
 *
 * Voice sessions are identified by the client-minted id prefix
 * `voice-global-`; nothing else in the profile uses that namespace.
 */

/** Prefix of the session ids this plugin creates. */
const VOICE_SESSION_PREFIX = 'voice-global-'

/** Instructions that make an answer readable out loud. */
const VOICE_PERSONA = [
  '你正在和用户进行实时语音通话，你的回答会被直接朗读出来。',
  '规则：',
  '- 每次只回一到三句，像打电话时随口说的话，不要写标题、列表、表格或代码块。',
  '- 不要使用 emoji、Markdown 强调符号或括号里的旁白。',
  '- 先给结论，必要时再补一句理由；细节留给用户追问。',
  '- 不要描述你正在做什么准备工作，直接说结果。',
  '- 需要展示代码或长路径时，只说要点，并提示用户看文字。',
].join('\n')

/**
 * Register the voice persona for sessions this plugin owns.
 * @param {import('@deepseek-ai/cordis').Context} ctx - Host plugin context.
 */
export function apply(ctx) {
  ctx.on('agent/created', ({ agent }) => {
    const sessionId = String(agent?.session?.id ?? '')
    if (!sessionId.startsWith(VOICE_SESSION_PREFIX)) return
    // Scoped to this agent only; other sessions keep their own prompt.
    agent.ctx.systemPrompt.section({
      name: 'voice-global:spoken-persona',
      order: 9000,
      text: VOICE_PERSONA,
    })
  })
}

/** Prompt injection needs the registry; without it the plugin stays inert. */
export const inject = ['systemPrompt']
