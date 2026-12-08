/** Ported verbatim from the 0.10.0 design handoff (tokens.css); values are the contract. */
export const TOKENS = `/* dsh-voice-global 0.10.0 · 设置页设计变量
   一套结构变量 + 三个方向的配色（A 克制专业 / B 温暖亲和 / C 极简高对比），
   深浅两套主题。页面用 <html data-dir="a" data-theme="light"> 选。

   命名只按角色，不按色相：方向之间只换这里的值，结构 CSS 一处不动。 */

.vg-set {
  /* —— 结构（三个方向共用，方向里再覆盖几项） —— */
  --font: "PingFang SC", "HarmonyOS Sans SC", "MiSans", "Microsoft YaHei", system-ui, sans-serif;
  --fs-title: 17px;
  --fs-h3: 13px;
  --fs-body: 13px;
  --fs-meta: 12px;
  --lh-body: 1.55;

  --radius-panel: 16px;
  --radius-card: 12px;
  --radius-ctl: 8px;

  --pad-card: 16px;
  --row-h: 44px;
  --gap-card: 12px;

  --shadow-card: 0 1px 2px rgba(15, 17, 21, .05), 0 10px 28px -18px rgba(15, 17, 21, .18);
  --border-card: 1px solid var(--line);

  --ic-ink: #ffffff;   /* 结果图标里的 ✓ ✕ 颜色：浅色主题用白，深色主题反过来 */

  --dur: 160ms;
  --ease: cubic-bezier(.2, .7, .3, 1);
}

/* =========================================================
   A · 克制专业 —— 和 DSH 自己的设置页一个调子：白卡、细线、单点蓝
   ========================================================= */
[data-dir="a"][data-theme="light"] {
  --bg-canvas: #f4f5f7;
  --bg-panel: #ffffff;
  --surface: #ffffff;
  --surface-2: #f7f8fa;
  --line: rgba(0, 0, 0, .10);
  --line-strong: rgba(0, 0, 0, .16);
  --ink: #17181a;
  --ink-2: #5b6068;
  --ink-3: #6b7178;
  --accent: #2f6fed;
  --accent-ink: #ffffff;
  --accent-soft: rgba(47, 111, 237, .08);
  --ok: #1f7a58;
  --warn: #a15c00;
  --bad: #c2363d;
  --bad-soft: rgba(194, 54, 61, .06);
  --focus: #2f6fed;
  --board-ink: #17181a;
  --board-muted: #63686f;
  --board-line: rgba(0, 0, 0, .10);
}
[data-dir="a"][data-theme="dark"] {
  --ic-ink: #14161a;
  --bg-canvas: #131416;
  --bg-panel: #1c1d20;
  --surface: #232427;
  --surface-2: #292a2e;
  --line: rgba(255, 255, 255, .10);
  --line-strong: rgba(255, 255, 255, .18);
  --ink: #f2f3f5;
  --ink-2: #a8adb5;
  --ink-3: #8f959d;
  --accent: #86a8ff;
  --accent-ink: #101828;
  --accent-soft: rgba(134, 168, 255, .12);
  --ok: #6fd2a6;
  --warn: #e0a94a;
  --bad: #ff8f93;
  --bad-soft: rgba(255, 143, 147, .10);
  --focus: #86a8ff;
  --board-ink: #f2f3f5;
  --board-muted: #9aa0a8;
  --board-line: rgba(255, 255, 255, .14);
}

/* =========================================================
   B · 温暖亲和 —— 暖砂底、大圆角、柔光阴影、陶土色只给主操作
   ========================================================= */
[data-dir="b"][data-theme="light"] {
  --radius-panel: 20px;
  --radius-card: 16px;
  --radius-ctl: 10px;
  --pad-card: 20px;
  --row-h: 48px;
  --gap-card: 16px;
  --shadow-card: 0 1px 2px rgba(96, 66, 40, .05), 0 18px 44px -28px rgba(96, 66, 40, .28);
  --border-card: 1px solid var(--line);

  --bg-canvas: #f7f0e6;
  --bg-panel: #fffaf4;
  --surface: #ffffff;
  --surface-2: #fbf1e6;
  --line: #ece0d1;
  --line-strong: #ddcbb6;
  --ink: #2b211b;
  --ink-2: #6d5f54;
  --ink-3: #75675c;   /* 对 #fbf1e6 是 4.89:1 */
  --accent: #9c4f29;   /* 对 #f8e6da 是 4.86:1 */
  --accent-ink: #ffffff;
  --accent-soft: #f8e6da;
  --ok: #46795b;
  --warn: #8a5a1c;
  --bad: #b2402d;
  --bad-soft: #fbe8e3;
  --focus: #a8572f;
  --board-ink: #2b211b;
  --board-muted: #6d5f54;
  --board-line: #e4d6c5;
}
[data-dir="b"][data-theme="dark"] {
  --ic-ink: #1f1813;
  --radius-panel: 20px;
  --radius-card: 16px;
  --radius-ctl: 10px;
  --pad-card: 20px;
  --row-h: 48px;
  --gap-card: 16px;
  --shadow-card: 0 2px 6px rgba(0, 0, 0, .35), 0 20px 48px -30px rgba(0, 0, 0, .8);
  --border-card: 1px solid var(--line);

  --bg-canvas: #17120e;
  --bg-panel: #211a15;
  --surface: #29211b;
  --surface-2: #322820;
  --line: rgba(255, 236, 214, .12);
  --line-strong: rgba(255, 236, 214, .20);
  --ink: #f7efe5;
  --ink-2: #bfae9d;
  --ink-3: #a89888;
  --accent: #e0956d;
  --accent-ink: #2b1a10;
  --accent-soft: rgba(224, 149, 109, .14);
  --ok: #8fc7a2;
  --warn: #e5b366;
  --bad: #f28e79;
  --bad-soft: rgba(242, 142, 121, .12);
  --focus: #e0956d;
  --board-ink: #f7efe5;
  --board-muted: #b4a496;
  --board-line: rgba(255, 236, 214, .16);
}

/* =========================================================
   C · 极简高对比 —— 白底黑字、4px 圆角、硬分隔线、没有阴影
   ========================================================= */
[data-dir="c"][data-theme="light"] {
  --radius-panel: 4px;
  --radius-card: 4px;
  --radius-ctl: 4px;
  --pad-card: 20px;
  --row-h: 40px;
  --gap-card: 0px;
  --shadow-card: none;
  --border-card: 0;

  --bg-canvas: #ffffff;
  --bg-panel: #ffffff;
  --surface: #ffffff;
  --surface-2: #f4f4f5;
  --line: rgba(0, 0, 0, .14);
  --line-strong: #0a0a0b;
  --ink: #0a0a0b;
  --ink-2: #52525b;
  --ink-3: #6e6e77;
  --accent: #0a0a0b;
  --accent-ink: #ffffff;
  --accent-soft: #efeff1;
  --ok: #0f7b4f;
  --warn: #8a5a00;
  --bad: #c81e1e;
  --bad-soft: #fdecec;
  --focus: #0a0a0b;
  --board-ink: #0a0a0b;
  --board-muted: #5b5b63;
  --board-line: rgba(0, 0, 0, .16);
}
[data-dir="c"][data-theme="dark"] {
  --ic-ink: #0a0a0b;
  --radius-panel: 4px;
  --radius-card: 4px;
  --radius-ctl: 4px;
  --pad-card: 20px;
  --row-h: 40px;
  --gap-card: 0px;
  --shadow-card: none;
  --border-card: 0;

  --bg-canvas: #0a0a0b;
  --bg-panel: #0f0f11;
  --surface: #141416;
  --surface-2: #1b1b1e;
  --line: rgba(255, 255, 255, .16);
  --line-strong: #fafafa;
  --ink: #fafafa;
  --ink-2: #a1a1aa;
  --ink-3: #8a8a93;
  --accent: #fafafa;
  --accent-ink: #0a0a0b;
  --accent-soft: #242427;
  --ok: #3dd68c;
  --warn: #f0b429;
  --bad: #ff6b6b;
  --bad-soft: #2a1213;
  --focus: #fafafa;
  --board-ink: #fafafa;
  --board-muted: #a1a1aa;
  --board-line: rgba(255, 255, 255, .18);
}
`
