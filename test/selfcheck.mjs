import { runSynthesisCheck, RECOGNITION_SELF_CHECK_HINT } from '../src/speech/selfcheck.js'
let fail = 0
const check = (ok, label, detail) => { if (ok) console.log('ok  ', label); else { fail += 1; console.error('FAIL', label, detail ?? '') } }
const text = () => '测试'
const success = { synthesize: () => ({ ok: true, value: (async function* () { yield { audio: 'AAAA', sampleRate: 24000 } })() }) }
check((await runSynthesisCheck({ speech: success })).ok === true, 'success returns ok')
const thrown = { synthesize: () => ({ ok: true, value: (async function* () { throw Object.assign(new Error('x'), { code: 'missing-credentials', details: { reason: 'missing' } }) })() }) }
const a = await runSynthesisCheck({ speech: thrown })
check(a.ok === false && a.reason === '未配置语音凭据', 'generator error on first next keeps code/details mapped', a)
const envelope = { synthesize: () => ({ ok: false, error: { code: 'provider-failed', details: { reason: 'rejected' } } }) }
const b = await runSynthesisCheck({ speech: envelope })
check(b.ok === false && b.reason === '请求被拒绝（凭据或额度）', 'envelope rejection maps to the documented reason', b)
const empty = { synthesize: () => ({ ok: true, value: (async function* () {})() }) }
check((await runSynthesisCheck({ speech: empty })).code === 'no-audio', 'empty stream is not a success')
const slow = { synthesize: () => ({ ok: true, value: (async function* () { await new Promise(r => setTimeout(r, 200)); yield { audio: 'A' } })() }) }
check((await runSynthesisCheck({ speech: slow, timeoutMs: 30 })).code === 'timeout', 'timeout wins over a slow provider')
check((await runSynthesisCheck({ speech: null })).code === 'not-mounted', 'missing service is reported, not thrown')
check(RECOGNITION_SELF_CHECK_HINT.includes('0.11.0'), 'recognition slot carries the 0.11.0 hint')
console.log(fail === 0 ? 'all selfcheck logic checks passed' : fail + ' failed')
process.exit(fail === 0 ? 0 : 1)
