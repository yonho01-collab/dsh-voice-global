#!/usr/bin/env node
/**
 * Build the single-file client artifact from `src/index.js`.
 *
 * The DSH client loader loads exactly one file per plugin and the `require` it
 * hands the factory only reaches the profile's module table — local modules
 * cannot be imported at runtime. esbuild resolves them at build time, so the
 * source may be split into modules while the committed `client.js` stays the
 * one file the loader consumes.
 *
 * The output is deterministic: building twice produces the same bytes, which is
 * what lets CI assert `git diff --exit-code client.js`.
 */
import { readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const scriptsDirectory = dirname(fileURLToPath(import.meta.url))
const packageRoot = join(scriptsDirectory, '..')
const entry = join(packageRoot, 'src', 'index.js')
const output = join(packageRoot, 'client.js')

const result = await build({
  absWorkingDir: packageRoot,
  entryPoints: ['src/index.js'],
  bundle: true,
  // The artifact is loaded as a plain script that calls
  // `window.__ModuleLoader__.load(...)`; esm keeps that call at the top level
  // instead of wrapping it in esbuild's own IIFE.
  format: 'esm',
  platform: 'browser',
  target: 'esnext',
  charset: 'utf8',
  // Keep the source text out of the artifact; the source map is the source tree.
  sourcemap: false,
  legalComments: 'none',
  write: false,
  logLevel: 'warning',
})

const [artifact] = result.outputFiles
if (artifact === undefined) throw new Error('esbuild produced no output')

let code = artifact.text.trimEnd() + '\n'

// Bundling renames the factory's `require` parameter to avoid colliding with
// esbuild's own module interop identifier. The loader passes the module table
// positionally, so the name is not observable — but the documented artifact
// shape is `factory(require)`, so rename the generated alias back.
const source = await readFile(entry, 'utf8')
if (/\brequire\d+\b/.test(source)) {
  throw new Error('src/index.js defines a requireN identifier; the require alias guard needs review')
}
code = code.replace(/\brequire\d+\b/g, 'require')

await writeFile(output, code)
console.log(`built client.js from src/index.js (${Buffer.byteLength(code)} bytes)`)
