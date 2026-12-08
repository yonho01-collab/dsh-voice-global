/**
 * D19 single status function for the settings header.
 *
 * Strict priority: dirty → half-saved → self-check result → saved/unverified
 * fallback ("未配置" when no credentials). One string, at most one detail list.
 * @param {object} input - status inputs.
 * @param {number} [input.dirty] - unsaved field count.
 * @param {{total:number, failures:string[]}|null} [input.saveResult] - last save.
 * @param {{state:string, provider:string, reason?:string}|null} [input.check] - self-check.
 * @param {'configured'|'missing'|'unknown'} [input.credentials] - credential hint.
 * @returns {{text:string, state:string, expandable:boolean, detail:string[]}} status.
 */
export function computeStatus({ dirty = 0, saveResult = null, check = null, credentials = 'unknown' } = {}) {
  if (dirty > 0) {
    return { text: `未保存的改动 ${dirty} 项`, state: 'dirty', expandable: false, detail: [] }
  }
  const failures = Array.isArray(saveResult?.failures) ? saveResult.failures : []
  if (failures.length > 0) {
    const total = Number(saveResult.total) || 0
    const applied = Math.max(0, total - failures.length)
    return {
      text: `已保存 ${applied}/${total}：${failures[0]}未生效`,
      state: 'partial',
      expandable: true,
      detail: failures,
    }
  }
  if (check?.state === 'ok') {
    return { text: `合成可用 · ${check.provider}`, state: 'verified', expandable: false, detail: [] }
  }
  if (check?.state === 'fail') {
    return {
      text: `合成失败 · ${check.provider}${check.reason ? ` · ${check.reason}` : ''}`,
      state: 'failed',
      expandable: false,
      detail: [],
    }
  }
  if (credentials === 'missing') return { text: '未配置', state: 'unset', expandable: false, detail: [] }
  return { text: '已保存 · 未验证', state: 'unverified', expandable: false, detail: [] }
}
