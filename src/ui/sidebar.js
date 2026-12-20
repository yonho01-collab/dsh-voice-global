/**
 * Sidebar entry: starts a call, or brings the running call window back.
 */
import { appBus as bus, BUS } from '../bus.js'
import { t } from '../shared/i18n.js'
import { vgRelease } from '../shared/version.js'
import { clockText } from './format.js'

    /**
     * Build the React component that fills the sidebar's New-session HOC slot.
     *
     * It returns the host's own New-session content untouched, followed by one
     * quiet row: idle, that row starts a call; during a call it shows the live
     * timer and brings the dragged-away window back.
     * @param {VoiceChannel} channel - shared call channel.
     * @returns {Function} HOC component for `sidebar.session.action`.
     */
export function createSidebarEntry({ h, React }) {
  return function makeSidebarEntry(channel, gate = {}) {
      /** 16px line-style phone glyph, matching DSH sidebar icons. */
      function SidebarPhoneIcon() {
        return h('svg', {
          viewBox: '0 0 24 24', 'aria-hidden': true, fill: 'none', stroke: 'currentColor',
          strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round',
        }, h('path', {
          d: 'M6.6 3.9a2 2 0 0 1 2.7.5l1.4 2a2 2 0 0 1-.3 2.6l-.8.7c.5 1.5 1.7 2.7 3.2 3.2l.7-.8a2 2 0 0 1 2.6-.3l2 1.4a2 2 0 0 1 .5 2.7l-1 1.4a2.4 2.4 0 0 1-2.5 1C9.8 17.6 6.4 14.2 5 8.9a2.4 2.4 0 0 1 1-2.5z',
        }))
      }

      /**
       * Sidebar row under New session.
       * @param {{children?: any, wide?: boolean}} props - host slot props.
       * @returns {object} React element.
       */
      return function VoiceSidebarEntry({ children = null, wide = true } = {}) {
        const [snapshot, setSnapshot] = React.useState(() => channel.getSnapshot())
        React.useEffect(() => {
          const unsubscribe = channel.subscribe(() => setSnapshot(channel.getSnapshot()))
          return unsubscribe
        }, [])
        const active = snapshot.phase !== 'idle'
        const seconds = Math.max(0, Math.floor(Number(snapshot.duration) || 0))
        const title = active
          ? t('打开语音通话窗口', 'Open the call window')
          : t('开始语音通话', 'Start a voice call')
        const label = active ? `${clockText(seconds)} · ${t('通话中', 'In call')}` : t('语音通话', 'Voice call')
        const classes = ['vg-side-entry', wide ? '' : 'rail', active ? 'live' : ''].filter(Boolean).join(' ')
        return h('div', { style: { display: 'grid', gap: 4, width: '100%', minWidth: 0 } },
          h('div', { style: { display: 'flex', width: '100%', minWidth: 0 } }, children),
          h('button', {
            type: 'button',
            className: classes,
            title: `${title} · ${vgRelease}`,
            'aria-label': title,
            'data-testid': 'voice-global-sidebar-entry',
            onClick: () => {
              if (!active) {
                if (typeof gate.dial === 'function') void gate.dial(channel, {})
                else void channel.start()
              }
              else bus.emit(BUS.showWindow)
            },
          },
          h(SidebarPhoneIcon),
          wide ? h('span', { className: 'vg-side-label' }, t('语音通话', 'Voice call')) : null,
          wide ? h('span', {
            className: 'vg-release',
            style: {
              flexShrink: 0, fontSize: 12, fontWeight: 600, lineHeight: '18px',
              padding: '0 6px', borderRadius: 6,
              background: 'color-mix(in srgb, currentColor 9%, transparent)',
            },
          }, vgRelease) : null,
          wide && active ? h('span', { className: 'vg-side-time' }, clockText(seconds)) : null,
          active ? h('span', { className: 'vg-side-dot' }) : null,
          ),
        )
      }
    }
}
