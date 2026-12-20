/**
 * Regression for the settings page wiring: the speech card owns the service
 * half of the page — its save action, dirty count, credential state and notes.
 * When the page passed only `onCheck`, 保存 never reached the service, the
 * dirty count stayed 0, the header claimed 已保存 for a save that did not
 * happen, and a typed key was dropped on a tab switch.
 *
 * Two layers, both from the built artifact and its sources:
 *  1. the props the page hands the speech card (the wiring itself);
 *  2. the save path's behaviour, read from the code that decides it.
 *
 * Run with `node test/settings-wiring.mjs`; exits 1 on failure.
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')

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

const client = readFileSync(join(root, 'client.js'), 'utf8')
const page = readFileSync(join(root, 'src', 'ui', 'settings', 'page.js'), 'utf8')

// 1. The page hands the speech card everything it needs.
const call = /cards\.speech,\s*\{([\s\S]*?)\}\s*\)/.exec(page)
check(call !== null, 'the page renders the speech card')
const passed = call ? call[1] : ''
for (const name of ['api', 'onSaved', 'onDirtyChange', 'onCredentialState', 'onLoadState', 'onHint', 'callObserver', 'saving', 'isSaving']) {
  check(new RegExp(`\\b${name}\\s*:`).test(passed), `the page passes ${name} to the speech card`, passed.trim().slice(0, 120))
}
check(!/\bonCheck\s*:/.test(passed), 'the page no longer passes the removed onCheck callback')
check(/data-pane': 'service'/.test(page) && /display: 'none'/.test(page),
  'the service pane wrapper stays in place while the speech card itself unmounts on tab change')
check(/data-pane/.test(client), 'the built client carries the kept-alive pane')

// 2. The load path in the speech card reports credentials to the page.
check(/onCredentialState\?\.\(/.test(readFileSync(join(root, 'src', 'ui', 'settings', 'cards', 'speech.js'), 'utf8')),
  'the speech card reports the credential state')
check(/props\.api\.save = save/.test(readFileSync(join(root, 'src', 'ui', 'settings', 'cards', 'speech.js'), 'utf8')),
  'the speech card registers its save action')

// 3. A failed save is never reported as success.
const saveHead = page.indexOf('const save = async')
const saveBody = page.slice(saveHead, page.indexOf('\n        }', page.indexOf('finally', saveHead)))
check(/result\.failures\.length === 0/.test(saveBody), '只有整单成功才提示已保存', saveBody.slice(0, 0))
check(/catch \(error\)/.test(saveBody), 'a throwing service save is caught')
check(/setSaveResult/.test(page), 'the page records the save result for the header')
check(/setServiceDirty/.test(page), 'the page records the service dirty count')

// 4. The status function turns "some failures" into a partial report, not 已保存.
const status = readFileSync(join(root, 'src', 'ui', 'settings', 'status.js'), 'utf8')
check(/failures\.length > 0/.test(status), 'a save with failures is reported separately')
check(/partial/.test(status), 'the partial state has its own status text')

if (failures > 0) {
  console.error(`\n${failures} wiring check(s) failed`)
  process.exit(1)
}
console.log('\nall settings wiring checks passed')
