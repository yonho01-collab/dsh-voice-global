/**
 * Host half of dsh-voice-global.
 *
 * The voice feature itself lives in the browser: the Client module owns the
 * sidebar entry, the phone-style call window, the microphone pipeline and the
 * dedicated voice session. This half prepares one durable home for the
 * conversations so they can be reviewed later: a `语音频道` folder registered
 * as a Workspace. The Client discovers that Workspace by title and creates one
 * timestamped Session per call inside it.
 */
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

/** Workspace title the Client looks for. */
const VOICE_WORKSPACE_TITLE = '语音频道'

/**
 * Candidate folders, most user-visible first. The first one that can be
 * created wins; a couple of fallbacks keep the feature working on machines
 * where the Documents tree is read-only or blocked by permissions.
 * @returns {string[]} absolute candidate directories.
 */
function candidateDirectories() {
  const home = homedir()
  return [
    join(home, 'Documents', 'deepseek-harness', VOICE_WORKSPACE_TITLE),
    join(home, 'Documents', 'DeepSeek Harness', VOICE_WORKSPACE_TITLE),
    join(home, '.dsh', 'voice-global', VOICE_WORKSPACE_TITLE),
  ]
}

/**
 * Create the folder and register it as a Workspace, once.
 * @param {any} ctx - Host plugin context carrying the workspace registry.
 * @returns {Promise<void>} resolves after the folder is available or skipped.
 */
async function prepareWorkspace(ctx) {
  const registry = ctx.workspaceRegistry ?? ctx.get?.('workspaceRegistry')
  if (!registry || typeof registry.create !== 'function') return
  // Already registered by an earlier run: nothing to create.
  const existing = typeof registry.list === 'function' ? registry.list() : []
  if (existing.some(workspace => workspace.title === VOICE_WORKSPACE_TITLE)) return
  for (const path of candidateDirectories()) {
    try {
      await mkdir(path, { recursive: true })
      await registry.create(path, VOICE_WORKSPACE_TITLE)
      return
    } catch {
      // Try the next candidate: the Documents tree can be unavailable.
    }
  }
}

/**
 * Create/register the voice Workspace in the background.
 *
 * Workspace preparation is an optimization for history browsing, not a
 * prerequisite for a call, so a failure here only logs and leaves the Client
 * to fall back to its default workspace.
 * @param {any} ctx - Host plugin context.
 * @returns {void}
 */
export function apply(ctx) {
  void prepareWorkspace(ctx).catch(error => {
    console.warn('[voice-global] workspace preparation failed:', error)
  })
}

/** Workspace registration is available in every composed Web profile. */
export const inject = ['workspaceRegistry']
