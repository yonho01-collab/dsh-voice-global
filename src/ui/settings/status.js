/**
 * Settings header status. It reflects save/read state only: the voice preview
 * never writes its result into the page header.
 *
 * Priority: dirty → partial/failed save → neutral config read error → saved.
 * @param {object} input - status inputs.
 * @param {number} [input.dirty] - unsaved field count.
 * @param {{total:number, failures:string[]}|null} [input.saveResult] - last save.
 * @param {boolean|{message?:string}} [input.readError] - catalog/describe failed.
 * @returns {{text:string, state:string, expandable:boolean, detail:string[]}} status.
 */
export function computeStatus({ dirty = 0, saveResult = null, readError = false } = {}) {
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
  if (readError) {
    // Neutral: a failed read is not evidence of a successful save and must
    // never borrow the old "已保存 · ..." or the old self-check wording.
    return { text: '语音服务配置读取失败', state: 'read-error', expandable: false, detail: [] }
  }
  return { text: '已保存', state: 'saved', expandable: false, detail: [] }
}
