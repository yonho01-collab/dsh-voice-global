/** Ported verbatim from the 0.10.0 design handoff (panel.css). */
export const PANEL = `/* 设置页面板 · 结构层
   一份标记，三套气质：差异全部落在 tokens.css 的变量和文末的方向覆盖里。 */

/* 组件自带盒模型，脱离设计板也能像素一致（插件里只在面板内部生效，不外泄） */
.sp, .sp *, .sp *::before, .sp *::after,
.err, .err *, .err *::before, .err *::after { box-sizing: border-box; }

.sp {
  box-sizing: border-box;
  width: 610px;   /* = DSH 设置弹窗里插件槽位实测宽 */
  min-height: 620px;
  display: flex;
  flex-direction: column;
  background: var(--bg-panel);
  border: 1px solid var(--line);
  border-radius: var(--radius-panel);
  box-shadow: 0 24px 60px -40px rgba(0, 0, 0, .45);
  color: var(--ink);
  font-family: var(--font);
  font-size: var(--fs-body);
  line-height: var(--lh-body);
  overflow: hidden;
  text-align: left;
}

/* ---------- 页头：标题 + 状态徽章 + 未保存计数 + 唯一的保存按钮 ---------- */
.sp-head {
  flex: none;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 16px var(--pad-card);
  background: var(--bg-panel);
  border-bottom: 1px solid var(--line);
}
.sp-title { margin: 0; font-size: var(--fs-title); font-weight: 600; letter-spacing: -.01em; }

/* 页头唯一的状态区（D16）：脏计数、保存结果、自检结果都在这一个位置，不并列第二块 */
.sp-status {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 24px;
  padding: 0 9px;
  border-radius: 999px;
  font-size: var(--fs-meta);
  color: var(--ink-2);
  white-space: nowrap;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
}
.sp-status::before {
  content: "";
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
  flex: none;
}
.sp-status[data-state="dirty"] { color: var(--warn); }
.sp-status[data-state="partial"] { color: var(--bad); background: var(--bad-soft); }
.sp-status[data-state="saved"] { color: var(--ink-2); }
.sp-status[data-state="ok"] { color: var(--ok); }
.sp-status[data-state="fail"] { color: var(--bad); }
.sp-status[data-expandable="true"] { cursor: pointer; padding-right: 7px; }
.sp-status[data-expandable="true"]:hover { background: var(--surface-2); }
.sp-status:focus-visible { outline: 2px solid var(--focus); outline-offset: 1px; }
.sp-status .sp-chev { font-size: 12px; opacity: .75; margin-left: 1px; }

.sp-status-wrap { position: relative; display: inline-flex; min-width: 0; }
/* 半成功时展开的明细：挂在状态区下面，不另开状态位 */
.sp-status-pop {
  position: absolute;
  left: 0;
  top: calc(100% + 6px);
  width: 340px;
  z-index: 5;
  padding: 8px;
  display: grid;
  gap: 2px;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 10px;
  box-shadow: var(--shadow-card);
  font-size: var(--fs-meta);
}
.sp-status-pop.static { position: static; box-shadow: none; width: 100%; }
.sp-status-pop-head { padding: 2px 6px 6px; color: var(--ink-3); }
.sp-status-pop ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 2px; }
.sp-status-pop li { display: flex; gap: 8px; padding: 5px 6px; border-radius: 6px; line-height: 1.5; color: var(--ink-2); }
.sp-status-pop li b { font-weight: 500; color: var(--ink); }
.sp-status-pop li span { color: var(--ink-3); }
.sp-status-pop li[data-ok="false"] { color: var(--bad); background: var(--bad-soft); }
.sp-status-pop li[data-ok="false"] b { color: var(--bad); }
.sp-status-pop li[data-ok="false"] span { color: var(--bad); opacity: .85; }

.sp-save { margin-left: auto; display: flex; align-items: center; gap: 10px; }
.sp-dirty {
  font-size: var(--fs-meta);
  color: var(--warn);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.sp-dirty[hidden] { display: none; }

/* ---------- 按钮 ---------- */
.sp-btn {
  height: 30px;
  padding: 0 12px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  border: 1px solid var(--line-strong);
  border-radius: var(--radius-ctl);
  background: var(--surface);
  color: var(--ink);
  font: inherit;
  font-size: var(--fs-body);
  white-space: nowrap;
  cursor: pointer;
  transition: background var(--dur) var(--ease), border-color var(--dur) var(--ease);
}
.sp-btn:hover { background: var(--surface-2); }
.sp-btn:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
.sp-btn.primary {
  background: var(--accent);
  color: var(--accent-ink);
  border-color: transparent;
  font-weight: 500;
}
.sp-btn.primary:hover { filter: brightness(1.06); }
.sp-btn.sm { height: 26px; padding: 0 10px; font-size: var(--fs-meta); }
.sp-btn:disabled { opacity: 1; cursor: default; }
.sp-btn.primary:disabled {
  background: var(--surface-2);
  color: var(--ink-3);
  border-color: var(--line);
  font-weight: 400;
}
.sp-btn:not(.primary):disabled { color: var(--ink-3); background: transparent; }

/* ---------- 三个分组 ---------- */
.sp-tabs {
  flex: none;
  display: flex;
  gap: 4px;
  padding: 6px var(--pad-card) 0;
  background: var(--bg-panel);
  border-bottom: 1px solid var(--line);
}
.sp-tab {
  height: 34px;
  padding: 0 12px;
  border: 0;
  border-bottom: 2px solid transparent;
  background: transparent;
  color: var(--ink-2);
  font: inherit;
  font-size: var(--fs-body);
  cursor: pointer;
  white-space: nowrap;
}
.sp-tab[aria-selected="true"] { color: var(--ink); border-bottom-color: var(--ink); font-weight: 500; }
.sp-tab:focus-visible { outline: 2px solid var(--focus); outline-offset: -2px; }

.sp-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: var(--gap-card);
  padding: var(--pad-card);
  background: var(--bg-canvas);
  scrollbar-width: thin;
}

/* ---------- 卡片 ---------- */
.sp-card {
  background: var(--surface);
  border: var(--border-card);
  border-radius: var(--radius-card);
  box-shadow: var(--shadow-card);
  overflow: hidden;
}
.sp-card-head {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 44px;
  padding: 0 var(--pad-card);
  border-bottom: 1px solid var(--line);
}
.sp-card-head h3 { margin: 0; font-size: var(--fs-h3); font-weight: 600; }
.sp-card-head + .sp-check { border-top: 0; }
.sp-card-note {
  margin-left: auto;
  font-size: var(--fs-meta);
  color: var(--ink-3);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

/* ---------- 行 ---------- */
.sp-row {
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: var(--row-h);
  padding: 8px var(--pad-card);
}
.sp-row + .sp-row,
.sp-row + .sp-more,
.sp-more + .sp-row { border-top: 1px solid var(--line); }
.sp-key { width: 104px; flex: none; font-size: var(--fs-body); color: var(--ink); }
.sp-key small { display: block; margin-top: 2px; font-size: var(--fs-meta); color: var(--ink-3); line-height: 1.45; }
.sp-ctl { flex: 1; min-width: 0; display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.sp-val {
  margin-left: auto;
  font-size: var(--fs-meta);
  color: var(--ink-2);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.sp-input {
  height: 30px;
  flex: 1;
  min-width: 0;
  padding: 0 10px;
  border: 1px solid var(--line-strong);
  border-radius: var(--radius-ctl);
  background: var(--surface);
  color: var(--ink);
  font: inherit;
  font-size: var(--fs-body);
}
.sp-input::placeholder { color: var(--ink-3); }
.sp-input:focus { outline: 2px solid var(--focus); outline-offset: 1px; border-color: transparent; }

/* 段选 */
.sp-seg {
  display: inline-flex;
  gap: 2px;
  padding: 2px;
  border-radius: var(--radius-ctl);
  background: var(--surface-2);
}
.sp-seg button {
  height: 26px;
  padding: 0 12px;
  border: 0;
  border-radius: calc(var(--radius-ctl) - 2px);
  background: transparent;
  color: var(--ink-2);
  font: inherit;
  font-size: var(--fs-meta);
  cursor: pointer;
}
.sp-seg button[aria-pressed="true"] {
  background: var(--surface);
  color: var(--ink);
  box-shadow: 0 1px 2px rgba(0, 0, 0, .12);
  font-weight: 500;
}

/* 事实标签：已配置 / 未配置 */
.sp-tag {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 20px;
  padding: 0 7px;
  border-radius: 999px;
  font-size: var(--fs-meta);
  white-space: nowrap;
}
.sp-tag::before { content: ""; width: 5px; height: 5px; border-radius: 50%; background: currentColor; }
.sp-tag[data-ok="true"] { color: var(--ok); }
.sp-tag[data-ok="false"] { color: var(--bad); }

/* ---------- 自检 ---------- */
.sp-check {
  padding: var(--pad-card);
  border-top: 1px solid var(--line);
  background: var(--surface-2);
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.sp-check-head { display: flex; align-items: flex-start; gap: 12px; }
.sp-check-copy { flex: 1; min-width: 0; }
.sp-check-copy b { font-size: var(--fs-body); font-weight: 600; }
.sp-check-copy p { margin: 3px 0 0; font-size: var(--fs-meta); color: var(--ink-2); line-height: 1.55; }

.sp-results { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
.sp-result {
  display: flex;
  gap: 10px;
  padding: 10px 12px;
  border: 1px solid var(--line);
  border-radius: var(--radius-ctl);
  background: var(--surface);
}
.sp-result[data-state="fail"] { border-color: color-mix(in srgb, var(--bad) 38%, var(--line)); background: var(--bad-soft); }
.sp-result[data-state="idle"] { background: transparent; }

.sp-ic {
  width: 18px;
  height: 18px;
  margin-top: 1px;
  flex: none;
  display: grid;
  place-items: center;
  border-radius: 50%;
  background: var(--ok);
  color: var(--ic-ink);
  font-size: 12px;
  line-height: 1;
}
.sp-result[data-state="fail"] .sp-ic { background: var(--bad); }
.sp-result[data-state="idle"] .sp-ic { background: var(--ink-3); }
.sp-result[data-state="run"] .sp-ic { background: var(--accent); }

.sp-result-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 5px; }
.sp-result-line { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; }
.sp-result-line b { font-size: var(--fs-body); font-weight: 600; }
.sp-result-line span { font-size: var(--fs-body); color: var(--ink); }
.sp-result-line em {
  font-style: normal;
  font-size: var(--fs-meta);
  color: var(--ink-3);
}
.sp-result[data-state="fail"] .sp-result-line em,
.sp-result[data-state="fail"] .sp-result-line i { color: var(--ink-2); }

.sp-result-line i {
  margin-left: auto;
  font-style: normal;
  font-size: var(--fs-meta);
  color: var(--ink-3);
  font-variant-numeric: tabular-nums;
}
.sp-hint { margin: 0; font-size: var(--fs-meta); color: var(--ink-2); line-height: 1.55; }
.sp-save-failure {
  margin: 0;
  padding: 8px var(--pad-card);
  border-bottom: 1px solid var(--line);
  background: var(--bad-soft);
  color: var(--bad);
}
.sp-result-actions { display: flex; gap: 8px; flex-wrap: wrap; }

/* 用一句提示替换整块结果（空态 / 加载） */
.sp-empty {
  margin: 0;
  padding: 10px 12px;
  border: 1px dashed var(--line-strong);
  border-radius: var(--radius-ctl);
  font-size: var(--fs-meta);
  color: var(--ink-2);
  line-height: 1.55;
}

/* ---------- 折叠、链接 ---------- */
.sp-more { border-top: 1px solid var(--line); }
.sp-more summary {
  height: 36px;
  padding: 0 var(--pad-card);
  display: flex;
  align-items: center;
  gap: 6px;
  list-style: none;
  cursor: pointer;
  font-size: var(--fs-meta);
  color: var(--ink-2);
}
.sp-more summary::-webkit-details-marker { display: none; }
.sp-more summary::before {
  content: "▸";
  font-size: 10px;
  color: var(--ink-3);
  transition: transform var(--dur) var(--ease);
}
.sp-more[open] summary::before { transform: rotate(90deg); }
.sp-more-body { padding: 0 var(--pad-card) 12px; display: grid; gap: 8px; }

.sp-link {
  margin: 0;
  padding: 0 var(--pad-card) 12px;
  font-size: var(--fs-meta);
  color: var(--ink-2);
}
.sp-link a { color: var(--accent); text-decoration: none; }
.sp-link a:hover { text-decoration: underline; }

.sp-foot {
  margin: 0;
  padding: 0 var(--pad-card) 4px;
  font-size: var(--fs-meta);
  color: var(--ink-3);
  line-height: 1.55;
}

/* =========================================================
   B · 温暖亲和：更大的圆角与留白、段选做胶囊、自检块整块浅陶土底
   ========================================================= */
[data-dir="b"] .sp-head { padding: 18px var(--pad-card); }
[data-dir="b"] .sp-title { font-size: 18px; }
[data-dir="b"] .sp-status {
  height: 26px;
  padding: 0 10px;
  background: var(--surface-2);
  color: var(--ink-2);
}
[data-dir="b"] .sp-status[data-state="dirty"] { color: var(--warn); }
[data-dir="b"] .sp-status[data-state="partial"],[data-dir="b"] .sp-status[data-state="fail"] { background: var(--bad-soft); color: var(--bad); }
[data-dir="b"] .sp-status[data-state="ok"] { background: var(--surface); color: var(--ok); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--ok) 34%, transparent); }
[data-dir="b"] .sp-btn { height: 34px; padding: 0 14px; }
[data-dir="b"] .sp-btn.sm { height: 28px; }
[data-dir="b"] .sp-btn.primary { box-shadow: 0 6px 14px -8px color-mix(in srgb, var(--accent) 70%, transparent); }
[data-dir="b"] .sp-tabs { gap: 2px; padding: 8px var(--pad-card) 8px; border-bottom: 0; }
[data-dir="b"] .sp-tab {
  height: 32px;
  padding: 0 14px;
  border: 0;
  border-radius: 999px;
  color: var(--ink-2);
}
[data-dir="b"] .sp-tab[aria-selected="true"] {
  background: var(--accent-soft);
  color: var(--accent);
  font-weight: 600;
  border-bottom-color: transparent;
}
[data-dir="b"] .sp-card-head { height: 48px; border-bottom: 0; }
[data-dir="b"] .sp-card-head h3 { font-size: 14px; }
[data-dir="b"] .sp-check { border-radius: 12px; margin: 0 var(--pad-card) var(--pad-card); border-top: 0; }
[data-dir="b"] .sp-result { border: 0; border-radius: 10px; }
[data-dir="b"] .sp-result[data-state="fail"] { background: var(--bad-soft); }
[data-dir="b"] .sp-seg { border-radius: 999px; padding: 3px; }
[data-dir="b"] .sp-seg button { border-radius: 999px; height: 24px; }
[data-dir="b"] .sp-seg button[aria-pressed="true"] { box-shadow: 0 2px 6px -3px rgba(96, 66, 40, .4); }
[data-dir="b"] .sp-input { height: 34px; background: var(--surface-2); border-color: transparent; }
[data-dir="b"] .sp-input:focus { background: var(--surface); }

/* =========================================================
   C · 极简高对比：没有卡片，用硬分隔线切段；徽章变方角标签
   ========================================================= */
[data-dir="c"] .sp { border-width: 1px; border-color: var(--line-strong); box-shadow: none; }
[data-dir="c"] .sp-head { padding: 18px var(--pad-card); border-bottom: 2px solid var(--line-strong); }
[data-dir="c"] .sp-title { font-size: 19px; font-weight: 700; letter-spacing: -.02em; }
[data-dir="c"] .sp-status {
  height: 21px;
  padding: 0 7px;
  background: transparent;
  border: 1px solid currentColor;
  border-radius: 2px;
  font-size: 12px;
  font-weight: 600;
  letter-spacing: .02em;
}
[data-dir="c"] .sp-status::before { display: none; }
[data-dir="c"] .sp-btn { height: 30px; border-radius: 2px; }
[data-dir="c"] .sp-btn.primary { background: var(--accent); color: var(--accent-ink); }
[data-dir="c"] .sp-tabs { gap: 0; padding: 0 var(--pad-card); border-bottom: 1px solid var(--line); }
[data-dir="c"] .sp-tab {
  height: 40px;
  padding: 0 14px 0 0;
  margin-right: 20px;
  border-bottom: 2px solid transparent;
  font-size: 13px;
}
[data-dir="c"] .sp-tab[aria-selected="true"] { border-bottom-color: var(--line-strong); }
[data-dir="c"] .sp-body { gap: 0; padding: 0 var(--pad-card) 20px; background: var(--bg-panel); }
[data-dir="c"] .sp-card {
  background: transparent;
  border: 0;
  border-top: 1px solid var(--line-strong);
  border-radius: 0;
  box-shadow: none;
  overflow: visible;
}
[data-dir="c"] .sp-card:first-child { border-top: 0; }
[data-dir="c"] .sp-card-head { height: 42px; padding: 0; border-bottom: 0; }
[data-dir="c"] .sp-card-head h3 { font-size: 12px; font-weight: 700; letter-spacing: .08em; color: var(--ink-2); }
[data-dir="c"] .sp-card-note { font-size: 12px; letter-spacing: .02em; }
[data-dir="c"] .sp-row { padding: 8px 0; border-top: 1px solid var(--line); }
[data-dir="c"] .sp-row:first-of-type { border-top: 0; }
[data-dir="c"] .sp-key { width: 96px; font-weight: 500; }
[data-dir="c"] .sp-check { padding: 14px 0 4px; border-top: 1px solid var(--line); background: transparent; }
[data-dir="c"] .sp-check-copy b { font-size: 12px; font-weight: 700; letter-spacing: .04em; }
[data-dir="c"] .sp-result { border: 0; border-top: 1px solid var(--line); border-radius: 0; padding: 10px 0; background: transparent; }
[data-dir="c"] .sp-result[data-state="fail"] { background: transparent; }
[data-dir="c"] .sp-result[data-state="fail"] .sp-result-line span { color: var(--bad); }
[data-dir="c"] .sp-ic { border-radius: 2px; width: 18px; height: 18px; font-size: 12px; }
[data-dir="c"] .sp-tag { border-radius: 2px; border: 1px solid currentColor; height: 19px; padding: 0 6px; font-size: 12px; }
[data-dir="c"] .sp-tag::before { display: none; }
[data-dir="c"] .sp-seg { background: transparent; border: 1px solid var(--line-strong); border-radius: 2px; padding: 0; gap: 0; }
[data-dir="c"] .sp-seg button { border-radius: 0; height: 26px; }
[data-dir="c"] .sp-seg button + button { border-left: 1px solid var(--line-strong); }
[data-dir="c"] .sp-seg button[aria-pressed="true"] { background: var(--accent); color: var(--accent-ink); box-shadow: none; }
[data-dir="c"] .sp-input { border-radius: 2px; }
[data-dir="c"] .sp-more summary { border-top: 1px solid var(--line); font-size: 12px; }
[data-dir="c"] .sp-link { font-size: 12px; padding-top: 4px; }

/* =========================================================
   错误卡（R3）：300px 浮窗里的一整块，中文环节名 + 原因 + 重试
   ========================================================= */
.err {
  box-sizing: border-box;
  width: 300px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: var(--surface);
  box-shadow: 0 1px 2px rgba(15, 17, 21, .06), 0 14px 32px -12px rgba(15, 17, 21, .28);
  font-family: var(--font);
  color: var(--ink);
  overflow: hidden;
}
.err-head { display: flex; align-items: center; gap: 8px; padding: 10px 12px 0; }
.err-ic {
  width: 18px;
  height: 18px;
  flex: none;
  display: grid;
  place-items: center;
  border-radius: 50%;
  background: var(--bad);
  color: var(--ic-ink);
  font-size: 12px;
  line-height: 1;
}
.err-title { font-size: 13px; font-weight: 600; color: var(--bad); }
.err-meta {
  margin-left: auto;
  font-size: 12px;
  color: var(--ink-3);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.err-body { padding: 8px 12px 12px; display: flex; flex-direction: column; gap: 8px; }
.err-reason { margin: 0; font-size: 12px; color: var(--ink-2); line-height: 1.5; }
.err-reason b { font-weight: 600; color: var(--ink); }
.err-next { margin: 0; font-size: 13px; line-height: 1.55; color: var(--ink); }
.err-actions { display: flex; gap: 6px; flex-wrap: wrap; }

/* 收起态：一行，宽度 ≥ 200px，状态文字可见 ≥ 120px */
.err-collapsed {
  box-sizing: border-box;
  width: 300px;
  height: 44px;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 12px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: var(--surface);
  box-shadow: 0 1px 2px rgba(15, 17, 21, .06), 0 10px 24px -14px rgba(15, 17, 21, .3);
  font-family: var(--font);
}
.err-collapsed .err-title { font-size: 13px; }
.err-collapsed .err-sum {
  flex: 1;
  min-width: 120px;
  font-size: 12px;
  color: var(--ink-2);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* ---------- 新节奏提示卡（D-10） ---------- */
.sp-prompt {
  border-left: 3px solid var(--accent);
  background: color-mix(in srgb, var(--accent) 5%, var(--surface));
}
.sp-prompt-main { display: flex; gap: 12px; padding: 14px var(--pad-card) 4px; }
.sp-prompt-mark {
  flex: none; width: 8px; height: 8px; margin-top: 6px; border-radius: 50%;
  background: var(--accent);
}
.sp-prompt b { display: block; font-size: var(--fs-body); font-weight: 600; color: var(--ink); line-height: 1.5; }
.sp-prompt p { margin: 4px 0 0; font-size: var(--fs-meta); line-height: 1.65; color: var(--ink-2); }
.sp-prompt p b { display: inline; font-weight: 600; color: var(--ink); }
.sp-prompt-actions {
  display: flex; gap: 8px; align-items: center; flex-wrap: wrap;
  padding: 10px var(--pad-card) 14px 44px;
}
.sp-prompt-note { margin-left: auto; font-size: var(--fs-meta); color: var(--ink-3); }
`
