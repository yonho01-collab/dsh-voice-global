/**
 * All stylesheet text of the plugin, and the one installer.
 *
 * CSS used to live in the middle of src/index.js; keeping it here is what lets
 * the R1/R2/R3 UI work touch a card or the dock without scrolling past it.
 */
import { SLOTS } from '../shared/constants.js'
import { PANEL } from './design/panel.js'
import { TOKENS } from './design/tokens.js'

/** Stylesheet id shared by the sidebar entry and the call window. */
export const STYLE_ID = 'dsh-voice-global/ui'

/** Settings section styling: quiet DSH cards, one topic per card. */
export const SETTINGS_CSS = `
/* D 稿设置页：分组卡片 + 行内控件，全部沿用 DSH 的卡片语言 */
[data-slot="main"] .vg-set, .vg-set {
  --vgs-line: var(--dsw-alias-border-subtle, rgba(0, 0, 0, .10));
  --vgs-soft: var(--dsw-alias-bg-subtle, rgba(127, 127, 127, .06));
  --vgs-ink: inherit;
  --vgs-muted: var(--dsw-alias-text-tertiary, #5f636b);
  --vgs-head-bg: var(--dsw-alias-bg-subtle, rgba(127, 127, 127, .06));
  --vgs-btn: var(--dsw-alias-text-primary, #111214);
  --vgs-btn-fg: var(--dsw-alias-bg-elevated, #fff);
  display: flex; flex-direction: column; gap: 14px; max-width: 640px; padding: 2px 0 24px;
  font: inherit; color: var(--vgs-ink); text-align: left;
}
.vg-set-head { display: flex; align-items: center; gap: 8px; }
.vg-set-title { margin: 0; font-size: 16px; font-weight: 500; }
.vg-set-badge {
  height: 22px; padding: 0 8px; display: inline-flex; align-items: center; gap: 5px;
  border-radius: 6px; background: var(--vgs-soft); font-size: 12px; color: var(--vgs-ink);
}
.vg-set-badge i { width: 6px; height: 6px; border-radius: 50%; background: #2f9e6f; }
.vg-set-badge[data-state="bad"] i { background: #c2363d; }
.vg-set-card {
  border: 1px solid var(--vgs-line); border-radius: var(--dsw-radius-md, 12px);
  background: var(--dsw-alias-bg-elevated, #fff); overflow: hidden;
}
.vg-set-card-head {
  height: 40px; padding: 0 14px; display: flex; align-items: center; gap: 8px;
  border-bottom: 1px solid var(--vgs-line); font-size: 13px; font-weight: 500;
}
.vg-set-card-head .sub { margin-left: auto; font-size: 12px; font-weight: 400; color: var(--vgs-muted, #5f636b); }
.vg-set-row {
  min-height: 46px; padding: 8px 14px; display: flex; align-items: center; gap: 12px;
}
.vg-set-row + .vg-set-row { border-top: 1px solid var(--vgs-line); }
.vg-set-key { width: 132px; flex: none; font-size: 13px; }
.vg-set-key small { display: block; margin-top: 2px; font-size: 12px; color: var(--vgs-muted, #5f636b); }
.vg-set-ctl { flex: 1; min-width: 0; display: flex; align-items: center; gap: 8px; }
.vg-set-val { margin-left: auto; font-size: 12px; color: var(--vgs-muted, #5f636b); font-variant-numeric: tabular-nums; white-space: nowrap; }
.vg-set-seg { height: 28px; padding: 2px; display: inline-flex; gap: 2px; border-radius: 8px; background: var(--vgs-soft); }
.vg-set-seg button {
  height: 24px; padding: 0 10px; border: 0; border-radius: 6px; background: transparent;
  font: inherit; font-size: 12px; color: var(--vgs-muted); cursor: pointer; white-space: nowrap;
}
.vg-set-seg button[aria-pressed="true"] { background: var(--dsw-alias-bg-elevated, #fff); color: var(--vgs-ink); font-weight: 500; box-shadow: 0 1px 2px rgba(0, 0, 0, .1); }
.vg-set-input, .vg-set-select {
  height: 30px; padding: 0 10px; box-sizing: border-box; border-radius: 8px; font: inherit; font-size: 13px;
  border: 1px solid var(--vgs-line); background: var(--dsw-alias-bg-elevated, #fff); color: var(--vgs-ink);
}
.vg-set-input { flex: 1; min-width: 0; }
.vg-set-input.num { flex: 0 0 96px; font-variant-numeric: tabular-nums; }
.vg-set-select { flex: 1; min-width: 0; }
.vg-set-range { flex: 1; min-width: 0; accent-color: var(--vgs-btn); height: 18px; }
.vg-set-check { width: 16px; height: 16px; accent-color: var(--vgs-btn); cursor: pointer; }
.vg-set-switch {
  position: relative; width: 30px; height: 18px; flex: none; border-radius: 999px; border: 0;
  background: var(--vgs-line); cursor: pointer; padding: 0;
}
.vg-set-switch::after {
  content: ""; position: absolute; top: 2px; left: 2px; width: 14px; height: 14px;
  border-radius: 50%; background: #fff; box-shadow: 0 1px 2px rgba(0, 0, 0, .24); transition: left .15s ease;
}
.vg-set-switch[aria-checked="true"] { background: var(--vgs-btn); }
.vg-set-switch[aria-checked="true"]::after { left: 14px; background: var(--vgs-btn-fg); }
.vg-set-creds { display: grid; gap: 8px; padding: 10px 14px; border-top: 1px solid var(--vgs-line); background: var(--vgs-soft); }
.vg-set-creds .vg-set-input { flex: none; width: 100%; }
.vg-set-creds .vg-set-key { width: auto; display: block; margin: 2px 0 0; }
.vg-set-note { margin: 0; padding: 0 14px 12px; font-size: 12px; line-height: 1.5; color: var(--vgs-muted); }
.vg-set-actions { display: flex; align-items: center; gap: 8px; }
.vg-set-btn {
  height: 30px; padding: 0 14px; border-radius: 8px; font: inherit; font-size: 13px; cursor: pointer;
  border: 1px solid var(--vgs-line); background: var(--dsw-alias-bg-elevated, #fff); color: var(--vgs-ink);
}
.vg-set-btn.primary { border-color: transparent; background: var(--vgs-btn); color: var(--vgs-btn-fg); font-weight: 500; }
.vg-set-btn:disabled { opacity: .55; cursor: default; }
.vg-set-error { padding: 8px 14px; font-size: 12px; color: #c2363d; }
.vg-set-details { border-top: 1px solid var(--vgs-line); }
.vg-set-details summary {
  height: 40px; padding: 0 14px; display: flex; align-items: center; cursor: pointer;
  font-size: 13px; font-weight: 500; list-style: none;
}
.vg-set-details summary::-webkit-details-marker { display: none; }
.vg-set-details summary::after { content: "⌄"; margin-left: auto; opacity: .5; }
.vg-set-details[open] summary::after { content: "⌃"; }

/* D-10 定稿：只把断句静音、第一句开口字符两行还原为子标签 + 单位 + 范围。 */
.vg-set-row.pacing-row { padding: 8px 16px; gap: 12px; }
.vg-set-row.pacing-row .vg-set-key { width: 104px; flex: none; color: #17181a; }
.vg-set-row.pacing-row .vg-set-key small { margin-top: 2px; font-size: 12px; line-height: 1.45; color: #6b7178; }
.vg-set-row.pacing-row .vg-set-ctl { flex: 1; min-width: 0; display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.vg-set-row.pacing-row .vg-set-input.num {
  flex: 0 0 92px; width: 92px; padding: 0 10px;
  border-color: color-mix(in srgb, var(--vgs-btn, #111214) 16%, transparent);
  color: #17181a; text-align: right; font-variant-numeric: tabular-nums;
}
.vg-set-row.pacing-row .vg-set-unit { flex: none; font-size: 12px; color: #6b7178; font-variant-numeric: tabular-nums; }
.vg-set-row.pacing-row .vg-set-val { margin-left: auto; flex: 0 0 auto; text-align: right; font-size: 12px; color: #5b6068; }
`

/** v0.10.3 voice preview card: only the vt-* additions for this one card. */
export const VOICE_PREVIEW_CSS = `
.vt-shell { container-type: inline-size; }
.vt-card .icon { width: 16px; height: 16px; flex: none; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
.vt-card .sp-card-note { white-space: nowrap; }
.vt-body { gap: 10px; }
.vt-head { align-items: flex-start; gap: 12px; }
.vt-head .sp-check-copy p { margin-top: 0; }
.vt-btn { flex: none; min-width: 88px; height: 30px; padding: 0 14px; font-size: var(--fs-body); }
.vt-status {
  display: flex; align-items: flex-start; gap: 8px; padding: 9px 10px;
  border: 1px solid var(--line); border-radius: var(--radius-ctl); background: var(--surface);
  font-size: var(--fs-body); line-height: 1.5; color: var(--ink-2);
}
.vt-ic { flex: none; width: 18px; height: 18px; display: grid; place-items: center; margin-top: 1px; color: var(--ink-3); }
.vt-ic .icon { width: 16px; height: 16px; }
.vt-main { min-width: 0; }
.vt-text { display: block; }
.vt-sub { margin: 2px 0 0; font-size: var(--fs-meta); line-height: 1.55; color: var(--ink-2); }
.vt-sub-more { display: none; }
.vt-status[data-kind="idle"] .vt-text { color: var(--ink-2); }
.vt-status[data-kind="preparing"] .vt-text,
.vt-status[data-kind="playing"] .vt-text,
.vt-status[data-kind="done"] .vt-text,
.vt-status[data-kind="fail"] .vt-text,
.vt-status[data-kind="unconfigured"] .vt-text,
.vt-status[data-kind="call"] .vt-text { color: var(--ink); }
.vt-status[data-kind="done"] { border-color: color-mix(in srgb, var(--ok) 30%, var(--line)); background: color-mix(in srgb, var(--ok) 6%, var(--surface)); }
.vt-status[data-kind="done"] .vt-ic { color: var(--ok); }
.vt-status[data-kind="fail"] { border-color: color-mix(in srgb, var(--bad) 34%, var(--line)); background: var(--bad-soft); }
.vt-status[data-kind="fail"] .vt-ic { color: var(--bad); }
.vt-status[data-kind="preparing"] .vt-ic,
.vt-status[data-kind="playing"] .vt-ic { color: var(--accent); }
.vt-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--ink-3); display: block; }
.vt-spin { width: 14px; height: 14px; border-radius: 50%; border: 2px solid var(--line-strong); border-top-color: var(--accent); animation: vt-rot .9s linear infinite; }
@keyframes vt-rot { to { transform: rotate(360deg); } }
.vt-bars { display: inline-flex; align-items: center; gap: 2px; height: 14px; }
.vt-bars i { width: 2px; height: 6px; border-radius: 1px; background: var(--accent); animation: vt-bar .9s ease-in-out infinite; }
.vt-bars i:nth-child(2) { animation-delay: .15s; }
.vt-bars i:nth-child(3) { animation-delay: .3s; }
@keyframes vt-bar { 0%, 100% { transform: scaleY(.55); } 50% { transform: scaleY(1.6); } }
@media (prefers-reduced-motion: reduce) { .vt-spin, .vt-bars i { animation: none; } }
.vt-notice {
  display: flex; align-items: flex-start; gap: 8px; padding: 8px 10px;
  border: 1px solid color-mix(in srgb, var(--warn) 32%, var(--line)); border-radius: var(--radius-ctl);
  background: color-mix(in srgb, var(--warn) 8%, var(--surface));
  font-size: var(--fs-meta); line-height: 1.55; color: var(--ink);
}
.vt-notice .icon { width: 15px; height: 15px; margin-top: 2px; color: var(--warn); }
.vt-notice p { margin: 0; }
@container (max-width: 400px) {
  .vt-card .sp-card-head { height: auto; min-height: 44px; padding: 8px var(--pad-card); flex-wrap: wrap; row-gap: 2px; }
  .vt-card .sp-card-note { white-space: normal; text-align: right; }
  .vt-card .sp-check { padding: 14px; }
  .vt-card .vt-head { flex-wrap: wrap; gap: 10px; }
  .vt-card .vt-btn { width: 100%; height: 34px; }
  .vt-card .vt-status { padding: 8px 10px; }
  .vt-card .vt-sub-more { display: inline; }
}
`

/** Sidebar entry styling: a quiet secondary row under New session. */
export const SIDEBAR_CSS = `
  .vg-side-shell { display: grid; gap: 4px; width: 100%; min-width: 0; }
  .vg-side-row { display: flex; width: 100%; min-width: 0; }
  .vg-side-entry {
    display: flex; align-items: center; gap: 8px; width: 100%; min-width: 0; height: 32px;
    padding: 0 9px; border: 0; border-radius: var(--dsw-radius-sm, 8px); background: transparent;
    color: var(--dsw-alias-label-secondary, #6a6a72); font: inherit; font-size: 13px; line-height: 1;
    cursor: pointer; text-align: left; transition: background .12s ease, color .12s ease;
  }
  .vg-side-entry:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,.12)); color: var(--dsw-alias-label-primary, #1d1d20); }
  .vg-side-entry:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary, #2f6fed); outline-offset: 1px; }
  .vg-side-entry svg { flex: none; width: 16px; height: 16px; }
  .vg-side-entry .vg-side-label { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .vg-side-entry .vg-side-time { flex: none; font-size: 11px; font-variant-numeric: tabular-nums; letter-spacing: .02em; color: var(--dsw-alias-label-tertiary, #9a9aa2); }
  .vg-side-entry.rail { width: 36px; height: 36px; padding: 0; justify-content: center; }
  .vg-side-entry.live { color: var(--dsw-alias-brand-primary, #2f6fed); }
  .vg-side-entry.live .vg-side-time { color: var(--dsw-alias-brand-primary, #2f6fed); }
  .vg-side-dot { width: 6px; height: 6px; border-radius: 3px; background: currentColor; box-shadow: 0 0 0 4px rgba(47,111,237,.12); flex: none; }
`

/**
 * Call surface styling: a quiet, light DSH-native card that follows the
 * host theme. Two sizes share one bar: `compact` is the bar alone,
 * `full` adds the transcript and the larger control row.
 */
export const CALL_CSS = `
/* DSH 原生通话条：浅色卡片语言，两档尺寸（compact 一条 / full 带对话），跟随宿主深浅色 */
.vg-call-layer {
  position: fixed; inset: 0; pointer-events: none; z-index: 2147483647;
  font-family: inherit; line-height: 1.5; text-align: left;
}
.vg-call, .vg-pill, .vg-fallback {
  box-sizing: border-box; margin: 0; padding: 0; font-family: inherit; line-height: 1.5; text-align: left;
}
.vg-call {
  --vg-bg: rgba(255, 255, 255, .97);
  --vg-solid: #ffffff;
  --vg-text: #1d1d20;
  --vg-muted: #5f636b;
  --vg-faint: #8a8f98;
  --vg-line: rgba(0, 0, 0, .10);
  --vg-hover: rgba(0, 0, 0, .05);
  --vg-blue: var(--dsw-alias-brand-primary, #2f6fed);
  --vg-green: #1f7a58;
  --vg-amber: #a15c00;
  --vg-red: #c2363d;
  --vg-btn: #111214;
  --vg-btn-fg: #ffffff;
  --vg-r-card: 12px;
  --vg-r-ctl: 8px;
  --vg-r-icon: 6px;
  --vg-shadow: 0 1px 2px rgba(15, 17, 21, .06), 0 14px 32px -10px rgba(15, 17, 21, .20);
  --vg-shadow-menu: 0 1px 2px rgba(15, 17, 21, .06), 0 12px 28px -8px rgba(15, 17, 21, .22);
  --vg-bar-h: 44px;
  --vg-ctl-h: 32px;
  --vg-icon-btn: 28px;
  --vg-hang: 30px;
  --vg-fs-status: 13px;
  --vg-fs-text: 13px;
  --vg-fs-meta: 12px;
  --vg-lh: 1.55;
  --vg-font: "PingFang SC", "HarmonyOS Sans SC", "MiSans", "Microsoft YaHei", system-ui, sans-serif;
  position: absolute; box-sizing: border-box; width: 300px; pointer-events: auto;
  border: 1px solid var(--vg-line); border-radius: var(--vg-r-card); overflow: hidden;
  display: flex; flex-direction: column;
  color: var(--vg-text); background: var(--vg-bg);
  box-shadow: var(--vg-shadow);
  font-family: var(--vg-font); font-size: var(--vg-fs-status); line-height: var(--vg-lh);
  animation: vgIn .18s ease-out;
}
.vg-call[data-skin="night"] {
  --vg-blue: var(--dsw-alias-brand-primary-dark, #86a8ff);
  --vg-bg: rgba(33, 33, 36, .97);
  --vg-solid: #232326;
  --vg-text: #f5f5f6;
  --vg-muted: #a8adb5;
  --vg-faint: #8e939c;
  --vg-line: rgba(255, 255, 255, .13);
  --vg-hover: rgba(255, 255, 255, .07);
  --vg-blue: var(--dsw-alias-brand-primary, #86a8ff);
  --vg-green: #6fd2a6;
  --vg-amber: #e0a94a;
  --vg-red: #ff8f93;
  --vg-btn: #f5f5f6;
  --vg-btn-fg: #1d1d20;
  box-shadow: 0 1px 2px rgba(0, 0, 0, .4), 0 16px 32px -8px rgba(0, 0, 0, .55);
}
@keyframes vgIn { from { opacity: 0; transform: translateY(6px) scale(.99); } to { opacity: 1; transform: none; } }
@media (prefers-reduced-motion: reduce) { .vg-call { animation: none; } }
.vg-call[hidden], .vg-pill[hidden] { display: none; }

/* 顶部一条：状态点、状态、计时、展开 / 更多 / 挂断，整条可拖动 */
.vg-bar { flex: none; display: flex; align-items: center; gap: 6px; height: var(--vg-bar-h); padding: 0 6px 0 12px; box-sizing: border-box; cursor: grab; touch-action: none; user-select: none; }
.vg-bar:active { cursor: grabbing; }
.vg-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--vg-blue); flex: none; }
.vg-call[data-mode="recording"] .vg-dot { background: var(--vg-green); }
.vg-call[data-mode="speaking"] .vg-dot { background: var(--vg-green); }
.vg-call[data-mode="thinking"] .vg-dot { background: var(--vg-amber); }
.vg-call[data-mode="error"] .vg-dot { background: var(--vg-red); }
.vg-status { flex: 1 1 auto; min-width: 0; font-size: var(--vg-fs-status); font-weight: 500; color: var(--vg-text); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-variant-numeric: tabular-nums; }
.vg-call[data-mode="error"] .vg-status { color: var(--vg-red); }
/* panel typography: design panel is 13px/1.55; the wrapper inherited 16 */
.vg-set.sp, .vg-set.sp .sp-card, .vg-set.sp .sp-row { font-size: 13px; line-height: 1.55; }
.vg-set .sp-row .sp-val { text-align: left; }
/* the design panel owns its own spacing; the old card wrapper must not add any.
   Keep .sp's own 1px border / surface / shadow: removing them widened the
   inner body by 2px and changed the prompt copy's line breaks. */
.vg-set.sp { gap: 0; padding: 0; max-width: none; }
/* design parity: segment height, 40px result bars, three aligned fact columns */
.vg-set .sp-seg button { height: 26px; min-height: 26px; padding: 0 12px; }
.vg-set .sp-result { min-height: 40px; }
.vg-set .sp-row { align-items: center; }
.vg-set .sp-row .sp-key { flex: 0 0 104px; }
.vg-set .sp-row .sp-ctl { flex: 0 0 auto; }
.vg-set .sp-row .sp-val { flex: 1 1 auto; text-align: right; }
/* control hit-area floor (design values, enforced after panel.css) */
.vg-set .sp-input { height: 30px; min-height: 30px; }
.vg-set .sp-seg button { min-height: 26px; }
.vg-set .sp-btn, .vg-set .sp-tab { min-height: 24px; }
/* R3: an error still wraps in full and is never cut by the single-line bar. */
.vg-call[data-mode="error"] .vg-bar { flex-wrap: wrap; height: auto; min-height: var(--vg-bar-h); padding-bottom: 4px; row-gap: 2px; }
.vg-call[data-mode="error"] .vg-status {
  flex: 1 1 100%; order: 9; min-width: 120px;
  max-width: none; white-space: normal; text-overflow: clip;
  display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; overflow: hidden;
}
.vg-error-card { margin: 0 10px 10px; padding: 9px 10px; border-radius: 9px;
  border: 1px solid color-mix(in srgb, var(--vg-red) 30%, var(--vg-line));
  background: color-mix(in srgb, var(--vg-red) 7%, transparent); }
.vg-error-card[hidden] { display: none; }
.vg-error-head { font-size: 12px; font-weight: 600; color: var(--vg-red); }
.vg-error-text { margin-top: 4px; font-size: 12px; line-height: 1.55; color: var(--vg-text);
  white-space: pre-wrap; overflow-wrap: anywhere;
  display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; overflow: hidden; }
.vg-error-card[data-expanded="true"] .vg-error-text { display: block; -webkit-line-clamp: unset; overflow: visible; }
.vg-error-more { margin-top: 2px; padding: 0; border: 0; background: transparent; color: var(--vg-blue); font: inherit; font-size: 11px; cursor: pointer; }
.vg-error-actions { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
.vg-error-btn { height: 26px; padding: 0 10px; border-radius: 7px; font: inherit; font-size: 12px; cursor: pointer;
  border: 1px solid var(--vg-line); background: var(--vg-solid); color: var(--vg-text); }
.vg-error-btn.primary { border-color: transparent; background: var(--vg-btn); color: var(--vg-btn-fg); font-weight: 500; }
.vg-error-btn:disabled { opacity: .55; cursor: default; }
.vg-error-hint { margin-top: 6px; font-size: 11px; line-height: 1.5; color: var(--vg-muted); }
.vg-error-hint[hidden] { display: none; }
.vg-time { flex: none; font-size: var(--vg-fs-meta); color: var(--vg-muted); font-variant-numeric: tabular-nums; letter-spacing: .01em; }
.vg-ibtn {
  width: var(--vg-icon-btn); height: var(--vg-icon-btn); flex: none; padding: 0; border: 0; border-radius: var(--vg-r-icon);
  display: grid; place-items: center; background: transparent; color: var(--vg-muted);
  cursor: pointer; transition: background .12s ease, color .12s ease;
}
.vg-ibtn:hover { background: var(--vg-hover); color: var(--vg-text); }
.vg-ibtn:focus-visible { outline: 2px solid var(--vg-blue); outline-offset: 1px; }
.vg-ibtn svg { width: 15px; height: 15px; display: block; }
.vg-ibtn.hang { width: var(--vg-hang); height: var(--vg-hang); color: var(--vg-red); }
.vg-ibtn.hang svg { width: 16px; height: 16px; }
.vg-ibtn.hang:hover { background: color-mix(in srgb, var(--vg-red) 10%, transparent); }

/* ⋯ 菜单：置顶与收起成胶囊保留原有行为，但不再占用状态条按钮位 */
.vg-menu {
  position: absolute; right: 8px; top: 46px; z-index: 2;
  width: 168px; padding: 4px; border: 1px solid var(--vg-line); border-radius: 10px;
  background: var(--vg-solid); box-shadow: var(--vg-shadow-menu);
  display: grid; gap: 2px;
}
.vg-menu[hidden] { display: none; }
.vg-menu button {
  height: 30px; padding: 0 8px; display: flex; align-items: center; gap: 8px;
  border: 0; border-radius: 6px; background: transparent;
  font: inherit; font-size: 13px; color: var(--vg-text); text-align: left; cursor: pointer;
}
.vg-menu button:hover { background: var(--vg-hover); }
.vg-menu button[hidden] { display: none; }
.vg-menu button svg { width: 15px; height: 15px; color: var(--vg-muted); flex: none; }

/* 对话：只在 full 档出现，默认展示最近两句 */
.vg-scene { flex: 0 1 auto; min-height: 0; max-height: 200px; overflow: auto; padding: 10px 12px 12px; display: grid; align-content: start; gap: 6px; border-top: 1px solid var(--vg-line); scrollbar-width: thin; }
.vg-row { display: none; grid-template-columns: 22px 1fr; gap: 8px; }
.vg-row.has-text { display: grid; }
.vg-who { font-size: var(--vg-fs-meta); line-height: 1.55; color: var(--vg-muted); font-weight: 500; }
.vg-row.ai .vg-who { color: var(--vg-text); font-weight: 600; }
.vg-text { font-size: var(--vg-fs-text); line-height: 1.55; color: var(--vg-text); word-break: break-word; white-space: pre-wrap; min-width: 0; }
/* Filler label next to the AI row (D-4): the placeholder must read as "not the answer". */
.vg-row.ai .vg-line { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 0; min-width: 0; }
.vg-tag {
  display: inline-flex; align-items: center; height: 20px; padding: 0 7px;
  border-radius: 999px; background: #fbf0df; color: #7a4a00;
  font-size: 12px; line-height: 1; white-space: nowrap; margin-left: 4px;
}
.vg-tag[hidden] { display: none; }
.vg-call[data-size="compact"] .vg-scene { display: none; }
.vg-call[data-size="compact"] .vg-controls { display: none; }

/* 底部一格：麦克风 / 音量 / 挂断 */
.vg-controls { flex: none; display: flex; align-items: center; gap: 6px; padding: 0 8px 10px; }
.vg-controls.sep { border-top: 1px solid var(--vg-line); padding-top: 10px; }
.vg-action {
  height: var(--vg-ctl-h); flex: 1 1 0; min-width: 0; padding: 0 8px; box-sizing: border-box;
  display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  border: 1px solid var(--vg-line); border-radius: var(--vg-r-ctl); background: var(--vg-solid);
  font: inherit; font-size: var(--vg-fs-meta); color: var(--vg-text); cursor: pointer; white-space: nowrap;
  transition: background .12s ease, border-color .12s ease;
}
.vg-action:hover { background: var(--vg-hover); }
.vg-action:focus-visible { outline: 2px solid var(--vg-blue); outline-offset: 1px; }
.vg-action svg { width: 14px; height: 14px; flex: none; }
.vg-action.on { color: var(--vg-amber); border-color: color-mix(in srgb, var(--vg-amber) 40%, var(--vg-line)); }
.vg-action.auto { color: var(--vg-amber); border-color: color-mix(in srgb, var(--vg-amber) 40%, var(--vg-line)); background: color-mix(in srgb, var(--vg-amber) 9%, transparent); }
.vg-action.hang { color: var(--vg-red); border-color: color-mix(in srgb, var(--vg-red) 35%, var(--vg-line)); }
.vg-action.hang:hover { background: color-mix(in srgb, var(--vg-red) 8%, transparent); }

/* 收起后的胶囊：和通话条同一套语言，只是更小 */
.vg-pill {
  --vg-text: #1d1d20;
  --vg-muted: #5f636b;
  --vg-line: rgba(0, 0, 0, .10);
  --vg-bg: rgba(255, 255, 255, .97);
  --vg-blue: var(--dsw-alias-brand-primary, #2f6fed);
  --vg-red: #c2363d;
  position: absolute; box-sizing: border-box; height: 38px; padding: 0 5px 0 11px;
  border-radius: 999px; pointer-events: auto; display: flex; align-items: center; gap: 6px;
  color: var(--vg-text); background: var(--vg-bg); border: 1px solid var(--vg-line);
  box-shadow: 0 1px 2px rgba(15, 17, 21, .06), 0 12px 26px -10px rgba(15, 17, 21, .22);
  -webkit-backdrop-filter: blur(20px) saturate(180%); backdrop-filter: blur(20px) saturate(180%);
  font-family: inherit; font-size: 12px; cursor: pointer; animation: vgIn .18s ease-out;
}
.vg-pill[data-skin="night"] {
  --vg-text: #f5f5f6;
  --vg-muted: #a8adb5;
  --vg-line: rgba(255, 255, 255, .13);
  --vg-bg: rgba(33, 33, 36, .97);
  --vg-red: #ff8f93;
  background: var(--vg-bg); color: var(--vg-text); border-color: var(--vg-line);
  box-shadow: 0 1px 2px rgba(0, 0, 0, .4), 0 14px 28px -8px rgba(0, 0, 0, .5);
}
.vg-pill:focus-visible { outline: 2px solid var(--vg-blue, #2f6fed); outline-offset: 2px; }
.vg-pill .vg-dot { background: var(--vg-blue); }
.vg-pill.is-error .vg-dot { background: var(--vg-red); }
.vg-pill-time { font-size: 12px; color: inherit; opacity: .82; font-variant-numeric: tabular-nums; }
.vg-pill-name { font-size: 12px; color: inherit; opacity: .55; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 76px; }
.vg-pill-hang {
  width: 28px; height: 28px; margin-left: 2px; flex: none; border: 0; border-radius: 50%;
  display: grid; place-items: center; cursor: pointer;
  background: color-mix(in srgb, var(--vg-red) 12%, transparent); color: var(--vg-red);
}
.vg-pill-hang:hover { background: color-mix(in srgb, var(--vg-red) 20%, transparent); }
.vg-pill-hang svg { width: 15px; height: 15px; display: block; }

/* 侧栏入口占不到时兜底 */
.vg-fallback { position: absolute; right: 24px; bottom: 24px; pointer-events: auto; display: flex; align-items: center; gap: 8px;
  height: 32px; padding: 0 12px; border: 1px solid rgba(0, 0, 0, .12); border-radius: 8px; background: #fff; color: #1d1d20; font: inherit;
  font-size: 13px; cursor: pointer; box-shadow: 0 1px 2px rgba(15, 17, 21, .06), 0 10px 24px -12px rgba(15, 17, 21, .2); }
.vg-fallback:hover { background: rgba(0, 0, 0, .04); }
.vg-fallback[hidden] { display: none; }
.vg-fallback svg { width: 16px; height: 16px; }
`

/**
 * Composer phone button styling.
 *
 * It sits in the composer's trailing control row, where `--dsw-*` aliases
 * are already in scope, so it borrows the same 28px pill vocabulary as the
 * neighbour controls instead of inventing a new one.
 */
export const COMPOSER_CSS = `
/* 空闲：输入框尾部的电话按钮，28px，和模型名一带的控件同档 */
.vg-entry { display: inline-flex; align-items: center; gap: 6px; min-width: 0; flex: none; }
.vg-entry-btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  height: 28px; min-width: 28px; padding: 0 6px; box-sizing: border-box;
  border: 0; border-radius: var(--dsw-radius-sm, 8px); background: transparent;
  color: var(--dsw-alias-label-secondary, #6a6a72);
  font: inherit; font-size: 13px; line-height: 20px; font-variant-numeric: tabular-nums;
  cursor: pointer; transition: background .12s ease, color .12s ease;
}
.vg-entry-btn:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,.12)); color: var(--dsw-alias-label-primary, #1d1d20); }
.vg-entry-btn:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary, #2f6fed); outline-offset: 1px; }
.vg-entry-btn:disabled { opacity: .5; cursor: default; }
.vg-entry-ico { display: grid; place-items: center; flex: none; }
.vg-entry-ico svg { width: 18px; height: 18px; display: block; }
@keyframes vg-entry-pulse { 0%, 100% { opacity: 1; } 50% { opacity: .35; } }
@media (prefers-reduced-motion: reduce) { .vg-entry[data-phase="starting"] .vg-entry-ico { animation: none; } }

/* 通话中：宿主把这一行让给通话面板。宿主的 trailing 是 flex:0 0 auto，
   隐藏工具栏后只剩我们，因此必须由面板自己把这条链撑满整行。 */
/* 通话中：宿主的 row 带 container-type:inline-size，座位又长在 display:contents
   的 anchor 里，父链宽度不可靠。面板因此绝对定位到输入卡片上，横向铺满，
   视觉与全局通话条同构；卡片本身由宿主撑高，不会遮住上面的内容。 */
[data-slot="${SLOTS.composer}"]:has(.vg-panel) {
  position: static !important;
}
/* 面板自己带一套变量：浮条的 --vg-* 定义在 .vg-call 作用域里，面板不在
   那棵树上，取不到就会让边框、底色、分隔线整条失效。 */
.vg-panel {
  --vg-text: var(--dsw-alias-label-primary, #1d1d20);
  --vg-muted: var(--dsw-alias-label-secondary, #5f636b);
  --vg-faint: var(--dsw-alias-label-tertiary, #8a8f98);
  --vg-line: var(--dsw-alias-border-secondary, rgba(0, 0, 0, .10));
  --vg-hover: var(--dsw-alias-interactive-bg-hover, rgba(0, 0, 0, .05));
  --vg-blue: var(--dsw-alias-brand-primary, #2f6fed);
  --vg-green: #1f7a58;
  --vg-amber: #a15c00;
  --vg-red: #c2363d;
  position: absolute;
  left: 8px;
  right: 8px;
  /* 贴着卡片底部向上长：卡片高度由宿主按内容决定，贴底才不会被裁 */
  bottom: 8px;
  z-index: 2;
  box-sizing: border-box;
  /* 与浮条同一套内边距节奏，让三段结构看起来是一家人 */
  padding: 6px 8px 8px;
  border-radius: var(--dsw-radius-md, 12px);
  background: var(--dsw-alias-bg-elevated, #fff);
  border: 1px solid var(--vg-line);
  display: flex;
  flex-direction: column;
  gap: 6px;
}
/* 拖出来之后：收窄成一张浮卡，压在内容之上，输入框重新露出来 */
.vg-panel.floating {
  width: 340px;
  max-width: calc(100vw - 16px);
  z-index: 40;
  box-shadow: 0 12px 32px rgba(0, 0, 0, .18);
  will-change: transform;
}
.vg-panel.floating .vg-panel-scene { max-height: 160px; }
.vg-panel-dock {
  flex: none; width: 22px; height: 22px; padding: 0; border: 0; border-radius: 6px;
  display: grid; place-items: center; background: transparent; color: var(--vg-muted);
  font-size: 12px; cursor: pointer;
}
.vg-panel-dock:hover { background: var(--vg-hover); color: var(--vg-text); }
/* 标题栏是拖动把手 */
.vg-panel-head { cursor: grab; touch-action: none; user-select: none; }
.vg-panel.floating .vg-panel-head { cursor: grab; }
.vg-panel-head:active { cursor: grabbing; }
.vg-panel-head {
  display: flex; align-items: center; gap: 8px; min-width: 0;
  height: 26px; padding: 0 4px;
}
.vg-panel-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--vg-blue); flex: none; }
.vg-panel-dot-listening, .vg-panel-dot-speaking { background: var(--vg-green); }
.vg-panel-dot-thinking { background: var(--vg-amber); }
.vg-panel-dot-error { background: var(--vg-red); }
.vg-panel-title { flex: none; font-size: 13px; font-weight: 500; color: var(--vg-text); white-space: nowrap; }
.vg-panel-status {
  flex: 1 1 auto; min-width: 0; font-size: 13px; color: var(--vg-muted);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-variant-numeric: tabular-nums;
}
.vg-panel-time { flex: none; font-size: 13px; color: var(--vg-muted); font-variant-numeric: tabular-nums; }

/* 中间：你 / AI。说话人靠颜色和字重区分——「你」是次要色，「AI」是正文色
   加一点字重，和浮条 .vg-row.ai .vg-who 同一规则。 */
.vg-panel-scene {
  display: grid; align-content: start; gap: 6px; min-width: 0;
  max-height: 118px; overflow: auto; padding: 8px 4px 2px;
  border-top: 1px solid var(--vg-line);
  scrollbar-width: thin;
}
.vg-panel-row { display: grid; grid-template-columns: 26px 1fr; gap: 8px; min-width: 0; align-items: start; }
.vg-panel-who {
  font-size: 12px; line-height: 1.6; color: var(--vg-muted); font-weight: 500;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.vg-panel-row.ai .vg-panel-who { color: var(--vg-text); font-weight: 600; }
.vg-panel-text {
  font-size: 13px; line-height: 1.6; color: var(--vg-muted);
  word-break: break-word; white-space: pre-wrap; min-width: 0;
}
/* AI 的发言是正文：更深的颜色，读起来是一段回答而不是旁白 */
.vg-panel-row.ai .vg-panel-text { color: var(--vg-text); }

/* 深色主题：浮条靠 [data-theme] 切换，面板跟随同一套信号 */
:is([data-theme="dark"], .dsh-dark, html[class*="dark"]) .vg-panel {
  --vg-text: var(--dsw-alias-label-primary, #f5f5f6);
  --vg-muted: var(--dsw-alias-label-secondary, #a8adb5);
  --vg-faint: var(--dsw-alias-label-tertiary, #8a8f98);
  --vg-line: var(--dsw-alias-border-secondary, rgba(255, 255, 255, .13));
  --vg-hover: var(--dsw-alias-interactive-bg-hover, rgba(255, 255, 255, .07));
  --vg-green: #4ade80;
  --vg-amber: #fbbf24;
  --vg-red: #f87171;
}
.vg-panel-hint { margin: 0; padding: 10px 4px 4px; font-size: 12px; color: var(--vg-muted); border-top: 1px solid var(--vg-line); }

/* 底部一格：静音 / 播放 / 挂断——铺满整行、平分宽度，与浮条 .vg-controls 同构 */
.vg-panel-controls {
  display: flex; align-items: center; gap: 6px;
  padding: 8px 4px 0; border-top: 1px solid var(--vg-line);
}
.vg-panel-btn {
  /* 三个按钮平分一行，但内容居中成一簇，不跟着宽度被拉开 */
  flex: 1 1 0; min-width: 0; max-width: 168px;
  display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  height: 32px; padding: 0 10px; box-sizing: border-box;
  border: 0; border-radius: var(--dsw-radius-md, 8px);
  background: transparent; color: var(--vg-text);
  font: inherit; font-size: 13px; cursor: pointer;
  white-space: nowrap;
  transition: background .12s ease, color .12s ease;
}
.vg-panel-btn:hover:not(:disabled) { background: var(--vg-hover); }
.vg-panel-btn:focus-visible { outline: 2px solid var(--vg-blue); outline-offset: 1px; }
.vg-panel-btn.on { background: var(--vg-hover); }
/* Agent-driven mute: the mic is closed but not by you, so it reads as amber
   rather than the neutral manual-mute state. */
.vg-panel-btn.auto { background: color-mix(in srgb, var(--vg-amber) 12%, transparent); color: var(--vg-amber); }
.vg-panel-btn.hang { color: var(--vg-red); }
.vg-panel-btn.hang:hover:not(:disabled) { background: color-mix(in srgb, var(--vg-red) 10%, transparent); }
.vg-panel-btn:disabled { opacity: .5; cursor: default; }.vg-panel-btn:disabled { opacity: .5; cursor: default; }
.vg-panel-btn.on { color: var(--vg-amber); border-color: color-mix(in srgb, var(--vg-amber) 38%, var(--vg-line)); }
.vg-panel-btn.hang { color: var(--vg-red); border-color: color-mix(in srgb, var(--vg-red) 34%, var(--vg-line)); }
.vg-panel-btn.hang:hover:not(:disabled) { background: color-mix(in srgb, var(--vg-red) 8%, transparent); }
.vg-panel-btn.hang .vg-panel-ico svg { transform: rotate(135deg); }
.vg-panel-ico { display: grid; place-items: center; flex: none; }
.vg-panel-ico svg { width: 16px; height: 16px; display: block; }
`

/**
 * Install the shared stylesheet once.
 * @returns {() => void} disposer that removes the stylesheet.
 */
export function installStyles() {
  if (typeof document === 'undefined' || !document.head) return () => {}
  if (document.querySelector(`style[data-plugin-css="${STYLE_ID}"]`) !== null) return () => {}
  const style = document.createElement('style')
  style.dataset.plugin = 'dsh-voice-global'
  style.dataset.pluginCss = STYLE_ID
  style.textContent = `${TOKENS}\n${PANEL}\n${SIDEBAR_CSS}\n${CALL_CSS}\n${COMPOSER_CSS}\n${SETTINGS_CSS}\n${VOICE_PREVIEW_CSS}`
  document.head.appendChild(style)
  return () => style.remove()
}
