/**
 * Small display formatters shared by the dock, the sidebar and the composer.
 */
/**
 * mm:ss for the call timer.
 * @param {number} total - elapsed seconds.
 * @returns {string} zero-padded clock text.
 */
export function clockText(total) {
  const seconds = Math.max(0, Math.floor(Number(total) || 0))
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`
}
