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
const output = join(packageRoot, 'client.js')
const packageJson = JSON.parse(await readFile(join(packageRoot, 'package.json'), 'utf8'))
const packageVersion = String(packageJson.version ?? '')
if (!/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(packageVersion)) {
  throw new Error(`package.json has no release version: ${JSON.stringify(packageVersion)}`)
}
const releaseLabel = `v${packageVersion}`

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
  define: { __VG_RELEASE__: JSON.stringify(releaseLabel) },
  // Keep the source text out of the artifact; the source map is the source tree.
  sourcemap: false,
  legalComments: 'none',
  // Module graph of the bundle, used below to guard every bundled source file.
  metafile: true,
  write: false,
  logLevel: 'warning',
})

const [artifact] = result.outputFiles
if (artifact === undefined) throw new Error('esbuild produced no output')

let code = artifact.text.trimEnd() + '\n'
if (code.includes('__VG_RELEASE__')) throw new Error('unresolved release placeholder in client.js')
if (!code.includes(releaseLabel)) throw new Error(`client.js does not carry the package release ${releaseLabel}`)

// The factory's `require` parameter is renamed by esbuild when it collides with
// its own module interop identifier. The loader passes the module table
// positionally, so the name is not observable — but the documented artifact
// shape is `factory(require)`, so the generated alias is renamed back.
//
// The alias name is discovered from the single factory signature rather than
// guessed by a global `/require\d+/`, and the guard checks every bundled
// source, so a future module that happens to use a similar identifier can never
// be rewritten by accident.
for (const input of Object.keys(result.metafile?.inputs ?? {})) {
  const text = await readFile(join(packageRoot, input), 'utf8')
  if (/\brequire\d+\b/.test(text)) {
    throw new Error(`${input} defines a requireN identifier; the require alias guard needs review`)
  }
}

const factoryAliases = code.match(/\bfactory\(\s*require\d+\s*\)/g) ?? []
if (factoryAliases.length > 1) {
  throw new Error(`expected at most one renamed factory signature, found ${factoryAliases.length}`)
}
if (factoryAliases.length === 1) {
  const alias = factoryAliases[0].match(/require\d+/)[0]
  code = code.replace(new RegExp(`\\b${alias}\\b`, 'g'), 'require')
}
if (/\brequire\d+\b/.test(code)) {
  throw new Error('client.js still contains a requireN alias after the rename')
}
const signatures = code.match(/\bfactory\(require\)/g) ?? []
if (signatures.length !== 1) {
  throw new Error(`expected exactly one factory(require) signature in client.js, found ${signatures.length}`)
}

await writeFile(output, code)
console.log(`built client.js from src/index.js (${Buffer.byteLength(code)} bytes)`)
