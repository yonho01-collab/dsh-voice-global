#!/usr/bin/env node
/**
 * Apply or revert the local patches against the two vendored packages.
 *
 * The vendored packages are published builds, not source checkouts, so local
 * changes are kept as patches instead of edits nobody can reproduce:
 *
 *   npm run vendor:patch           # all pristine -> all applied
 *   npm run vendor:patch:revert    # all applied -> all pristine
 *
 * Both directions are all-or-nothing: if one patch is applied and the other
 * is not, the script reports the mixed state instead of pretending the tree is
 * already patched. Each direction is a no-op when the whole set is in the
 * requested state, so it is safe in scripts.
 */
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const packageRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
const patches = [
  join(packageRoot, 'patches', 'vendor-client-ui-voice-conversation-drop-seat.patch'),
  join(packageRoot, 'patches', 'vendor-voice-speech-doubao-preview-provider.patch'),
]
const revert = process.argv.includes('--revert')

for (const patch of patches) {
  if (!existsSync(patch)) {
    console.error(`missing vendor patch: ${patch}`)
    process.exit(1)
  }
}

/**
 * Run `git apply` against one or more patch files.
 * @param {string[]} files - patch files, in order.
 * @param {string[]} flags - arguments after `git apply`.
 * @returns {{ok: boolean, stderr: string}} the outcome.
 */
function gitApply(files, flags = []) {
  const result = spawnSync('git', ['apply', ...flags, ...files], {
    cwd: packageRoot,
    encoding: 'utf8',
  })
  return { ok: result.status === 0, stderr: String(result.stderr ?? '').trim() }
}

/**
 * Which state is one patch's files in?
 * @param {string} patch - patch path.
 * @returns {'pristine'|'applied'|'mixed'} patch state.
 */
function stateOf(patch) {
  if (gitApply([patch], ['--check']).ok) return 'pristine'
  if (gitApply([patch], ['--check', '-R']).ok) return 'applied'
  return 'mixed'
}

const states = patches.map(stateOf)
const names = patches.map(patch => patch.slice(packageRoot.length + 1))
const report = (labels = states) => console.log(names.map((name, index) => `  ${labels[index].padEnd(8)} ${name}`).join('\n'))

if (states.every(state => state === 'pristine')) {
  if (revert) {
    console.log('vendor packages are already pristine (no patches applied)')
    process.exit(0)
  }
  const applied = []
  for (const patch of patches) {
    const result = gitApply([patch])
    if (!result.ok) {
      // All-or-nothing: undo anything this run already applied. Do not leave a
      // half-patched vendor tree behind for a later run to misread.
      for (const done of applied.reverse()) gitApply([done], ['-R'])
      console.error(`failed to apply ${patch}:\n${result.stderr}`)
      process.exit(1)
    }
    applied.push(patch)
  }
  console.log('applied vendor patches:')
  report(names.map(() => 'applied'))
  process.exit(0)
}

if (states.every(state => state === 'applied')) {
  if (!revert) {
    console.log('vendor packages are already patched (nothing to do)')
    process.exit(0)
  }
  const reverted = []
  for (const patch of [...patches].reverse()) {
    const result = gitApply([patch], ['-R'])
    if (!result.ok) {
      for (const done of reverted.reverse()) gitApply([done])
      console.error(`failed to revert ${patch}:\n${result.stderr}`)
      process.exit(1)
    }
    reverted.push(patch)
  }
  console.log('reverted vendor patches:')
  report(names.map(() => 'pristine'))
  process.exit(0)
}

console.error('vendor packages are in a mixed state; refusing to report success:')
report()
console.error('Fix the state so all patches are applied, or all are pristine, then retry.')
process.exit(1)
