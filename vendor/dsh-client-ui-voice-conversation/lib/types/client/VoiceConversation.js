import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
/** Compact call activity within the existing composer toolbar. */
import { useEffect, useRef } from 'react';
import { Button, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives';
import { NS } from "./locales.js";
import { subscribeVoiceLevel } from "./levels.js";
import css from './VoiceConversation.module.css';
/** Phone handset for starting and ending a voice call. */
function PhoneIcon({ hangup = false }) {
    return _jsx("svg", { width: "18", height: "18", viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: "1.5", strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true", focusable: "false", style: hangup ? { transform: 'rotate(135deg)' } : undefined, children: _jsx("path", { d: "M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6 19.8 19.8 0 0 1-3.1-8.6A2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.5c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.8 2.1Z" }) });
}
/** Render a call action, its in-place state, and recoverable failures. */
export function VoiceConversation({ sessionId, locked, onActiveChange, start, hangup, useVoiceCalls, t }) {
    const panel = useRef(null);
    const state = useVoiceCalls(calls => calls.get(sessionId));
    const active = state !== undefined && state.phase !== 'idle' && state.phase !== 'error';
    useEffect(() => {
        if (!active)
            return;
        return subscribeVoiceLevel(sessionId, level => { panel.current?.style.setProperty('--voice-level', String(level)); });
    }, [active, sessionId]);
    useEffect(() => { onActiveChange(active); return () => { onActiveChange(false); }; }, [active, onActiveChange]);
    useEffect(() => () => { hangup(sessionId); }, [sessionId, hangup]);
    if (state === undefined || state.phase === 'idle' || state.phase === 'error')
        return _jsxs("div", { className: css.row, "data-voice-conversation": state?.phase ?? 'idle', children: [_jsx(Tooltip, { label: t(state?.phase === 'error' ? 'retry' : 'start'), portal: true, side: "top", children: _jsx(Button, { type: "button", size: "sm", disabled: locked, "aria-label": t(state?.phase === 'error' ? 'retry' : 'start'), onClick: () => { start(sessionId); }, children: _jsx(PhoneIcon, {}) }) }), state?.phase === 'error' && _jsx("span", { className: css.error, role: "alert", children: t(state.failure) })] });
    return _jsxs("div", { ref: panel, className: css.call, "data-voice-active": true, "data-voice-conversation": state.phase, children: [_jsxs("div", { className: css.bars, "aria-hidden": "true", "data-voice-bars": true, children: [_jsx("span", {}), _jsx("span", {}), _jsx("span", {}), _jsx("span", {}), _jsx("span", {})] }), _jsx("span", { className: css.status, role: "status", children: t(state.phase) }), state.warning && _jsx("span", { className: css.error, role: "alert", children: t(state.warning) }), _jsx(Tooltip, { label: t('hangup'), portal: true, side: "top", children: _jsxs(Button, { type: "button", size: "sm", disabled: state.phase === 'stopping', "aria-label": t('hangup'), onClick: () => { hangup(sessionId); }, children: [_jsx(PhoneIcon, { hangup: true }), _jsx("span", { children: t('hangup') })] }) })] });
}
