import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
/** Editable personal instructions and a read-only preview of the saved rule layers. */
import { useEffect } from 'react';
import { Button, IconLoadingOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives';
import { PERSONAL_NS } from "./personal-locales.js";
import css from './PersonalAgentSettings.module.css';
/**
 * Render the two prompt layers without applying unsaved drafts to the Agent.
 * @param props - bound editor state, commands and locale.
 * @returns one personal Agent settings page.
 */
export function PersonalAgentSettings({ open, close, edit, defaults, cancel, apply, usePersonalSettings, t }) {
    const state = usePersonalSettings(value => value);
    useEffect(() => { open(); return close; }, [open, close]);
    const disabled = state.busy || !state.writable;
    return _jsxs("section", { className: css.section, "data-personal-agent-settings": true, children: [_jsxs("header", { className: css.header, children: [_jsx("h2", { className: css.title, children: t('title') }), _jsx("p", { className: css.hint, children: t('description') })] }), !state.draft ? state.failure ? _jsx("div", { className: css.error, role: "alert", children: t(state.failure) })
                : _jsx("div", { className: css.loading, role: "status", "aria-label": t('loading'), children: _jsx(IconLoadingOutlineRegular, { className: css.spinner, size: 20 }) }) : _jsxs(_Fragment, { children: [_jsx("p", { className: css.hint, children: t('usage') }), _jsxs("label", { className: css.field, children: [_jsx("span", { className: css.label, children: t('callPrompt') }), _jsx("span", { className: css.hint, children: t('callHint') }), _jsx("textarea", { "aria-label": t('callPrompt'), rows: 7, disabled: disabled, value: state.draft.callPrompt, onChange: (event) => { edit('callPrompt', event.target.value); } })] }), _jsxs("div", { className: css.actions, children: [_jsx("p", { className: css.hint, children: t(state.writable ? 'timing' : 'readonly') }), _jsxs("div", { className: css.buttons, children: [_jsx(Button, { disabled: disabled || state.defaultCallPrompt === undefined, onClick: defaults, children: t('defaults') }), _jsx(Button, { disabled: state.busy || (!state.dirty && !state.failure), onClick: cancel, children: t('cancel') }), _jsx(Button, { variant: "primary", disabled: disabled || !state.dirty, onClick: () => { void apply(); }, children: t(state.busy ? 'saving' : 'save') })] })] }), _jsx("div", { className: css.feedback, "aria-live": "polite", children: state.failure && _jsx("p", { role: "alert", className: css.error, children: t(state.failure) }) }), _jsxs("details", { className: css.preview, children: [_jsx("summary", { children: t('preview') }), _jsxs("div", { className: css.previewContent, children: [_jsx("p", { className: css.hint, children: t('previewHint') }), _jsx("pre", { className: css.rules, "aria-label": t('savedRules'), children: state.saved?.callPrompt })] })] })] })] });
}
