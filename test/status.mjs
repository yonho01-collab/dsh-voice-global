/** D19 status function: strict priority and text contract. */
import { computeStatus } from '../src/ui/settings/status.js'
let fail = 0
const check = (ok, label, detail) => {
  if (ok) console.log('ok  ', label)
  else { fail += 1; console.error('FAIL', label, detail ?? '') }
}
const dirty = computeStatus({ dirty: 2, saveResult: { total: 3, failures: ['厂商'] }, check: { state: 'ok', provider: '豆包' } })
check(dirty.text === '未保存的改动 2 项' && dirty.state === 'dirty', 'dirty wins over everything', dirty)
const partial = computeStatus({ dirty: 0, saveResult: { total: 3, failures: ['厂商'] }, check: { state: 'ok', provider: '豆包' } })
check(partial.text === '已保存 2/3：厂商未生效', 'half-saved wins over the self-check result', partial)
check(partial.expandable === true && partial.detail[0] === '厂商', 'half-saved exposes its detail', partial)
const ok = computeStatus({ saveResult: { total: 3, failures: [] }, check: { state: 'ok', provider: '豆包' } })
check(ok.text === '合成可用 · 豆包' && ok.state === 'verified', 'self-check result is shown after a full save', ok)
const failed = computeStatus({ check: { state: 'fail', provider: 'DeepSeek', reason: '请求超时' } })
check(failed.text === '合成失败 · DeepSeek · 请求超时', 'failed self-check carries provider and reason', failed)
check(computeStatus({ credentials: 'missing' }).text === '未配置', 'no credentials falls back to 未配置')
check(computeStatus({}).text === '已保存 · 未验证', 'default is saved-but-unverified')
console.log(fail === 0 ? 'all status checks passed' : fail + ' failed')
process.exit(fail === 0 ? 0 : 1)
