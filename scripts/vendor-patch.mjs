#!/usr/bin/env node
/**
 * Apply or revert the local patch against the vendored
 * `@deepseek-ai/dsh-client-ui-voice-conversation` build.
 *
 * The vendored package is a published build, not a source checkout, so the one
 * local change is shipped as a patch instead of an edited file nobody can
 * reproduce. Usage, from the repository root:
 *
 *   npm run vendor:patch           # pristine vendor build -> patched build
 *   npm run vendor:patch:revert    # patched build -> pristine vendor build
 *
 * Re-running either direction is a no-op that reports the current state, so it
 * is safe in scripts.
 */
import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const packageRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
const patch = join(packageRoot, 'patches', 'vendor-client-ui-voice-conversation-drop-seat.patch')
const revert = process.argv.includes('--revert')

/**
 * Run `git apply` with the given flags.
 * @param {string[]} args - arguments after `git apply`.
 * @returns {{ok: boolean, stderr: string}} the outcome.
 */
function gitApply(args) {
  const result = spawnSync('git', ['apply', ...args, patch], {
    cwd: packageRoot,
    encoding: 'utf8',
  })
  return { ok: result.status === 0, stderr: String(result.stderr ?? '').trim() }
}

const direction = revert ? ['-R'] : []
const applied = gitApply(['--check', ...direction])
if (applied.ok) {
  const result = gitApply(direction)
  if (!result.ok) {
    console.error(`failed to ${revert ? 'revert' : 'apply'} the vendor patch:\n${result.stderr}`)
    process.exit(1)
  }
  console.log(`${revert ? 'reverted' : 'applied'} patches/vendor-client-ui-voice-conversation-drop-seat.patch`)
  process.exit(0)
}

// Not applicable in the requested direction: say which state the file is in.
const opposite = gitApply(['--check', ...(revert ? [] : ['-R'])])
if (opposite.ok) {
  console.log(revert
    ? 'vendor client is already pristine (patch not applied)'
    : 'vendor client is already patched (nothing to do)')
  process.exit(0)
}

console.error(`vendor client matches neither state of the patch:\n${applied.stderr}`)
process.exit(1)
