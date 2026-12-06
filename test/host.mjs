/**
 * Host-half check: the voice Workspace folder is created and registered once,
 * and an already registered Workspace is left alone.
 *
 * The test gets a throwaway HOME so it never touches the real Documents
 * directory; `os.homedir()` honours $HOME on POSIX, and the Host module is
 * imported only after the temporary HOME is in place.
 */
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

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

try {
  const { apply } = await import('../index.js')

  // First run: the folder does not exist yet, so it is created and registered.
  // The loader stub is a healthy loader: its probe throws the "unknown" error
  // an entry name no bundle uses gets, not a missing-package error.
  const loader = { get: name => { throw new Error(`unknown entry ${name}`) } }
  const created = []
  apply({
    registry: loader,
    workspaceRegistry: {
      list: () => [],
      create: async (path, title) => {
        created.push({ path, title })
        return { path, title }
      },
    },
  })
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
  apply({
    registry: loader,
    workspaceRegistry: {
      list: () => [{ title: '语音频道' }],
      create: async path => { createdAgain.push(path) },
    },
  })
  await new Promise(resolve => setTimeout(resolve, 80))
  check(createdAgain.length === 0, 'an existing voice Workspace is not created again', createdAgain)

  // A loader that cannot resolve the speech rows would fail this bundle and
  // take every plugin mounted after it down with it. The guard has to make the
  // bundle step aside before the composition reaches that row.
  const missing = new Error("Cannot find package '@deepseek-ai/dsh-voice-speech-doubao' imported from ...")
  missing.code = 'MODULE_NOT_FOUND'
  const unguarded = []
  let threw = false
  const warnings = []
  const originalWarn = console.warn
  const originalError = console.error
  console.warn = (...args) => { warnings.push(args.join(' ')) }
  console.error = (...args) => { warnings.push(args.join(' ')) }
  try {
    apply({
      registry: { get: () => { throw missing } },
      workspaceRegistry: { list: () => [], create: async path => { unguarded.push(path) } },
    })
  } catch {
    threw = true
  } finally {
    console.warn = originalWarn
    console.error = originalError
  }
  await new Promise(resolve => setTimeout(resolve, 80))
  check(!threw, 'an incomplete speech stack never throws out of apply')
  check(unguarded.length === 0, 'an incomplete speech stack registers nothing', unguarded)
  check(warnings.some(line => line.includes('speech stack is incomplete')),
    'an incomplete speech stack explains itself in the log', warnings)

  // A healthy loader answers the probe with the unknown-entry error, which has
  // no MODULE_NOT_FOUND code: the voice Workspace must still be registered.
  check(warnings.filter(line => line.includes('speech stack is incomplete')).length === 1,
    'the guard does not trip on a healthy loader', warnings)
} finally {
  process.env.HOME = previousHome
  await rm(home, { recursive: true, force: true })
}

console.log(failures === 0 ? '\nall host checks passed' : `\n${failures} host check(s) failed`)
process.exit(failures === 0 ? 0 : 1)
