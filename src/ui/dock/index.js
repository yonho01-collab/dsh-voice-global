/**
 * The floating call window: position, drag, pin, size, skin, and the update
 * loop over the channel snapshot. The bar, the pill and the status line are
 * built by their own modules so the 0.10.0 error-card work touches only
 * `error-card.js`.
 */
import { appBus as bus, BUS } from '../../bus.js'
import { STORAGE } from '../../shared/constants.js'
import { t } from '../../shared/i18n.js'
import { loadSettings } from '../../shared/settings.js'
import { clockText } from '../format.js'
import { CHEVRON_ICON, MIC_ICON, MINUS_ICON, PHONE_PATH, PIN_ICON, SPEAKER_ICON, el, icon } from '../dom.js'
import { createBar } from './bar.js'
import { createErrorCard } from './error-card.js'
import { createPill } from './pill.js'
import { statusFor } from './error-card.js'

export function attachDock(ctx, channel, gate = {}, helpers = {}) {
  // Hotkey matching stays in the entry factory: the frozen harness extracts
  // it from client.js by name, so the dock receives it instead of importing it.
  const matchesHotkey = helpers.matchesHotkey ?? (() => false)
      if (typeof document === 'undefined' || document.body === undefined) return () => {}
      /** Watches the composer seat so the floating window yields to the panel. */
      let seatObserver = null
      if (!channel || typeof channel.getSnapshot !== 'function') return () => {}

      // ------------------------------------------------------------- window
      const layer = el('div', 'vg-call-layer')
      const call = el('div', 'vg-call')
      call.hidden = true
      call.setAttribute('role', 'dialog')
      call.setAttribute('aria-label', t('语音通话', 'Voice call'))

      const { bar, status, timer, sizeButton, sizeGlyph, moreButton, hang } = createBar()
      const errorCard = createErrorCard({ channel })

      const scene = el('div', 'vg-scene')
      const row = (className, who, withLine = false) => {
        const node = el('div', `vg-row${className === '' ? '' : ` ${className}`}`)
        node.appendChild(el('span', 'vg-who', who))
        const text = el('span', 'vg-text')
        let tag = null
        if (withLine) {
          // The AI row can carry a placeholder plus its label. The answer row
          // stays a plain text span so existing geometry is unchanged.
          const line = el('div', 'vg-line')
          line.appendChild(text)
          tag = el('span', 'vg-tag', t('垫音 · 不是回答', 'Filler · not the answer'))
          tag.hidden = true
          line.appendChild(tag)
          node.appendChild(line)
        } else {
          node.appendChild(text)
        }
        scene.appendChild(node)
        return { node, text, tag }
      }
      const meRow = row('', t('你', 'You'))
      const aiRow = row('ai', 'AI', true)

      const controls = el('div', 'vg-controls sep')
      /**
       * Build one control in the bottom row.
       * @param {string|string[]} paths - icon paths.
       * @param {string} label - visible label.
       * @param {string} [extra] - extra class such as `hang`.
       * @returns {{button: HTMLButtonElement, label: HTMLElement}} the control.
       */
      const action = (paths, label, extra = '') => {
        const button = el('button', `vg-action${extra === '' ? '' : ` ${extra}`}`)
        button.type = 'button'
        button.appendChild(icon(paths, extra === 'hang' ? { stroke: false, transform: 'rotate(135 12 12)' } : {}))
        const labelNode = el('span', 'vg-action-label', label)
        button.appendChild(labelNode)
        controls.appendChild(button)
        return { button, label: labelNode }
      }
      const micControl = action(MIC_ICON, t('静音', 'Mute'))
      const speakerControl = action(SPEAKER_ICON, t('播放', 'Speaker'))
      const hangControl = action(PHONE_PATH, t('挂断', 'Hang up'), 'hang')

      // Pin and collapse keep their old behavior but live in the ⋯ menu, so
      // the bar keeps the three buttons of the confirmed call card.
      const menu = el('div', 'vg-menu')
      menu.hidden = true
      menu.setAttribute('role', 'menu')
      menu.setAttribute('aria-label', t('通话选项', 'Call options'))
      const menuItem = (className, glyph, label) => {
        const button = el('button', `vg-menu-item ${className}`)
        button.type = 'button'
        button.setAttribute('role', 'menuitem')
        button.appendChild(glyph)
        button.appendChild(el('span', '', label))
        menu.appendChild(button)
        return button
      }
      const minButton = menuItem('vg-min', icon(MINUS_ICON), t('收起成胶囊', 'Collapse to pill'))
      const pinButton = menuItem('vg-pin', icon(PIN_ICON), t('钉在右下角', 'Pin to the corner'))

      call.appendChild(bar)
      call.appendChild(errorCard.node)
      call.appendChild(scene)
      call.appendChild(controls)
      call.appendChild(menu)
      layer.appendChild(call)

      const { pill, pillTime, pillName, pillHang } = createPill()
      layer.appendChild(pill)

      // Last-resort entry: only shown when the sidebar slot cannot be filled
      // (another occupant owns a single-value slot, or the slot never mounts),
      // so the call is never unreachable.
      const fallback = el('button', 'vg-fallback')
      fallback.type = 'button'
      fallback.appendChild(icon(PHONE_PATH, { stroke: false, transform: 'rotate(-8 12 12)' }))
      fallback.appendChild(el('span', '', t('语音通话', 'Voice call')))
      fallback.hidden = true
      fallback.addEventListener('click', () => {
        if (typeof gate.dial === 'function') void gate.dial(channel, {})
        else void channel.start()
      })
      layer.appendChild(fallback)
      let fallbackEnabled = false
      const onEntryFailed = () => {
        fallbackEnabled = true
        update()
      }
      const offEntryFailed = bus.on(BUS.entryFailed, onEntryFailed)

      document.body.appendChild(layer)

      // ------------------------------------------------------- window state
      /** Read the remembered window geometry. */
      const readWindowState = () => {
        try {
          const raw = JSON.parse(localStorage.getItem(STORAGE.window) ?? '{}')
          return raw !== null && typeof raw === 'object' ? raw : {}
        } catch {
          return {}
        }
      }
      /** Persist a partial window geometry patch. */
      const writeWindowState = patch => {
        try { localStorage.setItem(STORAGE.window, JSON.stringify({ ...readWindowState(), ...patch })) } catch { /* storage is optional */ }
      }
      const stored = readWindowState()

      // Two sizes share one bar. `compact` is the bar alone; `full` adds the
      // transcript and the taller control row. The file size is kept (a third
      // one can be added without touching the stored settings again).
      const CALL_SIZES = {
        compact: { width: 300, height: 82 },
        full: { width: 300, height: 300 },
      }
      const PILL_WIDTH = 176
      const PILL_HEIGHT = 38
      const toSize = value => (Object.hasOwn(CALL_SIZES, value) ? value : 'compact')
      /** Read a positive finite number from a stored value. */
      const storedNumber = (value, fallback) => (Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : fallback)

      let size = toSize(stored.size)
      let pinned = stored.pinned !== false
      let minimized = stored.minimized === true
      let manualPosition = {
        x: Number.isFinite(stored.x) ? stored.x : null,
        y: Number.isFinite(stored.y) ? stored.y : null,
      }
      /** Fallback geometry for a fixed return value when it is still a number. */
      let position = {
        x: storedNumber(stored.x, 0),
        y: storedNumber(stored.y, 0),
      }

      /**
       * Keep a rectangle on screen.
       * @param {number} x - desired left.
       * @param {number} y - desired top.
       * @param {number} width - rectangle width.
       * @param {number} height - rectangle height.
       * @returns {{x: number, y: number}} clamped coordinates.
       */
      const clampRect = (x, y, width, height) => {
        const margin = 8
        const maxX = Math.max(margin, window.innerWidth - width - margin)
        const maxY = Math.max(margin, window.innerHeight - Math.min(height, window.innerHeight - 2 * margin) - margin)
        return {
          x: Math.min(Math.max(margin, x), maxX),
          y: Math.min(Math.max(margin, y), maxY),
        }
      }

      /** Size of the card at the current size step and viewport. */
      const dockSize = () => {
        const box = CALL_SIZES[size]
        return {
          width: Math.min(box.width, window.innerWidth - 16),
          height: Math.min(box.height, window.innerHeight - 24),
        }
      }

      /** Bottom-right slot, the place a call may be parked. */
      const cornerPosition = (width, height) => ({
        x: Math.max(8, window.innerWidth - width - 24),
        y: Math.max(8, window.innerHeight - height - 24),
      })

      /** Apply the current size, pinned state and position to both surfaces. */
      const applyPosition = () => {
        const { width, height } = dockSize()
        call.dataset.size = size
        call.dataset.pinned = String(pinned)
        // Keep the menu item in sync even when dragging (no snapshot change)
        // is what unpins the card.
        pinButton.hidden = pinned
        // The card sizes itself from its content, so measure it before placing
        // the anchor (the old fixed full height left a gap above the corner).
        call.style.left = '0px'
        call.style.top = '0px'
        const rendered = call.getBoundingClientRect()
        const liveHeight = rendered.height > 0 ? rendered.height : height
        const anchor = pinned
          ? cornerPosition(width, liveHeight)
          : {
            x: manualPosition.x ?? Math.max(8, window.innerWidth - width - 24),
            y: manualPosition.y ?? 52,
          }
        position = clampRect(anchor.x, anchor.y, width, liveHeight)
        call.style.left = `${position.x}px`
        call.style.top = `${position.y}px`
        sizeButton.title = size === 'full' ? t('收起对话', 'Hide transcript') : t('展开对话', 'Show transcript')
        sizeButton.setAttribute('aria-label', sizeButton.title)
        sizeButton.setAttribute('aria-expanded', size === 'full' ? 'true' : 'false')
        sizeGlyph.replaceChildren(icon(CHEVRON_ICON[size === 'full' ? 'up' : 'down']))
        const pillPosition = clampRect(position.x, position.y, PILL_WIDTH, PILL_HEIGHT)
        pill.style.left = `${pillPosition.x}px`
        pill.style.top = `${pillPosition.y}px`
      }

      /** Remember the chosen size and pin state. */
      const persistGeometry = () => {
        writeWindowState({ size, pinned, x: manualPosition.x, y: manualPosition.y })
      }

      // ------------------------------------------------------------- paint
      /**
       * Resolve `auto` against the Host theme so the call bar reads as part of
       * DSH: light surfaces follow DSH's light theme, dark follows its dark one.
       * @returns {boolean} whether the host is in dark mode.
       */
      const hostIsDark = () => {
        const root = document.documentElement
        const theme = root?.dataset?.theme ?? root?.getAttribute?.('data-theme')
        if (theme === 'dark') return true
        if (theme === 'light') return false
        // Some hosts paint dark through a class instead of a data attribute.
        const className = String(root?.className ?? '')
        if (/(^|\s)dark(\s|$)/.test(className)) return true
        return window.matchMedia?.('(prefers-color-scheme: dark)').matches === true
      }

      /**
       * Resolve the skin setting to a concrete surface.
       * @returns {'day' | 'night'} skin id.
       */
      const resolveSkin = () => {
        const chosen = loadSettings().skin || 'auto'
        if (chosen === 'night' || chosen === 'paper') return chosen === 'night' ? 'night' : 'day'
        return hostIsDark() ? 'night' : 'day'
      }

      /** Skin currently painted on the card; only written by applySkin. */
      let paintedSkin = resolveSkin()

      /** Apply the skin to both the window and the collapsed pill. */
      const applySkin = () => {
        paintedSkin = resolveSkin()
        call.dataset.skin = paintedSkin
        pill.dataset.skin = paintedSkin
      }

      let snapshot = channel.getSnapshot()
      let previousPhase = snapshot.phase

      /**
       * Shorten a transcript line for the compact scene card.
       * @param {string} text - full text.
       * @returns {string} display text.
       */
      const shortText = text => {
        const value = String(text ?? '').replace(/\s+/g, ' ').trim()
        return value.length > 180 ? `${value.slice(0, 180)}…` : value
      }

      /** Repaint every visible part from the channel snapshot. */
      const update = () => {
        snapshot = channel.getSnapshot()
        const active = snapshot.phase !== 'idle'
        if (snapshot.phase === 'starting' && previousPhase === 'idle') minimized = false
        if (snapshot.phase === 'error') minimized = false
        // R3: a failure opens the readable form without waiting for a manual resize.
        if (snapshot.phase === 'error' && size !== 'full') size = 'full'
        previousPhase = snapshot.phase

        // The floating window is the call's home: it stays visible for the
        // whole call, in every conversation and on every panel, and the
        // composer panel is a second, in-place view of the same call.
        call.hidden = !active || minimized
        pill.hidden = !active || !minimized
        fallback.hidden = active || !fallbackEnabled
        if (!active) {
          menu.hidden = true
          moreButton.setAttribute('aria-expanded', 'false')
          return
        }
        applyPosition()
        applySkin()

        const mode = snapshot.phase === 'error'
          ? 'error'
          : snapshot.recording
            ? 'recording'
            : snapshot.phase === 'speaking'
              ? 'speaking'
              : snapshot.phase === 'thinking'
                ? 'thinking'
                : 'listening'
        call.dataset.mode = mode
        status.textContent = statusFor(snapshot, size === 'compact')
        // The single-line bar may ellipsize a long tool activity; the full
        // text stays available as the native tooltip.
        status.title = status.textContent
        errorCard.render(snapshot)
        const clock = clockText(snapshot.duration)
        timer.textContent = clock
        pillTime.textContent = clock
        // The pill is what remains while the window is collapsed: it has to say
        // whose turn it is, not just that a call exists.
        pillName.textContent = snapshot.phase === 'error'
          ? t('出错', 'Error')
          : snapshot.recording
            ? t('在听你说…', 'Listening')
            : snapshot.phase === 'thinking'
              ? snapshot.stage === 'queued'
                ? t('等上一轮', 'Queued')
                : snapshot.stage === 'transcribing'
                  ? t('识别中', 'Transcribing')
                  : t('思考中', 'Thinking')
              : snapshot.phase === 'speaking'
                ? t('AI 说话中', 'AI speaking')
                : snapshot.phase === 'starting'
                  ? t('连接中', 'Connecting')
                  : t('在听', 'Listening')
        call.setAttribute('aria-label', `${t('语音通话', 'Voice call')} · ${status.textContent}`)

        // Transcript: the latest thing you said, then the latest reply.
        const user = shortText(snapshot.userText)
        const ai = shortText(snapshot.assistantText)
        meRow.text.textContent = user
        meRow.node.classList.toggle('has-text', user !== '')
        const fillerPlaying = snapshot.speakingKind === 'filler'
        if (aiRow.tag) aiRow.tag.hidden = !fillerPlaying
        if (fillerPlaying) {
          // A placeholder is shown with its own label, never as the answer.
          const fillerText = channel.fillerJob?.text ?? channel.fillerText()
          aiRow.text.textContent = fillerText
          aiRow.node.classList.add('has-text')
        } else if (ai === '' && mode === 'thinking' && snapshot.stage !== 'transcribing' && snapshot.stage !== 'queued') {
          // Before submission (D-2 transcribing, queued waiting for the turn
          // slot) the AI row stays empty. The "正在想…" placeholder belongs to
          // D-3, after the prompt was actually sent.
          aiRow.text.textContent = t('正在想…', 'Thinking…')
          aiRow.node.classList.add('has-text')
        } else {
          aiRow.text.textContent = ai
          aiRow.node.classList.toggle('has-text', ai !== '')
        }
        scene.scrollTop = scene.scrollHeight

        // Controls
        const micMuted = snapshot.micMuted === true || snapshot.autoMuted === true
        micControl.button.classList.toggle('on', micMuted)
        micControl.button.classList.toggle('auto', snapshot.autoMuted === true && snapshot.micMuted !== true)
        micControl.button.title = snapshot.autoMuted === true && snapshot.micMuted !== true
          ? t('AI 思考中已自动静音，点一下开麦', 'Auto-muted while the agent works; tap to open')
          : snapshot.micMuted ? t('取消静音', 'Unmute') : t('静音', 'Mute')
        micControl.label.textContent = snapshot.micMuted === true
          ? t('取消静音', 'Unmute')
          : snapshot.autoMuted === true ? t('自动静音', 'Auto-muted') : t('静音', 'Mute')
        const speakerMuted = snapshot.speakerMuted === true
        speakerControl.button.classList.toggle('on', speakerMuted)
        speakerControl.label.textContent = speakerMuted ? t('静音', 'Muted') : t('播放', 'Speaker')
        speakerControl.button.title = speakerMuted ? t('恢复播放', 'Unmute the reply') : t('静音播放', 'Mute the reply')
        // When pinned there is nothing to pin: the menu has only the collapse
        // item (as in the confirmed card).
        pinButton.hidden = pinned
        pill.classList.toggle('is-error', snapshot.phase === 'error')
      }

      // ---------------------------------------------------------- behavior
      /** Collapse the call to its pill. */
      const collapse = () => {
        minimized = true
        writeWindowState({ minimized: true })
        update()
      }
      /** Bring the full window back from the pill or from a corner. */
      const expand = () => {
        minimized = false
        writeWindowState({ minimized: false })
        update()
      }

      const closeMenu = (returnFocus = false) => {
        if (menu.hidden) return
        menu.hidden = true
        moreButton.setAttribute('aria-expanded', 'false')
        if (returnFocus) moreButton.focus()
      }
      const openMenu = () => {
        menu.hidden = false
        moreButton.setAttribute('aria-expanded', 'true')
        const first = [...menu.querySelectorAll('button')].find(button => !button.hidden)
        first?.focus()
      }
      moreButton.addEventListener('click', () => {
        if (menu.hidden) openMenu()
        else closeMenu()
      })
      minButton.addEventListener('click', () => { closeMenu(); collapse() })
      pill.addEventListener('click', event => {
        if (event.target.closest('button')) return
        expand()
      })
      pill.addEventListener('keydown', event => {
        if (event.key !== 'Enter' && event.key !== ' ') return
        event.preventDefault()
        expand()
      })
      micControl.button.addEventListener('click', () => {
        channel.toggleMicMute()
      })
      speakerControl.button.addEventListener('click', () => {
        channel.toggleSpeakerMute()
      })
      hang.addEventListener('click', () => void channel.stop())
      hangControl.button.addEventListener('click', () => void channel.stop())
      pillHang.addEventListener('click', event => {
        event.stopPropagation()
        void channel.stop()
      })

      // Size switch: the transcript is one click away, the bar is the default.
      sizeButton.addEventListener('click', () => {
        size = size === 'full' ? 'compact' : 'full'
        persistGeometry()
        update()
      })

      // Pin keeps the call in the bottom-right corner; unpinning parks it where
      // it currently sits so it stays where the eye left it.
      pinButton.addEventListener('click', () => {
        if (pinned) {
          pinned = false
          manualPosition = { x: position.x, y: position.y }
        } else {
          pinned = true
        }
        closeMenu(true)
        persistGeometry()
        update()
      })

      const onDocPointerDown = event => {
        if (menu.hidden) return
        if (menu.contains(event.target) || moreButton.contains(event.target)) return
        closeMenu()
      }
      const onMenuKey = event => {
        if (event.key !== 'Escape' || menu.hidden) return
        event.preventDefault()
        event.stopPropagation()
        closeMenu(true)
      }
      document.addEventListener('pointerdown', onDocPointerDown)
      window.addEventListener('keydown', onMenuKey)

      // Drag by the bar, except on its buttons. Dragging always unpins, which is
      // what a user dragging the card means.
      let drag = null
      /**
       * Start dragging the window.
       * @param {PointerEvent} event - pointer down on the bar.
       */
      const startDrag = event => {
        if (event.button !== undefined && event.button !== 0) return
        if (event.target.closest('button')) return
        const rect = call.getBoundingClientRect()
        drag = { dx: event.clientX - rect.left, dy: event.clientY - rect.top, pointerId: event.pointerId }
        if (pinned) {
          pinned = false
          manualPosition = { x: rect.left, y: rect.top }
        }
        call.style.transition = 'none'
        document.body.style.userSelect = 'none'
        try { call.setPointerCapture(event.pointerId) } catch { /* capture is best effort */ }
        event.preventDefault()
      }
      /** Move the window while dragging. */
      const moveDrag = event => {
        if (drag === null || event.pointerId !== drag.pointerId) return
        manualPosition = { x: event.clientX - drag.dx, y: event.clientY - drag.dy }
        applyPosition()
      }
      /** Finish dragging and remember the final position. */
      const endDrag = event => {
        if (drag === null || (event.pointerId !== undefined && event.pointerId !== drag.pointerId)) return
        drag = null
        call.style.transition = ''
        document.body.style.userSelect = ''
        persistGeometry()
      }
      bar.addEventListener('pointerdown', startDrag)
      call.addEventListener('pointermove', moveDrag)
      call.addEventListener('pointerup', endDrag)
      call.addEventListener('pointercancel', endDrag)

      const onShowWindow = () => {
        minimized = false
        writeWindowState({ minimized: false })
        update()
      }
      const onResize = () => { applyPosition() }
      const onSkinChanged = () => { applySkin() }
      const offShowWindow = bus.on(BUS.showWindow, onShowWindow)
      const offSkinChanged = bus.on(BUS.skinChanged, onSkinChanged)
      window.addEventListener('resize', onResize)

      // Follow the host theme live: a skin set to `auto` should track DSH itself.
      const themeObserver = typeof MutationObserver === 'function'
        ? new MutationObserver(() => { applySkin() })
        : null
      themeObserver?.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
      const themeQuery = window.matchMedia?.('(prefers-color-scheme: dark)')
      const onThemeQuery = () => { applySkin() }
      themeQuery?.addEventListener?.('change', onThemeQuery)

      // The old skin button is gone from the bar; the setting page owns the
      // choice now, so a change there only has to repaint the surfaces.

      // Existing global shortcut: starting and ending a call stays available.
      const onKey = event => {
        if (!matchesHotkey(event, loadSettings().hotkey)) return
        if (channel.getSnapshot().phase === 'idle') {
          // The global hotline must not steal a microphone a conversation call
          // is already using; `dial` reports the refusal on the channel state.
          if (typeof gate.dial === 'function') void gate.dial(channel, {})
          else void channel.start()
        } else {
          void channel.stop()
        }
      }
      window.addEventListener('keydown', onKey)

      const unsubscribe = channel.subscribe(update)
      update()

      return () => {
        unsubscribe()
        window.removeEventListener('keydown', onKey)
        window.removeEventListener('keydown', onMenuKey)
        document.removeEventListener('pointerdown', onDocPointerDown)
        window.removeEventListener('resize', onResize)
        offShowWindow()
        offSkinChanged()
        offEntryFailed()
        themeObserver?.disconnect()
        themeQuery?.removeEventListener?.('change', onThemeQuery)
        seatObserver?.disconnect()
        seatObserver = null
        layer.remove()
        void channel.stop()
      }
    }
