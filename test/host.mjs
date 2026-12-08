/**
 * Host-half check: the voice Workspace folder is created and registered once,
 * an already registered Workspace is left alone, and an incomplete speech stack
 * makes the plugin step aside instead of half-registering the feature.
 *
 * The test gets a throwaway HOME so it never touches the real Documents
 * directory; `os.homedir()` honours $HOME on POSIX, and the Host module is
 * imported only after the temporary HOME is in place.
 *
 * The guard resolves the speech rows from the loader's config scope, exactly
 * like the Host does. The fake scopes below build that layout: one where all
 * rows resolve and one where a row is missing, independent of whether this
 * checkout has its own `node_modules`.
 */
import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

/** Speech rows this package's patch inserts, in patch order. */
const SPEECH_ROWS = [
  '@deepseek-ai/dsh-voice-speech-doubao',
  '@deepseek-ai/dsh-personal-agent',
  '@deepseek-ai/dsh-client-ui-voice-conversation',
]

const home = await mkdtemp(join(tmpdir(), 'voice-global-host-'))
const previousHome = process.env.HOME
process.env.HOME = home

let failures = 0
/**
 * Assert one condition.
 * @param {boolean} condition - whether it held.
 * @param {string} label - description.
 * @param {any} [detail] - printed on failure.
 */
function check(condition, label, detail) {
  if (condition) {
    console.log('ok  ', label)
    return
  }
  failures += 1
  console.error('FAIL', label, detail === undefined ? '' : JSON.stringify(detail))
}

/** Wait until a probe is true or the deadline expires. */
async function waitFor(probe, timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs
  while (!probe() && Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 20))
  }
  return probe()
}

/**
 * Build a fake profile scope the loader could resolve the speech rows from.
 *
 * The real loader anchors bare-specifier resolution at the package scope above
 * its config file, which needs a package.json plus the packages in
 * `node_modules`. `missing` removes one row so resolution fails there.
 * @param {string} [missing] - row package name to leave out.
 * @returns {Promise<{scope: string, baseUrl: string}>} the scope directory and
 *   the config file URL for it.
 */
async function makeProfileScope(missing) {
  const scope = await mkdtemp(join(tmpdir(), 'voice-global-scope-'))
  await writeFile(join(scope, 'package.json'), JSON.stringify({ name: 'voice-global-test-profile', private: true }))
  for (const name of SPEECH_ROWS) {
    if (name === missing) continue
    const dir = join(scope, 'node_modules', ...name.split('/'))
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'package.json'), JSON.stringify({
      name, version: '0.0.0', type: 'module', main: 'index.js',
    }))
    await writeFile(join(dir, 'index.js'), 'export default {}\n')
  }
  return { scope, baseUrl: pathToFileURL(join(scope, 'cordis.yml')).href }
}

/**
 * Run one apply with console output captured.
 * @param {Function} run - the synchronous apply invocation.
 * @returns {Promise<string[]>} captured warn/error lines.
 */
async function captureLogs(run) {
  const originalWarn = console.warn
  const originalError = console.error
  const lines = []
  console.warn = (...args) => { lines.push(args.map(String).join(' ')) }
  console.error = (...args) => { lines.push(args.map(String).join(' ')) }
  try {
    run()
  } finally {
    console.warn = originalWarn
    console.error = originalError
  }
  return lines
}

const scopes = []
try {
  const { apply } = await import('../index.js')

  /**
   * A throwaway workspace registry.
   * @param {object[]} existing - workspaces the Host already knows.
   * @param {object[]} created - receives created workspaces.
   * @returns {object} the registry stub.
   */
  const registryOf = (existing, created) => ({
    list: () => existing,
    create: async (path, title) => {
      created.push({ path, title })
      return { path, title }
    },
  })

  // First run: no loader baseUrl means the guard cannot verify the scope, so an
  // unknown Host keeps the feature instead of losing it. The folder does not
  // exist yet, so it is created and registered.
  const created = []
  apply({ workspaceRegistry: registryOf([], created) })
  await waitFor(() => created.length > 0)
  const expected = join(home, 'Documents', 'deepseek-harness', '语音频道')
  check(created.length === 1, 'the Host registers the voice Workspace once', created)
  check(created[0]?.path === expected, 'the Workspace path is the visible Documents folder', created[0])
  check(created[0]?.title === '语音频道', 'the Workspace title is 语音频道', created[0]?.title)
  let isDirectory = false
  try {
    isDirectory = (await stat(expected)).isDirectory()
  } catch {
    isDirectory = false
  }
  check(isDirectory, 'the Host creates the folder on disk')

  // Second run: the registry already knows the title, so nothing is created.
  const createdAgain = []
  apply({ workspaceRegistry: registryOf([{ title: '语音频道' }], createdAgain) })
  await new Promise(resolve => setTimeout(resolve, 80))
  check(createdAgain.length === 0, 'an existing voice Workspace is not created again', createdAgain)

  // A profile where the loader cannot resolve one speech row: the plugin must
  // step aside instead of registering a Workspace for a speech stack that will
  // not come up.
  const broken = await makeProfileScope('@deepseek-ai/dsh-voice-speech-doubao')
  scopes.push(broken.scope)
  const unguarded = []
  let threw = false
  let incompleteLogs = []
  try {
    incompleteLogs = await captureLogs(() => apply({
      baseUrl: broken.baseUrl,
      workspaceRegistry: registryOf([], unguarded),
    }))
  } catch {
    threw = true
  }
  await new Promise(resolve => setTimeout(resolve, 80))
  check(!threw, 'an incomplete speech stack never throws out of apply')
  check(unguarded.length === 0, 'an incomplete speech stack registers nothing', unguarded)
  check(incompleteLogs.some(line => line.includes('speech stack is incomplete')
    && line.includes('@deepseek-ai/dsh-voice-speech-doubao')),
  'an incomplete speech stack explains itself in the log', incompleteLogs)

  // A profile where every speech row resolves: the plugin stays on and logs no
  // warning. This is the branch the old guard could never reach after install.
  const healthyScope = await makeProfileScope()
  scopes.push(healthyScope.scope)
  const healthy = []
  const healthyLogs = await captureLogs(() => apply({
    baseUrl: healthyScope.baseUrl,
    workspaceRegistry: registryOf([], healthy),
  }))
  await waitFor(() => healthy.length > 0)
  check(healthy.length === 1 && !healthyLogs.some(line => line.includes('speech stack is incomplete')),
    'a resolvable speech stack keeps the plugin enabled', { healthy, healthyLogs })
} finally {
  process.env.HOME = previousHome
  await rm(home, { recursive: true, force: true })
  for (const scope of scopes) {
    await rm(scope, { recursive: true, force: true })
  }
}

console.log(failures === 0 ? '\nall host checks passed' : `\n${failures} host check(s) failed`)
process.exit(failures === 0 ? 0 : 1)
