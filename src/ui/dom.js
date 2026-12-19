/**
 * Minimal DOM helpers for the imperative dock.
 */
export const SVG_NS = 'http://www.w3.org/2000/svg'
export const PHONE_PATH = 'M6.6 3.8a2 2 0 0 1 2.7.5l1.4 2a2 2 0 0 1-.3 2.6l-.8.7c.5 1.5 1.7 2.7 3.2 3.2l.7-.8a2 2 0 0 1 2.6-.3l2 1.4a2 2 0 0 1 .5 2.7l-1 1.4a2.4 2.4 0 0 1-2.5 1C9.8 17.6 6.4 14.2 5 8.9a2.4 2.4 0 0 1 1-2.5z'

  /**
   * Create one element with an optional class and text.
   * @param {string} tag - element name.
   * @param {string} [className] - class attribute.
   * @param {string} [text] - text content.
   * @returns {HTMLElement} the element.
   */
export const el = (tag, className, text) => {
    const node = document.createElement(tag)
    if (className) node.className = className
    if (text !== undefined) node.textContent = text
    return node
  }

  /**
   * Build a small inline SVG icon.
   * @param {string|string[]} d - one or more path data strings.
   * @param {object} [options] - filled vs stroked, plus an optional transform.
   * @returns {SVGElement} the icon.
   */
export const icon = (d, options = {}) => {
    const svg = document.createElementNS(SVG_NS, 'svg')
    svg.setAttribute('viewBox', '0 0 24 24')
    svg.setAttribute('aria-hidden', 'true')
    if (options.stroke === false) {
      svg.setAttribute('fill', 'currentColor')
  } else {
      svg.setAttribute('fill', 'none')
      svg.setAttribute('stroke', 'currentColor')
      svg.setAttribute('stroke-width', '1.7')
      svg.setAttribute('stroke-linecap', 'round')
      svg.setAttribute('stroke-linejoin', 'round')
  }
    for (const part of Array.isArray(d) ? d : [d]) {
      const path = document.createElementNS(SVG_NS, 'path')
      path.setAttribute('d', part)
      if (options.transform) path.setAttribute('transform', options.transform)
      svg.appendChild(path)
  }
    return svg
  }

export const MIC_ICON = ['M9 3.5h6v10a3 3 0 0 1-6 0z', 'M5.5 11.5a6.5 6.5 0 0 0 13 0', 'M12 18v3']
export const SPEAKER_ICON = ['M4 9.5h3l4-3v11l-4-3H4z', 'M15.5 9a4 4 0 0 1 0 6']
export const PIN_ICON = ['M12 16v5', 'M9.5 4h5l-1 6 3 3v1h-9v-1l3-3z']
export const MINUS_ICON = ['M5 12h14']
export const CHEVRON_ICON = { down: ['M6 9l6 6 6-6'], up: ['M6 15l6-6 6 6'] }

  /**
   * The three-dot "more" glyph from the call-card design (filled circles).
   * @returns {SVGElement} the icon.
   */
export const moreIcon = () => {
    const svg = document.createElementNS(SVG_NS, 'svg')
    svg.setAttribute('viewBox', '0 0 24 24')
    svg.setAttribute('aria-hidden', 'true')
    for (const cx of [5, 12, 19]) {
      const dot = document.createElementNS(SVG_NS, 'circle')
      dot.setAttribute('cx', String(cx))
      dot.setAttribute('cy', '12')
      dot.setAttribute('r', '1.7')
      dot.setAttribute('fill', 'currentColor')
      svg.appendChild(dot)
    }
    return svg
  }
