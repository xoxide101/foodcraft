/* Craft edge scroll (craft-edge.js): Office-style ‹ › at the ends of any strip wider than the screen, instead of a scroll bar
   (screens stay pixel-tight). Every Craft app loads it; the master is pluginscraft/include/craft-edge.js.
   Any element that scrolls sideways (overflow-x auto/scroll) and is a strip (not taller than a few rows) gets them, as it
   appears: tabs, chips, toolbars, picture rows, status bars. Click: most of a screen; hold: keeps going; Shift+wheel,
   touchpads and a swipe still scroll. Text boxes, code, editable text and big two-way areas (a canvas, a wide table) keep theirs.
     data-edge="no"   on an element or a parent: keep its scroll bar          data-edge="yes": ‹ › whatever its height
     window.CRAFT_EDGE_AUTO = false   no automatic look-round in this app     CraftEdgeScroll(el)   ‹ › on that element now
     CraftEdgeScroll.auto()   look round now */
(function () {
  'use strict';
  if (!document.getElementById('craft-edge-css')) {
    const s = document.createElement('style'); s.id = 'craft-edge-css';
    s.textContent = `.es-host { position: relative; min-width: 0; max-width: 100%; }\n.es-wrap { scrollbar-width: none; -ms-overflow-style: none; }\n.es-wrap::-webkit-scrollbar { display: none; }\n.es-btn { position: absolute; top: 0; bottom: 0; z-index: 6; width: 24px; padding: 0; border: 0; cursor: pointer; color: var(--fg, #1f2430); display: block; }\n.es-btn[hidden] { display: none; }\n.es-btn.l { left: 0; background: linear-gradient(to right, color-mix(in srgb, var(--panel, #fff) 96%, transparent), color-mix(in srgb, var(--panel, #fff) 70%, transparent)); box-shadow: 3px 0 6px -3px rgba(0, 0, 0, .35); }\n.es-btn.r { right: 0; background: linear-gradient(to left, color-mix(in srgb, var(--panel, #fff) 96%, transparent), color-mix(in srgb, var(--panel, #fff) 70%, transparent)); box-shadow: -3px 0 6px -3px rgba(0, 0, 0, .35); }\n.es-btn .es-ch { position: absolute; left: 1px; top: 8px; display: block; width: 22px; height: 36px; line-height: 33px; font-size: 24px; font-weight: 700; text-align: center; border-radius: 7px; background: var(--panel-2, #eef0f4); border: 1px solid var(--line, #d5d9e1); box-sizing: border-box; }\n.es-host:has(> .crb-tabs) .es-btn .es-ch { height: 24px; line-height: 21px; font-size: 18px; top: 3px; }\n.es-btn:hover .es-ch { background: var(--accent, #2f6fdd); color: #fff; }\n.es-btn:focus-visible { outline: 2px solid var(--accent, #2f6fdd); }\n.es-host.es-status { flex: none; }\n.es-host.es-status .es-btn .es-ch { height: 22px; line-height: 19px; font-size: 17px; top: calc(50% - 11px) !important; }`;
    (document.head || document.documentElement).append(s);
  }
  if (!window.CraftEdgeScroll) {
  function edgeScroll(w) {
    if (!w || w.dataset.es || !w.parentNode) return;
    w.dataset.es = '1';
    const host = document.createElement('div'); host.className = 'es-host';
    const cs = getComputedStyle(w);
    for (const p of ['flex', 'alignSelf', 'justifySelf', 'gridArea', 'gridColumn', 'gridRow', 'order', 'margin', 'width', 'maxWidth', 'minWidth', 'position', 'top', 'bottom', 'left', 'right', 'zIndex']) {
      const v = w.style[p] || (['flex', 'gridArea', 'gridColumn', 'gridRow', 'order', 'alignSelf', 'margin'].includes(p) ? cs[p] : '');
      if (v && v !== 'auto' && !(p === 'margin' && v === '0px') && !(p === 'order' && v === '0') && !(p === 'flex' && v === '0 1 auto')) host.style[p] = v;
    }
    if (cs.position === 'sticky' || cs.position === 'fixed' || cs.position === 'absolute') { host.style.position = cs.position; for (const p of ['top', 'bottom', 'left', 'right', 'zIndex']) if (cs[p] !== 'auto') host.style[p] = cs[p]; w.style.position = 'static'; }
    if (cs.display === 'none') return; if (cs.flexGrow !== '0' || /%/.test(w.style.width)) w.style.width = '100%';
    w.parentNode.insertBefore(host, w); host.append(w); w.classList.add('es-wrap');
    if (w.style.margin || cs.margin !== '0px') w.style.margin = '0';
    const btn = (dir) => {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'es-btn no-print ' + (dir < 0 ? 'l' : 'r');
      b.title = dir < 0 ? 'Scroll left (hold to keep going)' : 'Scroll right (hold to keep going)'; b.setAttribute('aria-label', dir < 0 ? 'Scroll left' : 'Scroll right');
      b.innerHTML = `<span class="es-ch">${dir < 0 ? '‹' : '›'}</span>`;
      let t = null;
      const step = (smooth) => w.scrollBy({ left: dir * Math.max(80, w.clientWidth * (smooth ? 0.8 : 0.25)), behavior: smooth ? 'smooth' : 'auto' });
      const stop = () => { clearTimeout(t); clearInterval(t); t = null; };
      b.addEventListener('pointerdown', (e) => { if (e.button !== 0) return; e.preventDefault(); step(true); t = setTimeout(() => { t = setInterval(() => step(false), 90); }, 380); });
      ['pointerup', 'pointerleave', 'pointercancel'].forEach((k) => b.addEventListener(k, stop));
      b.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); step(true); } });
      host.append(b); return b;
    };
    const L = btn(-1), R = btn(1);
    const sync = () => { const max = w.scrollWidth - w.clientWidth; L.hidden = !(max > 2 && w.scrollLeft > 2); R.hidden = !(max > 2 && w.scrollLeft < max - 2); };
    w.addEventListener('scroll', sync, { passive: true });
    if (window.ResizeObserver) { const ro = new ResizeObserver(sync); ro.observe(w); for (const c of w.children) ro.observe(c); new MutationObserver(() => { for (const c of w.children) ro.observe(c); sync(); }).observe(w, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden'] }); }
    sync(); setTimeout(sync, 300);
  }
    window.CraftEdgeScroll = edgeScroll;
  }
  const edgeScroll = (el) => window.CraftEdgeScroll(el);
  // Any strip that scrolls sideways (overflow-x auto/scroll, not taller than a few rows) gets ‹ › instead of a scroll bar,
  // in every app, as it appears. Not: text boxes, code, editable text, big two-way areas (a canvas, a wide table, a page).
  //   data-edge="no" on an element (or a parent) keeps its scroll bar; data-edge="yes" asks for ‹ › whatever its height.
  // window.CRAFT_EDGE_AUTO = false turns the automatic look-round off for an app.
  function edgeAuto() {
    if (window.CRAFT_EDGE_AUTO === false || !document.body) return;
    const all = document.body.querySelectorAll('*');
    for (const el of all) {
      if (el.dataset.es || el.closest('[data-edge="no"], .es-btn, svg, iframe, textarea, pre, code, [contenteditable="true"], [contenteditable=""]')) continue;
      if (/^(TEXTAREA|PRE|CODE|CANVAS|SELECT|INPUT|TABLE|TBODY|TR|IMG|VIDEO|svg|HTML|BODY|MAIN)$/i.test(el.tagName)) continue;
      const cs = getComputedStyle(el); if (cs.overflowX !== 'auto' && cs.overflowX !== 'scroll') continue;
      const yes = el.dataset.edge === 'yes';
      if (!yes) {
        if (el.clientHeight > 150 || el.clientHeight < 12) continue;                         // (a big area scrolls both ways: its bars stay)
        if (cs.overflowY === 'auto' || cs.overflowY === 'scroll') { if (el.scrollHeight > el.clientHeight + 2) continue; }
        if (el.scrollWidth <= el.clientWidth + 2) continue;                                   // (nothing to scroll yet: looked at again later)
        if (el.querySelector(':scope > table')) continue;                                    // (a wide table: its scroll bar stays)
      }
      edgeScroll(el);
    }
  }
  let edgeT = 0; const edgeSoon = () => { clearTimeout(edgeT); edgeT = setTimeout(edgeAuto, 400); };
  const edgeStart = () => { edgeAuto(); new MutationObserver(edgeSoon).observe(document.body, { childList: true, subtree: true }); addEventListener('resize', edgeSoon); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => setTimeout(edgeStart, 300)); else setTimeout(edgeStart, 300);
  window.CraftEdgeScroll.auto = edgeAuto;
})();
