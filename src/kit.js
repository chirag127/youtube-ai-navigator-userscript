/* Basecoat kit adapter for a Shadow DOM, plus the small layout CSS this script adds on top of the kit. */
(function (root) {
  'use strict';

  // YouTube sets html { font-size: 10px }, so rem units would shrink the kit. Convert rem to px (16px base).
  function remToPx(css) {
    return String(css || '').replace(/(-?\d*\.?\d+)rem\b/g, (_m, n) => {
      const px = Math.round(parseFloat(n) * 16 * 1000) / 1000;
      return `${px}px`;
    });
  }

  // @property rules are ignored inside shadow roots, which leaves Tailwind's --tw-* variables
  // undefined (borders and rings vanish). Turn them into the same fallback block Tailwind ships
  // for browsers without @property, in the lowest-priority `properties` layer.
  function hoistProperties(css) {
    const decls = [];
    const out = String(css || '').replace(/@property\s+(--[\w-]+)\s*\{([^}]*)\}/g, (_m, name, body) => {
      const init = body.match(/initial-value\s*:\s*([^;]+);?/);
      decls.push(`${name}:${init ? init[1].trim() : 'initial'}`);
      return '';
    });
    if (!decls.length) return out;
    return `${out}@layer properties{*,:before,:after,::backdrop,:host{${decls.join(';')}}}`;
  }

  // The kit marks dark mode with html.dark and .dark; inside the shadow root, tokens must also
  // apply on :host(.dark) so Tailwind v4's :host { --color-card: var(--card) } resolves dark values.
  function scopeDark(css) {
    return String(css || '')
      .replace(/html\.dark/g, '.dark')
      .replace(/\.dark\{/g, '.dark,:host(.dark){');
  }

  // Light tokens live on :root, which does not match inside a shadow root; add :host.
  function scopeRoot(css) {
    return String(css || '').replace(/:root\{/g, ':root,:host{');
  }

  function adaptKitCss(css) {
    return scopeRoot(scopeDark(hoistProperties(remToPx(css))));
  }

  // Used only when the manager cannot load the Basecoat @resource.
  const FALLBACK_CSS = `
:host{--background:#fff;--foreground:#0a0a0a;--card:#fff;--muted:#f5f5f5;--muted-foreground:#525252;--border:#e5e5e5;--input:#e5e5e5;--primary:#171717;--primary-foreground:#fafafa;--secondary:#f5f5f5;--destructive:#dc2626;--radius:10px}
.dark{--background:#0a0a0a;--foreground:#fafafa;--card:#171717;--muted:#262626;--muted-foreground:#a3a3a3;--border:#333;--input:#333;--primary:#e5e5e5;--primary-foreground:#171717;--secondary:#262626}
*{box-sizing:border-box}
.btn{display:inline-flex;align-items:center;gap:6px;padding:6px 12px;border-radius:var(--radius);border:1px solid var(--primary);background:var(--primary);color:var(--primary-foreground);font:inherit;cursor:pointer}
.btn[data-variant=outline],.btn[data-variant=secondary],.btn[data-variant=ghost]{background:transparent;color:var(--foreground);border-color:var(--border)}
.btn:disabled{opacity:.5;cursor:not-allowed}
.badge{display:inline-flex;align-items:center;padding:0 8px;border-radius:999px;border:1px solid var(--border);font-size:13px;background:var(--secondary);color:var(--foreground)}
.card{border:1px solid var(--border);border-radius:var(--radius);background:var(--card);padding:16px}
.input,.select,.textarea{font:inherit;color:inherit;background:transparent;border:1px solid var(--input);border-radius:var(--radius);padding:6px 10px}
.alert{border:1px solid var(--border);border-radius:var(--radius);padding:12px 16px}
.alert[data-variant=destructive]{color:var(--destructive)}
.table{width:100%;border-collapse:collapse}.table td,.table th{border-bottom:1px solid var(--border);padding:8px;text-align:left;vertical-align:top}
[role=tab]{font:inherit;background:transparent;color:var(--muted-foreground);border:0;padding:6px 12px;border-radius:var(--radius);cursor:pointer}
[role=tab][aria-selected=true]{background:var(--muted);color:var(--foreground)}
:focus-visible{outline:2px solid var(--foreground);outline-offset:2px}
`;

  const APP_CSS = `
.yan-app{position:fixed;inset:0;display:flex;flex-direction:column;background:var(--background);color:var(--foreground);font-family:var(--font-sans,system-ui,sans-serif);font-size:16px;line-height:1.5;color-scheme:light;text-align:left}
.yan-app.dark{color-scheme:dark}
.yan-header{display:flex;flex-wrap:wrap;align-items:flex-start;justify-content:space-between;gap:12px;padding:16px 24px;border-bottom:1px solid var(--border)}
.yan-heading{min-width:0;flex:1 1 320px}
.yan-heading h1{font-size:20px;font-weight:600;margin:0}
.yan-heading p{margin:4px 0 0;overflow-wrap:anywhere}
.yan-actions{display:flex;flex-wrap:wrap;gap:8px}
.yan-status{flex-basis:100%;margin:0;min-height:24px}
.yan-body{flex:1;min-height:0;display:flex;flex-direction:column;gap:0}
.yan-body>[role=tablist]{margin:12px 24px 0;max-width:calc(100% - 48px);overflow-x:auto}
.yan-main{flex:1;min-height:0;overflow:auto;padding:24px}
.label{gap:8px}
.field{gap:6px}
.card[data-size=sm]{padding-top:16px;padding-bottom:16px}
.yan-container{max-width:960px;margin:0 auto;display:flex;flex-direction:column;gap:16px}
.yan-muted{color:var(--muted-foreground)}
.yan-row{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
.yan-stack{display:flex;flex-direction:column;gap:12px}
.yan-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:12px}
.yan-prose{overflow-wrap:anywhere}
.yan-prose p,.yan-prose li{margin:4px 0}
.yan-prose ul,.yan-prose ol{padding-left:24px;margin:4px 0}
.yan-prose ul{list-style:disc}.yan-prose ol{list-style:decimal}
.yan-prose h3,.yan-prose h4,.yan-prose h5,.yan-prose h6{font-weight:600;margin:12px 0 4px}
.yan-prose a{text-decoration:underline}
.yan-prose code{font-family:var(--font-mono,monospace);font-size:14px}
.yan-prose mark{background:var(--accent);color:var(--accent-foreground,var(--foreground));padding:0 4px;border-radius:4px}
.yan-ts{cursor:pointer;margin:0 2px;font-variant-numeric:tabular-nums}
.yan-transcript{list-style:none;padding:0;margin:0;display:flex;flex-direction:column;gap:6px}
.yan-transcript li{display:flex;gap:12px;align-items:baseline}
.yan-chat{display:flex;flex-direction:column;gap:12px}
.yan-msg{padding:12px;border:1px solid var(--border);border-radius:var(--radius)}
.yan-msg-user{background:var(--muted)}
.yan-dot{display:inline-block;width:10px;height:10px;border-radius:50%;margin-right:6px;vertical-align:middle}
.yan-section-title{font-size:18px;font-weight:600;margin:0}
.card>section{display:flex;flex-direction:column;gap:12px}
.card>header h2{font-size:18px;font-weight:600;margin:0}
.yan-num{max-width:140px}
@media (max-width:640px){.yan-header,.yan-main{padding-left:16px;padding-right:16px}.yan-body>[role=tablist]{margin-left:16px;margin-right:16px;max-width:calc(100% - 32px)}}
@media (prefers-reduced-motion:reduce){*{transition:none!important;animation:none!important}}
`;

  const api = { remToPx, hoistProperties, scopeDark, scopeRoot, adaptKitCss, FALLBACK_CSS, APP_CSS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.YanKit = api;
})(typeof YAN_ROOT !== 'undefined' ? YAN_ROOT : globalThis);
