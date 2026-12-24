// ~/.hermes/desktop-plugins/hermes-entertainment-pack/plugin.js
//
// Desktop port of the Hermes Entertainment Pack (TV & Games, Discord, Gallery,
// Music). Re-authored against @hermes/plugin-sdk — the dashboard's compiled
// dist/index.js can never run here (it needs window.__HERMES_PLUGIN_SDK__ at
// build time and a manifest).
//
// THREE HARD CONSTRAINTS discovered from the installed app source; do not
// "simplify" past them:
//
//  1. `ctx.rest` is scoped BY CONSTRUCTION to /api/plugins/<plugin.id>/ and it
//     rejects '..' (apps/desktop/src/hermes.ts). The backend mounts under the
//     dashboard manifest NAME, so this plugin's id MUST be
//     'hermes-entertainment-pack' — and the containing folder must match the id.
//  2. The Electron bridge JSON-parses every REST response body
//     (electron/main.ts fetchJson). Raw bytes / HTML through ctx.rest always
//     throw. Local assets therefore come back JSON-enveloped from the
//     /asset/page, /asset/game and /asset/gallery routes in plugin_api.py.
//  3. `atom` exported by the SDK is a NANOSTORES atom, not a React hook.
//     Calling it inside a component makes a new store every render. Component
//     state uses React.useState; nanostores are only for host.state.

import React from 'react'
// Every SDK symbol the file uses is imported through a namespace and destructured,
// so one missing named export cannot reject the whole import graph at load.
import * as sdk from '@hermes/plugin-sdk'
const {
  host, SIDEBAR_NAV_AREA, ROUTES_AREA, haptic, cn, useQuery, GlyphSpinner,
} = sdk

// EmptyState / ErrorState local fallbacks.
// The installed plugin loader does NOT resolve these as named imports from
// '@hermes/plugin-sdk' even though the symbol exists internally in the app
// bundle — the live renderer throws `EmptyState is not defined`
// (desktop.log 2026-08-17T18:30). GlyphSpinner/cn/host/etc. DO resolve, so we
// keep importing those, but we shim EmptyState/ErrorState locally exactly like
// the ScrollArea shim below. Without this, the Gallery/Music error+empty paths
// (and any persisted 'gallery'/'music' tab) blank the whole pane.
function EmptyState({ title, message }) {
  return h('div', {
    className: 'flex h-full flex-col items-center justify-center gap-2 p-8 text-center font-mono',
  }, [
    h('div', { key: 't', style: { fontSize: '0.8rem', color: 'var(--ui-text-secondary)', letterSpacing: '0.08em' } }, title || ''),
    message ? h('div', { key: 'm', style: { fontSize: '0.62rem', color: 'var(--ui-text-tertiary)', maxWidth: 320 } }, message) : null,
  ])
}
function ErrorState({ title, message, onRetry }) {
  return h('div', {
    className: 'flex h-full flex-col items-center justify-center gap-3 p-8 text-center font-mono',
  }, [
    h('div', { key: 't', style: { fontSize: '0.8rem', color: '#fca5a5', letterSpacing: '0.08em' } }, title || 'Something went wrong'),
    message ? h('div', { key: 'm', style: { fontSize: '0.62rem', color: 'var(--ui-text-tertiary)', maxWidth: 320 } }, message) : null,
    onRetry ? h('button', { key: 'r', type: 'button', onClick: onRetry, className: 'rounded border px-3 py-1', style: { fontSize: '0.6rem', color: 'var(--ui-text-primary)', borderColor: 'var(--ui-stroke-secondary)' } }, 'Retry') : null,
  ])
}

// The installed runtime SDK does not export `ScrollArea` (it was added to the
// source SDK after this app build). Use a native scrollable div instead so the
// plugin does not depend on a symbol the runtime may not provide.
const ScrollArea = (p) => {
  const { className = '', children, ...rest } = p
  // A scroll container only scrolls when it has a bounded height. When used
  // inside a flex column it needs min-h-0 to actually shrink, otherwise the
  // content pushes the pane taller than the window and the tab bar/controls
  // push out of view. `h-full` alone is not enough for that reason.
  // Always min-h-0 (shrink in flex parents) and let the caller add h-full
  // to bind to the parent height. Without min-h-0 a flex child refuses to
  // shrink, so content overflows the pane and any overflow:hidden ancestor
  // clips it — which is what hid the guide and tabs.
  return h('div', { className: `overflow-auto min-h-0 ${className}`.trim(), ...rest }, children)
}

const ID = 'hermes-entertainment-pack'

const h = React.createElement

// ── Design tokens ────────────────────────────────────────────────────────────
// Mirrors the desktop app's design language (apps/desktop/DESIGN.md): one navy
// family, depth from ink layers not shadows, a single brand blue gesture, a
// fixed type scale, and radius by role. The plugin has no Tailwind/token build,
// so it owns a small injected stylesheet with the same roles. All components
// should use these classes/vars instead of raw literals.
const TOKENS_CSS = `
  :root{
    /* surfaces: one navy family, layered by ink not shadow */
    --ep-canvas:#07070f;
    --ep-panel:#0c0c16;
    --ep-panel-2:#10101d;
    --ep-stage:#0a0a14;
    --ep-elevated:#14141f;
    /* brand: one blue gesture (desktop system primary) */
    --ep-blue:#0000f2;
    --ep-blue-soft:rgba(0,0,242,.16);
    --ep-blue-ink:#8585ff;
    /* ink ladder (floor 60% for readable text) */
    --ep-ink-1:#f2f2f2;
    --ep-ink-2:color-mix(in srgb,var(--ep-ink-1) 70%,transparent);
    --ep-ink-3:color-mix(in srgb,var(--ep-ink-1) 64%,transparent);
    --ep-ink-4:color-mix(in srgb,var(--ep-ink-1) 60%,transparent);
    /* strokes */
    --ep-stroke-hairline:color-mix(in srgb,var(--ep-ink-1) 10%,transparent);
    --ep-stroke-divider:color-mix(in srgb,var(--ep-ink-1) 10%,transparent);
    --ep-stroke-control:color-mix(in srgb,var(--ep-ink-1) 18%,transparent);
    /* radius by role */
    --ep-radius-chip:2px; --ep-radius-control:3px; --ep-radius-card:4px;
    --ep-radius-surface:6px; --ep-radius-float:8px; --ep-radius-panel:9px;
    /* type scale (fixed) */
    --ep-font-display:"Oswald","Mona Sans",system-ui,sans-serif;
    --ep-font-body:"Mona Sans",system-ui,-apple-system,"Segoe UI",sans-serif;
    --ep-font-mono:ui-monospace,SFMono-Regular,Menlo,monospace;
    --ep-text-2xs:10px; --ep-text-xs:11px; --ep-text-sm:12px;
    --ep-text-base:13px; --ep-text-lg:15px; --ep-text-xl:18px; --ep-text-2xl:24px;
    --ep-leading:1.5;
  }
  html,body{background:var(--ep-canvas)}
  .ep-scroll{overflow:auto}
  .ep-hairline{border-top:1px solid var(--ep-stroke-hairline)}
  /* shared primitives */
  .ep-btn{
    display:inline-flex;align-items:center;justify-content:center;gap:6px;
    font-family:var(--ep-font-body);font-size:var(--ep-text-sm);line-height:1.2;
    padding:6px 12px;border-radius:var(--ep-radius-control);
    background:var(--ep-panel-2);color:var(--ep-ink-1);
    border:1px solid var(--ep-stroke-control);cursor:pointer;
    transition:background 120ms ease,border-color 120ms ease;
  }
  .ep-btn:hover{background:var(--ep-elevated)}
  .ep-btn:focus-visible{outline:2px solid var(--ep-blue-ink);outline-offset:2px}
  .ep-btn-primary{background:var(--ep-blue);border-color:var(--ep-blue);color:#fff}
  .ep-btn-primary:hover{background:#1a1aff}
  .ep-btn-ghost{background:transparent;border-color:transparent;color:var(--ep-ink-2)}
  .ep-btn-ghost:hover{background:var(--ep-panel-2);color:var(--ep-ink-1)}
  .ep-input{
    font-family:var(--ep-font-body);font-size:var(--ep-text-sm);
    background:var(--ep-panel);color:var(--ep-ink-1);
    border:1px solid var(--ep-stroke-control);border-radius:var(--ep-radius-control);
    padding:6px 10px;outline:none;
  }
  .ep-input:focus{border-color:var(--ep-blue-ink)}
  .ep-label{font-family:var(--ep-font-body);font-size:var(--ep-text-xs);color:var(--ep-ink-3);letter-spacing:.04em;text-transform:uppercase}
  .ep-muted{color:var(--ep-ink-3)}
  .ep-faint{color:var(--ep-ink-4)}
  .ep-mono{font-family:var(--ep-font-mono)}
  .ep-display{font-family:var(--ep-font-display);font-weight:400}
  /* tab bar: the shared chrome for every tab */
  /* Persistent page header: brand + context counts stay pinned so a long
     channel list never pushes the tab bar off the top of the pane. */
  .ep-header{flex-shrink:0;display:flex;align-items:center;justify-content:space-between;gap:12px;
    padding:8px 14px;border-bottom:1px solid var(--ep-stroke-divider);min-height:44px}
  .ep-header-brand{display:flex;align-items:baseline;gap:8px;min-width:0}
  .ep-header-name{font-family:var(--ep-font-display);font-size:14px;letter-spacing:.14em;text-transform:uppercase;color:var(--ep-ink-1);white-space:nowrap}
  .ep-header-count{font-family:var(--ep-font-mono);font-size:9px;letter-spacing:.14em;text-transform:uppercase;color:var(--ep-ink-4);white-space:nowrap}
  /* Tab strip: own scroll container, so it cannot be squeezed or clipped by the
     content below. flex-shrink:0 + min-width:0 on the flex child is what lets
     it scroll instead of shrinking its buttons. */
  .ep-tabs{flex:0 0 auto;display:flex;align-items:center;gap:2px;min-width:0;
    padding:6px 12px;border-bottom:1px solid var(--ep-stroke-divider);
    overflow-x:auto;overflow-y:hidden;scrollbar-width:none}
  .ep-tabs::-webkit-scrollbar{display:none}
  .ep-tab{
    font-family:var(--ep-font-body);font-size:var(--ep-text-xs);letter-spacing:.08em;text-transform:uppercase;
    padding:7px 12px;border-radius:var(--ep-radius-control);border:1px solid transparent;
    color:var(--ep-ink-3);background:transparent;cursor:pointer;white-space:nowrap;
    transition:background 120ms ease,color 120ms ease;
  }
  .ep-tab:hover{color:var(--ep-ink-1);background:var(--ep-panel-2)}
  .ep-tab[aria-selected="true"]{color:var(--ep-ink-1);background:var(--ep-blue-soft);border-color:var(--ep-blue)}
  .ep-tab:focus-visible{outline:2px solid var(--ep-blue-ink);outline-offset:2px}
  /* surface containers */
  .ep-card{background:var(--ep-panel);border:1px solid var(--ep-stroke-hairline);border-radius:var(--ep-radius-card)}
  .ep-card-pad{padding:16px}
  .ep-row{display:flex;align-items:center;gap:12px}
  .ep-stack{display:flex;flex-direction:column;gap:8px}
  /* segmented control */
  .ep-seg{display:inline-flex;gap:2px;padding:2px;background:var(--ep-panel);border:1px solid var(--ep-stroke-hairline);border-radius:var(--ep-radius-control)}
  .ep-seg button{
    font-family:var(--ep-font-body);font-size:var(--ep-text-xs);letter-spacing:.04em;
    padding:5px 10px;border:0;border-radius:2px;background:transparent;color:var(--ep-ink-3);cursor:pointer;
  }
  .ep-seg button[aria-selected="true"]{background:var(--ep-blue-soft);color:var(--ep-ink-1)}
  /* empty / error states */
  .ep-state{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;padding:40px 24px;text-align:center}
  .ep-state-title{font-family:var(--ep-font-body);font-size:var(--ep-text-base);color:var(--ep-ink-1)}
  .ep-state-msg{font-size:var(--ep-text-sm);color:var(--ep-ink-3);max-width:420px}
  /* empty / error states */
  .ep-state{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;padding:40px 24px;text-align:center}
  .ep-state-title{font-family:var(--ep-font-body);font-size:var(--ep-text-base);color:var(--ep-ink-1)}
  .ep-state-msg{font-size:var(--ep-text-sm);color:var(--ep-ink-3);max-width:420px}
  /* TV guide — grouped channel list with per-row reveal. Replaces the old
     horizontally-scrolling pill row, which clipped the last channels off the
     right edge and made the guide a single long line. */
  .ep-guide{border:1px solid var(--ep-stroke-hairline);border-radius:var(--ep-radius-panel);
    background:var(--ep-panel);overflow:hidden;display:flex;flex-direction:column;
    /* Cap the guide height so it never pushes the games console off-screen.
       The inner body scrolls; the head (Edit/Close) stays pinned. */
    max-height:min(46vh, 420px);min-height:0}
  .ep-guide-body{min-height:0;overflow-y:auto;overscroll-contain}
  .ep-guide-head{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 14px;border-bottom:1px solid var(--ep-stroke-hairline)}
  .ep-guide-label{font-family:var(--ep-font-mono);font-size:10px;letter-spacing:.18em;text-transform:uppercase;color:var(--ep-ink-3)}
  .ep-guide-body{padding:10px 12px 12px}
  .ep-guide-group + .ep-guide-group{margin-top:12px}
  .ep-guide-group-label{font-family:var(--ep-font-mono);font-size:9px;letter-spacing:.22em;text-transform:uppercase;color:var(--ep-ink-4);margin:0 0 6px 2px}
  .ep-guide-list{display:flex;flex-direction:column;gap:1px}
  .ep-guide-row{display:flex;align-items:center;gap:10px;width:100%;text-align:left;
    padding:7px 10px;border-radius:var(--ep-radius-control);background:transparent;
    border:1px solid transparent;color:var(--ep-ink-2);cursor:pointer;
    transition:background 120ms ease,border-color 120ms ease,color 120ms ease}
  .ep-guide-row:hover{background:var(--ep-panel-2);color:var(--ep-ink-1)}
  .ep-guide-row[aria-current="true"]{background:var(--ep-blue-soft);border-color:var(--ep-blue)}
  .ep-guide-row[aria-disabled="true"]{opacity:.4;cursor:not-allowed}
  .ep-guide-num{font-family:var(--ep-font-mono);font-size:11px;color:var(--ep-ink-4);min-width:22px}
  .ep-guide-row[aria-current="true"] .ep-guide-num{color:var(--ep-blue-ink)}
  .ep-guide-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px;color:var(--ep-ink-2)}
  .ep-guide-row[aria-current="true"] .ep-guide-name{color:var(--ep-ink-1)}
  .ep-guide-tag{font-family:var(--ep-font-mono);font-size:8px;letter-spacing:.14em;padding:1px 5px;border-radius:2px;
    border:1px solid var(--ep-stroke-control);color:var(--ep-ink-4)}
  .ep-guide-tag[data-mode="embed"]{color:var(--ep-blue-ink);border-color:rgba(133,133,255,.45)}
  .ep-guide-star{flex-shrink:0;font-size:12px;color:transparent;background:none;border:0;padding:0 2px;cursor:pointer}
  .ep-guide-row[aria-current="true"] .ep-guide-star{color:#f0c040}
  .ep-guide-star:hover{color:var(--ep-ink-2)}
  .ep-guide-empty{font-size:12px;color:var(--ep-ink-3);padding:18px 8px;text-align:center}
  /* Two-way group toggle: Channels / Streaming / All, mirrored in the row list */
  .ep-guide-filters{display:flex;align-items:center;gap:2px;padding:6px 12px;border-bottom:1px solid var(--ep-stroke-hairline)}
  .ep-guide-pill{font-family:var(--ep-font-mono);font-size:9px;letter-spacing:.14em;text-transform:uppercase;
    padding:4px 10px;border-radius:var(--ep-radius-chip);border:1px solid transparent;background:transparent;
    color:var(--ep-ink-3);cursor:pointer;white-space:nowrap}
  .ep-guide-pill:hover{color:var(--ep-ink-1);background:var(--ep-panel-2)}
  .ep-guide-pill[aria-pressed="true"]{background:var(--ep-blue-soft);border-color:var(--ep-blue);color:var(--ep-ink-1)}
  .ep-guide-count{font-family:var(--ep-font-mono);font-size:9px;color:var(--ep-ink-4);margin-left:6px}
  .ep-guide-toggle{margin-left:auto;display:inline-flex;align-items:center;gap:6px;
    font-family:var(--ep-font-mono);font-size:9px;letter-spacing:.14em;text-transform:uppercase;
    color:var(--ep-ink-3);background:transparent;border:1px solid var(--ep-stroke-control);
    border-radius:var(--ep-radius-chip);padding:4px 10px;cursor:pointer}
  .ep-guide-toggle:hover{color:var(--ep-ink-1);border-color:var(--ep-blue)}
  /* bezel — the frame is a gradient ink slab, not a flat border + shadow */
  .ep-bezel{border-radius:18px;background:linear-gradient(180deg,#1c1c28,#0d0d14 55%,#0a0a10);
    border:1px solid #2a2a38;box-shadow:0 24px 60px -12px rgba(0,0,0,.85),0 0 0 1px rgba(255,255,255,.03) inset;
    padding:10px 10px 12px;max-width:100%}
  /* the screen must never force its container wider than the pane: 16:9 with a
     height cap so a wide pane doesn't balloon the cabinet vertically */
  .ep-bezel-screen{aspect-ratio:16/9;width:100%;max-height:46vh;margin:0 auto}
  /* the guide must be able to scroll on its own instead of pushing the whole
     pane tall when there are 19 channels */
  .ep-guide{max-height:46vh;display:flex;flex-direction:column}
  .ep-guide-body{overflow-y:auto;min-height:0;flex:1}
  .ep-bezel-screen{border-radius:6px;overflow:hidden;background:#000}
  /* cap the picture so a wide pane can't push the guide/console off-screen */
  .ep-bezel-screen-capped{max-height:min(46vh, 420px)}
  .ep-stand{height:10px;margin:0 auto;width:46%;border-radius:0 0 8px 8px;
    background:linear-gradient(180deg,#23232f,#0c0c12);border:1px solid #2a2a38;border-top:0}
  .ep-controls{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;
    padding:10px 4px 0}
  .ep-remote-row{display:flex;align-items:center;gap:6px}
  .ep-osd{position:absolute;top:10px;left:10px;z-index:20;max-width:86%;
    display:flex;align-items:center;gap:8px;padding:5px 10px;border-radius:4px;
    background:rgba(6,6,10,.82);border:1px solid rgba(255,255,255,.14);
    backdrop-filter:blur(6px);font-family:var(--ep-font-mono)}
  .ep-osd-ch{font-size:15px;font-weight:700;color:var(--ep-blue-ink);letter-spacing:.06em}
  .ep-osd-name{font-size:11px;letter-spacing:.14em;text-transform:uppercase;color:var(--ep-ink-1);
    overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .ep-osd-tag{font-size:8px;letter-spacing:.16em;text-transform:uppercase;
    padding:1px 5px;border:1px solid rgba(32,131,172,.5);color:var(--ep-blue-ink);border-radius:2px}
  /* power state — off is genuinely dark, not "a screen with a label" */
  .ep-off{background:radial-gradient(circle at 50% 45%,#16161d 0%,#000 78%)}
  .ep-off .ep-off-label{font-size:9px;letter-spacing:.5em;text-transform:uppercase;
    color:rgba(255,255,255,.18)}
  .ep-scanline{position:absolute;inset:0;pointer-events:none;z-index:15;
    background:repeating-linear-gradient(0deg,rgba(0,0,0,.22) 0 1px,transparent 1px 3px);
    opacity:.5;mix-blend-mode:multiply}
  .ep-vignette{position:absolute;inset:0;pointer-events:none;z-index:14;
    background:radial-gradient(ellipse at 50% 50%,transparent 55%,rgba(0,0,0,.55) 100%)}
  /* dropdown / popover menus — Prefs and the music controls share these */
  .ep-menu{position:absolute;z-index:60;min-width:220px;padding:6px;border-radius:6px;
    background:#14141f;border:1px solid var(--ep-stroke-control);
    box-shadow:0 16px 40px rgba(0,0,0,.6)}
  .ep-menu-item{display:block;width:100%;text-align:left;padding:7px 10px;border:0;border-radius:3px;
    background:transparent;color:var(--ep-ink-2);font-size:12px;cursor:pointer}
  .ep-menu-item:hover{background:var(--ep-panel-2);color:var(--ep-ink-1)}
  .ep-menu-item[aria-checked="true"]{color:var(--ep-blue-ink)}
  .ep-menu-sep{height:1px;background:var(--ep-stroke-hairline);margin:4px 6px}
  .ep-menu-label{font-family:var(--ep-font-mono);font-size:9px;letter-spacing:.18em;text-transform:uppercase;
    color:var(--ep-ink-4);padding:6px 10px 4px}
  /* segmented radio group used by provider switches and filters */
  .ep-seg-group{display:inline-flex;gap:2px;padding:2px;background:var(--ep-panel);
    border:1px solid var(--ep-stroke-hairline);border-radius:4px}
  .ep-seg-group button{font-size:11px;padding:5px 12px;border:0;border-radius:3px;
    background:transparent;color:var(--ep-ink-3);cursor:pointer;letter-spacing:.04em}
  .ep-seg-group button[aria-pressed="true"]{background:var(--ep-blue-soft);color:var(--ep-ink-1)}
  /* the remote / transport button — one tonal vocabulary everywhere */
  .ep-ctl{display:inline-flex;align-items:center;justify-content:center;gap:6px;min-width:40px;height:34px;
    padding:0 12px;border-radius:4px;border:1px solid var(--ep-stroke-control);
    background:rgba(255,255,255,.05);color:var(--ep-ink-2);cursor:pointer;
    font-family:var(--ep-font-mono);font-size:10px;letter-spacing:.1em;text-transform:uppercase;
    transition:background 120ms ease,border-color 120ms ease,transform 80ms ease,opacity 120ms ease}
  .ep-ctl:hover:not(:disabled){background:var(--ep-elevated);color:var(--ep-ink-1)}
  .ep-ctl:active:not(:disabled){transform:scale(.96)}
  .ep-ctl:disabled{opacity:.3;cursor:not-allowed}
  .ep-ctl[data-tone="primary"]{background:rgba(32,131,172,.2);border-color:rgba(32,131,172,.5);color:#bfe3f0}
  .ep-ctl[data-tone="primary"]:hover:not(:disabled){background:rgba(32,131,172,.3)}
  .ep-ctl[data-tone="on"]{background:rgba(52,211,153,.16);border-color:rgba(52,211,153,.4);color:#86efac}
  .ep-ctl[data-tone="off"]{background:rgba(239,68,68,.1);border-color:rgba(239,68,68,.3);color:#fca5a5}
  .ep-ctl[data-wide="true"]{min-width:56px}
  /* settings rows: label column + control column, always two aligned columns */
  .ep-settings-row{display:flex;align-items:center;justify-content:space-between;gap:20px;
    padding:12px 0;border-bottom:1px solid var(--ep-stroke-hairline)}
  .ep-settings-row:last-child{border-bottom:0}
  .ep-settings-label{font-size:13px;color:var(--ep-ink-1)}
  .ep-settings-hint{font-size:11px;color:var(--ep-ink-3);margin-top:3px;line-height:1.45;max-width:380px}
  .ep-settings-control{flex-shrink:0}
  .ep-settings-group{padding:16px 0 8px}
  .ep-settings-rows{min-width:0}
  .ep-settings-group-label{font-family:var(--ep-font-mono);font-size:9px;letter-spacing:.22em;
    text-transform:uppercase;color:var(--ep-ink-4);margin:0 0 6px}
  .ep-switch{position:relative;display:inline-block;width:38px;height:20px;flex-shrink:0}
  .ep-switch input{opacity:0;width:100%;height:100%;position:absolute;cursor:pointer;margin:0;z-index:2}
  .ep-switch span{position:absolute;inset:0;border-radius:20px;background:var(--ep-panel-2);
    border:1px solid var(--ep-stroke-control);transition:background 140ms ease,border-color 140ms ease}
  .ep-switch span::after{content:'';position:absolute;top:2px;left:2px;width:14px;height:14px;
    border-radius:50%;background:var(--ep-ink-3);transition:transform 140ms ease,background 140ms ease}
  .ep-switch input:checked + span{background:rgba(32,131,172,.45);border-color:var(--ep-blue)}
  .ep-switch input:checked + span::after{transform:translateX(18px);background:var(--ep-ink-1)}
  .ep-switch input:focus-visible + span{outline:2px solid var(--ep-blue-ink);outline-offset:2px}
  .ep-range{display:flex;align-items:center;gap:10px}
  .ep-range input[type="range"]{width:140px;accent-color:#2083ac}
  .ep-range-val{font-family:var(--ep-font-mono);font-size:11px;color:var(--ep-ink-3);width:34px;text-align:right}
  .ep-field{display:flex;flex-direction:column;gap:6px}
  .ep-field-row{display:flex;align-items:center;gap:8px}
  .ep-select{font-family:var(--ep-font-body);font-size:12px;padding:6px 10px;border-radius:3px;
    background:var(--ep-panel-2);color:var(--ep-ink-1);border:1px solid var(--ep-stroke-control)}
  .ep-select:focus-visible{outline:2px solid var(--ep-blue-ink);outline-offset:1px}
  /* a bit of breathing room at the end of a long settings page */
  .ep-settings-footer{padding-top:16px;display:flex;align-items:center;gap:10px;flex-wrap:wrap}
  .ep-dirty{font-family:var(--ep-font-mono);font-size:9px;letter-spacing:.16em;text-transform:uppercase;
    color:#f0c040}
  /* Music: artwork block, list rows, radio pills and the now-playing strip.
     Shared by the Spotify and Apple Music branches so both read the same. */
  .ep-artwork{flex-shrink:0;width:180px;height:180px;border-radius:6px;overflow:hidden;
    border:1px solid var(--ep-stroke-hairline);background:rgba(0,0,0,.4)}
  @media (max-width: 560px){ .ep-artwork{width:128px;height:128px} }
  .ep-thumb{width:40px;height:40px;border-radius:4px;overflow:hidden;
    background:rgba(0,0,0,.4);border:1px solid var(--ep-stroke-hairline)}
  .ep-list-row{display:flex;align-items:center;gap:10px;width:100%;
    padding:9px 10px;margin:0 -10px;border:0;border-radius:4px;
    background:transparent;color:inherit;font:inherit;cursor:pointer;
    text-decoration:none;transition:background 120ms ease}
  .ep-list-row:hover{background:var(--ep-panel-2)}
  .ep-list-row:focus-visible{outline:2px solid var(--ep-blue-ink);outline-offset:-2px}
  .ep-list-row .ep-ctl{opacity:0;transition:opacity 120ms ease}
  .ep-list-row:hover .ep-ctl,.ep-list-row:focus-visible .ep-ctl{opacity:1}
  .ep-radio-btn{font-family:var(--ep-font-mono);font-size:10px;letter-spacing:.1em;
    padding:5px 10px;border-radius:4px;cursor:pointer;
    background:color-mix(in srgb,var(--st-col) 12%,transparent);
    border:1px solid color-mix(in srgb,var(--st-col) 30%,transparent);
    color:var(--st-col);transition:background 120ms ease,border-color 120ms ease}
  .ep-radio-btn:hover{background:color-mix(in srgb,var(--st-col) 22%,transparent)}
  .ep-radio-btn[aria-pressed="true"]{background:color-mix(in srgb,var(--st-col) 34%,transparent);
    border-color:color-mix(in srgb,var(--st-col) 70%,transparent)}
  .ep-now{display:flex;align-items:center;gap:8px;margin-top:10px;padding:9px 12px;border-radius:4px;
    background:var(--ep-panel-2);border:1px solid var(--ep-stroke-hairline)}
  .ep-now-dot{width:7px;height:7px;border-radius:50%;flex-shrink:0;background:var(--st-col,#8CB4CE);
    box-shadow:0 0 8px var(--st-col,#8CB4CE)}
  .ep-now-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;
    font-size:11px;letter-spacing:.12em;text-transform:uppercase;color:var(--ep-ink-1)}
  .ep-range-val, .ep-faint{color:var(--ep-ink-3)}
  /* game cartridge selector bar: fixed width so the bar never widens the pane */
  .ep-cart{flex-shrink:0;height:34px;border-radius:4px;cursor:pointer;
    display:flex;align-items:center;justify-content:center;padding:0 8px;
    font-family:var(--ep-font-mono);font-size:10px;letter-spacing:.02em;
    white-space:nowrap;overflow:hidden;text-overflow:ellipsis;
    transition:border-color 120ms ease,box-shadow 120ms ease}
  .ep-cart:hover{filter:brightness(1.25)}
  /* Prefs: the page header and a dirty-state marker */
  .ep-prefs-head{display:flex;align-items:baseline;justify-content:space-between;gap:12px;
    padding:4px 0 16px}
  .ep-prefs-title{font-size:18px;color:var(--ep-ink-1)}
  /* ── TV rail layout ─────────────────────────────────────────────────────────
     Pane is a column: [tabs] [scrollable body] [console]. The body must be
     min-h-0 so it can shrink, and each panel inside it must have its own
     bounded height — otherwise a flex child reports auto and the whole TV
     (cabinet + guide + console) exceeds the viewport, which is what made the
     TV look massive and hid the channel list below the fold. */
  .ep-tv-body{flex:1 1 auto;min-height:0;display:flex;flex-direction:column;gap:12px;overflow-y:auto;overflow-x:hidden;padding:12px}
  .ep-tv-stage{flex:0 0 auto;min-height:0;width:100%;max-width:100%;display:flex;justify-content:center}
  .ep-tv-guide{flex:0 1 auto;min-height:0;display:flex;flex-direction:column;max-height:min(46vh,420px)}
  .ep-tv-console{flex:0 1 auto;min-height:0;width:100%;max-width:100%}
  /* The guide's inner list scrolls; never let it grow the page. */
  .ep-guide-body{min-height:0;overflow-y:auto;overscroll-contain}

  /* ── Games console (Nous Boy) ──────────────────────────────────────────────
     The cartridge bar wraps, so long names stay visible instead of forcing
     the panel wider than the pane. */
  .ep-cart-bar{display:flex;flex-wrap:wrap;gap:4px;align-items:center;justify-content:center}
  .ep-console-shell{width:100%;max-width:420px;min-width:0}
  .ep-console-screen{aspect-ratio:4/3;width:100%}
  .ep-prefs-sub{font-size:11px;color:var(--ep-ink-3);margin-top:4}
  .ep-dirty-note{font-family:var(--ep-font-mono);font-size:9px;letter-spacing:.16em;
    text-transform:uppercase;color:#f0c040}
}
`

// Inject the token stylesheet once per document. Idempotent.
function injectEpBaseStyles() {
  if (typeof document === 'undefined') return
  if (document.getElementById('ep-base-styles')) return
  const s = document.createElement('style')
  s.id = 'ep-base-styles'
  s.textContent = TOKENS_CSS
  document.head.appendChild(s)
}

const FOOTER_HERO_URI = "data:image/png;base64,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"

// ── Shared TV state (main pane <-> floating mini-player) ─────────────────────
// The two panes are separate React trees (separate register() calls), so they
// don't share hooks. A tiny module-level store keeps them in sync: both read
// tvState and call tvSet to mutate; a listener set forces re-render in each.
const tvState = { idx: 1, powerOn: true, size: 360, floating: false, floatingMode: 'tv', floatingCollapsed: false }
const tvListeners = new Set()
function tvSet(patch) {
  Object.assign(tvState, patch)
  tvListeners.forEach(fn => { try { fn() } catch { /* ignore */ } })
}
function tvUse() {
  const [, force] = React.useReducer(c => c + 1, 0)
  React.useEffect(() => {
    tvListeners.add(force)
    return () => tvListeners.delete(force)
  }, [])
  return tvState
}
// Disposer for the floating pane, captured on register so the X button can close it.
let floatingDispose = null
// Captured plugin storage (set in register) for persisting TV prefs.
let PLUGIN_STORAGE = null
const TV_STORE_KEY = 'tv-prefs'
function tvLoad() {
  if (!PLUGIN_STORAGE) return
  const saved = PLUGIN_STORAGE.get(TV_STORE_KEY, null)
  const prefs = loadPrefs()
  // TV width only restores when the user asked for it to stick. Otherwise the
  // stored size is dropped so a stale/corrupt value can't pin the cabinet
  // large forever after the pref was turned off.
  const keepSize = !!(prefs && prefs.rememberTvSize && saved && typeof saved.size === 'number')
  if (saved && typeof saved.idx === 'number') Object.assign(tvState, saved)
  if (saved && !keepSize && typeof saved.size === 'number') tvState.size = 360
}
function tvSave() {
  if (!PLUGIN_STORAGE) return
  PLUGIN_STORAGE.set(TV_STORE_KEY, { idx: tvState.idx, powerOn: tvState.powerOn, size: tvState.size })
}
// Wrap tvSet to persist on meaningful changes.
function tvSetPersist(patch) { tvSet(patch); tvSave() }

// ── Channel reconfig (reorder / hide, persisted) ─────────────────────────────
const CH_ORDER_KEY = 'channel-order'
const CH_HIDDEN_KEY = 'channel-hidden'
const CH_FAV_KEY = 'channel-favs'
let channelOrder = null   // array of channel ids in display order
let channelHidden = null // Set of hidden ids
let channelFavs = null    // Set of favorited channel ids
function channelsLoad() {
  if (!PLUGIN_STORAGE) return
  const ord = PLUGIN_STORAGE.get(CH_ORDER_KEY, null)
  if (Array.isArray(ord) && ord.length) {
    // keep any new channels appended
    const known = new Set(CHANNELS.map(c => c.id))
    channelOrder = ord.filter(id => known.has(id)).concat(CHANNELS.map(c => c.id).filter(id => !ord.includes(id)))
  } else {
    channelOrder = CHANNELS.map(c => c.id)
  }
  const hid = PLUGIN_STORAGE.get(CH_HIDDEN_KEY, null)
  channelHidden = new Set(Array.isArray(hid) ? hid : [])
}
function channelFavsLoad() {
  if (!PLUGIN_STORAGE) return
  try { channelFavs = new Set(PLUGIN_STORAGE.get(CH_FAV_KEY, []) || []) } catch { channelFavs = new Set() }
}
function channelFavSave() {
  try { if (PLUGIN_STORAGE) PLUGIN_STORAGE.set(CH_FAV_KEY, Array.from(channelFavs || [])) } catch {}
}
function toggleChannelFav(id) {
  const n = new Set(channelFavs || [])
  n.has(id) ? n.delete(id) : n.add(id)
  channelFavs = n
  channelFavSave()
}
function channelsVisible() {
  const hidden = channelHidden || new Set()
  return (channelOrder || CHANNELS.map(c => c.id)).filter(id => !hidden.has(id))
}
function channelsSave() {
  if (!PLUGIN_STORAGE) return
  PLUGIN_STORAGE.set(CH_ORDER_KEY, channelOrder || CHANNELS.map(c => c.id))
  PLUGIN_STORAGE.set(CH_HIDDEN_KEY, Array.from(channelHidden || []))
}
// Reorder CHANNELS display list based on persisted order/hidden, used by views.
function activeChannels() {
  if (!channelOrder) channelsLoad()
  return channelsVisible().map(id => CHANNELS.find(c => c.id === id)).filter(Boolean)
}

// Global keyboard shortcuts for the TV (arrows = channel, space = power, P = pop).
function useTvKeys(onPop) {
  React.useEffect(() => {
    const handler = (e) => {
      const tag = (e.target && e.target.tagName) || ''
      if (tag === 'INPUT' || tag === 'TEXTAREA') return
      if (e.key === 'ArrowRight') { tvSetPersist({ idx: (tvState.idx + 1) % activeChannels().length }); e.preventDefault() }
      else if (e.key === 'ArrowLeft') { tvSetPersist({ idx: (tvState.idx - 1 + activeChannels().length) % activeChannels().length }); e.preventDefault() }
      else if (e.key === ' ') { tvSetPersist({ powerOn: !tvState.powerOn }); e.preventDefault() }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [onPop])
}

// ── Channel lineup — mirrors dashboard src/pages/EntertainmentPage.tsx ───────
// `page` = local HTML served JSON-enveloped by the backend; `src` = remote URL
// embedded directly.
const CHANNELS = [
  { id: 'ch1', name: 'Hackathon Anime', page: 'hackathon-anime.html' },
  { id: 'ch2', name: 'Signal', page: 'twitter-embed.html' },
  { id: 'ch3', name: 'Weather Retro', page: 'weather.html' },
  { id: 'ch4', name: 'Nous Network', page: 'nous-network-tweet.html' },
  { id: 'ch6', name: 'Vapor FM', page: 'vapor.html' },
  { id: 'ch7', name: 'Ballad of Hermes', page: 'ballad-hermes.html' },
  { id: 'ch8', name: 'Nous Promo', page: 'channel-promo-tweet.html' },
  /* Streaming services live in the channel lineup. `embed: false` marks services that
     send X-Frame-Options: DENY — they render a launch panel instead of a white iframe. */
  { id: 'ch9',  name: 'YouTube',     src: 'https://www.youtube.com/',       embed: true,  col: '#FF0000' },
  { id: 'ch10', name: 'Disney+',     src: 'https://www.disneyplus.com/',    embed: true,  col: '#113CCF' },
  { id: 'ch11', name: 'YouTube TV',  src: 'https://tv.youtube.com/',        embed: false, col: '#FF0000' },
  { id: 'ch12', name: 'Prime Video', src: 'https://www.primevideo.com/',     embed: false, col: '#00A8E1' },
  { id: 'ch13', name: 'Netflix',     src: 'https://www.netflix.com/',      embed: false, col: '#E50914' },
  { id: 'ch14', name: 'Hulu',        src: 'https://www.hulu.com/',          embed: false, col: '#1CE783' },
  { id: 'ch15', name: 'Paramount+',  src: 'https://www.paramountplus.com/',  embed: false, col: '#0064FF' },
  { id: 'ch16', name: 'HBO Max',     src: 'https://play.hbomax.com/',       embed: false, col: '#B833FF' },
  { id: 'ch17', name: 'Apple TV+',   src: 'https://tv.apple.com/',          embed: false, col: '#A2AAAD' },
  { id: 'ch18', name: 'Peacock',     src: 'https://www.peacocktv.com/',     embed: false, col: '#F4C51A' },
]

const GAMES = [
  { id: 'g1',  name: 'Pong',        file: 'pong.html',           col: '#ff71ce' },
  { id: 'g2',  name: 'Tetris',      file: 'tetris.html',         col: '#01cdfe' },
  { id: 'g3',  name: 'Space Raid',  file: 'space.html',          col: '#b967ff' },
  { id: 'g4',  name: 'Flappy Bird', src: 'https://flappybird.io', col: '#05ffa1' },
  { id: 'g5',  name: 'Snake',       file: 'snake.html',          col: '#fbbf24' },
  { id: 'g6',  name: '2048',        file: '2048.html',           col: '#f43f5e' },
  { id: 'g7',  name: 'NES',         romType: 'nes',             col: '#38bdf8' },
  { id: 'g8',  name: 'SNES',        romType: 'snes',            col: '#fb7185' },
  { id: 'g9',  name: 'Breakout',    file: 'breakout.html',       col: '#a855f7' },
  { id: 'g10', name: 'Asteroids',   file: 'asteroids.html',      col: '#e879f9' },
  { id: 'g11', name: 'Pac-Man',     file: 'pacman.html',         col: '#fbbf24' },
  { id: 'g12', name: 'Centipede',   file: 'centipede.html',      col: '#34d399' },
  { id: 'g13', name: 'Space Invaders', file: 'space-invaders.html', col: '#f43f5e' },
]

// ── asset helpers ────────────────────────────────────────────────────────────

/** Fetch a JSON-enveloped local asset and return a renderable value.
 *  text  -> the raw markup (wrapped into a blob URL by useHtmlAsset)
 *  base64 -> a data: URL (for <img>) */
async function fetchAsset(ctx, path) {
  const res = await ctx.rest(path)
  if (!res || typeof res.content !== 'string') throw new Error('bad asset payload')
  if (res.encoding === 'base64') return `data:${res.mediaType};base64,${res.content}`
  return res.content
}

/** Load a local HTML asset and expose it as a BLOB URL.
 *
 *  Deliberately NOT srcDoc: a srcDoc iframe gets an opaque (null) origin, and
 *  the X/Twitter widgets.js embeds used by half the channel lineup refuse to
 *  hydrate there — the frame just stays blank. A blob: URL inherits the
 *  creating document's origin, so third-party embed scripts load normally.
 *  Returns { url, error, loading }. */
function useHtmlAsset(ctx, path) {
  const [state, setState] = React.useState({ url: null, error: null, loading: !!path })

  React.useEffect(() => {
    if (!path) {
      setState({ url: null, error: null, loading: false })
      return
    }
    let live = true
    let objectUrl = null
    setState({ url: null, error: null, loading: true })

    fetchAsset(ctx, path)
      .then(markup => {
        if (!live) return
        objectUrl = URL.createObjectURL(new Blob([markup], { type: 'text/html' }))
        setState({ url: objectUrl, error: null, loading: false })
      })
      .catch(error => live && setState({ url: null, error: String(error), loading: false }))

    return () => {
      live = false
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [ctx, path])

  return state
}


// Error boundary so a misbehaving embed (e.g. a third-party script throwing
// inside the iframe's own context) degrades to "no signal" instead of
// crashing the whole TV pane.
class EmbedBoundary extends React.Component {
  constructor(props) { super(props); this.state = { failed: false } }
  static getDerivedStateFromError() { return { failed: true } }
  componentDidCatch() {}
  render() {
    if (this.state.failed) {
      return h('div', {
        className: 'absolute inset-0 flex items-center justify-center font-mono',
        style: { fontSize: '0.6rem', color: 'rgba(255,255,255,0.35)' } }, 'no signal')
    }
    return this.props.children
  }
}


// ── TV screen ────────────────────────────────────────────────────────────────
// The dashboard renders local channels from a same-origin URL; here the markup
// arrives over REST and is handed to the iframe as a blob: URL (see
// useHtmlAsset — blob keeps a real origin so X/YouTube embed scripts run).

// Services that block framing get an honest launch panel inside the TV screen
// instead of an iframe that renders as a white box.
function StreamLaunch({ channel }) {
  const open = () => { try { window.open(channel.src, '_blank', 'noopener') } catch {} }
  const col = channel.col || '#2083AC'
  return h('div', {
    className: 'absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 text-center',
    style: { background: 'radial-gradient(circle at 50% 40%, #14141c 0%, #000 80%)' },
  }, [
    h('div', { key: 'badge', className: 'flex items-center justify-center rounded-xl border', style: { width: 56, height: 56, borderColor: 'var(--ui-stroke-secondary)', background: col + '1f' } },
      h('span', { key: 'ini', className: 'font-mono uppercase', style: { fontSize: '0.66rem', color: col } }, channel.name.slice(0, 2))),
    h('h3', { key: 'n', className: 'font-mono uppercase', style: { fontSize: '0.78rem', letterSpacing: '0.15em', color: 'var(--ui-text-primary)' } }, channel.name),
    h('p', { key: 'd', style: { fontSize: '0.6rem', lineHeight: 1.6, color: 'var(--ui-text-tertiary)', maxWidth: 320 } },
      channel.name + ' blocks embedding, so it cannot play inside the TV. Open it in your browser and sign in — your subscription still applies.'),
    h('button', { key: 'open', type: 'button', onClick: open, className: 'rounded border px-3 py-1.5 font-mono uppercase transition-colors',
      style: { fontSize: '0.58rem', letterSpacing: '0.12em', color: 'var(--ui-text-primary)', borderColor: 'var(--ui-stroke-secondary)', background: 'rgba(32,131,172,0.14)' } },
      'Open ' + channel.name),
  ])
}

function Screen({ ctx, channel, powerOn }) {
  const asset = useHtmlAsset(ctx, powerOn && channel.page ? `/asset/page/${channel.page}` : null)
  const offAsset = useHtmlAsset(ctx, !powerOn ? '/asset/game/nous-off.html' : null)
  const [embedError, setEmbedError] = React.useState(false)
  React.useEffect(() => { setEmbedError(false) }, [asset.url, channel.id])

  // A wrapper that centers the 16:9 video inside the 16:9 screen and keeps it
  // from overflowing (YouTube's own chrome letterboxes safely within). X/Twitter
  // embeds are given a max-height + internal scroll so a tall tweet card can
  // never blow past the bezel.
  const Iframe = (src, extra) => h('div', {
    className: 'absolute inset-0 flex items-center justify-center bg-black',
    style: { overflow: 'hidden', contain: 'paint' },
  }, h('iframe', Object.assign({
    src,
    title: channel.name,
    // Fill the screen 100% and stay locked to it — no letterbox drift / overflow.
    // The wrapper clips; the iframe itself is pinned to inset-0 via the class +
    // inline width/height:100% so it always equals the screen box exactly.
    className: 'block h-full w-full border-0',
    style: {
      width: '100%',
      height: '100%',
      minWidth: '100%',
      minHeight: '100%',
      maxWidth: '100%',
      maxHeight: '100%',
      display: 'block',
      background: '#000',
    },
    // sandbox lets X/YouTube embed scripts run in a proper origin context and
    // contains them; also silences X's cross-document appendChild error.
    sandbox: 'allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-presentation',
    referrerPolicy: 'strict-origin-when-cross-origin',
    onError: () => setEmbedError(true),
    allow: 'autoplay; encrypted-media; picture-in-picture; fullscreen',
    allowFullScreen: true,
  }, extra || {})))

  const body = (() => {
    if (!powerOn) {
      return offAsset.url
        ? h('iframe', { src: offAsset.url, title: 'TV Off', className: 'absolute inset-0 h-full w-full border-0' })
        : h('div', {
            className: 'ep-off absolute inset-0 flex items-center justify-center',
            role: 'status',
            'aria-label': 'TV is off',
          }, h('span', { className: 'ep-off-label', style: { fontSize: '9px', letterSpacing: '0.5em', textIndent: '0.5em' } }, 'off'))
    }
    if (channel.src) {
      if (channel.embed === false) return h(StreamLaunch, { channel })
      return Iframe(channel.src)
    }
    if (asset.loading) {
      return h('div', { className: 'absolute inset-0 flex items-center justify-center' }, h(GlyphSpinner, {}))
    }
    if (asset.error || embedError) {
      return h('div', {
        className: 'absolute inset-0 flex items-center justify-center font-mono',
        style: { fontSize: '0.6rem', color: 'rgba(255,255,255,0.35)' } }, 'no signal')
    }
    return Iframe(asset.url)
  })()

  // Keyed by channel so each switch fades in cleanly instead of flickering.
  return h('div', {
    key: channel.id,
    className: 'absolute inset-0',
    style: {
      animation: 'hermesTvFade 260ms ease',
    },
  }, body)
}

// ── TV cabinet: bezel, screen, and the control row beneath it ────────────────
//
// The cabinet is one visual object: a gradient ink slab, a screen inset, a
// small stand, and the controls on a shared rail. Before this rewrite the
// "off" state was a labelled black box floating inside a lit bezel, and the
// OSD sat above the picture without a boundary, so it could be clipped by
// narrow channel names. Both are fixed here.

function TvCabinet({ ctx, channel, channelIdx, powerOn, onPower, size, children }) {
  // Channel-change OSD: shows for a few seconds after the channel or power changes,
  // then fades out so it never sits on top of the picture.
  const [osdOn, setOsdOn] = React.useState(false)
  const osdDisposer = React.useRef(null)
  React.useEffect(() => {
    if (!powerOn) { setOsdOn(false); return }
    setOsdOn(true)
    osdDisposer.current?.()
    // ctx.setTimeout returns a disposer, not a timer id — hold and call that.
    osdDisposer.current = ctx.setTimeout(() => setOsdOn(false), 2800)
    return () => { osdDisposer.current?.(); osdDisposer.current = null }
  }, [channel && channel.id, powerOn])

  const isStream = typeof channel?.embed === 'boolean'
  const badge = isStream ? (channel.embed ? 'in-app' : 'browser') : null

  // The bezel width is driven by tv.size (the TV's "size" setting), clamped to a
  // sane band: below the floor the picture gets unreadably small, above the
  // ceiling it pushes the guide and console off-screen. The hard 760 cap keeps
  // the bezel from out-growing the pane regardless of what the store holds.
  const bezelWidth = Math.min(Math.max(size || 880, 220), 680)
  return h('div', { className: 'mx-auto w-full min-w-0' }, [
    h('div', { key: 'bezel', className: 'ep-bezel', style: { maxWidth: bezelWidth } }, [
      h('div', { key: 'scr', className: 'ep-bezel-screen ep-bezel-screen-capped' }, [
        h(EmbedBoundary, { key: 'eb' },
          h(Screen, { key: 'c', ctx, channel, powerOn })),
        powerOn && h('div', {
          key: 'osd',
          className: 'pointer-events-none absolute',
          style: {
            top: 8, left: 8, right: 8, zIndex: 21,
            opacity: osdOn ? 1 : 0,
            transform: osdOn ? 'translateY(0)' : 'translateY(-4px)',
            transition: 'opacity 420ms ease, transform 420ms ease',
          },
        }, h('div', { className: 'ep-osd' }, [
          h('span', { key: 'ch', className: 'ep-osd-ch' }, 'CH ' + String(channelIdx + 1).padStart(2, '0')),
          h('span', { key: 'n', className: 'ep-osd-name' }, channel ? channel.name : ''),
          badge ? h('span', { key: 't', className: 'ep-osd-tag' }, badge) : null,
        ])),
        // scanlines + vignette sit over the picture but never intercept input,
        // so an embed's own buttons still work.
        powerOn ? h('div', { key: 'fx', className: 'ep-vignette', style: { pointerEvents: 'none' } }) : null,
      ]),
      h('div', { key: 'stand', className: 'ep-stand', 'aria-hidden': 'true' }),
      // The control rail lives inside the bezel so it reads as part of the TV,
      // not as an app control bar stuck under it.
      h('div', { key: 'ctl', className: 'ep-controls' }, children),
    ]),
  ])
}// ── Remote / control panel ───────────────────────────────────────────────────

function RemoteButton({ label, icon, title, onClick, tone, wide, disabled }) {
  const tones = {
    power: { bg: 'rgba(52,211,153,0.15)', bc: 'rgba(52,211,153,0.4)', fg: '#6ee7b7' },
    off: { bg: 'rgba(239,68,68,0.10)', bc: 'rgba(239,68,68,0.3)', fg: '#fca5a5' },
    primary: { bg: 'rgba(32,131,172,0.18)', bc: 'rgba(32,131,172,0.45)', fg: '#bae6fd' },
    plain: { bg: 'rgba(255,255,255,0.05)', bc: 'rgba(255,255,255,0.1)', fg: 'rgba(255,255,255,0.6)' },
  }
  const t = tones[tone] || tones.plain
  return h('button', {
    type: 'button',
    title,
    disabled,
    onClick: () => { if (!disabled) { haptic('tap'); onClick() } },
    className: 'inline-flex flex-shrink-0 select-none items-center justify-center gap-2 rounded-xl border font-mono transition-all active:scale-90 hover:brightness-125',
    style: {
      height: wide ? 44 : 40,
      minWidth: wide ? 56 : 40,
      padding: '0 14px',
      fontSize: '0.6rem',
      fontWeight: 700,
      letterSpacing: '0.1em',
      textTransform: 'uppercase',
      background: t.bg,
      borderColor: t.bc,
      color: t.fg,
      opacity: disabled ? 0.35 : 1,
      cursor: disabled ? 'not-allowed' : 'pointer',
      boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.12), 0 2px 6px rgba(0,0,0,0.4)',
    },
  }, icon ? h('span', {
    key: 'i',
    style: { fontSize: '0.85rem', lineHeight: 1 },
  }, icon) : null, label ? h('span', { key: 'l' }, label) : null)
}

// ── Channel reconfig modal ───────────────────────────────────────────────────
function EditChannels({ onClose }) {
  // local working copy of order + hidden, committed on save
  const [order, setOrder] = React.useState(() => (channelOrder ? channelOrder.slice() : CHANNELS.map(c => c.id)))
  const [hidden, setHidden] = React.useState(() => (channelHidden ? new Set(channelHidden) : new Set()))
  const move = (id, dir) => setOrder(o => {
    const i = o.indexOf(id); if (i < 0) return o
    const j = i + dir; if (j < 0 || j >= o.length) return o
    const n = o.slice(); [n[i], n[j]] = [n[j], n[i]]; return n
  })
  const toggle = id => setHidden(h => { const n = new Set(h); n.has(id) ? n.delete(id) : n.add(id); return n })
  const save = () => {
    channelOrder = order.slice()
    channelHidden = new Set(hidden)
    channelsSave()
    // keep current idx valid
    if (tvState.idx >= activeChannels().length) tvSet({ idx: 0 })
    onClose()
  }
  return h('div', {
    key: 'edit', className: 'fixed inset-0 z-50 flex items-center justify-center',
    style: { background: 'rgba(0,0,0,0.6)', backdropFilter: 'blur(4px)' },
    onClick: e => { if (e.target === e.currentTarget) onClose() },
  }, h('div', {
    className: 'w-[320px] max-h-[70vh] overflow-auto rounded-xl p-4',
    style: { background: 'rgba(18,18,24,0.98)', border: '1px solid rgba(255,255,255,0.1)' },
  }, [
    h('div', { key: 'h', className: 'mb-3 flex items-center justify-between' }, [
      h('h3', { key: 't', className: 'font-mono uppercase', style: { fontSize: '0.7rem', letterSpacing: '0.16em', color: 'var(--ui-text-primary)' } }, 'Edit Channels'),
      h('button', { key: 'x', type: 'button', onClick: onClose, className: 'rounded p-1', style: { color: 'var(--ui-text-tertiary)' } }, 'X'),
    ]),
    h('div', { key: 'list', className: 'space-y-1.5' }, order.map(id => {
      const c = CHANNELS.find(x => x.id === id); if (!c) return null
      const isHidden = hidden.has(id)
      return h('div', {
        key: id, className: 'flex items-center gap-2 rounded-md px-2 py-1.5',
        style: { background: 'rgba(255,255,255,0.03)', opacity: isHidden ? 0.45 : 1 },
      }, [
        h('span', { key: 'n', className: 'flex-1 truncate', style: { fontSize: '0.75rem', color: 'var(--ui-text-primary)' } }, c.name),
        h('button', { key: 'up', type: 'button', onClick: () => move(id, -1), title: 'Move up', className: 'rounded px-1.5', style: { fontSize: '0.7rem', color: 'var(--ui-text-tertiary)' } }, '↑'),
        h('button', { key: 'dn', type: 'button', onClick: () => move(id, 1), title: 'Move down', className: 'rounded px-1.5', style: { fontSize: '0.7rem', color: 'var(--ui-text-tertiary)' } }, '↓'),
        h('button', { key: 'f', type: 'button', onClick: () => toggleChannelFav(id), title: (channelFavs || new Set()).has(id) ? 'Unfavorite' : 'Favorite', className: 'rounded px-1.5', style: { fontSize: '0.6rem', color: (channelFavs || new Set()).has(id) ? '#fbbf24' : 'var(--ui-text-quaternary)' } }, (channelFavs || new Set()).has(id) ? '\u2605' : '\u2606'),
        h('button', { key: 'h', type: 'button', onClick: () => toggle(id), title: isHidden ? 'Show' : 'Hide', className: 'rounded px-2 py-0.5 font-mono', style: { fontSize: '0.5rem', color: isHidden ? '#8CB4CE' : 'var(--ui-text-tertiary)', border: '1px solid var(--ui-stroke-secondary)' } }, isHidden ? 'HIDDEN' : 'SHOW'),
      ])
    })),
    h('button', { key: 'save', type: 'button', onClick: save, className: 'mt-3 w-full rounded-md py-2 font-mono uppercase', style: { fontSize: '0.6rem', letterSpacing: '0.12em', background: 'rgba(32,131,172,0.18)', color: '#2083AC' } }, 'Save'),
  ]))
}

function TvGuide({ channelIdx, onSelect, onEdit }) {
  const [filter, setFilter] = React.useState('all')
  const all = activeChannels()
  const isStream = (ch) => typeof ch.embed === 'boolean'
  const favs = channelFavs || new Set()
  const groups = [
    { id: 'channels', label: 'Channels', items: all.filter(c => !isStream(c)) },
    { id: 'streaming', label: 'Streaming', items: all.filter(isStream) },
  ]
  const counts = {
    all: all.length,
    channels: groups[0].items.length,
    streaming: groups[1].items.length,
    fav: all.filter(c => favs.has(c.id)).length,
  }
  const filters = [
    { id: 'all', label: 'All' },
    { id: 'channels', label: 'Channels' },
    { id: 'streaming', label: 'Streaming' },
    { id: 'fav', label: 'Favorites' },
  ]

  // A row is a real list entry, not a pill: full width, a numbered index, the
  // channel name that ellipsizes instead of clipping, and a badge only where
  // the channel is a streaming service. The active row is aria-current, so
  // keyboard users get the same signal as the visuals.
  const row = (ch) => {
    const i = all.indexOf(ch)
    if (i < 0) return null
    return h('button', {
      key: ch.id,
      type: 'button',
      title: ch.name,
      onClick: () => { haptic('tap'); onSelect(i) },
      'aria-current': channelIdx === i ? 'true' : 'false',
      className: 'ep-guide-row',
    }, [
      h('span', { key: 'n', className: 'ep-guide-num' }, String(i + 1).padStart(2, '0')),
      h('span', { key: 'm', className: 'ep-guide-name' }, ch.name),
      isStream(ch)
        ? h('span', {
            key: 's',
            className: 'ep-guide-tag',
            'data-mode': ch.embed ? 'embed' : 'browser',
            title: ch.embed ? 'Embeds in-app' : 'Opens in your browser',
          }, ch.embed ? 'in-app' : 'browser')
        : null,
      h('button', {
        key: 'f',
        type: 'button',
        'aria-label': (favs.has(ch.id) ? 'Remove favorite from ' : 'Favorite ') + ch.name,
        'aria-pressed': favs.has(ch.id) ? 'true' : 'false',
        onClick: (e) => { e.stopPropagation(); haptic('tap'); toggleChannelFav(ch.id) },
        className: 'ep-guide-star',
      }, favs.has(ch.id) ? '\u2605' : '\u2606'),
    ])
  }

  const visibleGroups = filter === 'fav'
    ? [{ id: 'fav', label: 'Favorites', items: all.filter(c => favs.has(c.id)) }]
    : filter === 'all' ? groups : groups.filter(g => g.id === filter)

  // Nothing favored yet is not an error — say what to do rather than an empty box.
  if (filter === 'fav' && counts.fav === 0) {
    return h('div', { className: 'ep-guide mt-4' }, [
      h('div', { key: 'hd', className: 'ep-guide-head' }, [
        h('span', { key: 't', className: 'ep-guide-label' }, 'TV Guide'),
        h('span', { key: 'c', className: 'ep-guide-count' }, '0 favorites'),
      ]),
      h('div', { key: 'empty', className: 'ep-guide-empty' },
        'No favorites yet. Hover a channel row and tap the star to keep the channels you actually watch here.'),
    ])
  }

  return h('div', { className: 'ep-guide mt-4' }, [
    h('div', { key: 'hd', className: 'ep-guide-head' }, [
      h('h2', { key: 't', className: 'ep-guide-label', style: { fontSize: '10px' } }, 'TV Guide'),
      h('span', { key: 'c', className: 'ep-guide-count' },
        all.length + ' channels · ' + counts.fav + ' favorited'),
      // Edit entry point, same route as before, but labelled so it isn't
      // mistaken for a filter chip.
      h('button', {
        key: 'edit', type: 'button', onClick: () => { haptic('tap'); if (onEdit) onEdit() },
        title: 'Reorder or hide channels',
        className: 'ep-guide-toggle',
      }, 'Edit channels'),
    ]),
    h('div', { key: 'filters', className: 'ep-guide-filters' }, [
      filters.map(f => h('button', {
        key: f.id, type: 'button', 'aria-pressed': filter === f.id ? 'true' : 'false',
        onClick: () => { haptic('tap'); setFilter(f.id) },
        className: 'ep-guide-pill',
      }, f.label, h('span', { key: 'k', className: 'ep-guide-count' }, String(counts[f.id])))),
    ]),
    h('div', { key: 'rows', className: 'ep-guide-body' },
      visibleGroups.length
        ? visibleGroups.map(g => h('div', { key: g.id, className: 'ep-guide-group' }, [
            h('div', { key: 'lbl', className: 'ep-guide-group-label' },
              g.label + '  ·  ' + g.items.length),
            h('div', { key: 'list', className: 'ep-guide-list' }, g.items.map(row)),
          ]))
        : h('div', { key: 'empty', className: 'ep-guide-empty' }, 'No channels in this view.')),
  ])
}// ── NousBoy games console ────────────────────────────────────────────────────

function GamesConsole({ ctx }) {
  const [activeId, setActiveId] = React.useState('g1')
  const [on, setOn] = React.useState(false)
  const [consoleMode, setConsoleMode] = React.useState('nousboy')   // 'nousboy' | 'snes'
  const game = GAMES.find(g => g.id === activeId) || GAMES[0]
  const asset = useHtmlAsset(ctx, on && game.file ? `/asset/game/${game.file}` : null)

  // NES/SNES emulator state
  const [romType, setRomType] = React.useState(null)   // 'nes' | 'snes' | null
  const [romFile, setRomFile] = React.useState(null)   // File object from picker
  const [emulatorUrl, setEmulatorUrl] = React.useState(null)

  // When switching to a romType game, prepare the emulator
  React.useEffect(() => {
    if (on && game.romType) {
      setRomType(game.romType)
      setEmulatorUrl(null)
      setRomFile(null)
    } else {
      setRomType(null)
      setEmulatorUrl(null)
      setRomFile(null)
    }
  }, [on, game.romType])

  // Build emulator HTML for NES or SNES via EmulatorJS.
  // `romType` is our own label ('nes' | 'snes'); EmulatorJS needs a real core
  // name, so map it. Valid cores (from the CDN's cores.json): NES = fceumm /
  // nestopia, SNES = snes9x. Passing 'nes'/'snes' verbatim loads nothing.
  const EJS_CORES = { nes: 'fceumm', snes: 'snes9x' }
  function buildEmulatorHtml(romType, file) {
    const core = EJS_CORES[romType] || 'fceumm'
    const romUrl = URL.createObjectURL(file)
    const romName = file.name.replace(/\.[^.]+$/, '')
    return `<!doctype html>
<html><head><meta charset="utf-8"><style>
  *{margin:0;padding:0;box-sizing:border-box}
  html,body{width:100%;height:100%;background:#000;overflow:hidden}
  #game{width:100%;height:100%}
</style></head><body>
<div id="game"></div>
<script>
  window.EJS_player = '#game';
  window.EJS_core = '${core}';
  window.EJS_gameUrl = '${romUrl}';
  window.EJS_gameName = '${romName}';
  window.EJS_pathtodata = 'https://cdn.emulatorjs.org/stable/data/';
  window.EJS_startOnLoaded = true;
  window.EJS_fullscreenOnLoaded = false;
  const s = document.createElement('script');
  s.src = 'https://cdn.emulatorjs.org/stable/data/loader.js';
  s.onerror = () => { document.body.innerHTML = '<div style="display:flex;align-items:center;justify-content:center;height:100vh;color:#fca5a5;font-family:system-ui">EmulatorJS runtime unavailable — check network</div>'; };
  document.head.appendChild(s);
</script></body></html>`
  }

  // Dispatch a synthetic key stroke to the active screen so the emulator / ROM
  // (or the page's own handlers) receive it — this is what the on-screen D-pad
  // and A/B buttons drive. Tries the iframe document first, then falls back to
  // the host window (covers the local HTML games + the NES/SNES cores).
  function sendGameKey(key) {
    haptic('tap')
    const target = document.activeElement && document.activeElement.tagName === 'IFRAME'
      ? document.activeElement.contentDocument || document.activeElement
      : document
    const fire = (el) => {
      try {
        el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
        el.dispatchEvent(new KeyboardEvent('keyup', { key, bubbles: true }))
      } catch { /* cross-origin iframe — ignore */ }
    }
    fire(target)
  }

  // On-screen controller button factory (D-pad + A/B).
  const PadBtn = ({ label, title, onClick, tone, style }) => h('button', {
    type: 'button',
    title,
    onClick,
    className: 'flex items-center justify-center select-none rounded-lg border font-mono font-bold transition-all active:scale-90',
    style: Object.assign({
      width: 44, height: 44, fontSize: '1rem',
      background: 'rgba(255,255,255,0.05)',
      borderColor: 'rgba(255,255,255,0.12)',
      color: 'rgba(255,255,255,0.85)',
      cursor: 'pointer',
      boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.10), 0 2px 6px rgba(0,0,0,0.4)',
    }, style || {}),
  }, label)

  const offAsset = useHtmlAsset(ctx, !on ? '/asset/game/nous-off.html' : null)
  const body = !on
    ? (offAsset.url
      ? h('iframe', { src: offAsset.url, title: 'Nous Boy Off', className: 'absolute inset-0 h-full w-full border-0' })
      : h('div', { className: 'absolute inset-0 flex items-center justify-center font-mono', style: { background: '#0d1210', fontSize: '0.6rem', letterSpacing: '0.4em', color: 'rgba(158,255,190,0.25)' } }, 'press start'))
    : game.src
      ? h('iframe', { src: game.src, title: game.name, className: 'absolute inset-0 h-full w-full border-0' })
      : game.romType && romFile
        ? h('iframe', {
            src: emulatorUrl,
            title: game.name,
            className: 'absolute inset-0 h-full w-full border-0',
            sandbox: 'allow-scripts allow-same-origin allow-forms',
          })
        : game.romType && !romFile
          ? h('div', {
              className: 'absolute inset-0 flex flex-col items-center justify-center gap-3 font-mono',
              style: { background: '#0d1210', color: 'rgba(158,255,190,0.5)', fontSize: '0.6rem' },
            }, [
              h('span', { style: { fontSize: '0.7rem', color: 'rgba(158,255,190,0.8)' } }, game.name + ' — select ROM'),
              h('button', {
                type: 'button',
                onClick: () => {
                  const input = document.createElement('input')
                  input.type = 'file'
                  input.accept = romType === 'nes' ? '.nes,.zip' : '.sfc,.smc,.fig,.swc,.bsx'
                  input.onchange = () => {
                    const f = input.files && input.files[0]
                    if (!f) return
                    setRomFile(f)
                    const html = buildEmulatorHtml(romType, f)
                    const url = URL.createObjectURL(new Blob([html], { type: 'text/html' }))
                    setEmulatorUrl(url)
                  }
                  input.click()
                },
                className: 'rounded-md border border-(--ui-stroke-secondary) px-3 py-1 text-xs text-(--ui-text-secondary) hover:text-foreground',
              }, 'load ROM'),
            ])
          : asset.loading
            ? h('div', { className: 'absolute inset-0 flex items-center justify-center' }, h(GlyphSpinner, {}))
            : asset.error
              ? h('div', {
                  className: 'absolute inset-0 flex items-center justify-center font-mono',
                  style: { fontSize: '0.6rem', color: '#fca5a5' },
                }, 'cartridge error')
              : h('iframe', { src: asset.url, title: game.name, className: 'absolute inset-0 h-full w-full border-0' })

  // Mode switch: Nous Boy (local HTML games) vs SNES (emulator ROMs).
  if (consoleMode === 'snes') {
    return h('div', { className: 'mx-auto mt-6 w-full', style: { maxWidth: 720 } }, [
      h('div', { key: 'mode', className: 'mb-3 flex items-center justify-center gap-2' }, [
        ModeBtn({ key: 'nousboy', active: consoleMode === 'nousboy', label: 'Nous Boy', onClick: () => setConsoleMode('nousboy') }),
        ModeBtn({ key: 'snes', active: consoleMode === 'snes', label: 'SNES', onClick: () => setConsoleMode('snes') }),
      ]),
      h(SnesGame, { key: 'snes' }),
    ])
  }

  return h('div', { className: 'mx-auto mt-6 w-full min-w-0', style: { maxWidth: 420 } }, [
    h('div', { key: 'mode', className: 'mb-3 flex items-center justify-center gap-2' }, [
      ModeBtn({ key: 'nousboy', active: consoleMode === 'nousboy', label: 'Nous Boy', onClick: () => setConsoleMode('nousboy') }),
      ModeBtn({ key: 'snes', active: consoleMode === 'snes', label: 'SNES', onClick: () => setConsoleMode('snes') }),
    ]),
    h('div', {
      key: 'shell',
      className: 'relative',
      style: {
        borderRadius: 24,
        background: 'rgba(14,16,20,0.75)',
        backdropFilter: 'blur(18px) saturate(140%)',
        WebkitBackdropFilter: 'blur(18px) saturate(140%)',
        border: '1px solid rgba(255,255,255,0.08)',
        boxShadow: '0 18px 50px rgba(0,0,0,0.5), inset 0 1px 0 rgba(255,255,255,0.10)',
        padding: '16px',
      },
    }, [
      h('div', {
        key: 'hd',
        className: 'mb-3 flex items-center justify-between',
      }, [
        h('span', {
          key: 't',
          className: 'font-mono font-bold uppercase',
          style: { fontSize: '0.6rem', letterSpacing: '0.4em', color: 'rgba(255,255,255,0.6)' },
        }, 'NousBoy'),
        h(RemoteButton, { key: 'p', label: on ? 'on' : 'off', title: 'Power', tone: on ? 'power' : 'off', onClick: () => setOn(v => !v) }),
      ]),
      // screen housing — dark olive bezel
      h('div', {
        key: 'bez',
        className: 'relative',
        style: {
          borderRadius: 14,
          background: '#20261f',
          padding: 14,
          boxShadow: 'inset 0 2px 10px rgba(0,0,0,0.85), inset 0 0 0 1px rgba(255,255,255,0.05)',
        },
      }, h('div', {
        className: 'relative overflow-hidden rounded bg-black ep-console-screen',
        style: { aspectRatio: '4 / 3', maxHeight: 'min(46vh, 420px)' },
      }, body)),
      // Cartridge bar: full names, not first words, because several games share
      // a leading word (Space Raid / Space Invaders, Pac-Man / 2048 et al.) and
      // the buttons were indistinguishable by label alone. Scrollable so the
      // bar never widens the page.
      h('div', { key: 'carts', className: 'ep-cart-bar',
        style: { scrollbarWidth: 'thin', scrollbarColor: `${game.col || '#8CB4CE'}33 transparent` } },
        GAMES.map(g =>
          h('button', { key: g.id, type: 'button', title: g.name,
            'aria-label': 'Play ' + g.name,
            'aria-current': activeId === g.id ? 'true' : 'false',
            onClick: () => { haptic('tap'); setActiveId(g.id) },
            className: 'ep-cart flex-shrink-0',
            style: {
              minWidth: 76, maxWidth: 132, height: 34, borderRadius: 4, cursor: 'pointer',
              padding: '0 8px',
              background: `linear-gradient(135deg, ${g.col || '#8CB4CE'}33, ${g.col || '#8CB4CE'}66)`,
              border: `1.5px solid ${activeId === g.id ? (g.col || '#8CB4CE') : `${g.col || '#8CB4CE'}44`}`,
              boxShadow: activeId === g.id ? `0 0 8px ${g.col || '#8CB4CE'}33` : 'none',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
            },
          },
            h('span', { style: { fontSize: '10px', fontFamily: 'monospace', fontWeight: 'bold', color: g.col || '#8CB4CE', letterSpacing: '0.02em', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: 110 } }, g.name)
          )
        )),
      h('div', {
        key: 'pad',
        className: 'mt-3 flex items-center justify-between gap-3',
      }, [
        // D-pad (left cluster)
        h('div', {
          key: 'dpad',
          className: 'relative',
          role: 'group',
          'aria-label': 'Directional pad',
          style: { width: 132, height: 132 },
        }, [
          h(PadBtn, { key: 'u', label: '▲', title: 'Up', 'aria-label': 'Up', onClick: () => sendGameKey('ArrowUp'), style: { position: 'absolute', top: 0, left: 44 } }),
          h(PadBtn, { key: 'l', label: '◀', title: 'Left', 'aria-label': 'Left', onClick: () => sendGameKey('ArrowLeft'), style: { position: 'absolute', top: 44, left: 0 } }),
          h(PadBtn, { key: 'c', label: '', title: 'Center', onClick: () => {}, style: { position: 'absolute', top: 44, left: 44, background: 'rgba(255,255,255,0.02)', borderColor: 'rgba(255,255,255,0.06)', cursor: 'default' } }),
          h(PadBtn, { key: 'r', label: '▶', title: 'Right', 'aria-label': 'Right', onClick: () => sendGameKey('ArrowRight'), style: { position: 'absolute', top: 44, left: 88 } }),
          h(PadBtn, { key: 'd', label: '▼', title: 'Down', 'aria-label': 'Down', onClick: () => sendGameKey('ArrowDown'), style: { position: 'absolute', top: 88, left: 44 } }),
        ]),
        // A / B face buttons (right cluster)
        h('div', {
          key: 'ab',
          className: 'flex items-center gap-3',
          role: 'group',
          'aria-label': 'Game face buttons',
        }, [
          h(PadBtn, { key: 'b', label: 'B', title: 'B', 'aria-label': 'B button', onClick: () => sendGameKey('b'), style: { background: 'rgba(248,113,113,0.16)', borderColor: 'rgba(248,113,113,0.45)', color: '#fca5a5' } }),
          h(PadBtn, { key: 'a', label: 'A', title: 'A', 'aria-label': 'A button', onClick: () => sendGameKey('a'), style: { background: 'rgba(74,222,128,0.16)', borderColor: 'rgba(74,222,128,0.45)', color: '#bbf7d0' } }),
        ]),
      ]),
      h('div', {
        key: 'hint',
        className: 'mt-2 text-center font-mono',
        style: { fontSize: '0.55rem', color: 'var(--ui-text-tertiary)' },
      }, 'click the screen first, then use the pad / A·B or arrows / WASD / space'),
    ]),
  ])
}

// Console mode switcher (Nous Boy <-> SNES) used inside GamesConsole.
// `key` is required by callers: two ModeBtn elements sit as siblings in an
// array, and React needs a unique key per child or it warns (and remounts).
const ModeBtn = ({ active, label, onClick, key }) => h('button', {
  key,
  type: 'button',
  onClick: () => { haptic('tap'); onClick() },
  className: 'rounded-full border px-4 py-1 font-mono transition-colors',
  style: {
    fontSize: '0.6rem',
    letterSpacing: '0.12em',
    textTransform: 'uppercase',
    background: active ? 'rgba(32,131,172,0.16)' : 'transparent',
    borderColor: active ? 'rgba(32,131,172,0.5)' : 'rgba(255,255,255,0.12)',
    color: active ? 'var(--ui-text-primary)' : 'var(--ui-text-tertiary)',
    cursor: 'pointer',
  },
}, label)

// ── SNES emulator (ported from the standalone snes-emulator plugin) ───────────
// Roms stay local; the live emulator is "parked" in a hidden iframe so leaving
// the Games tab does not destroy the session. Cross-origin, so the D-pad/A·B
// synthetic keys can't reach it — click the emulator and use physical keys.
let snesParkingLot = null
let snesPlayerFrame = null

function SnesGame({}) {
  const slotRef = React.useRef(null)
  const [romName, setRomName] = React.useState('')

  function ensureFrame() {
    if (snesPlayerFrame) return snesPlayerFrame
    const lot = document.createElement('div')
    lot.style.cssText = 'position:fixed;left:-10000px;top:-10000px;width:1px;height:1px;overflow:hidden;visibility:hidden;pointer-events:none;'
    const frame = document.createElement('iframe')
    frame.title = 'SNES emulator'
    frame.setAttribute('sandbox', 'allow-scripts allow-same-origin')
    frame.className = 'h-full w-full border-0'
    frame.srcdoc = `<!doctype html><html><head><meta charset="utf-8"><style>
      :root{color-scheme:dark}*{box-sizing:border-box}body{margin:0;min-height:100vh;background:#111827;color:#e5e7eb;font-family:system-ui,sans-serif}
      #setup{min-height:100vh;display:grid;place-items:center;padding:24px}.card{width:min(620px,100%);padding:28px;border:1px solid #374151;border-radius:14px;background:#172033}
      h2{margin:0 0 10px;font-size:22px}p{color:#b7c0d1;line-height:1.5}label{display:block;margin:22px 0 8px;font-size:14px;color:#cbd5e1}
      input{width:100%;padding:12px;border:1px solid #4b5563;border-radius:8px;background:#0f172a;color:#e5e7eb}
      .note{margin-top:18px;font-size:12px;color:#94a3b8}.error{color:#fca5a5;min-height:18px;margin-top:10px}#game{width:100vw;height:100vh}</style></head><body>
      <div id="setup"><main class="card"><h2>Load your SNES ROM</h2><p>Select a legally obtained Super Nintendo ROM from your computer. The emulator stays alive when you leave this tab, so its session continues when you return.</p>
      <label for="rom">.sfc or .smc file</label><input id="rom" type="file" accept=".sfc,.smc,.fig,.swc,.bsx"><div id="error" class="error"></div>
      <p class="note">The ROM stays local to this embedded emulator. It is not uploaded or saved by Hermes.</p></main></div>
      <script>const error=document.getElementById('error');
      function launch(file){const g=document.createElement('div');g.id='game';document.body.replaceChildren(g);
      window.EJS_player='#game';window.EJS_core='snes9x';window.EJS_gameUrl=URL.createObjectURL(file);
      window.EJS_gameName=file.name.replace(/\\.[^.]+$/,'');
      window.EJS_pathtodata='https://cdn.emulatorjs.org/stable/data/';window.EJS_startOnLoaded=true;window.EJS_fullscreenOnLoaded=false;
      const l=document.createElement('script');l.src='https://cdn.emulatorjs.org/stable/data/loader.js';
      l.onerror=()=>{document.body.innerHTML='<div id="setup"><main class="card"><h2>Emulator runtime unavailable</h2><p>EmulatorJS could not load. Check your network connection and try again.</p></main></div>'};
      document.head.appendChild(l);}
      document.getElementById('rom').addEventListener('change',e=>{const f=e.target.files&&e.target.files[0];if(!f)return;
      if(!/\\.(sfc|smc|fig|swc|bsx)$/i.test(f.name)){error.textContent='Choose an SNES ROM with a supported extension (.sfc or .smc recommended).';return;}
      parent.postMessage({type:'hermes-snes-loaded',name:f.name},'*');launch(f);});</script></body></html>`
    lot.appendChild(frame)
    document.body.appendChild(lot)
    snesParkingLot = lot
    snesPlayerFrame = frame
    return frame
  }

  // Forward an on-screen control press into the emulator iframe. The iframe is
  // same-origin (blob/srcdoc), so we can inject a listener that replays the key
  // as a real KeyboardEvent on its own document — that's what makes the D-pad /
  // A·B actually drive SNES (physical keys also still work if you click in).
  function sendKey(key) {
    haptic('tap')
    const frame = snesPlayerFrame
    if (frame && frame.contentWindow) {
      try { frame.contentWindow.postMessage({ type: 'hermes-snes-key', key }, '*') } catch { /* ignore */ }
    }
  }

  React.useEffect(() => {
    const frame = ensureFrame()
    slotRef.current && slotRef.current.appendChild(frame)
    // Inject the key-forwarder into the iframe document (same-origin blob).
    const inject = () => {
      try {
        const doc = frame.contentDocument
        if (doc && !doc.getElementById('hermes-key-fwd')) {
          const s = doc.createElement('script')
          s.id = 'hermes-key-fwd'
          s.textContent = "window.addEventListener('message',function(e){if(e.data&&e.data.type==='hermes-snes-key'){var k=e.data.key;document.dispatchEvent(new KeyboardEvent('keydown',{key:k,bubbles:true}));setTimeout(function(){document.dispatchEvent(new KeyboardEvent('keyup',{key:k,bubbles:true}))},90);}});"
          doc.body.appendChild(s)
        }
      } catch { /* cross-origin before load — ignore */ }
    }
    frame.addEventListener('load', inject)
    inject()
    const receive = (e) => { if (e.data && e.data.type === 'hermes-snes-loaded') setRomName(e.data.name || '') }
    window.addEventListener('message', receive)
    return () => {
      frame.removeEventListener('load', inject)
      window.removeEventListener('message', receive)
      if (snesParkingLot && frame.parentElement !== snesParkingLot) snesParkingLot.appendChild(frame)
    }
  }, [])

  const Pad = ({ label, title, onClick, style }) => h('button', {
    type: 'button', title, onClick,
    className: 'flex items-center justify-center select-none rounded-lg border font-mono font-bold transition-all active:scale-90',
    style: Object.assign({ width: 44, height: 44, fontSize: '1rem', background: 'rgba(255,255,255,0.05)', borderColor: 'rgba(255,255,255,0.12)', color: 'rgba(255,255,255,0.85)', cursor: 'pointer', boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.10), 0 2px 6px rgba(0,0,0,0.4)' }, style || {}),
  }, label)

  return h('div', { className: 'mx-auto mt-6 w-full', style: { maxWidth: 720 } }, [
    h('div', { key: 'hd', className: 'mb-3 flex items-center justify-between' }, [
      h('span', { key: 't', className: 'font-mono font-bold uppercase', style: { fontSize: '0.6rem', letterSpacing: '0.4em', color: 'rgba(255,255,255,0.6)' } }, 'SNES'),
      h('span', { key: 'r', className: 'font-mono', style: { fontSize: '0.55rem', color: 'var(--ui-text-tertiary)' } }, romName ? 'playing: ' + romName : 'load a .sfc / .smc ROM'),
    ]),
    h('div', { key: 'slot', ref: slotRef, className: 'relative overflow-hidden rounded border border-(--ui-stroke-secondary)', style: { aspectRatio: '4 / 3', background: '#000' } }),
    h('div', { key: 'pad', className: 'mt-3 flex items-center justify-between gap-3' }, [
      h('div', { key: 'dpad', className: 'relative', style: { width: 132, height: 132 } }, [
        h(Pad, { key: 'u', label: '▲', title: 'Up', onClick: () => sendKey('ArrowUp'), style: { position: 'absolute', top: 0, left: 44 } }),
        h(Pad, { key: 'l', label: '◀', title: 'Left', onClick: () => sendKey('ArrowLeft'), style: { position: 'absolute', top: 44, left: 0 } }),
        h(Pad, { key: 'c', label: '', title: 'Center', onClick: () => {}, style: { position: 'absolute', top: 44, left: 44, background: 'rgba(255,255,255,0.02)', borderColor: 'rgba(255,255,255,0.06)', cursor: 'default' } }),
        h(Pad, { key: 'r', label: '▶', title: 'Right', onClick: () => sendKey('ArrowRight'), style: { position: 'absolute', top: 44, left: 88 } }),
        h(Pad, { key: 'd', label: '▼', title: 'Down', onClick: () => sendKey('ArrowDown'), style: { position: 'absolute', top: 88, left: 44 } }),
      ]),
      h('div', { key: 'ab', className: 'flex items-center gap-3' }, [
        h(Pad, { key: 'b', label: 'B', title: 'B', onClick: () => sendKey('x'), style: { background: 'rgba(248,113,113,0.16)', borderColor: 'rgba(248,113,113,0.45)', color: '#fca5a5' } }),
        h(Pad, { key: 'a', label: 'A', title: 'A', onClick: () => sendKey('z'), style: { background: 'rgba(74,222,128,0.16)', borderColor: 'rgba(74,222,128,0.45)', color: '#bbf7d0' } }),
      ]),
    ]),
    h('p', { key: 'note', className: 'mt-2 text-center font-mono', style: { fontSize: '0.52rem', color: 'var(--ui-text-tertiary)' } }, 'on-screen pad / A·B drive SNES; leaving this tab parks the live emulator'),
  ])
}

// ── TV & Games tab ───────────────────────────────────────────────────────────

function TvRemote({ ctx, channel, channelIdx, powerOn, onPower, onSelect, channels, extra }) {
  const idx = channelIdx
  const ch = channel || channels[idx] || channels[0]
  const select = i => onSelect(((i % channels.length) + channels.length) % channels.length)
  return h('div', { key: 'remote', className: 'px-3 pb-3' }, [
    h('div', { key: 'row', className: 'flex items-center justify-center gap-2' }, [
      h(RemoteButton, { key: 'p', icon: 'PWR', title: 'Power', tone: powerOn ? 'power' : 'off', onClick: onPower }),
      h(RemoteButton, { key: 'prev', icon: 'PREV', title: 'Prev', onClick: () => select(idx - 1), disabled: !powerOn }),
      h(RemoteButton, { key: 'ch', icon: 'T', title: ch ? ch.name : '', tone: 'primary', wide: true, label: powerOn ? String(idx + 1).padStart(2, '0') : 'off', onClick: () => {}, disabled: !powerOn }),
      h(RemoteButton, { key: 'next', icon: 'NEXT', title: 'Next', onClick: () => select(idx + 1), disabled: !powerOn }),
    ]),
    h('div', { key: 'pills', className: 'mt-2 flex flex-wrap items-center gap-1 overflow-x-auto', style: { scrollbarWidth: 'none' } },
      channels.map((c, i) => h('button', {
        key: c.id, type: 'button', title: c.name, onClick: () => select(i),
        className: 'flex-shrink-0 rounded-full border font-mono transition-transform active:scale-95',
        style: {
          height: 24, padding: '0 8px', fontSize: '0.5rem', fontWeight: 700,
          background: idx === i ? 'rgba(32,131,172,0.22)' : 'rgba(255,255,255,0.04)',
          borderColor: idx === i ? 'rgba(32,131,172,0.55)' : 'rgba(255,255,255,0.08)',
          color: idx === i ? '#e9d5ff' : 'rgba(255,255,255,0.4)',
        },
      }, String(i + 1).padStart(2, '0')))),
    extra || null,
  ])
}

function TvView({ ctx, activeTab, onUseCurrentAsDefault }) {
  // Use the shared TV store so the floating mini-player stays in sync.
  const tv = tvUse()
  const channels = activeChannels()
  const idx = tv.idx
  const powerOn = tv.powerOn
  const tvSize = tv.size
  const channel = channels[idx] || channels[0]
  const select = i => tvSetPersist({ idx: ((i % channels.length) + channels.length) % channels.length })

  // Clamp a stale index when the visible lineup shrinks (channels hidden/reordered),
  // otherwise the screen, the guide and the remote readout disagree.
  React.useEffect(() => {
    if (idx >= channels.length) tvSetPersist({ idx: 0 })
  }, [channels.length, idx])

  // Pop the TV out as a floating, draggable card above the workspace. The shell
  // owns drag + position persistence. We capture the disposer so the X button
  // can unregister (close) it. Guard against double-register.
  const popOut = React.useCallback(() => {
    if (tvState.floating) return
    try {
      const prefs = loadPrefs()
      const size = prefs.popoutSize || 420
      const collapsed = !!prefs.popoutCollapsed
      const dispose = ctx.register({
        id: 'floating-tv',
        area: 'panes',
        title: 'TV',
        data: { placement: 'floating', anchor: 'bottom-right', width: String(size) + 'px', height: collapsed ? '44px' : 'min(78vh, 720px)' },
        render: () => h(FloatingTv, { ctx }),
      })
      floatingDispose = dispose
      tvSet({ floating: true, floatingCollapsed: collapsed })
      haptic('tap')
    } catch { /* already registered */ }
  }, [])

  // Keyboard shortcuts: arrows = channel, space = power, P = pop-out.
  useTvKeys(popOut)

  const closeFloating = React.useCallback(() => {
    try { floatingDispose && floatingDispose() } catch { /* ignore */ }
    floatingDispose = null
    tvSet({ floating: false })
  }, [])

  // The pane owns the tab strip (it sits above the scroll body so it can never
  // scroll away or be clipped). TvView must NOT render its own strip — doing so
  // drew a duplicate row of the same 5 tabs under the pane's header, which read
  // as a broken tab bar and duplicated click targets. `tab` only mirrors the
  // pane's current tab so this view knows what it is rendering.
  const [tab, setTabState] = React.useState(() => activeTab || 'tv')
  // Keep the strip honest if the pane navigates to this tab from elsewhere
  // (⌘K, sidebar, hotkey) — the prop wins over local state.
  React.useEffect(() => { if (activeTab && activeTab !== tab) setTabState(activeTab) }, [activeTab])
  const [editing, setEditing] = React.useState(false)

  // The pane owns the tab strip (it sits above the scroll body so it can never
  // scroll away or be clipped). TvView must NOT render its own strip — doing so
  // drew a duplicate row of the same 5 tabs under the pane's header, which read
  // as a broken tab bar and duplicated click targets.
  return h('div', { className: 'flex h-full min-h-0 flex-col' }, [
    h(ScrollArea, { className: 'min-h-0 flex-1' },
      h('div', { className: 'ep-tv-body' }, [
        h('div', { key: 'stage', className: 'ep-tv-stage' },
          h(TvCabinet, {
            key: 'tv',
            ctx,
            channel,
            channelIdx: idx,
            powerOn,
            size: tvSize,
            onPower: () => tvSetPersist({ powerOn: !tvState.powerOn }),
          }, h(TvRemote, {
            key: 'remote',
            ctx,
            channel,
            channelIdx: idx,
            powerOn,
            onPower: () => tvSetPersist({ powerOn: !tvState.powerOn }),
            onSelect: select,
            channels,
          }))),
        h('div', { key: 'g', className: 'ep-tv-guide mx-auto w-full' },
          h(TvGuide, { channelIdx: idx, onSelect: select, onEdit: () => setEditing(true) })),
        h(GamesConsole, { key: 'gb', ctx }),
        editing ? h(EditChannels, { key: 'edit', onClose: () => setEditing(false) }) : null,
      ]),
    ),
  ])
}

// Floating mini-player — a draggable card above the workspace. Reads the shared
// TV store so it mirrors the main pane's channel/power. Has its own X to close.
function FloatingTv({ ctx }) {
  const tv = tvUse()
  const channels = activeChannels()
  const idx = tv.idx
  const powerOn = tv.powerOn
  const ch = channels[idx] || channels[0]
  const gameMode = tv.floatingMode === 'game'
  const select = i => tvSetPersist({ idx: ((i % channels.length) + channels.length) % channels.length })
  // Mirror the clamp in TvView so hiding the watched channel can't leave the
  // mini-player pointing past the end of the visible lineup.
  React.useEffect(() => {
    if (idx >= channels.length) tvSetPersist({ idx: 0 })
  }, [channels.length, idx])
  // Show the current Spotify track in the mini-player header while you code.
  const nowQ = useQuery({
    queryKey: [ID, 'floating', 'spotify', 'now'],
    queryFn: () => ctx.rest('/spotify/now-playing'),
    retry: false,
    refetchInterval: 10000,
  })
  const nowData = nowQ.data || {}
  const nowTrack = nowData.track || nowData.item || null
  const nowArtists = nowTrack ? (Array.isArray(nowTrack.artists) ? nowTrack.artists.map(a => (typeof a === 'string' ? a : a.name)) : []) : []
  const close = () => {
    try { floatingDispose && floatingDispose() } catch { /* ignore */ }
    floatingDispose = null
    tvSet({ floating: false })
  }
  const toggleMode = () => tvSet({ floatingMode: gameMode ? 'tv' : 'game' })
  const collapsed = tv.floatingCollapsed
  const toggleCollapse = () => tvSet({ floatingCollapsed: !collapsed })

  return h('div', {
    className: 'flex h-full flex-col',
    style: { background: 'rgba(8,8,12,0.98)', borderRadius: 12, overflow: 'hidden', border: '1px solid rgba(255,255,255,0.08)' },
  }, [
    // custom close bar — the shell header above is the drag handle; we only
    // need an X to dismiss (the shell has no close, only a collapse chevron).
    h('div', {
      key: 'hdr',
      className: 'flex items-center justify-between gap-2 px-2 py-1',
      style: { borderBottom: '1px solid rgba(255,255,255,0.06)' },
    }, [
      h('div', { key: 'np', className: 'min-w-0 flex-1 truncate', style: { fontSize: '0.58rem', color: 'var(--ui-text-tertiary)', letterSpacing: '0.04em' } },
        nowTrack ? nowTrack.name + (nowArtists.length ? ' — ' + nowArtists.join(', ') : '') : (gameMode ? 'GAME' : 'TV · ' + ch.name)),
      h('button', {
        key: 'mode', type: 'button', onClick: toggleMode, title: gameMode ? 'Switch to TV' : 'Switch to Game',
        className: 'rounded p-1 transition-colors',
        style: { color: 'var(--ui-text-tertiary)', fontSize: '0.65rem' },
        onPointerDown: e => e.stopPropagation(),
      }, gameMode ? 'T' : 'G'),
      h('button', {
        key: 'collapse', type: 'button', onClick: toggleCollapse, title: collapsed ? 'Expand' : 'Collapse',
        className: 'rounded p-1 transition-colors',
        style: { color: 'var(--ui-text-tertiary)', fontSize: '0.7rem' },
        onPointerDown: e => e.stopPropagation(),
      }, collapsed ? '▢' : '—'),
      h('button', {
        key: 'x', type: 'button', onClick: close, title: 'Close mini-player',
        className: 'rounded p-1 transition-colors',
        style: { color: 'var(--ui-text-quaternary)', fontSize: '0.7rem' },
        onPointerDown: e => e.stopPropagation(),
      }, 'X'),
    ]),
    collapsed
      ? null
      : (gameMode
      ? h(GamesConsole, { key: 'game', ctx })
      : h(TvCabinet, {
        key: 'cab',
        ctx, channel: ch, channelIdx: idx, powerOn,
        size: tv.size,
        onPower: () => tvSetPersist({ powerOn: !tvState.powerOn }),
      }, h(TvRemote, {
        key: 'remote',
        ctx, channel: ch, channelIdx: idx, powerOn,
        onPower: () => tvSetPersist({ powerOn: !tvState.powerOn }),
        onSelect: select,
        channels,
      })))
  ])
}

// ── Discord ──────────────────────────────────────────────────────────────────

function DiscordView({ ctx }) {
  const [guildId, setGuildId] = React.useState(() => {
    try { return ctx.storage.get('discord-guild', null) } catch { return null }
  })
  const [channelId, setChannelId] = React.useState(() => {
    try { return ctx.storage.get('discord-channel', null) } catch { return null }
  })
  const [draft, setDraft] = React.useState('')

  const chooseGuild = (id) => { setGuildId(id); try { ctx.storage.set('discord-guild', id) } catch {} }
  const chooseChannel = (id) => { setChannelId(id); try { ctx.storage.set('discord-channel', id) } catch {} }

  const guildsQ = useQuery({
    queryKey: [ID, 'discord', 'guilds'],
    queryFn: () => ctx.rest('/discord/guilds'),
    retry: false,
  })
  const channelsQ = useQuery({
    queryKey: [ID, 'discord', 'channels', guildId],
    queryFn: () => ctx.rest(`/discord/channels?guild_id=${guildId}`),
    enabled: !!guildId,
    retry: false,
  })
  const msgsQ = useQuery({
    queryKey: [ID, 'discord', 'messages', channelId],
    queryFn: () => ctx.rest(`/discord/messages?channel_id=${channelId}&limit=40`),
    enabled: !!channelId,
    retry: false,
    refetchInterval: 15000,
  })

  if (guildsQ.isLoading) {
    return h('div', { className: 'flex h-full items-center justify-center' }, h(GlyphSpinner, {}))
  }
  if (guildsQ.error) {
    return h(ErrorState, {
      title: 'Discord unavailable',
      message: 'Add DISCORD_BOT_TOKEN to ~/.hermes/.env, give the bot Read Message History + Send Messages, then restart the dashboard.',
      onRetry: guildsQ.refetch,
    })
  }

  const list = guildsQ.data
  const guilds = Array.isArray(list) ? list : (list && list.guilds) || []
  const channels = Array.isArray(channelsQ.data) ? channelsQ.data : (channelsQ.data && channelsQ.data.channels) || []
  const messages = Array.isArray(msgsQ.data) ? msgsQ.data : (msgsQ.data && msgsQ.data.messages) || []

  const send = () => {
    const content = draft.trim()
    if (!content || !channelId) return
    // Keep the draft until the send succeeds — clearing first loses the text
    // if the request fails.
    ctx.rest('/discord/send', { method: 'POST', body: { channel_id: channelId, content } })
      .then(() => { setDraft(''); msgsQ.refetch() })
      .catch(() => host.notifyError(new Error('Could not send message'), 'Discord'))
  }

  const pill = (active, label, onClick, key) => h('button', {
    key,
    type: 'button',
    onClick: () => { haptic('tap'); onClick() },
    className: 'flex-shrink-0 select-none rounded-full border px-3 py-1 transition-transform active:scale-95',
    style: {
      fontSize: '0.68rem',
      background: active ? 'rgba(32,131,172,0.18)' : 'rgba(255,255,255,0.04)',
      borderColor: active ? 'rgba(32,131,172,0.5)' : 'var(--ui-stroke-secondary)',
      color: active ? 'var(--ui-text-primary)' : 'var(--ui-text-tertiary)',
    },
  }, label)

  return h('div', { className: 'flex h-full flex-col' }, [

    h('div', { key: 'sel', className: 'space-y-2 px-5 py-3' }, [
      h('div', { key: 'gl', className: 'flex flex-wrap gap-1.5' },
        guilds.map(g => pill(g.id === guildId, g.name, () => { chooseGuild(g.id); setChannelId(null); try { ctx.storage.set('discord-channel', null) } catch {} }, g.id))),
      guildId && channels.length
        ? h('div', { key: 'cl', className: 'flex flex-wrap gap-1.5' },
            channels.map(c => pill(c.id === channelId, '#' + c.name, () => chooseChannel(c.id), c.id)))
        : null,
    ]),
    h(ScrollArea, { key: 'msgs', className: 'flex-1' },
      h('div', { className: 'space-y-2 px-5 pb-4' },
        !channelId
          ? h(EmptyState, { title: 'Pick a channel', message: 'Choose a server, then a channel to read messages.' })
          : msgsQ.isLoading
            ? h('div', { className: 'flex justify-center py-6' }, h(GlyphSpinner, {}))
            : messages.slice().reverse().map(m =>
                h('div', { key: m.id, style: { fontSize: '0.75rem', lineHeight: 1.6 } }, [
                  h('span', { key: 'a', style: { fontWeight: 600, color: 'var(--ui-text-secondary)' } },
                    ((m.author && m.author.username) || 'unknown') + ': '),
                  h('span', { key: 'b', style: { color: 'var(--ui-text-primary)' } }, m.content || ''),
                ]),
              ),
      )),
    channelId ? h('div', {
      key: 'composer',
      className: 'flex items-center gap-2 border-t px-5 py-3',
      style: { borderColor: 'var(--ui-stroke-secondary)' },
    }, [
      h('input', {
        key: 'i',
        value: draft,
        placeholder: 'Message…',
        onChange: e => setDraft(e.target.value),
        onKeyDown: e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send() } },
        className: 'flex-1 rounded-md border bg-transparent px-3 py-2 outline-none',
        style: { fontSize: '0.78rem', borderColor: 'var(--ui-stroke-secondary)', color: 'var(--ui-text-primary)' },
      }),
      h(RemoteButton, { key: 's', label: 'send', title: 'Send', tone: 'primary', onClick: send }),
    ]) : null,
  ])
}

function FooterHero() {
  return h('div', {
    className: 'relative w-full overflow-hidden',
    style: { height: 200, marginTop: 12, borderRadius: 10 },
  }, [
    h('img', {
      key: 'img',
      src: FOOTER_HERO_URI,
      alt: 'Hermes entertainment hero',
      className: 'h-full w-full object-cover',
      style: { display: 'block' },
    }),
    h('div', {
      key: 'grad',
      className: 'absolute inset-0',
      style: { background: 'linear-gradient(180deg, rgba(0,0,0,0.20), rgba(0,0,242,0.18))' },
    }),
    h('div', {
      key: 'cap',
      className: 'absolute bottom-3 left-5 font-mono uppercase',
      style: { fontSize: '0.6rem', letterSpacing: '0.3em', color: 'rgba(245,245,245,0.9)' },
    }, 'Hermes · Entertainment'),
  ])
}

// ── Gallery ──────────────────────────────────────────────────────────────────

function GalleryTile({ ctx, file, onOpen }) {
  const [url, setUrl] = React.useState(null)
  const [failed, setFailed] = React.useState(false)

  React.useEffect(() => {
    let live = true
    // ?w=400 — thumbnails only. The full set is ~63 MB base64; pushing that
    // through the IPC bridge for a grid would stall the pane.
    fetchAsset(ctx, `/asset/gallery/${encodeURIComponent(file)}?w=400`)
      .then(u => live && setUrl(u))
      .catch(() => live && setFailed(true))
    return () => { live = false }
  }, [ctx, file])

  return h('button', {
    type: 'button',
    title: file,
    onClick: () => onOpen({ file }),
    className: 'overflow-hidden rounded-lg border transition-transform active:scale-95',
    style: { borderColor: 'var(--ui-stroke-secondary)', background: 'rgba(0,0,0,0.4)' },
  }, url
    ? h('img', { src: url, alt: file, loading: 'lazy', className: 'h-40 w-full object-cover' })
    : h('div', {
        className: 'flex h-40 items-center justify-center font-mono',
        style: { fontSize: '0.55rem', color: 'var(--ui-text-tertiary)' },
      }, failed ? 'failed' : h(GlyphSpinner, {})))
}

/** Full-resolution view; fetched only when a tile is opened. */
function Lightbox({ ctx, file, files, onClose }) {
  const list = (files && files.length) ? files : [file]
  const [idx, setIdx] = React.useState(() => Math.max(0, list.indexOf(file)))
  const [playing, setPlaying] = React.useState(false)
  const [url, setUrl] = React.useState(null)
  const [failed, setFailed] = React.useState(false)
  const current = list[idx] || file

  // Re-centre when a different tile is opened.
  React.useEffect(() => {
    setIdx(Math.max(0, list.indexOf(file)))
    setPlaying(false)
  }, [file]) // eslint-disable-line react-hooks/exhaustive-deps

  React.useEffect(() => {
    if (!playing) return
    const stop = ctx.setInterval(() => setIdx(i => (i + 1 >= list.length ? 0 : i + 1)), 4000)
    return stop
  }, [playing, list.length])

  React.useEffect(() => {
    let live = true
    setUrl(null)
    setFailed(false)
    fetchAsset(ctx, `/asset/gallery/${encodeURIComponent(current)}`)
      .then(u => live && setUrl(u))
      .catch(() => live && setFailed(true))
    return () => { live = false }
  }, [ctx, current])

  React.useEffect(() => {
    const onKey = e => {
      if (e.key === 'Escape') onClose()
      else if (e.key === 'ArrowRight') setIdx(i => (i + 1 >= list.length ? 0 : i + 1))
      else if (e.key === 'ArrowLeft') setIdx(i => (i - 1 < 0 ? list.length - 1 : i - 1))
      else if (e.key === ' ') { e.preventDefault(); setPlaying(p => !p) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, list.length])

  const navBtn = (key, label, onClick) => h('button', {
    key, type: 'button', onClick,
    className: 'rounded border px-2 py-1 font-mono uppercase',
    style: { fontSize: '0.55rem', letterSpacing: '0.1em', color: 'var(--ui-text-tertiary)', borderColor: 'var(--ui-stroke-secondary)' },
  }, label)

  return h('div', {
    onClick: onClose,
    className: 'absolute inset-0 z-50 flex flex-col items-center justify-center gap-3 p-8',
    style: { background: 'rgba(0,0,0,0.88)', cursor: 'zoom-out' },
  }, [
    failed
      ? h('div', { key: 'e', className: 'font-mono', style: { fontSize: '0.7rem', color: '#fca5a5' } }, 'could not load image')
      : url
        ? h('img', { key: 'i', src: url, alt: current, style: { maxWidth: '100%', maxHeight: '74%', objectFit: 'contain', borderRadius: 8 } })
        : h(GlyphSpinner, { key: 's' }),
    h('div', { key: 'c', className: 'font-mono', style: { fontSize: '0.68rem', color: 'rgba(255,255,255,0.6)' } }, current),
    h('div', { key: 'ctl', className: 'flex items-center gap-2', onClick: e => e.stopPropagation() }, [
      navBtn('p', 'prev', () => setIdx(i => (i - 1 < 0 ? list.length - 1 : i - 1))),
      h('button', {
        key: 'pp', type: 'button', onClick: () => setPlaying(p => !p),
        className: 'rounded border px-2 py-1 font-mono uppercase',
        style: {
          fontSize: '0.55rem', letterSpacing: '0.1em',
          color: playing ? '#2083AC' : 'var(--ui-text-tertiary)',
          borderColor: playing ? 'rgba(32,131,172,0.5)' : 'var(--ui-stroke-secondary)',
        },
      }, playing ? 'pause' : 'play'),
      navBtn('n', 'next', () => setIdx(i => (i + 1 >= list.length ? 0 : i + 1))),
      h('span', { key: 'ct', className: 'font-mono', style: { fontSize: '0.55rem', color: 'var(--ui-text-tertiary)' } },
        String(idx + 1).padStart(2, '0') + ' / ' + String(list.length).padStart(2, '0')),
    ]),
  ])
}

function GalleryView({ ctx }) {
  const [lightbox, setLightbox] = React.useState(null)
  const listQ = useQuery({
    queryKey: [ID, 'gallery-list'],
    queryFn: () => ctx.rest('/gallery-list'),
    retry: false,
  })
  const [uploading, setUploading] = React.useState(false)
  const [upErr, setUpErr] = React.useState(null)

  const onUpload = (e) => {
    const file = e.target.files && e.target.files[0]
    e.target.value = ''  // allow re-selecting the same file
    if (!file) return
    setUploading(true)
    setUpErr(null)
    const reader = new FileReader()
    reader.onload = () => {
      const b64 = (reader.result || '').split(',')[1] || ''
      ctx.rest('/gallery/upload', {
        method: 'POST',
        body: { filename: file.name, content: b64 },
      })
        .then(() => listQ.refetch())
        .catch(err => setUpErr(String((err && err.message) || err)))
        .finally(() => setUploading(false))
    }
    reader.onerror = () => { setUpErr('Could not read file'); setUploading(false) }
    reader.readAsDataURL(file)
  }

  if (listQ.isLoading) return h('div', { className: 'flex h-full items-center justify-center' }, h(GlyphSpinner, {}))
  if (listQ.error) return h(ErrorState, { title: 'Gallery unavailable', message: 'The Entertainment backend is not reachable.', onRetry: listQ.refetch })

  const imgs = (listQ.data && listQ.data.images) || []
  if (!imgs.length) return h(EmptyState, { title: 'No gallery images', message: 'Add images to public/gallery/ in this plugin, or use the upload button.' })

  return h('div', { className: 'relative flex h-full flex-col' }, [
    h('div', {
      key: 'hd',
      className: 'flex items-center justify-between border-b px-5 py-3 font-mono uppercase',
      style: { borderColor: 'var(--ui-stroke-secondary)', fontSize: '0.72rem', letterSpacing: '0.18em', color: 'var(--ui-text-secondary)' },
    }, [
      h('span', { key: 't' }, `${imgs.length} images`),
      h('label', {
        key: 'up', title: 'Upload image', className: 'cursor-pointer rounded border px-2 py-1 transition-colors',
        style: { borderColor: 'var(--ui-stroke-secondary)', fontSize: '0.6rem', color: 'var(--ui-text-tertiary)' },
      }, uploading ? 'Uploading…' : '+ Upload',
        h('input', { key: 'fi', type: 'file', accept: 'image/*', className: 'hidden', onChange: onUpload })),
    ]),
    upErr ? h('div', { key: 'err', className: 'px-5 pt-2 font-mono', style: { fontSize: '0.6rem', color: '#fca5a5' } }, upErr) : null,
    h(ScrollArea, { key: 'grid', className: 'flex-1' },
      h('div', {
        className: 'flex flex-col gap-3 p-5',
      }, [
        h('div', {
          key: 'tiles',
          className: 'grid gap-3',
          style: { gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))' },
        }, imgs.map(f => h(GalleryTile, { key: f, ctx, file: f, onOpen: setLightbox }))),
        h(FooterHero, { key: 'hero' }),
      ])),
    lightbox ? h(Lightbox, { key: 'lb', ctx, file: lightbox.file, files: imgs, onClose: () => setLightbox(null) }) : null,
  ])
}

// ── Music (multi-provider: Spotify + Apple Music) ─────────────────────────────

const RADIO_STATIONS = [
  { id: 'chillsynth', name: 'CHILLSYNTH', col: '#a855f7', url: 'https://stream.nightride.fm/chillsynth.mp3' },
  { id: 'nightride',  name: 'NIGHTRIDE',  col: '#e879f9', url: 'https://stream.nightride.fm/nightride.mp3' },
  { id: 'darksynth',  name: 'DARKSYNTH',  col: '#f43f5e', url: 'https://stream.nightride.fm/darksynth.mp3' },
  { id: 'spacesynth', name: 'SPACESYNTH', col: '#38bdf8', url: 'https://stream.nightride.fm/spacesynth.mp3' },
  { id: 'paradise',   name: 'RADIO PARADISE', col: '#fbbf24', url: 'https://stream.radioparadise.com/aac-128' },
  { id: 'eve',        name: 'EVE RADIO',  col: '#34d399', url: 'https://media01.gamingnow.net:8010/erweb.mp3' },
]

function MusicView({ ctx }) {
  const [provider, setProvider] = React.useState('spotify')
  const [station, setStation] = React.useState(null)
  const radioRef = React.useRef(null)
  React.useEffect(() => {
    const a = radioRef.current
    if (!a) return
    if (station) {
      a.src = station.url
      const p = a.play()
      if (p && typeof p.catch === 'function') p.catch(() => {})
    } else {
      a.pause()
      a.removeAttribute('src')
      a.load()
    }
  }, [station, provider])

  // Spotify
  const spotNow = useQuery({
    queryKey: [ID, 'spotify', 'now'],
    queryFn: () => ctx.rest('/spotify/now-playing'),
    retry: false,
    refetchInterval: provider === 'spotify' ? 10000 : false,
  })
  const spotRecent = useQuery({
    queryKey: [ID, 'spotify', 'recent'],
    queryFn: () => ctx.rest('/spotify/recently-played'),
    retry: false,
  })
  const spotDevices = useQuery({
    queryKey: [ID, 'spotify', 'devices'],
    queryFn: () => ctx.rest('/spotify/devices'),
    retry: false,
    refetchInterval: 20000,
    enabled: provider === 'spotify',
  })

  // Apple Music
  const appleStatus = useQuery({
    queryKey: [ID, 'apple', 'status'],
    queryFn: () => ctx.rest('/apple/status'),
    retry: false,
    enabled: provider === 'apple',
  })
  const appleRecent = useQuery({
    queryKey: [ID, 'apple', 'recent'],
    queryFn: () => ctx.rest('/apple/recently-played'),
    retry: false,
    enabled: provider === 'apple',
  })

  const ProviderTabs = h('div', {
    key: 'prov',
    className: 'mb-6 flex items-center gap-1 rounded-lg p-1',
    style: { background: 'rgba(255,255,255,0.04)', border: '1px solid var(--ui-stroke-secondary)' },
  }, [
    h('button', {
      key: 'sp', type: 'button', onClick: () => setProvider('spotify'),
      className: 'flex-1 rounded-md px-3 py-1.5 font-mono uppercase transition-colors',
      style: { fontSize: '0.62rem', letterSpacing: '0.12em', background: provider === 'spotify' ? 'rgba(29,185,84,0.18)' : 'transparent', color: provider === 'spotify' ? '#1db954' : 'var(--ui-text-tertiary)' },
    }, 'Spotify'),
    h('button', {
      key: 'ap', type: 'button', onClick: () => setProvider('apple'),
      className: 'flex-1 rounded-md px-3 py-1.5 font-mono uppercase transition-colors',
      style: { fontSize: '0.62rem', letterSpacing: '0.12em', background: provider === 'apple' ? 'rgba(253,53,80,0.18)' : 'transparent', color: provider === 'apple' ? '#fb3b5c' : 'var(--ui-text-tertiary)' },
    }, 'Apple Music'),
  ])

  if (provider === 'apple') {
    if (appleStatus.isLoading) return h(ScrollArea, { className: 'h-full' }, h('div', { className: 'px-6 py-6' }, [ProviderTabs, h('div', { className: 'flex h-40 items-center justify-center' }, h(GlyphSpinner, {}))]))
    if (appleStatus.data && !appleStatus.data.connected) {
      return h(ScrollArea, { className: 'h-full' }, h('div', { className: 'px-6 py-6' }, [
        ProviderTabs,
        h(ErrorState, {
          title: 'Apple Music not connected',
          message: 'Set APPLE_MUSIC_DEVELOPER_TOKEN in the dashboard env to show your recently played. Tap a track to open it in the Music app.',
          onRetry: appleStatus.refetch,
        }),
      ]))
    }
const recent = (appleRecent.data) || []
    return h(ScrollArea, { className: 'h-full' }, h('div', { className: 'px-6 py-6' }, [
      ProviderTabs,
      h('div', { key: 'hd', className: 'mb-4' }, [
        h('div', { key: 'k', className: 'ep-mono ep-faint', style: { fontSize: '9px', letterSpacing: '0.2em', textTransform: 'uppercase' } }, 'Apple Music'),
        h('div', { key: 't', style: { fontSize: '1.05rem', fontWeight: 600, color: 'var(--ep-ink-1)', marginTop: 6 } }, 'Recently played'),
        h('div', { key: 'a', style: { fontSize: '12px', color: 'var(--ep-ink-3)', marginTop: 3 } },
          'Opens the track in the Music app — there is no remote control on this provider.'),
      ]),
      recent.length
        ? h('div', { key: 'rl', className: 'flex flex-col' }, recent.slice(0, 20).map((t, i) =>
            h('button', {
              key: (t.id || '') + i, type: 'button',
              onClick: () => { if (t.url) window.open(t.url, '_blank'); },
              className: 'ep-list-row',
              style: { textAlign: 'left' },
            }, [
              h('div', { key: 'art', className: 'ep-thumb', style: { flexShrink: 0 } },
                t.image ? h('img', { src: t.image, alt: '', className: 'h-full w-full object-cover' }) : null),
              h('div', { key: 'meta', className: 'min-w-0 flex-1' }, [
                h('div', { key: 'n', style: { fontSize: '13px', color: 'var(--ep-ink-1)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, t.name || 'unknown'),
                h('div', { key: 'a', style: { fontSize: '11px', color: 'var(--ep-ink-3)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, (t.artists || []).join(', ')),
              ]),
              h('span', { key: 'go', className: 'ep-mono ep-faint', style: { fontSize: '10px', flexShrink: 0 } }, 'open'),
            ]))
        ) : h('div', { key: 'empty', className: 'ep-mono ep-faint', style: { fontSize: '11px', letterSpacing: '0.1em' } },
            'No recently played yet — play something in the Music app, then come back.'),
      // Radio is provider-agnostic (external streams), so it belongs on both tabs.
      h('div', { key: 'radio', className: 'mt-8' }, [
        h('div', { key: 'h', className: 'ep-mono ep-faint', style: { fontSize: '10px', letterSpacing: '0.18em', textTransform: 'uppercase', marginBottom: 8 } }, 'Radio'),
        h('div', { key: 'g', className: 'flex flex-wrap gap-1.5' }, [
          RADIO_STATIONS.map(s =>
            h('button', {
              key: s.id, type: 'button',
              'aria-pressed': station && station.id === s.id ? 'true' : 'false',
              onClick: () => { haptic('tap'); setStation(cur => (cur && cur.id === s.id ? null : s)) },
              className: 'ep-radio-btn',
              style: { '--st-col': s.col },
            }, s.name)
          ),
        ]),
        station ? h('div', { key: 'now', className: 'ep-now', style: { '--st-col': station.col } }, [
          h('span', { key: 'dot', className: 'ep-now-dot' }),
          h('span', { key: 'n', className: 'ep-mono ep-now-name' }, station.name),
          h('span', { key: 'live', className: 'ep-mono ep-faint', style: { fontSize: '9px', letterSpacing: '0.2em' } }, 'live'),
          h('button', { key: 'stop', type: 'button', onClick: () => { haptic('tap'); setStation(null) }, className: 'ep-ctl ep-faint' }, 'stop'),
        ]) : null,
        h('audio', { key: 'au', ref: radioRef, preload: 'none', style: { display: 'none' } }),
      ]),
    ]))
  }  // Spotify (default)
  if (spotNow.isLoading) return h(ScrollArea, { className: 'h-full' }, h('div', { className: 'px-6 py-6' }, [ProviderTabs, h('div', { className: 'flex h-40 items-center justify-center' }, h(GlyphSpinner, {}))]))
  if (spotNow.error) {
    return h(ScrollArea, { className: 'h-full' }, h('div', { className: 'px-6 py-6' }, [
      ProviderTabs,
      h(ErrorState, { title: 'Spotify not connected', message: 'Run `hermes auth spotify`, then retry.', onRetry: spotNow.refetch }),
    ]))
  }

  const now = spotNow.data || {}
  const track = now.track || null
  const playing = !!now.playing
  const artists = track ? (Array.isArray(track.artists) ? track.artists.map(a => (typeof a === 'string' ? a : a.name)) : []) : []
  const cover = track && (track.image || track.album_art || (track.album && track.album.image)) || null
  const recent = (spotRecent.data && (spotRecent.data.items || spotRecent.data.tracks)) || []
  const progressMs = now.progress_ms || 0
  const durationMs = (track && track.duration_ms) || 0
  const shuffle = now.shuffle_state
  const repeat = now.repeat_state || 'off'

  // Live progress ticker (only while playing)
  const [tick, setTick] = React.useState(0)
  const volTimer = React.useRef(null)
  const [volume, setVolume] = React.useState(() => {
    try { const p = PLUGIN_STORAGE.get('prefs', null); if (p && p.volume != null) return p.volume } catch {}
    return 70
  })
  React.useEffect(() => {
    if (!playing) return
    const stop = ctx.setInterval(() => setTick(t => t + 1), 1000)
    return () => { stop(); if (volTimer.current) { volTimer.current(); volTimer.current = null } }
  }, [playing])
  const shownProgress = playing ? Math.min(progressMs + tick * 1000, durationMs || progressMs + tick * 1000) : progressMs

  const fire = (path, body) => () => {
    haptic('tap')
    ctx.rest(path, { method: 'POST', body: body ? JSON.stringify(body) : undefined })
      .then(() => spotNow.refetch())
      .catch(() => host.notifyError(new Error('Spotify action failed'), 'Music'))
  }
  const cycleRepeat = () => {
    const order = ['off', 'context', 'track']
    const nextState = order[(order.indexOf(repeat) + 1) % order.length]
    fire('/spotify/repeat', { state: nextState })()
  }
  const fmt = ms => {
    if (!ms || ms < 0) return '0:00'
    const s = Math.floor(ms / 1000); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0')
  }

  // Recently played rows are buttons only when there is something to open.
  // Clicking a row either plays it locally (a uri) or opens the app — never
  // a dead row that silently does nothing.
  const playRecent = (t, uri) => {
    if (uri) {
      ctx.rest('/spotify/play', { method: 'POST', body: JSON.stringify({ uri }) })
        .then(() => spotNow.refetch())
        .catch(() => host.notifyError(new Error('Could not play that track'), 'Music'))
      return
    }
    if (t.external_urls && t.external_urls.spotify) window.open(t.external_urls.spotify, '_blank')
  }

  return h(ScrollArea, { className: 'h-full' }, h('div', { className: 'px-6 py-6' }, [
    ProviderTabs,
    h('div', { key: 'np', className: 'flex flex-col gap-5' }, [
      // Header: artwork, identity, and where it is playing. The track name is
      // the largest thing on the page, not a caption.
      h('div', { key: 'head', className: 'flex items-start gap-5' }, [
        h('div', { key: 'art', className: 'ep-artwork' },
          cover
            ? h('img', { src: cover, alt: track ? 'Cover for ' + track.name : 'Album art', className: 'h-full w-full object-cover' })
            : h('div', { className: 'flex h-full w-full items-center justify-center font-mono', style: { fontSize: '10px', letterSpacing: '0.3em', color: 'var(--ep-ink-3)' } }, 'NO ART')),
        h('div', { key: 'meta', className: 'min-w-0 flex-1' }, [
          h('div', { key: 'k', className: 'ep-mono ep-faint', style: { fontSize: '9px', letterSpacing: '0.2em', textTransform: 'uppercase' } },
            playing ? 'Now playing' : 'Paused'),
          h('div', { key: 't', style: { fontSize: '1.05rem', fontWeight: 600, color: 'var(--ep-ink-1)', marginTop: 6, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } },
            track ? track.name : 'Nothing playing'),
          h('div', { key: 'a', style: { fontSize: '12px', color: 'var(--ep-ink-3)', marginTop: 3 } },
            artists.length ? artists.join(', ') : '—'),
          now.device
            ? h('div', { key: 'd', className: 'ep-mono ep-faint', style: { fontSize: '10px', marginTop: 6 } }, 'on ' + now.device)
            : null,
        ]),
      ]),
      // Progress bar (click/drag to seek) with timecode labels.
      h('div', { key: 'prog', className: 'w-full', style: { maxWidth: 520 } }, [
        h('div', {
          key: 'bar', role: 'slider', 'aria-valuemin': '0', 'aria-valuemax': '100',
          'aria-valuenow': durationMs ? Math.round((shownProgress / durationMs) * 100) : 0,
          'aria-label': 'Seek',
          tabIndex: 0,
          className: 'cursor-pointer overflow-hidden rounded-full',
          style: { height: 6, background: 'rgba(255,255,255,0.1)' },
          onClick: (e) => {
            if (!durationMs) return
            const rect = e.currentTarget.getBoundingClientRect()
            const pct = (e.clientX - rect.left) / rect.width
            const pos = Math.max(0, Math.min(1, pct)) * durationMs
            fire('/spotify/seek', { position_ms: Math.round(pos) })()
          },
          onKeyDown: (e) => {
            if (!durationMs) return
            if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
              e.preventDefault()
              const delta = e.key === 'ArrowRight' ? 5000 : -5000
              fire('/spotify/seek', { position_ms: Math.max(0, Math.min(durationMs, shownProgress + delta)) })()
            }
          },
        },
          h('div', { key: 'fill', style: { height: '100%', width: (durationMs ? (shownProgress / durationMs) * 100 : 0) + '%', background: '#1db954', transition: 'width 0.9s linear' } })),
        h('div', { key: 'times', className: 'mt-1 flex justify-between font-mono', style: { fontSize: '10px', color: 'var(--ep-ink-3)' } }, [
          h('span', { key: 'p' }, fmt(shownProgress)),
          h('span', { key: 'd' }, fmt(durationMs)),
        ]),
      ]),
      // transport: shuffle / prev / play-pause / next / repeat
      h('div', { key: 'ctl', className: 'flex items-center gap-2' }, [
        h(RemoteButton, { key: 'sh', label: 'SHF', title: shuffle ? 'Shuffle on' : 'Shuffle', tone: shuffle ? 'primary' : 'plain', onClick: fire('/spotify/shuffle', { state: !shuffle }) }),
        h(RemoteButton, { key: 'p', label: '◀◀', title: 'Previous', onClick: fire('/spotify/previous') }),
        h(RemoteButton, { key: 'x', label: playing ? 'pause' : 'play', title: playing ? 'Pause' : 'Play', tone: 'primary', wide: true, onClick: fire(playing ? '/spotify/pause' : '/spotify/play') }),
        h(RemoteButton, { key: 'n', label: '▶▶', title: 'Next', onClick: fire('/spotify/next') }),
        h(RemoteButton, { key: 'rp', label: repeat === 'off' ? 'RPT' : repeat === 'track' ? 'RPT1' : 'RPTA', title: 'Repeat (' + repeat + ')', tone: repeat !== 'off' ? 'primary' : 'plain', onClick: cycleRepeat }),
      ]),
      // volume: persists to prefs on change, debounced to the Spotify API
      h('div', { key: 'vol', className: 'ep-range', style: { maxWidth: 360 } }, [
        h('span', { key: 'ic', style: { fontSize: '11px', color: 'var(--ep-ink-3)' } }, 'VOL'),
        h('input', {
          key: 'v', type: 'range', min: 0, max: 100, step: 1, value: volume,
          'aria-label': 'Volume',
          onChange: e => {
            const v = parseInt(e.target.value, 10)
            setVolume(v)
            // Prefs advertises this as the default volume, so keep it truthful.
            try {
              const pr = loadPrefs()
              pr.volume = v
              PLUGIN_STORAGE && PLUGIN_STORAGE.set('prefs', pr)
            } catch {}
            if (volTimer.current) volTimer.current()
            volTimer.current = ctx.setTimeout(() => { volTimer.current = null; fire('/spotify/volume', { volume: v })() }, 250)
          },
        }),
        h('span', { key: 'vv', className: 'ep-range-val' }, String(volume)),
      ]),
      // device picker
      (() => {
        const devs = (spotDevices.data && spotDevices.data.devices) || []
        if (!devs.length) return null
        const active = devs.find(d => d.is_active) || null
        return h('div', { key: 'dev', className: 'flex items-center gap-2', style: { maxWidth: 360 } }, [
          h('span', { key: 'ic', style: { fontSize: '11px', color: 'var(--ep-ink-3)' }, title: 'Playback device' }, 'DEVICE'),
          h('select', {
            key: 'sel', 'aria-label': 'Playback device',
            value: active ? active.id : '',
            onChange: e => {
              const id = e.target.value
              if (!id) return
              haptic('tap')
              ctx.rest('/spotify/transfer', { method: 'POST', body: JSON.stringify({ device_id: id }) })
                .then(() => spotDevices.refetch())
                .catch(() => host.notifyError(new Error('Could not switch device'), 'Music'))
            },
            className: 'ep-select flex-1',
          }, devs.map(d => h('option', { key: d.id || d.name, value: d.id || '' }, (d.is_active ? '● ' : '') + d.name))),
        ])
      })(),
    ]),
    // Recently played: a list with a play affordance per row, not a bare grid
    // of links that open the web app by default.
    recent.length ? h('div', { key: 'recent', className: 'mt-8' }, [
      h('div', { key: 'rh', className: 'ep-mono ep-faint', style: { fontSize: '10px', letterSpacing: '0.3em', textTransform: 'uppercase', marginBottom: 8 } }, 'Recently played'),
      h('div', { key: 'rl', className: 'flex flex-col' }, recent.slice(0, 12).map((it, i) => {
        const t = it.track || it
        const as = Array.isArray(t.artists) ? t.artists.map(a => (typeof a === 'string' ? a : a.name)) : []
        const uri = t.uri || (t.external_urls && t.external_urls.spotify)
        return h('button', {
          key: (t.id || '') + i, type: 'button',
          onClick: () => playRecent(t, uri),
          className: 'ep-list-row',
          style: { textAlign: 'left' },
        }, [
          h('span', { key: 'i', className: 'ep-mono ep-faint', style: { fontSize: '10px', width: 24, flexShrink: 0 } }, String(i + 1).padStart(2, '0')),
          h('span', { key: 'n', style: { fontSize: '13px', color: 'var(--ep-ink-1)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, t.name || 'unknown'),
          h('span', { key: 'a', className: 'ep-mono ep-faint', style: { fontSize: '11px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '40%' } }, as.join(', ')),
          h('span', { key: 'go', style: { fontSize: '10px', color: 'var(--ep-ink-4)', flexShrink: 0 } }, 'play'),
        ])
      })),
    ]) : null,
    // ── Radio — plays inline in the tab instead of opening a browser tab ─────
    h('div', { key: 'radio', className: 'mt-8' }, [
      h('div', { key: 'h', className: 'ep-mono ep-faint', style: { fontSize: '10px', letterSpacing: '0.18em', textTransform: 'uppercase', marginBottom: 8 } }, 'Radio'),
      h('div', { key: 'g', className: 'flex flex-wrap gap-1.5' }, [
        RADIO_STATIONS.map(s =>
          h('button', {
            key: s.id, type: 'button',
            'aria-pressed': station && station.id === s.id ? 'true' : 'false',
            onClick: () => { haptic('tap'); setStation(cur => (cur && cur.id === s.id ? null : s)) },
            className: 'ep-radio-btn',
            style: { '--st-col': s.col },
          }, s.name)
        ),
      ]),
      station ? h('div', { key: 'now', className: 'ep-now', style: { '--st-col': station.col } }, [
        h('span', { key: 'dot', className: 'ep-now-dot' }),
        h('span', { key: 'n', className: 'ep-mono ep-now-name' }, station.name),
        h('span', { key: 'live', className: 'ep-mono ep-faint', style: { fontSize: '9px', letterSpacing: '0.2em' } }, 'live'),
        h('button', { key: 'stop', type: 'button', onClick: () => { haptic('tap'); setStation(null) }, className: 'ep-ctl ep-faint' }, 'stop'),
      ]) : null,
      h('audio', { key: 'au', ref: radioRef, preload: 'none', style: { display: 'none' } }),
    ]),
  ]))
}// ── Preferences ──────────────────────────────────────────────────────────────
// Persists user defaults so the TV/music/pop-out open the way you like.

function loadPrefs() {
  try {
    const p = PLUGIN_STORAGE.get('prefs', null)
    return p && typeof p === 'object' ? p : {}
  } catch { return {} }
}
function savePrefs(patch) {
  const next = Object.assign(loadPrefs(), patch)
  try { PLUGIN_STORAGE.set('prefs', next) } catch {}
  return next
}

// ── Preferences ──────────────────────────────────────────────────────────────
// Persists user defaults so the TV / music / pop-out open the way you like.
//
// Two stores here, and the difference matters:
//   'prefs'     — user-authored defaults (defaultTab, popoutSize, popoutCollapsed, volume)
//   'tv-prefs'    — last-used TV state (idx, powerOn, size). Not a pref; the
//                  reset must never wipe it, or "reset" would move your channel.
// The reset clears only 'prefs' and leaves the last-used TV state alone.

function PrefsRow({ label, hint, children }) {
  return h('div', { className: 'ep-settings-row' }, [
    h('div', { key: 'l', style: { minWidth: 0 } }, [
      h('div', { key: 'lab', className: 'ep-settings-label' }, label),
      hint ? h('div', { key: 'h', className: 'ep-settings-hint' }, hint) : null,
    ]),
    h('div', { key: 'c', className: 'ep-settings-control' }, children),
  ])
}

function PrefsSection({ label, children }) {
  // `children` from a call site is an array with no keys, so passing it
  // verbatim makes React log "Each child in a list should have a unique key"
  // on every PrefsView render. Wrap it in a keyed fragment-like single child
  // (a div) so the subtree is one element and the label is the only sibling
  // that needs a key — which it has.
  // Three siblings, each keyed: the label, the rows wrapper, and the
  // (already keyed) row controls inside it. Children arriving as an array is
  // fine because the wrapper is a single child.
  return h('div', { className: 'ep-settings-group' }, [
    h('div', { key: 'label', className: 'ep-settings-group-label' }, label),
    h('div', { key: 'rows', className: 'ep-settings-rows' }, children),
  ])
}

function PrefsView({ ctx, activeTab, onUseCurrentAsDefault }) {
  // Subscribe to the shared TV store so the width slider tracks the actual
  // on-screen cabinet (and the floating pane) instead of a stale snapshot.
  const tv = tvUse()
  const tvSize = tv.size
  const [prefs, setPrefs] = React.useState(() => loadPrefs())
  const [saveNote, setSaveNote] = React.useState(null)
  const noteTimer = React.useRef(null)

  const update = (patch) => {
    setPrefs(savePrefs(patch))
    if (noteTimer.current) noteTimer.current()
    // ctx.setTimeout returns a disposer — hold and call it, don't clearTimeout.
    noteTimer.current = ctx.setTimeout(() => { noteTimer.current = null; setSaveNote('saved') }, 900)
  }

  React.useEffect(() => () => { if (noteTimer.current) noteTimer.current() }, [])

  const currentTab = activeTab || 'tv'
  const defaultTab = (prefs && prefs.defaultTab) || 'tv'

  const resetAll = () => {
    try {
      // Only 'prefs': 'tv-prefs' is last-used state, not a default.
      PLUGIN_STORAGE.set('prefs', {})
      setPrefs({})
      setSaveNote('defaults restored')
    } catch (e) {
      setSaveNote('could not reset')
    }
  }

  return h(ScrollArea, { className: 'h-full' }, h('div', { className: 'px-6 py-6' }, [
    h('div', { key: 'head', className: 'ep-prefs-head' }, [
      h('div', { key: 'l' }, [
        h('div', { key: 't', className: 'ep-prefs-title' }, 'Preferences'),
        h('div', { key: 's', className: 'ep-prefs-sub' },
          'Defaults for the Entertainment pack. Each change saves as you move it.'),
      ]),
      h('span', { key: 'n', className: 'ep-dirty-note' }, saveNote || ''),
    ]),

    h(PrefsSection, { key: 'sec1', label: 'Navigation' }, [
      h(PrefsRow, {
        key: 'r1',
        label: 'Default tab',
        hint: 'Which tab opens when you open Entertainment. Pick one here, or press "Use current" from the tab you want.',
      },
        h('div', { className: 'ep-field-row' }, [
          h('select', {
            key: 's', 'aria-label': 'Default tab',
            value: defaultTab,
            onChange: e => update({ defaultTab: e.target.value }),
            className: 'ep-select',
          }, TABS.map(t => h('option', { key: t.id, value: t.id }, t.label))),
          h('button', {
            key: 'use', type: 'button',
            onClick: () => { if (onUseCurrentAsDefault) onUseCurrentAsDefault(currentTab) },
            title: 'Set the tab you are on now as the default',
            className: 'ep-ctl',
          }, 'Use current'),
        ]),
      ),
    ]),

    h(PrefsSection, { key: 'secTv', label: 'TV' }, [
      h(PrefsRow, {
        key: 'rtv',
        label: 'TV width',
        hint: 'Width of the on-screen TV cabinet and bezel in pixels. Smaller means the guide and console sit higher in the pane.',
      },
        h('div', { className: 'ep-range' }, [
          h('input', {
            key: 'i', type: 'range',
            min: 220, max: 680, step: 10,
            value: tvSize,
            'aria-label': 'TV width',
            onChange: e => tvSetPersist({ size: parseInt(e.target.value, 10) }),
          }),
          h('span', { key: 'v', className: 'ep-range-val' }, String(tvSize)),
        ]),
      ),
      h(PrefsRow, {
        key: 'rtv2',
        label: 'Remember TV width',
        hint: 'Keep this width the next time you open the TV. Off means it resets to the default each session.',
      },
        h('label', { className: 'ep-switch', style: { display: 'inline-flex' } }, [
          h('input', {
            key: 'c', type: 'checkbox',
            'aria-label': 'Remember TV width',
            checked: !!(prefs && prefs.rememberTvSize),
            onChange: e => update({ rememberTvSize: e.target.checked }),
          }),
          h('span', { 'aria-hidden': 'true' }),
        ]),
      ),
    ]),

    h(PrefsSection, { key: 'sec2', label: 'Floating mini-player' }, [
      h(PrefsRow, {
        key: 'r2',
        label: 'Width',
        hint: 'Width of the floating TV / game card in pixels.',
      },
        h('div', { className: 'ep-range' }, [
          h('input', {
            key: 'i', type: 'range',
            min: 280, max: 720, step: 10,
            value: prefs && prefs.popoutSize != null ? prefs.popoutSize : 420,
            'aria-label': 'Floating mini-player width',
            onChange: e => update({ popoutSize: parseInt(e.target.value, 10) }),
          }),
          h('span', { key: 'v', className: 'ep-range-val' },
            String(prefs && prefs.popoutSize != null ? prefs.popoutSize : 420)),
        ]),
      ),
      h(PrefsRow, {
        key: 'r3',
        label: 'Start collapsed',
        hint: 'Open the mini-player as a slim title bar instead of the full player.',
      },
        h('label', { className: 'ep-switch', style: { display: 'inline-flex' } }, [
          h('input', {
            key: 'c', type: 'checkbox',
            'aria-label': 'Start the floating mini-player collapsed',
            checked: !!(prefs && prefs.popoutCollapsed),
            onChange: e => update({ popoutCollapsed: e.target.checked }),
          }),
          h('span', { 'aria-hidden': 'true' }),
        ]),
      ),
    ]),

    h(PrefsSection, { key: 'sec3', label: 'Audio' }, [
      h(PrefsRow, {
        key: 'r4',
        label: 'Default volume',
        hint: 'Starting volume for the music player. This does not change a track that is already playing — adjust it in Music.',
      },
        h('div', { className: 'ep-range' }, [
          h('input', {
            key: 'i', type: 'range',
            min: 0, max: 100, step: 1,
            value: prefs && prefs.volume != null ? prefs.volume : 70,
            'aria-label': 'Default volume',
            onChange: e => update({ volume: parseInt(e.target.value, 10) }),
          }),
          h('span', { key: 'v', className: 'ep-range-val' },
            String(prefs && prefs.volume != null ? prefs.volume : 70)),
        ]),
      ),
    ]),

    h(PrefsSection, { key: 'sec4', label: 'Data' }, [
      h(PrefsRow, {
        key: 'r5',
        label: 'Reset preferences',
        hint: 'Clear the defaults above (default tab, pop-out width, collapsed start, volume). Your last-used TV channel and power state are kept.',
      },
        h('button', {
          key: 'b', type: 'button',
          onClick: resetAll,
          disabled: !prefs || Object.keys(prefs).length === 0,
          title: 'Restore default preferences',
          className: 'ep-ctl',
          'data-tone': 'off',
        }, 'Reset defaults'),
      ),
      h('div', { key: 'note', className: 'ep-settings-hint', style: { marginTop: 8, maxWidth: 'none' } },
        'Also stored locally, and not touched by reset: last-used TV channel, power state, channel order, hidden channels, and favorites. Those are kept so you do not lose your setup.'),
    ]),
  ]))
}// ── Shell ────────────────────────────────────────────────────────────

function SocialView({ ctx }) {
  const [sub, setSub] = React.useState('feeds')
  // Default the mode to match the default sub-tab, otherwise the Feeds tab
  // opens showing the timeline.
  const [mode, setMode] = React.useState('feeds')
  const timelineQ = useQuery({ queryKey: [ID, 'social', 'timeline'], queryFn: () => ctx.rest('/social/timeline?limit=30'), retry: false, enabled: mode === 'timeline' })
  const feedsQ = useQuery({ queryKey: [ID, 'social', 'feeds', 'all'], queryFn: () => ctx.rest('/social/feeds?platform=all&limit=20'), retry: false, enabled: mode === 'feeds' })
  const inboxQ = useQuery({ queryKey: [ID, 'social', 'inbox'], queryFn: () => ctx.rest('/social/inbox?limit=30'), retry: false, enabled: mode === 'inbox' })
  const statusQ = useQuery({ queryKey: [ID, 'social', 'status'], queryFn: () => ctx.rest('/social/status'), retry: false })

  const renderList = (items) => h('div', { className: 'space-y-2' }, (items || []).slice(0, 40).map((it, i) => {
    if (typeof it === 'string') return h('div', { key: i, style: { fontSize: '0.66rem', lineHeight: 1.5, borderBottom: '1px solid rgba(255,255,255,0.06)', paddingBottom: '0.4rem' } }, it)
    const src = it.source || it.platform
    const body = it.text || it.content || it.title || it.body
    return h('div', { key: it.id || i, style: { borderBottom: '1px solid rgba(255,255,255,0.06)', paddingBottom: '0.45rem', marginBottom: '0.35rem' } }, [
      src || it.author ? h('div', { key: 'meta', style: { display: 'flex', gap: '0.4rem', alignItems: 'baseline', marginBottom: '0.15rem' } }, [
        src ? h('span', { key: 'src', style: { fontSize: '0.52rem', letterSpacing: '0.14em', textTransform: 'uppercase', color: 'var(--ui-text-tertiary)', border: '1px solid rgba(255,255,255,0.1)', borderRadius: 3, padding: '0 0.25rem' } }, src) : null,
        it.author ? h('span', { key: 'au', style: { fontSize: '0.58rem', color: 'var(--ui-text-secondary)' } }, String(it.author)) : null,
        it.created_at ? h('span', { key: 'ts', style: { fontSize: '0.52rem', color: 'var(--ui-text-tertiary)', marginLeft: 'auto' } }, String(it.created_at).slice(0, 16)) : null,
      ]) : null,
      body
        ? h('a', { key: 'body', href: it.url || '#', target: '_blank', rel: 'noreferrer noopener', style: { fontSize: '0.66rem', lineHeight: 1.5, color: 'var(--ui-text-primary)' } }, String(body).slice(0, 400))
        : null,
    ])
  }))

  const configured = (statusQ.data && statusQ.data.configured) || {}
  const chips = Object.entries(configured)

  const panel = (q, picker, empty) => q.isLoading
    ? h('div', { key: 'l', style: { fontSize: '0.66rem', opacity: 0.5 } }, 'loading…')
    : q.error
      ? h('div', { key: 'e', style: { fontSize: '0.66rem', color: '#fca5a5' } }, 'Feeds are unavailable right now.')
      : (picker && picker.length) ? renderList(picker) : h('div', { key: 'n', style: { fontSize: '0.66rem', opacity: 0.5 } }, empty)

  return h('div', { className: 'flex h-full flex-col' }, [
    h('div', {
      key: 'sub', className: 'flex flex-shrink-0 items-center gap-1 border-b px-3 py-2',
      style: { borderColor: 'var(--ui-stroke-secondary)' },
    }, [{ id: 'feeds', label: 'Feeds' }, { id: 'discord', label: 'Discord' }].map(t =>
      h('button', {
        key: t.id, type: 'button', onClick: () => { haptic('tap'); setSub(t.id) },
        className: 'select-none rounded-md px-3 py-1.5 font-mono uppercase transition-colors',
        style: {
          fontSize: '0.62rem', letterSpacing: '0.12em',
          background: sub === t.id ? 'rgba(32,131,172,0.16)' : 'transparent',
          color: sub === t.id ? 'var(--ui-text-primary)' : 'var(--ui-text-tertiary)',
        },
      }, t.label))),
    sub === 'discord'
      ? h('div', { key: 'dc', className: 'min-h-0 flex-1 overflow-hidden' }, h(DiscordView, { ctx }))
      : h('div', { key: 'fd', className: 'flex h-full flex-col overflow-auto p-4 font-mono' }, [
          h('div', { key: 'modes', className: 'mb-3 flex justify-end gap-1' },
            ['timeline', 'feeds', 'inbox'].map(m => h('button', {
              key: m, type: 'button', onClick: () => setMode(m),
              style: { fontSize: '0.6rem', padding: '2px 6px', borderRadius: 4, background: mode === m ? 'rgba(32,131,172,0.2)' : 'transparent', color: mode === m ? '#2083AC' : 'var(--ui-text-tertiary)' },
            }, m))),
          chips.length
            ? h('div', { key: 'st', className: 'mb-3 flex flex-wrap gap-1' }, chips.map(([k, v]) =>
                h('span', {
                  key: k,
                  style: {
                    fontSize: '0.52rem', letterSpacing: '0.14em', textTransform: 'uppercase',
                    padding: '0 0.3rem', borderRadius: 3,
                    border: '1px solid ' + (v ? 'rgba(255,255,255,0.18)' : 'rgba(255,255,255,0.08)'),
                    color: v ? 'var(--ui-text-secondary)' : 'var(--ui-text-quaternary)',
                    textDecoration: v ? 'none' : 'line-through',
                  },
                }, k)))
            : null,
          mode === 'timeline' && panel(timelineQ, (timelineQ.data && (timelineQ.data.items || timelineQ.data.posts || timelineQ.data.timeline)) || [], 'Nothing here yet — connect a platform to populate this feed.'),
          mode === 'feeds' && panel(feedsQ, (feedsQ.data && (feedsQ.data.items || feedsQ.data.feeds)) || [], 'No feeds yet.'),
          mode === 'inbox' && panel(inboxQ, (inboxQ.data && (inboxQ.data.items || inboxQ.data.messages)) || [], 'Inbox is empty.'),
        ]),
  ])
}

const TABS = [
  { id: 'tv', label: 'TV & Games', render: (ctx, props) => h(TvView, { ctx, activeTab: props && props.activeTab, onUseCurrentAsDefault: props && props.onUseCurrentAsDefault }) },
  { id: 'music', label: 'Music', render: (ctx) => h(MusicView, { ctx }) },
  { id: 'social', label: 'Social', render: (ctx) => h(SocialView, { ctx }) },
  { id: 'gallery', label: 'Gallery', render: (ctx) => h(GalleryView, { ctx }) },
  { id: 'prefs', label: 'Prefs', render: (ctx, props) => h(PrefsView, { ctx, activeTab: props && props.activeTab, onUseCurrentAsDefault: props && props.onUseCurrentAsDefault }) },
]

function EntertainmentPane({ ctx }) {
  const [tab, setTabState] = React.useState(() => {
    try {
      // 'active-tab' is the last tab actually used, so it wins while set. The
      // Default tab pref only applies on a fresh state (nothing stored yet).
      const last = ctx.storage.get('active-tab', null)
      if (last) return last
      const p = ctx.storage.get('prefs', null)
      if (p && p.defaultTab) return p.defaultTab
    } catch {}
    return 'tv'
  })
  const setTab = (id) => { setTabState(id); try { ctx.storage.set('active-tab', id) } catch {} }
  // 'Use current as default' records the pref and clears the override so the
  // pref is what actually takes effect next launch.
  const useCurrentAsDefault = (id) => {
    try {
      const p = loadPrefs()
      p.defaultTab = id || tab
      ctx.storage.set('prefs', p)
      ctx.storage.set('active-tab', null)
    } catch {}
  }
  const active = TABS.find(t => t.id === tab) || TABS[0]

  // The route page is mounted by the shell, so it must own its own height and
  // scrolling. `h-full` alone does not work when the parent does not constrain
  // height (it resolves to auto and the page grows past the viewport); the
  // body needs min-h-0 so the flex child can shrink and scroll internally.
  // Previously the body had overflow-hidden, which CLIPPED the overflow
  // instead of scrolling it — that is why the guide and tabs were hidden.
  return h('div', { className: 'flex h-full min-h-0 flex-col' }, [
    h('div', { key: 'head', className: 'ep-header' }, [
      h('div', { key: 'brand', className: 'ep-header-brand' },
        h('span', { className: 'ep-header-name' }, 'Entertainment'),
        h('span', { className: 'ep-header-count' },
          String(TABS.length) + ' tabs · ' + active.label),
      ),
    ]),
    h('div', { key: 'tabs', className: 'ep-tabs' }, TABS.map(t =>
      h('button', {
        key: t.id,
        type: 'button',
        onClick: () => { haptic('tap'); setTab(t.id) },
        'aria-selected': tab === t.id ? 'true' : 'false',
        className: 'ep-tab',
      }, t.label),
    )),
    // The app already wraps plugin routes in a min-h-0 flex column
    // (data-plugin-page), so the page root is height-bounded and the body must
    // NOT clip: let each view's own ScrollArea handle overflow. Using
    // overflow-hidden here was cutting off the guide and tabs.
    h('div', { key: 'body', className: 'min-h-0 flex-1 overflow-auto' }, active.render(ctx, { activeTab: tab, onUseCurrentAsDefault: useCurrentAsDefault })),
  ])
}

export default {
  // MUST equal the dashboard manifest name — ctx.rest is scoped to
  // /api/plugins/<id>/ and the backend mounts under this exact string.
  id: ID,
  name: 'Entertainment Pack',
  register(ctx) {
    // Design tokens: inject once so every tab renders in the same visual language.
    injectEpBaseStyles()
    // Capture storage so TV prefs persist across reloads.
    PLUGIN_STORAGE = ctx.storage
    tvLoad()
    channelsLoad()
    channelFavsLoad()
    // Reset transient floating-pane state on every (re)load so a stale pop-out
    // from a previous session can't be re-adopted. The X button's disposer fully
    // unregisters it; this guards against the shell restoring it from layout.
    tvState.floating = false
    tvState.floatingCollapsed = false
    floatingDispose = null
    // Inject the TV cross-fade keyframes once.
    if (typeof document !== 'undefined' && !document.getElementById('hermes-tv-fade')) {
      const s = document.createElement('style')
      s.id = 'hermes-tv-fade'
      s.textContent = '@keyframes hermesTvFade{from{opacity:0}to{opacity:1}}'
      document.head.appendChild(s)
    }
    // Relocate Entertainment from a full-width main pane to the sidebar, placed
    // directly beneath Kanban (order 50). Social is at 52, Entertainment at 51
    // so the Entertainment row nests right below Kanban. The sidebar nav row pairs
    // with a route page at /entertainment (the same registry built-ins use, so
    // 'sidebar.nav' / 'routes' work here exactly as for Social/Kanban). We DROP
    // the old 'panes' main pane so EntertainmentPane isn't mounted twice — the
    // route page is a separate React tree. Tradeoff: like Social, it becomes a
    // navigable page (unmounts on leave); logins persist, scroll state does not.
    // Every other plugin navigates with host.navigate; setting location.hash
    // directly is the outlier here and bypasses the host's router.
    const navEntertainment = () => { try { host.navigate('/entertainment') } catch { /* noop */ } }
    ctx.registerMany([
      { id: 'ent-route', area: ROUTES_AREA, data: { path: '/entertainment' }, render: () => h(EntertainmentPane, { ctx }) },
      { id: 'ent-nav', area: SIDEBAR_NAV_AREA, order: 51, data: { codicon: 'device-desktop', label: 'Entertainment', path: '/entertainment' } }
    ])
    // ⌘K "Open Entertainment" — click-to-run native palette row.
    ctx.register({ id: 'palette.open', area: 'palette',
      data: { id: 'entertainment.open', label: 'Open Entertainment',
              keywords: ['entertainment', 'tv', 'games', 'gallery', 'music'], run: navEntertainment } })
    // Global hotkey ⌘⇧E — first-class contributed keybind (rebindable).
    ctx.register({ id: 'key.open', area: 'keybinds',
      data: { id: 'entertainment.openHotkey', category: 'view',
              defaults: ['mod+shift+e'], label: 'Entertainment: Open', run: navEntertainment } })
  },
}

// Test-only export for the offline verification harness (Path C). The app ignores
// this bare assignment; it is not part of the plugin's public surface.
// Includes the tab shells (TvView/MusicView/SocialView/PrefsView) and the root
// pane so the harness covers real navigation, not just sub-components.
globalThis.__TEST__ = {
  GalleryView, GalleryTile, FooterHero, FOOTER_HERO_URI, TvGuide, Lightbox, StreamLaunch, EditChannels, GamesConsole,
  TvView, MusicView, SocialView, PrefsView, EntertainmentPane,
  // Row/section primitives exported so the offline harness can isolate the key
  // warning instead of guessing which nested component emits it.
  PrefsRow, PrefsSection,
}






