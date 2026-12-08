/**
 * Call identity: a monotonically increasing generation with stale tokens.
 *
 * Every async step captures a token at the start and drops its result when the
 * call has moved on. 0.9.0 compared `this.callGeneration` by hand in 17 places;
 * a token makes "is this still my call?" impossible to forget.
 */

/**
 * Create the generation source for one channel.
 * @returns {{next: () => object, currentToken: () => object, value: number}} guard.
 */
export function createGeneration() {
  let current = 0
  /**
   * Snapshot the current generation.
   * @param {number} value - generation captured now.
   * @returns {{value: number, isStale: () => boolean}} token.
   */
  const tokenOf = value => ({
    value,
    /** @returns {boolean} whether the call has ended or restarted since. */
    isStale() { return value !== current },
  })
  return {
    /** Start a new call identity; every older token becomes stale. */
    next() {
      current += 1
      return tokenOf(current)
    },
    /** Token for work that belongs to the call already running. */
    currentToken() {
      return tokenOf(current)
    },
    /**
     * Token for a raw generation captured outside this object.
     *
     * Kept for callers (the frozen pipeline test) that pass the old numeric
     * generation into `openSession()`.
     * @param {number} value - raw generation.
     * @returns {{value: number, isStale: () => boolean}} token.
     */
    tokenOf(value) {
      return tokenOf(value)
    },
    /** @returns {number} the raw generation, for diagnostics. */
    get value() { return current },
  }
}
