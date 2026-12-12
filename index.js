/**
 * Host half of dsh-voice-global.
 *
 * Two jobs, both made to fail quietly:
 *
 * 1. One durable home for the conversations: a `语音频道` folder registered as a
 *    Workspace. The Client discovers that Workspace by title and creates one
 *    timestamped Session per call inside it.
 * 2. A guard so an incomplete speech stack is reported instead of half-enabling
 *    the feature. The speech rows are inserted by this package's patch, and the
 *    Host loader resolves those names from the *profile* scope (the nearest
 *    package.json above the loader config) — not from this package's own
 *    `node_modules`. Resolving them from here would prove nothing about the
 *    loader, so the guard runs the same scope-relative resolution and steps
 *    aside when a row cannot be found: no Workspace is registered, and the
 *    console names the package to reinstall.
 *
 *    When the resolution scope cannot be determined (a different Host embedding
 *    without a loader baseUrl) the guard stays off rather than guess: an
 *    unverifiable profile keeps the feature instead of losing it.
 */
import { existsSync, mkdirSync, statSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { dirname, join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { VOICE_WORKSPACE_TITLE } from './src/shared/constants.js'


/**
 * Speech rows this package's patch inserts, with the bare module they load.
 *
 * The ids match voice-call's, so a profile that still has that bundle reuses one
 * entry instead of mounting the speech services twice.
 */
const SPEECH_ROWS = [
  { id: 'voice-speech-doubao', name: 'dsh-voice-global/vendor/speech' },
  { id: 'personal-agent', name: 'dsh-voice-global/vendor/personal-agent' },
  { id: 'client-ui-voice-conversation', name: 'dsh-voice-global/vendor/voice-conversation' },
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
 * Nearest ancestor directory of `start` that owns a package.json.
 * @param {string} start - absolute directory to search from.
 * @returns {string | null} the package scope, or null at the filesystem root.
 */
function findPackageScope(start) {
  let dir = start
  for (;;) {
    if (existsSync(join(dir, 'package.json'))) return dir
    const parent = dirname(dir)
    if (parent === dir) return null
    dir = parent
  }
}

/**
 * The loader's config base URL: where the Host anchors module resolution for
 * the patch rows this package inserts.
 *
 * `ctx.baseUrl` is inherited from the loader's context; the other two are the
 * same value read through the loader service and the owning entry, for Hosts
 * that keep it only there.
 * @param {any} ctx - Host plugin context.
 * @returns {string} the base URL, or an empty string when this Host has none.
 */
function loaderBaseUrl(ctx) {
  const candidates = [
    ctx?.baseUrl,
    ctx?.loader?.config?.baseUrl,
    ctx?.fiber?.entry?.parent?.tree?.ctx?.baseUrl,
  ]
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate !== '') return candidate
  }
  return ''
}

/**
 * Directory the loader resolves bare specifiers from.
 *
 * The base URL is usually the config file, but a directory URL is accepted too;
 * both normalise to the directory that holds the config.
 * @param {string} baseUrl - loader config base URL.
 * @returns {string | null} the package scope, or null when it cannot be known.
 */
function resolutionScope(baseUrl) {
  if (!baseUrl.startsWith('file:')) return null
  let path
  try {
    path = fileURLToPath(baseUrl)
  } catch {
    return null
  }
  try {
    if (statSync(path).isDirectory()) return findPackageScope(path)
  } catch {
    // The config file need not exist yet; fall through to its directory.
  }
  const start = path.endsWith(sep) || path.endsWith('/') ? path : dirname(path)
  return findPackageScope(start)
}

/**
 * Check the speech rows against the scope the loader itself resolves from.
 *
 * A missing row is proof the composition will fail for it, and this bundle must
 * step aside instead of registering half a feature. Any other resolution error
 * is not proof and leaves the feature alone.
 * @param {any} ctx - Host plugin context.
 * @returns {string | null} the first unresolvable row name, or null.
 */
function missingSpeechPackage(ctx) {
  const scope = resolutionScope(loaderBaseUrl(ctx))
  if (scope === null) return null
  let resolveFromScope
  try {
    resolveFromScope = createRequire(join(scope, 'package.json'))
  } catch {
    return null
  }
  for (const row of SPEECH_ROWS) {
    try {
      resolveFromScope.resolve(row.name)
    } catch (error) {
      if (error?.code === 'MODULE_NOT_FOUND' || error?.code === 'ERR_MODULE_NOT_FOUND') return row.name
      // A permission or exports-map failure says nothing about whether the
      // loader can load the row; do not disable the plugin on a guess.
      console.warn('[voice-global] speech row %s could not be checked: %s', row.name, error?.message ?? error)
    }
  }
  return null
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
    const missing = missingSpeechPackage(ctx)
    if (missing !== null) {
      console.error(
        '[voice-global] speech stack is incomplete (%s). The row is one of this package\'s own exports, so this '
        + 'means the install is damaged: reinstall the plugin. The plugin steps aside so the rest of Harness still loads.',
        missing,
      )
      return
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
