/* Craft inserts: the Craft family's pictures, codes, symbols and borders inside the ArtCraft apps (master in pluginscraft/include).
 *
 * An "Insert ▾" menu on the Craft bar (craft-host-bar.js) of an app that has a command API (window.<app>.execute, as in
 * WordCraft). Everything comes from the sister Craft apps on the same server, loaded on first use:
 *   Clip art…            the clip-art picker (clip-art server, this browser's library, My pictures)   ← ../pluginscraft/include/
 *   Barcode or QR code…  BarcodeCraft's Insert › Barcode window (every symbology, Wi-Fi, contact cards…)
 *   Symbols…  Emoji…     the Symbols picker (dingbats in their own fonts, emoji with skin tones)
 *   Picture bullet…      any symbol or emoji as the bullet of the list you are in (the "graphic points")
 *   Page border…         PressCraft's art borders (stars, hearts, flowers, rope, deco…) or your own designs, as a picture
 *                        behind the text, exactly the size of the page; plus plain line borders (the app's own)
 *   Border designer…     ShiftCraft/PressCraft's Border designer: your designs are shared with PressCraft (same list)
 * For scripts and agents: window.CraftInserts.{clipart, barcode, symbol, emoji, bullet, border, designer, picture(blob, opts)}.
 */
(function () {
  'use strict';
  if (window.CraftInserts) return;
  const me = document.currentScript;
  const APP = (document.querySelector('script[data-app]') || me || {}).dataset ? ((document.querySelector('script[data-app]') || me).dataset.app || '') : '';
  const NAME = (document.querySelector('script[data-name]') || {}).dataset ? (document.querySelector('script[data-name]').dataset.name || APP) : APP;
  const PLUG = window.CRAFT_INSERTS_PLUGINS || '../pluginscraft/';
  const PRESS = window.CRAFT_INSERTS_PRESS || '../presscraft/';
  const VER = 'i1';   // change when the borrowed files change (these servers keep .js files a year)
  // ---- Craft trace (the same few lines in craft-words.js and craft-inserts.js; whichever loads first makes it): every time a
  //      Craft part does something it says so — a ✦ pill on the Craft bar flashes "LibraryCraft · spelling", and a click on
  //      the pill lists everything Craft did on this page (time, part, what, how it went). window.CraftTrace(part, what, bad?)
  if (!window.CraftTrace) {
    const LOG = [], KEY = 'craft-trace';
    try { LOG.push(...JSON.parse(sessionStorage.getItem(KEY) || '[]')); } catch (e) { /* none yet */ }
    let pill = null, list = null;
    const flareCss = () => {
      if (document.getElementById('craft-flare-css')) return;
      const st = document.createElement('style'); st.id = 'craft-flare-css';
      st.textContent = `@keyframes craftFlare{0%{box-shadow:0 0 0 0 rgba(255,214,90,.9),0 0 6px 2px rgba(255,190,40,.7)}50%{box-shadow:0 0 0 7px rgba(255,214,90,0),0 0 18px 7px rgba(255,170,20,.85)}100%{box-shadow:0 0 0 0 rgba(255,214,90,0),0 0 6px 2px rgba(255,190,40,.7)}}
@keyframes craftSpark{0%{transform:rotate(0) scale(1)}50%{transform:rotate(180deg) scale(1.35)}100%{transform:rotate(360deg) scale(1)}}
.craft-flare{animation:craftFlare 1.1s ease-in-out infinite;border-color:#ffd65a!important;color:#fff3b0!important}.craft-flare .cf-star{display:inline-block;animation:craftSpark 1.1s linear infinite;color:#ffe680;text-shadow:0 0 6px #ffcc33,0 0 12px #ff9f1a}
.craft-using{display:inline-flex;align-items:center;gap:4px;margin-right:auto;padding:1px 8px;border-radius:9px;background:#2b2410;color:#f5d76e;font:600 11px system-ui,Segoe UI,sans-serif;animation:craftFlare 1.6s ease-in-out infinite}`;
      document.head.appendChild(st);
    };
    let openCount = 0;
    const mk = () => {
      if (pill && pill.isConnected) return pill;
      pill = document.createElement('button'); pill.type = 'button'; pill.title = 'Craft parts used on this page (click for the list)';
      pill.style.cssText = 'margin-left:6px;padding:1px 9px;border-radius:10px;border:1px solid #c9a227;background:#2b2410;color:#f5d76e;font:12px system-ui,Segoe UI,sans-serif;cursor:pointer;white-space:nowrap;max-width:46vw;overflow:hidden;text-overflow:ellipsis';
      pill.onclick = () => {
        if (list) { list.remove(); list = null; return; }
        list = document.createElement('div');
        list.style.cssText = 'position:fixed;z-index:2147483002;top:36px;right:8px;width:min(520px,92vw);max-height:60vh;overflow:auto;background:#fff;color:#222;border:1px solid #999;border-radius:6px;box-shadow:0 6px 24px rgba(0,0,0,.25);font:12px/1.45 system-ui,Segoe UI,sans-serif;padding:8px 10px';
        const rows = LOG.slice(-200).reverse().map((r) => `<div style="border-top:1px solid #eee;padding:2px 0;${r.bad ? 'color:#b00' : ''}"><span style="color:#888">${r.t}</span> <b>${r.part}</b> · ${r.what.replace(/</g, '&lt;')}</div>`).join('');
        list.innerHTML = `<div style="display:flex;justify-content:space-between"><b>✦ Craft parts used here (${LOG.length})</b><span><button type="button" data-c>Clear</button> <button type="button" data-x>✕</button></span></div>` + (rows || '<div>Nothing yet.</div>');
        list.querySelector('[data-x]').onclick = () => { list.remove(); list = null; };
        list.querySelector('[data-c]').onclick = () => { LOG.length = 0; sessionStorage.removeItem(KEY); list.remove(); list = null; show(); };
        document.body.append(list);
      };
      const bar = document.getElementById('chbar');
      if (bar) bar.append(pill); else { pill.style.cssText += ';position:fixed;left:8px;bottom:8px;z-index:2147483000'; document.body.append(pill); }
      return pill;
    };
    const show = (last) => { flareCss(); const p = mk(); p.innerHTML = ''; const st = document.createElement('span'); st.className = 'cf-star'; st.textContent = '✦'; p.append(st, ' ' + (last ? last.part + ' · ' + last.what : (openCount ? 'Using Craft plugins' : 'Craft ' + LOG.length))); p.classList.toggle('craft-flare', !!last || openCount > 0); p.style.background = last ? (last.bad ? '#5a1010' : '#4a3a08') : '#2b2410'; clearTimeout(show.t); if (last) show.t = setTimeout(() => show(), 5000); };
    window.CraftTrace = (part, what, bad) => {
      const r = { t: new Date().toLocaleTimeString(), part, what: String(what), bad: !!bad };
      LOG.push(r); if (LOG.length > 500) LOG.splice(0, LOG.length - 500);
      try { sessionStorage.setItem(KEY, JSON.stringify(LOG.slice(-200))); } catch (e) { /* full */ }
      try { show(r); } catch (e) { /* no page yet */ }
      console.info('✦ Craft', part, '·', r.what);
    };
    window.CraftTrace.log = () => LOG.slice();
    // a Craft window is open: the pill keeps flaring until it closes. badge(part) → the "✦ Using Craft plugins · part" label for its header
    window.CraftTrace.open = () => { openCount++; try { show(); } catch (e) { /* no page yet */ } let done = false; return () => { if (done) return; done = true; openCount = Math.max(0, openCount - 1); try { show(); } catch (e) { /* gone */ } }; };
    window.CraftTrace.badge = (part) => { flareCss(); const b = document.createElement('span'); b.className = 'craft-using'; b.title = 'This window is a Craft plugin, not part of the app itself'; b.textContent = '✦ Using Craft plugins' + (part ? ' · ' + part : ''); return b; };
  }
  const trace = (part, what, bad) => window.CraftTrace(part, what, bad);

  const host = () => { const h = APP && window[APP]; return h && typeof h.execute === 'function' ? h : (window.wordcraft && window.wordcraft.execute ? window.wordcraft : null); };
  const x = (id, p) => host().execute(id, p || {});
  const say = (m) => { const e = document.getElementById('chb-msg'); if (e) { e.textContent = m; clearTimeout(say.t); say.t = setTimeout(() => { e.textContent = ''; }, 8000); } else console.log('[Craft inserts]', m); };

  // ---- borrowing the sister apps' parts ------------------------------------------------------------------------
  const loaded = new Map();
  const script = (src) => {
    if (!loaded.has(src)) loaded.set(src, new Promise((ok, no) => {
      const s = document.createElement('script'); s.src = src + (src.includes('?') ? '' : '?v=' + VER); s.charset = 'utf-8';
      s.onload = () => ok(); s.onerror = () => { loaded.delete(src); no(new Error('Could not load ' + src)); };
      document.head.appendChild(s);
    }));
    return loaded.get(src);
  };
  const need = {
    clipart: () => window.CraftClipartPicker ? Promise.resolve() : script(PLUG + 'include/clipart-picker.js'),
    barcode: async () => { if (window.CraftBarcode) return; await script(PLUG + 'lib/bwip-js-min.js'); await script(PLUG + 'lib/qrcode.min.js'); await script(PLUG + 'include/craft-barcode.js'); },
    symbols: async () => {
      if (window.CraftSymbols) return;
      window.CraftFonts = window.CraftFonts || {}; if (!window.CraftFonts.base) window.CraftFonts.base = PLUG + 'fonts/';
      await script(PLUG + 'include/craft-symbols.js');
    },
    borders: async () => { if (!window.PressArt) await script(PRESS + 'js/art.js'); },
    designer: async () => { if (!window.makeBorderEngine) await script(PRESS + 'js/border-lab.js'); await need.borders(); },
  };

  // ---- pictures into the document --------------------------------------------------------------------------------
  const b64 = (blob) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).replace(/^data:[^,]*,/, '')); r.onerror = () => no(r.error); r.readAsDataURL(blob); });
  function rasterize(svg, wPx, hPx) {   // an SVG string → PNG blob at the size asked
    return new Promise((ok, no) => {
      const img = new Image();
      img.onload = () => {
        const c = document.createElement('canvas'); c.width = wPx; c.height = hPx;
        c.getContext('2d').drawImage(img, 0, 0, wPx, hPx);
        c.toBlob((b) => b ? ok(b) : no(new Error('The picture could not be drawn.')), 'image/png');
      };
      img.onerror = () => no(new Error('The picture could not be drawn.'));
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    });
  }
  async function picture(blob, opts) {
    opts = opts || {};
    if (!host()) throw new Error(NAME + ' has no command API for pictures.');
    if (/svg/.test(blob.type || '')) {   // the app takes pixels: draw the SVG sharp at 300 dpi for its width
      const svg = await blob.text(), wPt = opts.width || 144, m = /viewBox="[\d.\s-]*?([\d.]+)\s+([\d.]+)"/.exec(svg), ar = m ? (+m[2] / +m[1]) : 1;
      blob = await rasterize(svg, Math.round(wPt / 72 * 300), Math.round(wPt * ar / 72 * 300));
    }
    await x('insert.picture', { data: await b64(blob), width: opts.width || undefined, alt: opts.alt || '' });
    return true;
  }

  // a sister app's own window (clip art, barcode, symbols): pin the "Using Craft plugins" badge to it and keep the flare on
  // until it closes. open() is what opens it.
  async function adopt(part, open) {
    const before = new Set(document.body.children);
    await open();
    await new Promise((r) => setTimeout(r, 60));
    const w = [...document.body.children].filter((c) => !before.has(c) && c.tagName !== 'SCRIPT' && c.tagName !== 'STYLE' && c.getBoundingClientRect().width > 120).pop();
    if (!w) return;
    const box = (w.tagName === 'DIALOG' ? w : [...w.querySelectorAll('*')].find((c) => { const r = c.getBoundingClientRect(); return r.width > 200 && r.height > 120 && r.width < innerWidth * 0.99; })) || w;
    const b = window.CraftTrace.badge(part); b.style.cssText += ';position:fixed;z-index:2147483646;pointer-events:none';
    document.body.append(b);
    const place = () => { const r = box.getBoundingClientRect(); b.style.left = Math.max(4, r.left + 8) + 'px'; b.style.top = Math.max(2, r.top - 20) + 'px'; };
    place();
    const unflare = window.CraftTrace.open();
    const done = () => { clearInterval(iv); b.remove(); unflare(); };
    const iv = setInterval(() => { if (!w.isConnected || (w.tagName === 'DIALOG' && !w.open) || getComputedStyle(w).display === 'none') done(); else place(); }, 300);
  }

  async function clipart() {
    await need.clipart();
    await adopt('ClipArtCraft', () => window.CraftClipartPicker.open({ app: NAME, svg: true, onPick: async (p) => { try { await picture(p.file || p.png, { width: 144, alt: p.name }); trace('ClipArtCraft', 'clip art: ' + p.name); } catch (e) { trace('ClipArtCraft', e.message, true); } } }));
  }
  async function barcode() {
    await need.barcode();
    await adopt('BarcodeCraft', () => window.CraftBarcode.open({ app: NAME, onInsert: async (made) => {
      try { const png = await window.CraftBarcode.png(made, 300); await picture(png, { width: Math.round((made.wmm || 40) / 25.4 * 72), alt: made.type + ': ' + made.value }); trace('BarcodeCraft', made.type + ': ' + made.value); } catch (e) { trace('BarcodeCraft', e.message, true); }
    } }));
  }
  // a symbol into the document: emoji as a small colour picture the size of the text (WordCraft's canvas has no emoji font);
  // a dingbat as text in its own font, or as a picture too when the app does not have that font
  async function glyphPng(ch, font, px) {
    const c = document.createElement('canvas'), g = c.getContext('2d'), f = (font ? "'" + font + "'," : '') + "'Segoe UI Emoji','Apple Color Emoji','Noto Color Emoji','Segoe UI Symbol',sans-serif";
    if (font && document.fonts) { try { await document.fonts.load(px + 'px ' + "'" + font + "'", ch); } catch (e) { /* drawn with what there is */ } }
    g.font = px + 'px ' + f; const w = Math.ceil(g.measureText(ch).width) || px;
    c.width = w + 8; c.height = Math.ceil(px * 1.25);
    g.font = px + 'px ' + f; g.textBaseline = 'middle'; g.fillText(ch, 4, c.height / 2);
    return new Promise((ok) => c.toBlob(ok, 'image/png'));
  }
  async function textSize() { try { const s = await x('document.selection'); return (s && s.format && s.format.size) || 12; } catch (e) { return 12; } }
  async function putSymbol(s) {
    const pt = await textSize();
    if (s.kind === 'emoji') {
      const png = await glyphPng(s.char, '', 128);
      await x('insert.picture', { data: await b64(png), width: Math.round(pt * 1.25), alt: s.char });
      return trace('Craft symbols', 'emoji ' + s.char + ' (as a picture: ' + NAME + ' has no emoji font)');
    }
    await x('insert.symbol', s.font ? { char: s.char, font: s.font } : { char: s.char });
    let missing = false;
    if (s.font) { try { const m = await x('font.missing'); missing = (m && m.missing || []).some((f) => f.font === s.font); } catch (e) { /* unknown */ } }
    if (missing) {
      await x('edit.undo');
      const png = await glyphPng(s.char, s.font, 128);
      await x('insert.picture', { data: await b64(png), width: Math.round(pt * 1.1), alt: s.char });
      return trace('Craft symbols', s.char + ' (as a picture: ' + NAME + ' does not have ' + s.font + ')');
    }
    trace('Craft symbols', (s.kind || 'symbol') + ' ' + s.char + (s.font ? ' (' + s.font + ')' : ''));
  }
  async function symbol(tab) {
    await need.symbols();
    await adopt('Craft symbols', () => window.CraftSymbols.open({ tab: tab || 'dingbat', onPick: async (s) => { try { await putSymbol(s); } catch (e) { trace('Craft symbols', e.message, true); } } }));
  }
  async function bullet() {
    await need.symbols();
    await adopt('Craft symbols', () => window.CraftSymbols.open({ tab: 'dingbat', onPick: async (s) => {
      try { await x('para.bullets', {}); await x('para.defineBullet', Object.assign({ char: Array.from(s.char)[0] === s.char ? s.char : s.char }, s.font ? { font: s.font } : {})); trace('Craft symbols', 'picture bullet ' + s.char); }
      catch (e) { trace('Craft symbols', e.message, true); }
    } }));
  }

  // ---- page borders ----------------------------------------------------------------------------------------------
  const MYB_KEY = 'presscraft-borders';   // the Border designer's designs, shared with PressCraft (same server, same browser)
  const myBorders = () => { try { const b = JSON.parse(localStorage.getItem(MYB_KEY) || 'null'); return b && Array.isArray(b.designs) ? b : { designs: [], current: '' }; } catch (e) { return { designs: [], current: '' }; } };
  let engine = null;
  const designSvg = (s, W, H) => {   // W, H in CSS px; the engine draws at 96 px per inch for 150 dpi pages (as PressCraft does)
    engine = engine || window.makeBorderEngine();
    const k = 96 / 150, svg = engine.render(s, Math.round(W * k), Math.round(H * k));
    return svg.replace(/^(<svg[^>]*>)<rect [^>]*fill="#fff"\/>/, '$1').replace(/^<svg([^>]*?) width="[^"]*" height="[^"]*"/, `<svg$1 width="${W}" height="${H}" preserveAspectRatio="none"`);
  };
  async function pageInfo() {
    const l = await x('document.layout');
    const p = (l.pages || [])[l.caret ? l.caret.page : 0] || (l.pages || [])[0] || { w: 612, h: 792 };
    return { page: l.caret ? l.caret.page : 0, w: p.w, h: p.h };
  }
  async function placeBorder(svgFor, name) {   // svgFor(wPx, hPx) → SVG; put behind the text, the size of the page
    const pg = await pageInfo(), dpi = 150, wPx = Math.round(pg.w / 72 * dpi), hPx = Math.round(pg.h / 72 * dpi);
    const png = await rasterize(svgFor(wPx, hPx), wPx, hPx);
    await x('insert.picture', { data: await b64(png), width: pg.w, alt: name || 'Page border' });
    await x('arrange.wrap', { wrap: 'behindText' });
    await x('arrange.moveWithText', { value: false });
    await x('arrange.bounds', { x: 0, y: 0, width: pg.w, height: pg.h, page: pg.page });
    await x('picture.altText', { text: name || 'Page border', decorative: true }).catch(() => {});
    trace(placeBorder.part || 'PressCraft borders', (name || 'border') + ' round page ' + (pg.page + 1));
    say((name || 'The border') + ' is round page ' + (pg.page + 1) + '. It is a picture behind the text: click its edge to move or delete it.');
  }
  const border = {
    art: async (style, opts) => {
      await need.borders(); opts = opts || {};
      const size = opts.size || 14, color = opts.color || '#222222';
      await placeBorder((w, h) => window.PressArt.borderSvg(style, w, h, size * 150 / 96, color, (opts.inset == null ? 18 : opts.inset) * 150 / 96, opts.color2, opts.color3), (window.PressArt.BORDERS.find((b) => b[0] === style) || [0, style])[1]);
    },
    mine: async (id) => {
      await need.designer();
      const d = myBorders().designs.find((x) => x.id === id) || myBorders().designs[0];
      if (!d) throw new Error('No border designs yet: open the Border designer first.');
      placeBorder.part = 'Border designer'; try { await placeBorder((w, h) => designSvg(d.s, w, h), d.name); } finally { placeBorder.part = ''; }
    },
    line: (opts) => { trace('Craft borders', 'line border ' + ((opts && opts.style) || 'single')); return x('design.pageBorders', Object.assign({ kind: 'box', width: 3, color: '222222', style: 'single' }, opts || {})); },
    none: () => x('design.pageBorders', { kind: 'none' }),
  };

  // ---- the little windows ----------------------------------------------------------------------------------------
  function css() {
    if (document.getElementById('craft-inserts-css')) return;
    const s = document.createElement('style'); s.id = 'craft-inserts-css';
    s.textContent = `.ci-menu{position:fixed;z-index:2147483001;background:#fff;color:#222;border:1px solid #999;border-radius:6px;box-shadow:0 6px 24px rgba(0,0,0,.25);font:13px/1.3 system-ui,Segoe UI,sans-serif;padding:4px 0;min-width:210px}
.ci-menu button{display:block;width:100%;text-align:left;border:0;background:none;padding:6px 14px;font:inherit;cursor:pointer;color:inherit}.ci-menu button:hover{background:#e8eefc}.ci-menu hr{border:0;border-top:1px solid #ddd;margin:3px 0}
.ci-win{position:fixed;z-index:2147483001;left:50%;top:60px;transform:translateX(-50%);width:min(760px,94vw);max-height:80vh;overflow:auto;background:#fff;color:#222;border:1px solid #999;border-radius:8px;box-shadow:0 10px 40px rgba(0,0,0,.3);font:13px/1.4 system-ui,Segoe UI,sans-serif;padding:10px 14px}
.ci-win h3{margin:0 0 8px;display:flex;justify-content:space-between;align-items:center;font-size:15px}.ci-win h3 button{border:0;background:none;font-size:18px;cursor:pointer}
.ci-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(104px,1fr));gap:8px}.ci-grid button{border:1px solid #ccd;border-radius:6px;background:#fafbff;padding:4px;cursor:pointer;font:12px system-ui;color:#222}
.ci-grid button:hover{border-color:#3f6fd8;background:#eef3ff}.ci-grid img,.ci-grid .th svg{width:100%;height:110px;object-fit:contain;display:block}.ci-row{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin:6px 0 10px}
.ci-row label{display:flex;gap:4px;align-items:center}.ci-win .ci-lbl{color:#555;margin:10px 0 4px;font-weight:600}`;
    document.head.appendChild(s);
  }
  const el = (t, c, txt) => { const e = document.createElement(t); if (c) e.className = c; if (txt != null) e.textContent = txt; return e; };
  let openWin = null;
  let unflare = null;
  const closeWin = () => { if (unflare) { unflare(); unflare = null; } if (openWin) { openWin.remove(); openWin = null; } };
  function win(title, part) {
    css(); closeWin();
    const w = el('div', 'ci-win'), h = el('h3'), c = el('button', null, '✕'); c.title = 'Close (Esc)'; c.onclick = closeWin;
    const top = el('div'); top.style.cssText = 'display:flex;margin-bottom:6px'; top.append(window.CraftTrace.badge(part || 'Craft insert'));
    h.append(el('span', null, title), c); w.append(top, h); unflare = window.CraftTrace.open();
    document.body.append(w); openWin = w; return w;
  }
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && openWin) { closeWin(); e.stopPropagation(); } }, true);
  const svgUrl = (s) => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(s);

  async function borderWindow() {
    const w = win('Page border', 'PressCraft borders'), wait = el('div', 'ci-lbl', 'Opening the borders…'); w.append(wait);
    try { await need.borders(); } catch (e) { wait.textContent = e.message; return; }
    wait.remove();
    const row = el('div', 'ci-row'), col = el('input'), size = el('input'), inset = el('input');
    col.type = 'color'; col.value = '#222222'; size.type = 'range'; size.min = 6; size.max = 40; size.value = 14; inset.type = 'range'; inset.min = 0; inset.max = 60; inset.value = 18;
    const lab = (t, i) => { const l = el('label', null, t + ' '); l.append(i); return l; };
    row.append(lab('Colour', col), lab('Size', size), lab('From the edge', inset)); w.append(row);
    w.append(el('div', 'ci-lbl', 'Art borders (a picture behind the text, the size of the page)'));
    const grid = el('div', 'ci-grid'); w.append(grid);
    const draw = () => {
      grid.textContent = '';
      window.PressArt.BORDERS.forEach(([id, name]) => {
        const b = el('button'); b.type = 'button'; b.title = name;
        const im = el('img'); im.alt = ''; im.src = svgUrl(window.PressArt.borderSvg(id, 156, 200, +size.value * 0.5, col.value, +inset.value * 0.15));
        b.append(im, el('div', null, name));
        b.onclick = async () => { closeWin(); try { await border.art(id, { color: col.value, size: +size.value, inset: +inset.value }); } catch (e) { say(e.message); } };
        grid.append(b);
      });
    };
    draw(); col.oninput = size.oninput = inset.oninput = () => { clearTimeout(draw.t); draw.t = setTimeout(draw, 120); };
    const mine = myBorders().designs;
    w.append(el('div', 'ci-lbl', 'Your designs (the Border designer; the same list as PressCraft)'));
    const g2 = el('div', 'ci-grid'); w.append(g2);
    const des = el('button'); des.type = 'button'; des.append(el('div', null, '✎ Border designer…')); des.onclick = () => { closeWin(); designer(); }; g2.append(des);
    if (mine.length) {
      need.designer().then(() => mine.forEach((d) => {
        const b = el('button'); b.type = 'button'; b.title = d.name;
        const th = el('div', 'th'); try { th.innerHTML = (engine = engine || window.makeBorderEngine()).render(d.s, 156, 200); } catch (e) { th.textContent = d.name; }
        b.append(th, el('div', null, d.name)); b.onclick = async () => { closeWin(); try { await border.mine(d.id); } catch (e) { say(e.message); } }; g2.append(b);
      })).catch((e) => g2.append(el('div', null, e.message)));
    }
    w.append(el('div', 'ci-lbl', 'Plain lines (the app’s own page border, on every page)'));
    const r2 = el('div', 'ci-row');
    [['single', 'Single'], ['double', 'Double'], ['thick', 'Thick'], ['dotted', 'Dotted'], ['dashed', 'Dashed'], ['triple', 'Triple'], ['wave', 'Wave']].forEach(([st, n]) => {
      const b = el('button', null, n); b.type = 'button'; b.onclick = async () => { closeWin(); try { await border.line({ style: st, color: col.value.slice(1), width: Math.max(1, Math.round(+size.value / 4)) }); } catch (e) { say(e.message); } }; r2.append(b);
    });
    const none = el('button', null, 'No line border'); none.type = 'button'; none.onclick = async () => { closeWin(); try { await border.none(); } catch (e) { say(e.message); } }; r2.append(none);
    w.append(r2);
  }

  async function designer() {
    try { await need.designer(); } catch (e) { return say(e.message); }
    if (!window.BORDER_LAB_SRC) return say('The Border designer could not be loaded.');
    css(); closeWin();
    const pg = host() ? await pageInfo().catch(() => ({ w: 612, h: 792, page: 0 })) : { w: 612, h: 792, page: 0 };
    let data = myBorders();
    const back = el('div', 'ci-win'); back.style.cssText = 'width:96vw;height:90vh;max-height:none;padding:0;display:flex;flex-direction:column;overflow:hidden;top:3vh';
    const head = el('h3'); head.style.cssText = 'margin:0;padding:8px 12px;border-bottom:1px solid #ddd;gap:10px';
    const use = el('button', null, 'Put it on this page'); use.style.cssText = 'font-size:13px;border:1px solid #3f6fd8;border-radius:5px;padding:3px 10px;background:#eef3ff;cursor:pointer';
    const cl = el('button', null, '✕');
    head.append(window.CraftTrace.badge('Border designer'), el('span', null, 'Border designer — ' + NAME + ' page ' + (pg.page + 1)), use, cl);
    const fr = el('iframe'); fr.title = 'Border designer'; fr.style.cssText = 'flex:1;border:0;width:100%';
    back.append(head, fr); document.body.append(back); openWin = back; unflare = window.CraftTrace.open();
    const save = () => { try { localStorage.setItem(MYB_KEY, JSON.stringify(data)); } catch (e) { say('This browser is full: the border designs could not be kept.'); } };
    const go = async () => { const d = data.designs.find((q) => q.id === data.current) || data.designs[0]; closeWin(); if (d) { try { await border.mine(d.id); } catch (e) { say(e.message); } } };
    use.onclick = go; cl.onclick = closeWin;
    window.BORDER_HOST = {
      get: () => JSON.parse(JSON.stringify(data)),
      put: (b) => { data = JSON.parse(JSON.stringify(b)); save(); },
      opener: () => 'free', back: () => true, goBack: closeWin,
      paper: () => ({ w: +(pg.w / 72).toFixed(3), h: +(pg.h / 72).toFixed(3), name: NAME + ' page ' + (pg.page + 1) + ' (' + (pg.w / 72).toFixed(2) + ' × ' + (pg.h / 72).toFixed(2) + ' in)' }),
      useOnPrint: () => {}, usingOnPrint: () => false, useAndLeave: go,
      words: { use: 'Put it on this page', useTitle: 'Put this border round the ' + NAME + ' page you are on', back: '← Back to ' + NAME, kept: 'Kept in this browser as you change it (the same designs as PressCraft).' },
      clipart: async (pick) => { await need.clipart(); window.CraftClipartPicker.open({ app: NAME, svg: true, onPick: (p) => pick(p.file, p.name) }); },
    };
    window.LAB_ICONS = window.LAB_ICONS || null;
    fr.srcdoc = window.BORDER_LAB_SRC;
  }

  // ---- the Craft ribbon: every Craft function in one place (the ✦ Craft button on the Craft bar), and pinned as a side toolbar
  const W = () => window.CraftWords || {};
  const GROUPS = [
    ['Words', 'LibraryCraft', [
      ['abc✓', 'Spelling', 'F7', 'Check the whole document against LibraryCraft’s 1.57 million words (US/UK English, known misspellings); click a suggestion to fix it', () => W().docSpelling && W().docSpelling()],
      ['\u{1F4D6}', 'Thesaurus', 'Shift+F7', 'Meaning, synonyms, opposites and slang for the word at the cursor; click one to swap it in', () => W().docThesaurus && W().docThesaurus()],
      ['⇄', 'Replace everywhere', 'Ctrl+Shift+H', 'Every match listed with its line; untick any to keep; several old => new pairs at once', () => W().replaceEverywhere && W().replaceEverywhere()],
    ]],
    ['Pictures', 'ClipArtCraft · BarcodeCraft', [
      ['\u{1F5BC}', 'Clip art', '', 'The clip-art library: the clip-art server, this browser, My pictures', clipart],
      ['▓', 'Barcode / QR', '', 'Every barcode and QR code: links, Wi-Fi, contact cards, events', barcode],
    ]],
    ['Symbols', 'Craft symbols', [
      ['✦', 'Symbols', '', 'Dingbats in their own fonts, searchable by name', () => symbol('dingbat')],
      ['\u{1F600}', 'Emoji', '', 'Emoji with skin tones (put in as small colour pictures)', () => symbol('emoji')],
      ['•', 'Picture bullet', '', 'Any symbol as the bullet of the list you are in', bullet],
    ]],
    ['Borders', 'PressCraft', [
      ['▣', 'Page border', '', 'Art borders (stars, hearts, flowers, rope, deco…) behind the text, or plain lines', borderWindow],
      ['✎', 'Border designer', '', 'Design your own border (the same designs as PressCraft)', designer],
    ]],
    ['Activity', 'Craft trace', [
      ['✦', 'What Craft did', '', 'The list of every Craft part used on this page', () => { const p = document.querySelector('.craft-flare, [title^="Craft parts used"]'); if (p) p.click(); }],
    ]],
  ];
  const PIN_KEY = 'craft-ribbon-pinned';
  let menu = null, btn = null, rail = null;
  const closeMenu = () => { if (menu) { menu.remove(); menu = null; } };
  addEventListener('pointerdown', (e) => { if (menu && !menu.contains(e.target) && !(btn && btn.contains(e.target))) closeMenu(); }, true);
  const run = (it, from) => { closeMenu(); trace(from, it[1]); Promise.resolve(it[4]()).catch((e) => trace(from, e.message, true)); };
  function ribbonCss() {
    if (document.getElementById('craft-ribbon-css')) return;
    const st = document.createElement('style'); st.id = 'craft-ribbon-css';
    st.textContent = `.cr-rib{position:fixed;z-index:2147483001;left:8px;right:8px;top:36px;display:flex;flex-wrap:wrap;align-items:stretch;gap:0;background:#fbfbfd;color:#222;border:1px solid #999;border-radius:6px;box-shadow:0 6px 24px rgba(0,0,0,.25);font:12px system-ui,Segoe UI,sans-serif;padding:6px 6px 2px}
.cr-g{display:flex;flex-direction:column;padding:0 8px;border-right:1px solid #ddd}.cr-g:last-of-type{border-right:0}.cr-btns{display:flex;gap:2px}.cr-name{text-align:center;color:#666;font-size:11px;padding:3px 0 1px}
.cr-b{display:flex;flex-direction:column;align-items:center;gap:2px;min-width:68px;max-width:92px;border:1px solid transparent;border-radius:5px;background:none;padding:4px 4px 3px;cursor:pointer;font:inherit;color:inherit}
.cr-b:hover{background:#e8eefc;border-color:#b9c9f0}.cr-i{font-size:22px;line-height:26px}.cr-k{color:#888;font-size:10px}.cr-side{display:flex;flex-direction:column;justify-content:space-between;align-items:flex-start;gap:6px;padding:0 6px}
.cr-rail{position:fixed;z-index:2147483000;right:4px;top:120px;display:flex;flex-direction:column;gap:2px;background:#fbfbfd;border:1px solid #999;border-radius:8px;box-shadow:0 4px 14px rgba(0,0,0,.2);padding:4px}
.cr-rail button{width:34px;height:32px;border:0;border-radius:5px;background:none;font-size:18px;cursor:pointer;color:#222}.cr-rail button:hover{background:#e8eefc}.cr-rail hr{border:0;border-top:1px solid #ddd;margin:2px 3px}
.cr-rail .cr-star{font-size:15px;color:#a07800}
.cr-dock{right:auto;border:0;border-radius:0;box-shadow:none;background:#1f1f1f;color:#eee;padding:2px 4px 0;flex-wrap:nowrap;overflow-x:auto;overflow-y:hidden;scrollbar-width:thin;z-index:2147482990}
.cr-dock .cr-b{min-width:54px;padding:2px 3px}.cr-dock .cr-b:hover{background:#3a3a3a;border-color:#555}.cr-dock .cr-i{font-size:18px;line-height:20px}
.cr-dock .cr-name{color:#aaa;font-size:10px;padding:1px 0 0;white-space:nowrap}.cr-dock .cr-g{border-right-color:#444;justify-content:space-between}.cr-dock .cr-side{font-size:11px;color:#ccc}`;
    document.head.appendChild(st);
  }
  function fill(panel, dark) {
    const side = el('div', 'cr-side'); side.append(window.CraftTrace.badge());
    const pin = el('label'); const cb = el('input'); cb.type = 'checkbox'; cb.checked = localStorage.getItem(PIN_KEY) === '1';
    cb.onchange = () => { localStorage.setItem(PIN_KEY, cb.checked ? '1' : '0'); drawRail(); }; pin.append(cb, dark ? ' Side toolbar' : ' Pin as a side toolbar'); pin.title = 'Keep the Craft functions as a small toolbar at the right (names on hover)';
    side.append(pin); panel.append(side);
    GROUPS.forEach(([name, from, items]) => {
      const g = el('div', 'cr-g'), row = el('div', 'cr-btns');
      items.forEach((it) => {
        const b = el('button', 'cr-b'); b.type = 'button'; b.title = it[1] + (it[2] ? ' (' + it[2] + ')' : '') + '\n' + it[3] + '\nFrom: ' + from;
        b.append(el('span', 'cr-i', it[0]), el('span', null, it[1])); if (it[2] && !dark) b.append(el('span', 'cr-k', it[2]));
        b.onclick = () => run(it, from.split(' · ')[0]); row.append(b);
      });
      g.append(row, el('div', 'cr-name', name + ' · ' + from)); panel.append(g);
    });
  }
  function ribbon() {
    if (menu) return closeMenu();
    css(); ribbonCss(); menu = el('div', 'cr-rib'); fill(menu);
    document.body.append(menu);
  }

  // ---- a real "Craft" tab in the app's own ribbon (WordCraft): the tab is made with tools.customizeRibbon, and while it is
  // the active tab our own Craft buttons are laid over its body (the app's ribbon is drawn on a canvas, so we cover it).
  const TAB = 'Craft', BODY_TOP = 51, BODY_H = 69;      // ribbon body below the canvas top, in the app's points
  let dock = null, tabBusy = false;
  async function makeTab(h) {
    const u = await h.uiInspect(); const tabs = (u.ui && u.ui.ribbon && u.ui.ribbon.tabs) || [];
    if (tabs.some((t) => t.name === TAB)) return;
    const ex = (p) => h.execute('tools.customizeRibbon', p);
    await ex({ newTab: { name: TAB, after: 'Home' } });
    const plan = [['Words · LibraryCraft', ['review.spelling', 'review.thesaurus', 'edit.findReplace']], ['Pictures · ClipArtCraft', ['insert.picture']],
      ['Symbols', ['insert.symbol', 'para.defineBullet']], ['Borders · PressCraft', ['design.pageBorders']]];
    for (const [i, [g, cmds]] of plan.entries()) {
      if (i) await ex({ newGroup: { tab: TAB, name: g } }); else await ex({ rename: { tab: TAB, group: 'New Group', to: g } });
      for (const c of cmds) await ex({ add: { tab: TAB, group: g, command: c } });
    }
    trace('Craft', 'added the Craft tab to the ribbon');
  }
  async function watchTab() {
    const h = host(); if (!h || typeof h.uiInspect !== 'function' || tabBusy) return;
    tabBusy = true;
    try {
      const u = await h.uiInspect(), ui = u.ui || {};
      const on = ui.tab === TAB && !ui.ribbonCollapsed && !ui.backstage && !u.dialog;
      const c = document.querySelector('canvas'); const r = c && c.getBoundingClientRect();
      if (!on || !r) { if (dock) { dock.remove(); dock = null; } return; }
      const s = u.scale || 1;
      if (!dock) { css(); ribbonCss(); dock = el('div', 'cr-rib cr-dock'); fill(dock, true); document.body.append(dock); trace('Craft', 'Craft tab open'); }
      const right = rail ? Math.min(r.right, rail.getBoundingClientRect().left - 4) : r.right;
      Object.assign(dock.style, { left: r.left + 'px', width: (right - r.left) + 'px', top: (r.top + BODY_TOP * s) + 'px', height: (BODY_H * s) + 'px' });
    } catch (e) { /* app busy */ } finally { tabBusy = false; }
  }
  let tabMade = false;
  setInterval(() => {
    const h = host(); if (!h || typeof h.uiInspect !== 'function') return;
    if (!tabMade) { tabMade = true; makeTab(h).catch((e) => { tabMade = false; trace('Craft', 'Craft tab: ' + e.message, true); }); }
    watchTab();
  }, 350);
  function drawRail() {
    if (rail) { rail.remove(); rail = null; }
    if (localStorage.getItem(PIN_KEY) !== '1' || !host()) return;
    ribbonCss(); rail = el('div', 'cr-rail'); rail.title = '';
    const star = el('button', 'cr-star', '✦'); star.title = 'Craft plugins: open the Craft ribbon'; star.onclick = ribbon; rail.append(star, el('hr'));
    GROUPS.forEach(([name, from, items], gi) => {
      if (gi) rail.append(el('hr'));
      items.forEach((it) => { const b = el('button', null, it[0]); b.type = 'button'; if ([...it[0]].length > 2) b.style.fontSize = '11px'; b.title = it[1] + (it[2] ? ' (' + it[2] + ')' : '') + ' — ' + it[3] + ' [' + from + ']'; b.onclick = () => run(it, from.split(' · ')[0]); rail.append(b); });
    });
    document.body.append(rail);
  }
  function addButton() {
    const bar = document.getElementById('chbar');
    if (!bar || btn || !host()) return !!btn;
    btn = el('button', null, '✦ Craft ▾'); btn.type = 'button'; btn.title = 'Craft plugins: spelling, thesaurus, replace everywhere, clip art, barcodes, symbols, emoji, picture bullets, page borders';
    btn.className = (bar.querySelector('button') || {}).className || '';
    btn.onclick = ribbon;
    const after = [...bar.querySelectorAll('button')].find((b) => /computer/i.test(b.title || b.textContent));
    if (after && after.nextSibling) bar.insertBefore(btn, after.nextSibling); else bar.append(btn);
    drawRail();
    return true;
  }
  let tries = 0; const t = setInterval(() => { if (addButton() || ++tries > 120) clearInterval(t); }, 500);

  window.CraftInserts = { ribbon, groups: GROUPS, clipart, barcode, symbol: () => symbol('dingbat'), emoji: () => symbol('emoji'), bullet, border, borderWindow, designer, picture };
})();
