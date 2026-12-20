/** Settings header status: save/read semantics only. */
import { computeStatus } from '../src/ui/settings/status.js'
let fail = 0
const check = (ok, label, detail) => {
  if (ok) console.log('ok  ', label)
  else { fail += 1; console.error('FAIL', label, detail ?? '') }
}
const dirty = computeStatus({ dirty: 2, saveResult: { total: 3, failures: ['厂商'] }, readError: true })
check(dirty.text === '未保存的改动 2 项' && dirty.state === 'dirty', 'dirty wins over everything', dirty)
const partial = computeStatus({ saveResult: { total: 3, failures: ['厂商'] }, readError: true })
check(partial.text === '已保存 2/3：厂商未生效', 'a partial save wins over a config read error', partial)
check(partial.expandable === true && partial.detail[0] === '厂商', 'partial exposes its failed field detail')
const read = computeStatus({ readError: true })
check(read.text === '语音服务配置读取失败' && read.state === 'read-error',
  'a failed config read is neutral and never says saved', read)
check(!/已保存|未配置|合成可用|合成失败/.test(read.text), 'a read error uses none of the save/self-check wording')
check(computeStatus({}).text === '已保存' && computeStatus({}).state === 'saved',
  'the default is the plain saved state')
check(!/已验证/.test(computeStatus({}).text), 'the old saved-but-unverified fallback is gone')
check(computeStatus({ saveResult: { total: 3, failures: [] }, readError: false }).text === '已保存',
  'a complete save reads saved')
console.log(fail === 0 ? 'all status checks passed' : fail + ' failed')
process.exit(fail === 0 ? 0 : 1)
