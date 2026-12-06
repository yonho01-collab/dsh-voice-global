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
  const created = []
  apply({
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
    workspaceRegistry: {
      list: () => [{ title: '语音频道' }],
      create: async path => { createdAgain.push(path) },
    },
  })
  await new Promise(resolve => setTimeout(resolve, 80))
  check(createdAgain.length === 0, 'an existing voice Workspace is not created again', createdAgain)
} finally {
  process.env.HOME = previousHome
  await rm(home, { recursive: true, force: true })
}

console.log(failures === 0 ? '\nall host checks passed' : `\n${failures} host check(s) failed`)
process.exit(failures === 0 ? 0 : 1)
