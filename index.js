/**
 * Host half of dsh-voice-global.
 *
 * Two jobs, both made to fail quietly:
 *
 * 1. One durable home for the conversations: a `语音频道` folder registered as a
 *    Workspace. The Client discovers that Workspace by title and creates one
 *    timestamped Session per call inside it.
 * 2. A guard so the bundle never takes the Host down. The speech stack is
 *    composed through this package's patch; if one of those rows cannot resolve
 *    on a machine (for example a profile that lost the link pnpm installs for
 *    file: dependencies), the loader would fail the bundle and every other
 *    plugin mounted after it. The guard asks the loader for an entry without a
 *    name once: a healthy profile answers "unknown service"; a missing package
 *    surfaces npm's MODULE_NOT_FOUND. The run then resolves the speech rows from
 *    this package's own `node_modules` and steps aside if that cannot work.
 */
import { mkdirSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

/** Workspace title the Client looks for. */
const VOICE_WORKSPACE_TITLE = '语音频道'

/**
 * Speech rows this package's patch inserts, with the bare module they load.
 *
 * The ids match voice-call's, so a profile that still has that bundle reuses one
 * entry instead of mounting the speech services twice.
 */
const SPEECH_ROWS = [
  { id: 'voice-speech-doubao', name: '@deepseek-ai/dsh-voice-speech-doubao' },
  { id: 'personal-agent', name: '@deepseek-ai/dsh-personal-agent' },
  { id: 'client-ui-voice-conversation', name: '@deepseek-ai/dsh-client-ui-voice-conversation' },
]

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
 * Directory packages load from: the installed copy when the profile linked
 * this package, otherwise the repository checkout.
 * @returns {string} absolute package directory.
 */
function packageDirectory() {
  try {
    return dirname(fileURLToPath(import.meta.url))
  } catch {
    return process.cwd()
  }
}

/**
 * Ask the loader whether one of the speech rows resolves, by probing for a
 * name no bundle uses.
 *
 * A healthy loader throws the "unknown" error. A row whose package is missing
 * makes the probe throw npm's MODULE_NOT_FOUND instead, because the probe still
 * walks the entry table. Errors carrying neither signal are treated as healthy
 * so an unexpected loader shape never disables the feature.
 * @param {any} registry - Host loader (Cordis registry).
 * @returns {string | null} the missing package name, or null when the rows are fine.
 */
function missingSpeechPackage(registry) {
  if (!registry || typeof registry.get !== 'function') return null
  try {
    registry.get('dsh-voice-global/speech-probe')
    return null
  } catch (error) {
    if (error?.code !== 'MODULE_NOT_FOUND') return null
    const message = String(error?.message ?? '')
    for (const row of SPEECH_ROWS) {
      if (message.includes(row.name)) return row.name
    }
    return message.slice(0, 200)
  }
}

/**
 * Resolve the speech rows from this package instead of the profile.
 *
 * The probe above proves at least one row cannot be found the way the loader
 * looks for it. Every profile links a package's declared dependencies, so this
 * works whenever the speech rows live in this package's dependency tree. When
 * it cannot find all three, the bundle steps aside instead of retrying the
 * composition that was about to fail.
 * @param {string[]} names - package names the speech rows load.
 * @returns {boolean} whether the rows can be resolved from here.
 */
function speechResolvableHere(names) {
  const root = packageDirectory()
  let requireFromPackage
  try {
    requireFromPackage = createRequire(join(root, 'index.js'))
  } catch {
    return false
  }
  for (const name of names) {
    try {
      requireFromPackage.resolve(name)
      continue
    } catch {
      // Fall through to the checkout's own node_modules.
    }
    try {
      requireFromPackage.resolve(name, { paths: [join(root, 'node_modules')] })
    } catch {
      return false
    }
  }
  return true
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
    } catch {
      // Try the next candidate: the Documents tree can be unavailable.
      continue
    }
    try {
      await registry.create(path, VOICE_WORKSPACE_TITLE)
      return
    } catch {
      // A registry that already knows the title rejects the duplicate; the
      // Workspace is available either way, so this is not worth a retry.
      return
    }
  }
}

/**
 * Resolve the folder synchronously too, so a brand-new install does not wait
 * for the async registration before the folder exists on disk.
 * @returns {void}
 */
function ensureFolder() {
  for (const path of candidateDirectories()) {
    try {
      mkdirSync(path, { recursive: true })
      return
    } catch {
      // Try the next candidate.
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
  try {
    const missing = missingSpeechPackage(ctx.registry)
    if (missing !== null) {
      if (speechResolvableHere(SPEECH_ROWS.map(row => row.name))) {
        // Everything the speech rows need is installed under this package, so
        // a missing name above only pointed at the loader's search path.
        console.warn('[voice-global] speech rows resolved through the package directory; loading continues')
      } else {
        console.error(
          '[voice-global] speech stack is incomplete (%s). Reinstall the plugin so its dependencies are installed, '
          + 'then restart the app. The plugin steps aside so the rest of Harness still loads.',
          missing,
        )
        return
      }
    }
  } catch (error) {
    // The guard must never be the reason a Host fails to start.
    console.warn('[voice-global] speech guard skipped:', error)
  }
  try {
    ensureFolder()
  } catch {
    // Registration below still creates the folder when it can.
  }
  prepareWorkspace(ctx).catch(error => {
    console.warn('[voice-global] workspace preparation failed:', error)
  })
}

/** Workspace registration is available in every composed Web profile. */
export const inject = ['workspaceRegistry']
