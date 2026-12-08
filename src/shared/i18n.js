/**
 * Two-language UI strings. `t(zh, en)` picks one at module load, which is the
 * same moment the factory used to.
 */
/** Preferred UI language; the dock is a single short label per state. */
export const ZH = typeof navigator !== 'undefined' && /^zh/i.test(navigator.language || '')
export const t = (zh, en) => (ZH ? zh : en)
