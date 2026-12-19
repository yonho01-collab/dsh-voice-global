/**
 * Composer entry: the phone button / in-place call panel in the input row.
 */
import { appBus as bus, BUS } from '../bus.js'
import { IDLE_SNAPSHOT } from '../shared/channel-state.js'
import { t } from '../shared/i18n.js'

/**
 * User-visible text of the snapshot error.
 *
 * C10 stores a structured failure object; older call sites may still put a
 * string there, so both shapes are accepted.
 * @param {object} state - channel snapshot.
 * @returns {string} error text.
 */
function errorText(state) {
  const error = state?.error
  if (typeof error === 'string') return error || '出错了'
  if (error && typeof error === 'object' && typeof error.message === 'string') return error.message
  return '出错了'
}
import { VOICE_WORKSPACE_TITLE } from '../shared/constants.js'
import { loadSettings } from '../shared/settings.js'
import { clockText } from './format.js'

/**
 * One status phrase, mirroring the floating call window's labels.
 * @param {object} state - channel snapshot.
 * @returns {string} short status.
 */
export function composerStatusOf(state) {
  if (state.phase === 'error') return errorText(state)
  if (state.phase === 'starting') return t('连接中…', 'Connecting…')
  if ((state.micMuted === true || state.autoMuted === true) && (state.phase === 'listening' || state.recording)) {
    return state.autoMuted === true && state.micMuted !== true
      ? t('AI 工作中 · 麦克风已自动静音', 'Agent is working · microphone auto-muted')
      : t('麦克风已静音', 'Microphone muted')
  }
  if (state.recording) return t('正在听你说…', 'Listening to you…')
  // Actual answer audio wins over the agent's working label: a turn can
  // still be marked active while the first sentence is already audible.
  // Errors, cancellation and a new utterance (above) always win first.
  if (state.phase === 'speaking' && state.speakingKind === 'answer') {
    return t('AI 正在说话', 'AI is speaking')
  }
  const seconds = Math.floor(Math.max(0, Number(state.agentActive ? state.agentMs : state.waitedMs) || 0) / 1000)
  const elapsed = seconds >= 1 ? t(`，用时 ${seconds} 秒`, `, ${seconds}s`) : ''
  const activity = String(state.activity || '')
  if (state.agentActive === true || state.phase === 'thinking' || state.speakingKind === 'filler') {
    if (state.stage === 'transcribing') return t(`正在识别${elapsed}…`, `Transcribing${elapsed}…`)
    if (state.stage === 'queued') return t(`等上一轮回答完${elapsed}`, `After the previous answer${elapsed}`)
    return t(`深度求索${elapsed}${activity === '' ? '' : ` · ${activity}`}…`,
      `DeepSeek working${elapsed}${activity === '' ? '' : ` · ${activity}`}…`)
  }
  return t('在听 · 直接说话', 'Listening · just talk')
}

export function createComposerEntry({ h, React }) {
    /**
     * Phone glyph, mirrored for the hang-up affordance.
     * @param {boolean} down - whether the handset points down.
     * @returns {object} React element.
     */
  function phoneIcon(down) {
      return h('svg', {
        viewBox: '0 0 24 24', width: 18, height: 18, 'aria-hidden': true,
        style: { display: 'block', transform: down ? 'rotate(135deg)' : 'none' },
      }, h('path', {
        fill: 'currentColor',
        d: 'M6.6 3.8a2 2 0 0 1 2.7.5l1.4 2a2 2 0 0 1-.3 2.6l-.8.7c.5 1.5 1.7 2.7 3.2 3.2l.7-.8a2 2 0 0 1 2.6-.3l2 1.4a2 2 0 0 1 .5 2.7l-1 1.4a2.4 2.4 0 0 1-2.5 1C9.8 17.6 6.4 14.2 5 8.9a2.4 2.4 0 0 1 1-2.5z',
      }))
    }

    /**
     * Build the React component for the composer's voice call panel.
     *
     * This is the slot the retired `voice-call` plugin used to own: the
     * `conversation.input.activity` seat in the composer's control row. The
     * host gives that seat two states through `onActiveChange`:
     *
     * - `false`: the control row is visible, so the panel renders as the bare
     *   phone button next to the model name.
     * - `true`: the host hides its own controls and the transcript to turn the
     *   input card into a call surface. The panel then fills that row with the
     *   same three parts the floating call window shows — status line with the
     *   running clock, the last thing you said and the last reply, and the
     *   mute / speaker / hang-up controls — so a call looks identical whether it
     *   is opened from here or from the sidebar.
     *
     * The call itself is the global channel's: one call, its own 语音频道
     * session, and switching conversations never interrupts it.
     * @param {VoiceChannel} channel - shared call channel.
     * @returns {Function} React component for `conversation.input.activity`.
     */
  return function makeComposerEntry(getChannel) {
      const statusOf = composerStatusOf

      /**
       * The call panel. Only ever mounted while the host has expanded the
       * composer for it, so it owns the whole row.
       * @param {Array} rows - trimmed transcript rows.
       * @param {string} status - status phrase.
       * @param {object} state - channel snapshot.
       * @param {boolean} locked - the composer is read-only.
       * @returns {object} React element.
       */
      /**
       * The in-composer call panel.
       * @param {Array} rows - transcript rows.
       * @param {string} status - status phrase.
       * @param {object} state - channel snapshot.
       * @param {boolean} locked - host lock.
       * @param {object} live - channel.
       * @param {{muted: boolean, auto: boolean, label: string}} mic - mic state.
       * @param {{x: number, y: number}|null} spot - free position once dragged, or null when docked.
       * @param {Function} dragPanel - pointerdown handler for the header.
       * @param {Function} resetPanelSpot - puts the panel back in the composer.
       * @returns {object} React element.
       */
      const panel = (rows, status, state, locked, live, mic, spot, dragPanel, resetPanelSpot, panelRef) => h('div', {
        ref: panelRef,
        className: `vg-panel${spot === null ? '' : ' floating'}`,
        'data-testid': 'voice-global-composer-panel',
        style: spot === null ? undefined : { transform: `translate(${spot.dx}px, ${spot.dy}px)` },
      },
        h('div', {
          className: 'vg-panel-head',
          // Drag anywhere on the header. A draggable gutter lets the user push
          // the panel aside and type into the composer while the reply is read
          // aloud, without hanging up.
          onPointerDown: event => dragPanel(event),
          onDoubleClick: () => resetPanelSpot(),
          title: t('拖动可移到别处，空出输入框；双击回到原位', 'Drag to move it aside and free the composer; double-click to restore'),
        },
          h('span', { className: `vg-panel-dot vg-panel-dot-${state.phase === 'error' ? 'error' : state.recording ? 'live' : state.phase}` }),
          h('span', { className: 'vg-panel-title' }, t('语音通话', 'Voice call')),
          h('span', { className: 'vg-panel-status', role: 'status' }, status),
          h('span', { className: 'vg-panel-time' }, clockText(state.duration)),
          spot === null
            ? null
            : h('button', {
              key: 'dock',
              type: 'button',
              className: 'vg-panel-dock',
              title: t('收回输入框', 'Put it back in the composer'),
              'aria-label': t('收回输入框', 'Put it back in the composer'),
              onClick: resetPanelSpot,
              onMouseDown: event => event.stopPropagation(),
            }, h('span', { 'aria-hidden': true }, '▣')),
        ),
        rows.length === 0
          ? h('p', { className: 'vg-panel-hint' }, t('直接说话，说完停一下就自动发送', 'Just talk; a pause sends it'))
          : h('div', { className: 'vg-panel-scene' }, ...rows.map(row =>
            h('div', { className: `vg-panel-row${row.ai ? ' ai' : ''}`, key: row.key },
              h('span', { className: 'vg-panel-who' }, row.who),
              h('span', { className: 'vg-panel-text' }, row.text),
            ))),
        h('div', { className: 'vg-panel-controls' },
          h('button', {
            type: 'button',
            // Auto-mute (the Agent is working) silences the microphone just like
            // the manual switch does, so the control has to look muted either way
            // — otherwise the icon claims the mic is live while it is not.
            className: `vg-panel-btn${mic.muted ? ' on' : ''}${mic.auto ? ' auto' : ''}`,
            'aria-pressed': mic.muted ? 'true' : 'false',
            'data-auto-muted': mic.auto ? 'true' : 'false',
            disabled: locked,
            title: mic.auto
              ? t('AI 工作中 · 麦克风已自动静音', 'Agent is working · microphone auto-muted')
              : mic.muted ? t('取消静音', 'Unmute') : t('静音', 'Mute'),
            onClick: () => live.toggleMicMute(),
            onMouseDown: event => event.preventDefault(),
          }, h('span', { className: 'vg-panel-ico' }, h(MicGlyph, { muted: mic.muted || mic.auto, auto: mic.auto })),
          h('span', null, mic.label)),
          h('button', {
            type: 'button',
            className: `vg-panel-btn${state.speakerMuted === true ? ' on' : ''}`,
            'aria-pressed': state.speakerMuted === true ? 'true' : 'false',
            disabled: locked,
            title: state.speakerMuted ? t('恢复播放', 'Unmute the reply') : t('静音播放', 'Mute the reply'),
            onClick: () => live.toggleSpeakerMute(),
            onMouseDown: event => event.preventDefault(),
          }, h('span', { className: 'vg-panel-ico' }, h(SpeakerGlyph)),
          h('span', null, state.speakerMuted ? t('恢复播放', 'Unmute') : t('播放', 'Speaker'))),
          h('button', {
            type: 'button',
            className: 'vg-panel-btn hang',
            disabled: locked,
            title: t('挂断', 'Hang up'),
            onClick: () => void live.stop(),
            onMouseDown: event => event.preventDefault(),
          }, h('span', { className: 'vg-panel-ico' }, h(PhoneGlyph, { hangup: true })),
          h('span', null, t('挂断', 'Hang up'))),
        ),
      )

      /**
       * Composer phone control: a button while idle, the call panel in a call.
       * @param {{locked?: boolean, onActiveChange?: (active: boolean) => void}} props - host slot props.
       * @returns {object|null} React element or null while the button is off.
       */
      /** Shape every consumer below expects from a live channel. */
      /**
       * @param {{locked?: boolean, onActiveChange?: (active: boolean) => void, channel?: object}} props -
       *   host slot props; `channel` is injected by `mountComposerEntry` and is
       *   already scoped to this conversation.
       * @returns {object|null} React element or null while the button is off.
       */
      return function VoiceComposerEntry({ locked = false, onActiveChange, channel: scoped, startCall } = {}) {
        // A conversation's seat only ever reflects its own call: a global 语音频道
        // call must leave every conversation's composer as a plain phone button.
        const channel = scoped ?? getChannel() ?? null
        const [snapshot, setSnapshot] = React.useState(() => channel?.getSnapshot() ?? IDLE_SNAPSHOT)
        // Survives turn boundaries so the line you just said does not blank out
        // while the next turn is still being recognised; cleared when the call
        // ends so a new call starts clean.
        const [lastUtterance, setLastUtterance] = React.useState('')
        // Where the panel sits once the user drags it, or null while it stays
        // docked in the composer. Kept across the call so a reader who pushed it
        // aside is not snapped back on the next render.
        const [spot, setSpot] = React.useState(null)
        const dragRef = React.useRef(null)
        const panelRef = React.useRef(null)
        /**
         * Shift the panel by a delta relative to its docked position.
         *
         * A transform is used rather than fixed positioning on purpose: the
         * composer lives inside a transformed ancestor, so `position: fixed`
         * resolves against that ancestor and lands the panel off screen. A
         * translate moves it honestly and keeps it inside the viewport.
         * @param {number} dx - horizontal shift in px.
         * @param {number} dy - vertical shift in px.
         * @returns {void}
         */
        const moveTo = (dx, dy) => {
          const node = panelRef.current
          const box = node?.getBoundingClientRect() ?? { left: 0, top: 0, width: 360, height: 140 }
          const baseLeft = box.left - (spot?.dx ?? 0)
          const baseTop = box.top - (spot?.dy ?? 0)
          const maxDx = Math.max(0, window.innerWidth - baseLeft - box.width - 8)
          const minDx = -(baseLeft - 8)
          const maxDy = Math.max(0, window.innerHeight - baseTop - box.height - 8)
          const minDy = -(baseTop - 8)
          setSpot({
            dx: Math.round(Math.min(Math.max(minDx, dx), maxDx)),
            dy: Math.round(Math.min(Math.max(minDy, dy), maxDy)),
          })
        }
        /**
         * Drag the panel by its header so the composer underneath is usable.
         * @param {object} event - pointerdown from the header.
         * @returns {void}
         */
        const dragPanel = event => {
          if (event.button !== undefined && event.button !== 0) return
          // Buttons in the header keep their own behaviour.
          if (event.target?.closest?.('button')) return
          const panel = event.currentTarget?.closest?.('.vg-panel')
          if (panel === null || panel === undefined) return
          const box = panel.getBoundingClientRect()
          // Coordinates are viewport-based (fixed positioning), so the offset is
          // measured against the box on every move rather than the document.
          dragRef.current = { offsetX: event.clientX - box.left, offsetY: event.clientY - box.top, moved: false, box }
          const startX = event.clientX
          const startY = event.clientY
          const startDx = spot?.dx ?? 0
          const startDy = spot?.dy ?? 0
          const onMove = move => {
            const drag = dragRef.current
            if (drag === null) return
            const dx = move.clientX - startX
            const dy = move.clientY - startY
            // Ignore the first couple of pixels so a click on the header does not
            // nudge the panel.
            if (!drag.moved && Math.hypot(dx, dy) < 3) return
            drag.moved = true
            moveTo(startDx + dx, startDy + dy)
          }
          const onUp = () => {
            dragRef.current = null
            window.removeEventListener('pointermove', onMove)
            window.removeEventListener('pointerup', onUp)
          }
          window.addEventListener('pointermove', onMove)
          window.addEventListener('pointerup', onUp)
          // Only suppress text selection: preventDefault here also cancels the
          // dblclick that restores the panel.
          if (event.detail === 0 || event.pointerType === 'mouse') {
            try { window.getSelection()?.removeAllRanges() } catch { /* no selection */ }
          }
        }
        const resetPanelSpot = () => setSpot(null)
        // Re-read on every render: introducing state would add a hook after the
        // early return below, which React forbids.
        const enabled = loadSettings().composerEntry !== false
        React.useEffect(() => {
          if (channel === null) { setSnapshot(IDLE_SNAPSHOT); return () => {} }
          setSnapshot(channel?.getSnapshot() ?? IDLE_SNAPSHOT)
          const unsubscribe = channel.subscribe(() => setSnapshot(channel?.getSnapshot() ?? IDLE_SNAPSHOT))
          // The switch lives in the settings page; a save repaints the row.
          const onSettings = () => setSnapshot({ ...(channel?.getSnapshot() ?? IDLE_SNAPSHOT) })
          const offSettings = bus.on(BUS.settingsChanged, onSettings)
          return () => {
            unsubscribe()
            offSettings()
          }
        }, [channel])
        const phase = snapshot.phase
        const active = phase !== 'idle' && phase !== 'error'
        React.useEffect(() => {
          const text = String(snapshot.userText ?? '').trim()
          if (text !== '') setLastUtterance(text)
          else if (!active) setLastUtterance('')
        }, [snapshot.userText, active])
        // The host turns the composer into the call surface for as long as this
        // is true: from the moment a call is dialled until it ends (or fails).
        const expanded = active || phase === 'error'
        React.useEffect(() => {
          if (typeof onActiveChange !== 'function') return
          onActiveChange(expanded)
          return () => onActiveChange(false)
        }, [expanded])
        if (!enabled) return null

        // Only the utterance shows here. Replies are rendered by the host as
        // part of this conversation's own transcript — printing them again in
        // the panel made every answer appear twice and left users unsure which
        // copy was the real one.
        //
        // The recognised line used to vanish the moment a new turn started,
        // which read as "my words were lost". Keep the last utterance visible
        // for the whole call and let the status line say what is happening.
        // Manual mute and the Agent-driven auto-mute both close the mic, so the
        // icon and label follow "is the mic actually open", not the switch alone.
        const micMuted = snapshot.micMuted === true
        const autoMuted = snapshot.autoMuted === true && snapshot.micMuted !== true
        const micLabel = micMuted
          ? t('取消静音', 'Unmute')
          : autoMuted ? t('自动静音', 'Auto-muted') : t('静音', 'Mute')

        const rows = []
        const user = String(snapshot.userText ?? '').trim()
        const shown = user !== '' ? user : lastUtterance
        if (shown !== '') rows.push({ key: 'me', who: t('你', 'You'), text: shown, ai: false })

        if (expanded) return panel(rows, statusOf(snapshot), snapshot, locked, channel, { muted: micMuted, auto: autoMuted, label: micLabel }, spot, dragPanel, resetPanelSpot, panelRef)

        const label = t('开始语音通话', 'Start a voice call')
        return h('div', { className: 'vg-entry', 'data-phase': phase },
          h('button', {
            type: 'button',
            className: 'vg-entry-btn',
            title: label,
            'aria-label': label,
            'data-testid': 'voice-global-composer-entry',
            disabled: locked,
            onClick: () => {
              // A conversation call talks in this very Session; `startCall` is
              // the injected opener carrying that id (see the registration).
              if (typeof startCall === 'function') void startCall()
              else void channel?.start()
            },
            onMouseDown: event => event.preventDefault(),
          }, h('span', { className: 'vg-entry-ico' }, h(PhoneGlyph))),
        )
      }
    }

    /**
     * Microphone glyph; a slash marks the muted state.
     * @param {{muted?: boolean}} props - glyph props.
     * @returns {object} React element.
     */
    /**
     * Microphone glyph.
     * @param {{muted?: boolean, auto?: boolean}} props - `muted` draws the
     *   strike-through used for a closed microphone; `auto` marks the
     *   Agent-driven mute so it reads differently from the manual switch.
     * @returns {object} svg element.
     */
    function MicGlyph({ muted = false, auto = false } = {}) {
      return h('svg', {
        viewBox: '0 0 24 24', width: 16, height: 16, 'aria-hidden': true, focusable: 'false',
        fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round',
      },
      h('path', { d: 'M9 3.5h6v10a3 3 0 0 1-6 0z' }),
      h('path', { d: 'M5.5 11.5a6.5 6.5 0 0 0 13 0' }),
      h('path', { d: 'M12 18v3' }),
      muted ? h('path', { d: 'M4 4l16 16' }) : null,
      // A small dot in the corner: muted, but by the Agent rather than by hand.
      auto
        ? [h('circle', { key: 'dot-bg', cx: 18.5, cy: 5.5, r: 3.6, fill: 'currentColor', stroke: 'none', opacity: 0.18 }),
          h('circle', { key: 'dot', cx: 18.5, cy: 5.5, r: 1.7, fill: 'currentColor', stroke: 'none' })]
        : null,
      )
    }

    /**
     * Speaker glyph for the playback control.
     * @returns {object} React element.
     */
    function SpeakerGlyph() {
      return h('svg', {
        viewBox: '0 0 24 24', width: 16, height: 16, 'aria-hidden': true, focusable: 'false',
        fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round',
      },
      h('path', { d: 'M4 9.5h3l4-3v11l-4-3H4z' }),
      h('path', { d: 'M15.5 9a4 4 0 0 1 0 6' }),
      )
    }

    /**
     * Small stroked handset for the composer accessory.
     * @returns {object} React element.
     */
    function PhoneGlyph() {
      return h('svg', {
        viewBox: '0 0 24 24', width: 18, height: 18, 'aria-hidden': true, focusable: 'false',
        fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round',
      }, h('path', {
        d: 'M6.6 3.9a2 2 0 0 1 2.7.5l1.4 2a2 2 0 0 1-.3 2.6l-.8.7c.5 1.5 1.7 2.7 3.2 3.2l.7-.8a2 2 0 0 1 2.6-.3l2 1.4a2 2 0 0 1 .5 2.7l-1 1.4a2.4 2.4 0 0 1-2.5 1C9.8 17.6 6.4 14.2 5 8.9a2.4 2.4 0 0 1 1-2.5z',
      }))
    }

    /** Inline styles: self-contained, and written against host theme tokens. */
    const styles = {
      layer: {
        position: 'fixed',
        inset: '0',
        pointerEvents: 'none',
        zIndex: 2147483600,
      },
      root: {
        position: 'absolute',
        right: '24px',
        bottom: '110px',
        margin: 0,
      },

      // Idle control
      startButton: {
        display: 'inline-flex', alignItems: 'center', gap: 8,
        height: 40, padding: '0 16px 0 12px', borderRadius: 20,
        border: '1px solid rgba(47,111,237,.55)',
        background: '#2f6fed', color: '#fff',
        font: 'inherit', fontSize: 13, fontWeight: 600,
        cursor: 'pointer', boxShadow: '0 4px 14px rgba(47,111,237,.35)',
      },
      startIcon: { display: 'grid', placeItems: 'center', width: 18, height: 18 },

      // Active call card
      callCard: {
        width: 236, borderRadius: 18, padding: '12px 14px 10px',
        background: 'var(--dsw-alias-bg-elevated, #fff)',
        color: 'var(--dsw-alias-text-primary, #111)',
        border: '1px solid var(--dsw-alias-border-subtle, rgba(0,0,0,.10))',
        boxShadow: '0 12px 36px rgba(0,0,0,.18)',
        font: 'inherit', pointerEvents: 'auto',
      },
      callHeader: { display: 'flex', alignItems: 'center', gap: 8 },
      callStatusDot: (speaking, phase) => ({
        width: 8, height: 8, borderRadius: 4,
        background: phase === 'error' ? '#d9534f' : speaking ? '#2f9e6e' : '#3b82f6',
        boxShadow: `0 0 0 4px ${phase === 'error' ? 'rgba(217,83,79,.15)' : speaking ? 'rgba(47,158,110,.15)' : 'rgba(59,130,246,.15)'}`,
      }),
      callStatusText: { flex: 1, fontSize: 13, fontWeight: 600 },
      callTimer: {
        fontSize: 13, fontVariantNumeric: 'tabular-nums',
        opacity: 0.6, letterSpacing: 0.3,
      },
      callBody: { display: 'grid', gap: 8, justifyItems: 'center', padding: '10px 0 6px' },
      wave: { display: 'flex', alignItems: 'center', gap: 4, height: 34 },
      waveBar: {
        display: 'block', width: 4, borderRadius: 2, background: '#2f6fed',
        transition: 'height .12s ease-out',
      },
      callHint: { fontSize: 11.5, opacity: 0.62, textAlign: 'center' },
      callError: {
        fontSize: 11.5, color: '#c0392b', textAlign: 'center',
        wordBreak: 'break-word', maxWidth: 200,
      },
      transcript: {
        width: '100%', display: 'grid', gap: 4, maxHeight: 92, overflow: 'auto',
        padding: '6px 8px', borderRadius: 10,
        background: 'var(--dsw-alias-bg-subtle, rgba(127,127,127,.07))',
      },
      transcriptRow: { display: 'flex', gap: 6, fontSize: 11.5, alignItems: 'baseline' },
      transcriptRole: { opacity: 0.5, minWidth: 20 },
      transcriptText: { flex: 1, whiteSpace: 'pre-wrap', wordBreak: 'break-word' },
      callActions: { display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 14, paddingTop: 4 },
      circleButton: {
        width: 34, height: 34, borderRadius: 17, cursor: 'pointer',
        border: '1px solid var(--dsw-alias-border-subtle, rgba(0,0,0,.12))',
        background: 'transparent', color: 'inherit', fontSize: 15,
        display: 'grid', placeItems: 'center', opacity: 0.7,
      },
      hangupButton: {
        width: 46, height: 34, borderRadius: 17, cursor: 'pointer',
        border: 'none', background: '#e5484d', color: '#fff',
        display: 'grid', placeItems: 'center',
        boxShadow: '0 4px 12px rgba(229,72,77,.35)',
      },
      sheet: {
        display: 'grid', gap: 8, marginTop: 8, paddingTop: 8,
        borderTop: '1px solid var(--dsw-alias-border-subtle, rgba(0,0,0,.08))',
      },
      sheetRow: { display: 'flex', alignItems: 'center', gap: 8, fontSize: 11.5 },
      sheetLabel: { opacity: 0.6, minWidth: 28 },
      sheetSlider: { flex: 1 },
      sheetButton: {
        padding: '6px 10px', borderRadius: 8, cursor: 'pointer', fontSize: 12,
        border: '1px solid var(--dsw-alias-border-subtle, rgba(0,0,0,.12))',
        background: 'transparent', color: 'inherit',
      },

      // Settings page (unchanged shapes, kept names)
      page: { display: 'grid', gap: 10, maxWidth: 560, padding: '4px 0 16px' },
      h3: { margin: 0, fontSize: 15 },
      hint: { margin: 0, opacity: 0.65, fontSize: 12, lineHeight: 1.5 },
      statusBox: {
        display: 'grid', gap: 4, padding: 10, borderRadius: 10,
        border: '1px solid var(--dsw-alias-border-subtle, rgba(0,0,0,.12))',
        background: 'var(--dsw-alias-bg-subtle, rgba(127,127,127,.06))',
      },
      statusLine: { display: 'flex', gap: 8, alignItems: 'baseline' },
      field: { display: 'grid', gap: 4 },
      fieldLabel: { fontSize: 12, opacity: 0.7, minWidth: 96 },
      input: {
        padding: '6px 8px', borderRadius: 8, fontSize: 13,
        border: '1px solid var(--dsw-alias-border-subtle, rgba(0,0,0,.16))',
        background: 'var(--dsw-alias-bg-elevated, #fff)', color: 'inherit',
      },
      text: { flex: 1, whiteSpace: 'pre-wrap', wordBreak: 'break-word', maxHeight: 96, overflow: 'auto' },
      error: { color: '#c0392b' },
      actions: { display: 'flex', gap: 8, alignItems: 'center', marginTop: 4 },
      primary: {
        padding: '6px 14px', borderRadius: 8, cursor: 'pointer', fontSize: 13,
        border: '1px solid transparent', background: '#2f6fed', color: '#fff',
      },
      ghost: { border: 'none', background: 'transparent', cursor: 'pointer', color: 'inherit', opacity: 0.6, padding: '4px 6px' },
    }

    /**
     * Mount the phone-style call window on document.body.
     *
     * The window is a body-level fixed layer: the slot overlay is painted over
     * by the conversation column, so a dock registered there is invisible to
     * the user. It is draggable by its head, remembers its position, collapses
     * to a small pill and mirrors the channel state with a phone-call layout.
     * @param {any} ctx - client plugin context.
     * @param {VoiceChannel} channel - shared call channel.
     * @returns {() => void} disposer.
     */
}
