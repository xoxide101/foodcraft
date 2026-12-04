/* Craft words: LibraryCraft's word engine in every Craft app (the shared part; master in pluginscraft/include).
 *
 * Word's own keys, in any text box or editor of the page:
 *   F7         Spelling: every unknown word in the box, underlined (editors) and listed with suggestions; click one to change it
 *   Shift+F7   Thesaurus: the word at the cursor: a short definition, synonyms (click to swap), opposites, slang, Open in LibraryCraft
 * Nothing loads until the first use: then LibraryCraft's engine (data.js + spell.js) and its word index come from
 * ../librarycraft/ on the same server (cached by the browser; reading needs no login).
 *
 * For scripts and agents, window.CraftWords:
 *   ready()            → Promise (loads the engine once)
 *   has(word)          → true/false (after ready)
 *   check(text)        → Promise [{w, start, end, suggest: [...]}]
 *   suggest(word)      → Promise [...]
 *   lookup(word)       → Promise {word, known, defs: [[pos, text]], synonyms, opposites, slang, related} or null
 *   spelling(el?)      → opens the Spelling panel for a text box / editor (default: the focused one)
 *   thesaurus(el?)     → opens the Thesaurus panel for the word at the cursor
 *   mine()             → your own added words (this browser)
 * In WordCraft (a canvas app) the same keys work on the document through its commands, plus Ctrl+Shift+H: replace
 * everywhere (every match listed with its line, untick any to keep, several old => new pairs at once).
 */
(function () {
  'use strict';
  if (window.CraftWords) return;
  const VER = 'w1';   // change when LibraryCraft's data.js / spell.js change (these servers keep .js files a year)
  const BASE = window.CRAFT_WORDS_BASE || (/\/librarycraft\//i.test(location.pathname) ? '' : '../librarycraft/');
  const MINE_KEY = 'craft-words-mine';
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

  const POS = { n: 'noun', v: 'verb', a: 'adjective', s: 'adjective', r: 'adverb', p: 'preposition', c: 'conjunction', i: 'interjection', d: 'determiner', o: 'pronoun', x: '', u: '' };

  // ---- the engine ------------------------------------------------------------------------------------------------
  let loading = null;
  const script = (src) => new Promise((ok, no) => {
    const s = document.createElement('script');
    s.src = src; s.charset = 'utf-8';
    s.onload = () => { s.remove(); ok(); };
    s.onerror = () => { s.remove(); no(new Error('LibraryCraft is not reachable (' + src + ')')); };
    document.head.appendChild(s);
  });
  function ready() {
    if (window.LC && window.LC.ready && window.LC.spell) return Promise.resolve(window.LC);
    if (!loading) {
      loading = (async () => {
        if (!window.LC || !window.LC.init) {
          window.LC_BASE = BASE;
          if (!window.LC_V) window.LC_V = '1';
          await script(BASE + 'js/data.js?v=' + VER);
          await script(BASE + 'js/spell.js?v=' + VER);
        }
        if (!window.LC.ready) await window.LC.init();
        trace('LibraryCraft', 'word engine ready (' + Math.round(window.LC.count() / 1000) + 'K words)');
        return window.LC;
      })();
      loading.catch(() => { loading = null; });
    }
    return loading;
  }
  const mineSet = () => { try { return new Set(JSON.parse(localStorage.getItem(MINE_KEY) || '[]')); } catch (e) { return new Set(); } };
  const addMine = (w) => { const m = mineSet(); m.add(w.toLowerCase()); localStorage.setItem(MINE_KEY, JSON.stringify([...m].sort())); };

  async function check(text, opts) {
    const LC = await ready();
    const mine = mineSet(), r = LC.spell.check(text, new Set(), mine, Object.assign({ caps: true }, opts || {}));
    const out = r.issues.map((i) => Object.assign(i, { suggest: LC.spell.suggest(i.w, 6).map((s) => LC.spell.applyCase(s, i.w)) }));
    // words known only from Wiktionary as a misspelling ("teh": "Deliberate misspelling of the") are still flagged, with the real word first
    const seen = new Set(out.map((i) => i.n));
    for (const t of LC.spell.tokens(text)) {
      const n = LC.norm(t.w).replace(/^['-]+|['-]+$/g, '');
      if (seen.has(n) || mine.has(n) || LC.flagsOf(n) !== LC.F.X) continue;
      const real = await misspelt(n);
      if (real) out.push({ w: t.w, n, start: t.start, end: t.end, suggest: [LC.spell.applyCase(real, t.w)], why: 'a misspelling of \u201c' + real + '\u201d' });
      else seen.add(n);
    }
    // the document's own English: in a US document "unlabelled" is the UK spelling of "unlabeled" (and the other way round)
    const d = dialect((opts && opts.lang) || '');
    if (d) for (const t of LC.spell.tokens(text)) {
      const n = LC.norm(t.w).replace(/^['-]+|['-]+$/g, '');
      if (seen.has(n) || mine.has(n) || out.some((o) => o.start === t.start) || !LOOKS[d].test(n)) continue;
      const v = await variantOf(n, d);
      if (v) out.push({ w: t.w, n, start: t.start, end: t.end, suggest: [LC.spell.applyCase(v, t.w)], why: (d === 'us' ? 'UK' : 'US') + ' spelling (this text is English ' + d.toUpperCase() + ')' });
      else seen.add(n);
    }
    return out.sort((a, b) => a.start - b.start);
  }
  // which English: the text's language (en-US, en-GB…), or the one chosen in the Spelling panel (kept in this browser)
  const DIALECT_KEY = 'craft-words-english';
  function dialect(lang) {
    const pick = localStorage.getItem(DIALECT_KEY) || 'auto';
    if (pick !== 'auto') return pick === 'any' ? '' : pick;
    const l = String(lang || document.documentElement.lang || navigator.language || '').toLowerCase();
    return /^en-(us|ph)/.test(l) ? 'us' : /^en-(gb|uk|au|nz|ie|ca|za|in)/.test(l) ? 'uk' : '';
  }
  // only words that look like the other English are looked up (each look-up may load a part of the library)
  const LOOKS = {
    us: /(?:our|ours|oured|ouring|ourite|ise|ised|ises|ising|isation|isations|yse|ysed|yses|ysing|lled|lling|ller|llers|llor|tre|tres|ogue|ogues|ence|ences|ae|oe|mme|mmes|eable|ey)$|ae|oe|lll/,
    uk: /(?:or|ors|ored|oring|ize|ized|izes|izing|ization|izations|yze|yzed|yzes|yzing|led|ling|ler|lers|ter|ters|og|ogs|ense|enses|am|ams|ment)$|^(?:e|a)/,
  };
  const varCache = new Map();
  async function variantOf(n, d) {
    const k = d + ':' + n;
    if (varCache.has(k)) return varCache.get(k);
    let v = '';
    try {
      const e = await window.LC.entry(n), gl = [];
      (e && e.x || []).forEach((g) => (g[1] || []).forEach((x) => gl.push(x)));
      const rx = d === 'us'
        ? /(?:UK|British|Britain|Commonwealth|Ireland|Irish|Australia|Canada|New[- ]Zealand|non-Oxford|Oxford British)[^.;]*?(?:standard |alternative |chiefly )?spelling of ([\p{L}'-]+)/iu
        : /(?:US|American|North American)[^.;]*?(?:standard |alternative )?spelling of ([\p{L}'-]+)/iu;
      const hit = gl.find((x) => rx.test(x));
      if (hit && gl.filter((x) => !rx.test(x)).every((x) => /^\((?:participle|not-comparable|countable|uncountable)[^)]*\)\s*(?:simple past|plural|present participle|third-person)/i.test(x) || x.length < 3)) v = rx.exec(hit)[1];
      else if (hit && gl.indexOf(hit) === 0) v = rx.exec(hit)[1];
    } catch (e) { /* not reachable */ }
    if (v && LC_has(v)) { varCache.set(k, v); return v; }
    varCache.set(k, ''); return '';
  }
  const LC_has = (w) => window.LC && window.LC.has(window.LC.norm(w));
  const missCache = new Map();
  async function misspelt(n) {
    if (missCache.has(n)) return missCache.get(n);
    let real = '';
    try {
      const e = await window.LC.entry(n), gl = [];
      (e && e.x || []).forEach((g) => (g[1] || []).forEach((d) => gl.push(d)));
      const rx = /(?:misspelling|mistyping|misspelt|common error) (?:form )?of ([\p{L}'-]+)/iu, hit = gl.find((d) => rx.test(d)), m = hit && rx.exec(hit);
      if (m) real = m[1];
    } catch (e) { /* not reachable: leave the word alone */ }
    missCache.set(n, real);
    return real;
  }
  async function suggest(word) { const LC = await ready(); return LC.spell.suggest(word, 8).map((s) => LC.spell.applyCase(s, word)); }

  const uniq = (a, n) => [...new Set(a.filter((x) => typeof x === 'string' && x))].slice(0, n);
  async function lookup(word) {
    const LC = await ready();
    let w = LC.norm(LC.stripPunct(word || ''));
    if (!w) return null;
    if (!LC.has(w)) { const b = (LC.baseForms ? LC.baseForms(w) : []).find((x) => LC.has(x)); if (b) w = b; }
    const e = LC.has(w) ? await LC.entry(w) : null;
    const out = { word: w, known: LC.has(w), defs: [], synonyms: [], opposites: [], slang: [], related: [] };
    if (!e) return out;
    const syn = [], ant = [], slang = [];
    if (e.o && e.o[0]) {   // Oxford first: its senses lead with the everyday meaning ("—adj. 1 taking only a short time … 2 …")
      const m = /^\s*—?\s*([a-z]+(?:\.? ?& ?[a-z]+)?)\.\s*(?:\([^)]*\)\s*)?(?:1\s+)?(.+?)(?:\s+2\s+|;\s|\.\s+[A-Z(—]|\.?$)/i.exec(String(e.o[0][0]));
      if (!m || m[2].length > 8) out.defs.push(m ? [m[1].replace(/\.$/, ''), m[2].replace(/\s*\([^)]*\)\s*$/, '').replace(/\.$/, '')] : ['', String(e.o[0][0]).replace(/^\s*—\s*/, '').slice(0, 260)]);
    }
    (e.t || []).forEach((s) => { if (s[2] && s[2][0] && out.defs.length < 4) out.defs.push([POS[s[0]] || s[0] || '', s[2].filter((x) => !/^["“]/.test(x))[0] || s[2][0]]); });
    if (!out.defs.length && e.w && e.w[0]) out.defs.push(['', String(e.w[0][1]).slice(0, 260)]);
    (e.x || []).forEach((g) => {
      (g[1] || []).forEach((d) => {
        const m = /^\((?:[^)]*[,\s])?(slang|informal|colloquial|internet slang)(?:[,\s][^)]*)?\)\s*(.+)$/i.exec(d);
        if (m) slang.push(m[2]);
        else if (out.defs.length < 4 && !out.defs.length) out.defs.push([POS[g[0]] || '', d]);
      });
      syn.push(...(g[2] || [])); ant.push(...(g[3] || []));
    });
    (e.u || []).forEach((r) => { if (r.def && out.defs.length < 5) out.defs.push([r.pos || 'mine', r.def]); syn.push(...(r.syn || [])); ant.push(...(r.ant || [])); });
    (e.r || []).forEach((r) => { syn.push(...(r[1] || [])); ant.push(...(r[2] || [])); slang.push(...(r[5] || [])); });
    if (!out.defs.length && e.g && e.g[0]) out.defs.push(['', e.g[0]]);
    out.synonyms = uniq(syn, 40); out.opposites = uniq(ant, 20); out.slang = uniq(slang, 12);
    out.related = uniq((e.m || []).filter((x) => !out.synonyms.includes(x)), 40);
    return out;
  }

  // ---- text boxes and editors ------------------------------------------------------------------------------------
  const isBox = (el) => el && !hiddenBox(el) && ((el.tagName === 'TEXTAREA') || (el.tagName === 'INPUT' && /^(text|search|)$/i.test(el.type || '')) || el.isContentEditable);
  // canvas apps (WordCraft's egui) keep a hidden input for typing: that is not a text box, the document is
  function hiddenBox(el) {
    if (el.closest && el.closest('.cw-panel')) return false;
    const r = el.getBoundingClientRect(), cs = getComputedStyle(el);
    return r.width < 8 || r.height < 6 || +cs.opacity < 0.05 || cs.visibility === 'hidden' || r.right < 0 || r.bottom < 0 || r.left > innerWidth || r.top > innerHeight;
  }
  const rootOf = (el) => { if (!el || !el.isContentEditable) return el; while (el.parentElement && el.parentElement.isContentEditable) el = el.parentElement; return el; };
  const WCH = /[\p{L}\p{M}\p{N}'’-]/u;

  // the word at the cursor → {word, select()} where select() selects it (so insertText replaces it, with undo)
  function wordAtCursor(el) {
    if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
      const v = el.value; let a = el.selectionStart, b = el.selectionEnd;
      if (a === b) { while (a > 0 && WCH.test(v[a - 1])) a--; while (b < v.length && WCH.test(v[b])) b++; }
      const word = v.slice(a, b).replace(/^['’-]+|['’-]+$/g, '');
      return { word, select: () => { el.focus(); el.setSelectionRange(a, b); } };
    }
    const sel = getSelection(); if (!sel.rangeCount) return { word: '' };
    const r = sel.getRangeAt(0);
    if (!r.collapsed) { const rr = r.cloneRange(), all = String(sel), lead = /^\s*/.exec(all)[0], trail = /\s*$/.exec(all)[0]; return { word: all.trim(), lead, trail, select: () => { el.focus(); sel.removeAllRanges(); sel.addRange(rr); } }; }
    const n = r.startContainer; if (n.nodeType !== 3) return { word: '' };
    const v = n.data; let a = r.startOffset, b = a;
    while (a > 0 && WCH.test(v[a - 1])) a--; while (b < v.length && WCH.test(v[b])) b++;
    return { word: v.slice(a, b), select: () => { el.focus(); const x = document.createRange(); x.setStart(n, a); x.setEnd(n, b); sel.removeAllRanges(); sel.addRange(x); } };
  }
  const put = (text) => { document.execCommand('insertText', false, text); };

  // ---- the panel ---------------------------------------------------------------------------------------------------
  let panel = null, lastPointer = null;
  addEventListener('pointerdown', (e) => { lastPointer = { x: e.clientX, y: e.clientY }; if (panel && !panel.contains(e.target)) close(); }, true);
  function style() {
    if (document.getElementById('craft-words-css')) return;
    const s = document.createElement('style'); s.id = 'craft-words-css';
    s.textContent = `.cw-panel{position:fixed;z-index:2147483000;width:340px;max-height:60vh;overflow:auto;background:#fff;color:#222;border:1px solid #999;border-radius:6px;box-shadow:0 6px 24px rgba(0,0,0,.25);font:13px/1.4 system-ui,Segoe UI,sans-serif;padding:8px 10px}
.cw-panel h4{margin:0 0 6px;font-size:14px;display:flex;justify-content:space-between;align-items:center}.cw-panel h4 button{border:0;background:none;font-size:16px;cursor:pointer;color:#666}
.cw-panel .cw-def{margin:3px 0}.cw-panel .cw-pos{color:#777;font-style:italic;margin-right:4px}.cw-panel .cw-lbl{color:#555;margin:6px 0 2px;font-size:12px}
.cw-panel .cw-chip{display:inline-block;margin:2px 3px 2px 0;padding:1px 7px;border:1px solid #ccd;border-radius:10px;background:#f4f6fb;cursor:pointer;font:inherit;color:#123}
.cw-panel .cw-chip:hover{background:#dde6ff}.cw-panel .cw-row{border-top:1px solid #eee;padding:5px 0}.cw-panel .cw-bad{color:#b00;font-weight:600;margin-right:6px}
.cw-panel .cw-foot{margin-top:6px;font-size:12px;color:#666;display:flex;gap:10px;flex-wrap:wrap}.cw-panel a{color:#1a56c4}
::highlight(craft-spell){text-decoration:underline wavy #d22;text-decoration-skip-ink:none}`;
    document.head.appendChild(s);
  }
  let unflare = null;
  function close() { if (unflare) { unflare(); unflare = null; } if (panel) { panel.remove(); panel = null; } if (window.CSS && CSS.highlights) CSS.highlights.delete('craft-spell'); }
  const el = (tag, cls, text) => { const x = document.createElement(tag); if (cls) x.className = cls; if (text != null) x.textContent = text; return x; };
  function open(title, box) {
    style(); close();
    panel = el('div', 'cw-panel'); panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-label', title);
    const h = el('h4'), x = el('button', null, '✕'); x.title = 'Close (Esc)'; x.onclick = close;
    const top = el('div'); top.style.cssText = 'display:flex;align-items:center;margin-bottom:4px'; top.append(window.CraftTrace.badge(/replace/i.test(title) ? 'Craft replace' : 'LibraryCraft'));
    h.append(el('span', null, title), x); panel.append(top, h); unflare = window.CraftTrace.open();
    document.body.append(panel);
    const r = box.getBoundingClientRect(), p = lastPointer && lastPointer.x >= r.left && lastPointer.x <= r.right && lastPointer.y >= r.top && lastPointer.y <= r.bottom ? lastPointer : { x: r.left + 20, y: Math.min(r.bottom, r.top + 40) };
    panel.style.left = Math.max(4, Math.min(innerWidth - 350, p.x)) + 'px';
    requestAnimationFrame(() => { if (!panel) return; const b = panel.getBoundingClientRect(); if (b.right > innerWidth - 4) panel.style.left = Math.max(4, innerWidth - b.width - 8) + 'px'; if (b.bottom > innerHeight - 4) panel.style.top = Math.max(4, innerHeight - b.height - 8) + 'px'; });   // keep it on screen
    panel.style.top = Math.max(4, Math.min(innerHeight - 200, p.y + 12)) + 'px';
    return panel;
  }
  const chip = (text, fn) => { const b = el('button', 'cw-chip', text); b.type = 'button'; b.onclick = fn; return b; };
  const libLink = (w) => { const a = el('a', null, 'Open in LibraryCraft'); a.href = BASE + '#/w/' + encodeURIComponent(w); a.target = '_blank'; a.rel = 'noopener'; return a; };
  const wait = (p, msg) => { const m = el('div', 'cw-lbl', msg); p.append(m); return m; };

  async function thesaurus(box) {
    box = rootOf(box || document.activeElement);
    if (!isBox(box)) return null;
    const at = wordAtCursor(box);
    if (!at.word) return null;
    const p = open('Thesaurus: ' + at.word, box), m = wait(p, 'Opening the library…');
    let info;
    try { info = await lookup(at.word); } catch (e) { m.textContent = e.message; return null; }
    if (!panel || panel !== p) return info;
    m.remove(); trace('LibraryCraft', 'thesaurus: ' + at.word);
    if (!info || (!info.defs.length && !info.synonyms.length)) p.append(el('div', 'cw-lbl', info && info.known ? 'No definition yet.' : 'Not in the library.'));
    if (info) {
      info.defs.forEach(([pos, t]) => { const d = el('div', 'cw-def'); if (pos) d.append(el('span', 'cw-pos', pos)); d.append(t); p.append(d); });
      const swap = (w) => () => { at.select(); put((at.lead || '') + w + (at.trail || '')); trace('LibraryCraft', 'thesaurus: ' + at.word + ' \u2192 ' + w); close(); };
      [['Synonyms (click to use)', info.synonyms], ['Opposites', info.opposites], ['Slang and informal', info.slang], ['Related', info.related.slice(0, 24)]].forEach(([lbl, list]) => {
        if (!list.length) return;
        p.append(el('div', 'cw-lbl', lbl));
        const row = el('div'); list.forEach((w) => row.append(chip(w, swap(w)))); p.append(row);
      });
      const f = el('div', 'cw-foot'); f.append(libLink(info.word), el('span', null, 'Shift+F7')); p.append(f);
    }
    return info;
  }

  // the text pieces of a box: [{node|null, text, offset}] (textarea/input: one piece; editor: each text node)
  function pieces(box) {
    if (!box.isContentEditable) return [{ node: null, text: box.value }];
    const out = [], tw = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
    for (let n; (n = tw.nextNode());) if (n.data.trim()) out.push({ node: n, text: n.data });
    return out;
  }
  async function spelling(box) {
    box = rootOf(box || document.activeElement);
    if (!isBox(box)) return null;
    const p = open('Spelling', box), m = wait(p, 'Opening the library…');
    let found = [];
    try {
      await ready();
      const lang = (box.closest && box.closest('[lang]') || document.documentElement).lang;
      for (const pc of pieces(box)) (await check(pc.text, { lang })).forEach((i) => found.push(Object.assign(i, { node: pc.node })));
    } catch (e) { m.textContent = e.message; return null; }
    if (!panel || panel !== p) return found;
    m.remove(); trace('LibraryCraft', 'spelling: ' + found.length + ' to look at');
    const draw = () => {
      [...p.querySelectorAll('.cw-row,.cw-foot,.cw-lbl')].forEach((x) => x.remove());
      found = found.filter((i) => !i.done);
      if (window.CSS && CSS.highlights && window.Highlight) {
        const rs = found.filter((i) => i.node && i.node.isConnected && i.end <= i.node.data.length).map((i) => { const r = document.createRange(); r.setStart(i.node, i.start); r.setEnd(i.node, i.end); return r; });
        if (rs.length) CSS.highlights.set('craft-spell', new Highlight(...rs)); else CSS.highlights.delete('craft-spell');
      }
      if (!found.length) p.append(el('div', 'cw-lbl', 'No spelling problems found.'));
      found.slice(0, 60).forEach((i) => {
        const row = el('div', 'cw-row'); row.append(el('span', 'cw-bad', i.w)); if (i.why) row.append(el('div', 'cw-pos', i.why));
        const sel = () => {
          if (i.node) { if (!i.node.isConnected || i.node.data.slice(i.start, i.end) !== i.w) return false; box.focus(); const r = document.createRange(); r.setStart(i.node, i.start); r.setEnd(i.node, i.end); const s = getSelection(); s.removeAllRanges(); s.addRange(r); return true; }
          const at = box.value.indexOf(i.w, Math.max(0, i.start - 40)); if (at < 0) return false; box.focus(); box.setSelectionRange(at, at + i.w.length); return true;
        };
        const fix = (w) => () => {
          if (!sel()) return;
          put(w); i.done = true; trace('LibraryCraft', 'spelling: ' + i.w + ' \u2192 ' + w);
          const d = w.length - i.w.length;   // later words in the same piece moved
          found.forEach((j) => { if (j !== i && j.node === i.node && j.start > i.start) { j.start += d; j.end += d; } });
          draw();
        };
        i.suggest.forEach((s) => row.append(chip(s, fix(s))));
        if (!i.suggest.length) row.append(el('span', 'cw-pos', 'no suggestions'));
        row.append(chip('Ignore', () => { found.forEach((j) => { if (j.n === i.n) j.done = true; }); draw(); }));
        row.append(chip('Add to my words', () => { addMine(i.n); found.forEach((j) => { if (j.n === i.n) j.done = true; }); draw(); }));
        p.append(row);
      });
      if (found.length > 60) p.append(el('div', 'cw-lbl', (found.length - 60) + ' more after these.'));
      const f = el('div', 'cw-foot'); f.append(el('span', null, 'F7 · checked against LibraryCraft’s ' + Math.round(window.LC.count() / 1000) + 'K words')); p.append(f);
    };
    draw();
    return found;
  }

  // ---- WordCraft (and any ArtCraft app with the same command API): the document lives in a canvas, so we work through
  //      its commands: document.text (paragraphs as lines), select.range, document.selection, select.word, text.insert
  const host = () => (window.wordcraft && typeof window.wordcraft.execute === 'function') ? window.wordcraft : null;
  const hx = (id, p) => host().execute(id, p || {});
  const hostBox = () => document.querySelector('canvas') || document.body;
  const pos = (i, off) => ({ path: [i], off, story: 'body' });
  async function hostSelect(i, a, b, expect) {
    await hx('select.range', { anchor: pos(i, a), focus: pos(i, b) });
    const s = await hx('document.selection');
    return !expect || (s && s.text === expect);
  }
  async function hostParas() { const t = await hx('document.text'); return String((t && t.text) || '').split('\n'); }

  async function hostThesaurus() {
    let s = await hx('document.selection');
    if (!s || !s.text || !s.text.trim()) { await hx('select.word'); s = await hx('document.selection'); }
    const word = s && s.text ? s.text.trim() : '';
    if (!word) return null;
    const keep = { anchor: s.anchor, focus: s.focus };
    const p = open('Thesaurus: ' + word, hostBox()), m = wait(p, 'Opening the library\u2026');
    let info;
    try { info = await lookup(word); } catch (e) { m.textContent = e.message; return null; }
    if (!panel || panel !== p) return info;
    m.remove(); trace('LibraryCraft', 'thesaurus: ' + word);
    if (!info || (!info.defs.length && !info.synonyms.length)) p.append(el('div', 'cw-lbl', info && info.known ? 'No definition yet.' : 'Not in the library.'));
    if (info) {
      info.defs.forEach(([ps, t]) => { const d = el('div', 'cw-def'); if (ps) d.append(el('span', 'cw-pos', ps)); d.append(t); p.append(d); });
      const lead = /^\s*/.exec(s.text)[0], trail = /\s*$/.exec(s.text)[0];   // a double-click takes the space after the word too: keep it
      const swap = (w) => async () => { await hx('select.range', keep); const now = await hx('document.selection'); if (now && now.text === s.text) { await hx('text.insert', { text: lead + w + trail }); trace('LibraryCraft', 'thesaurus: ' + word + ' \u2192 ' + w); } else trace('LibraryCraft', 'thesaurus: the word moved, nothing changed', true); close(); };
      [['Synonyms (click to use)', info.synonyms], ['Opposites', info.opposites], ['Slang and informal', info.slang], ['Related', info.related.slice(0, 24)]].forEach(([lbl, list]) => {
        if (!list.length) return;
        p.append(el('div', 'cw-lbl', lbl));
        const row = el('div'); list.forEach((w) => row.append(chip(w, swap(w)))); p.append(row);
      });
      const f = el('div', 'cw-foot'); f.append(libLink(info.word), el('span', null, 'Shift+F7')); p.append(f);
    }
    return info;
  }

  async function hostSpelling() {
    const p = open('Spelling', hostBox()), m = wait(p, 'Opening the library\u2026');
    let found = [];
    try {
      await ready();
      const sel = await hx('document.selection').catch(() => null);
      var lang = sel && sel.format && sel.format.lang, picked = sel && sel.text && sel.text.trim();
      const paras = await hostParas();
      for (let i = 0; i < paras.length; i++) (await check(paras[i], { lang })).forEach((it) => found.push(Object.assign(it, { para: i })));
      var words = paras.reduce((n, t) => n + window.LC.spell.tokens(t).length, 0);
      if (picked && picked.split(/\s+/).length <= 3) {   // the word you selected comes first, with its own answer
        const pn = window.LC.norm(window.LC.stripPunct(picked));
        const mineFirst = found.filter((f) => f.n === pn);
        found = mineFirst.concat(found.filter((f) => f.n !== pn));
        var pickedNote = mineFirst.length ? '' : (window.LC.has(pn) ? '\u201c' + picked + '\u201d is in the library' : '\u201c' + picked + '\u201d is not in the library');
        if (pickedNote && !mineFirst.length) { const v = await variantOf(pn, dialect(lang) === 'uk' ? 'uk' : 'us'); if (v) pickedNote += ' (' + (dialect(lang) === 'uk' ? 'US' : 'UK') + ' spelling of \u201c' + v + '\u201d)'; }
      }
    } catch (e) { m.textContent = e.message; return null; }
    if (!panel || panel !== p) return found;
    m.remove(); trace('LibraryCraft', 'spelling (document): ' + found.length + ' to look at');
    const draw = () => {
      [...p.querySelectorAll('.cw-row,.cw-foot,.cw-lbl')].forEach((x) => x.remove());
      found = found.filter((i) => !i.done);
      const eng = dialect(lang);
      if (pickedNote) p.append(el('div', 'cw-lbl', 'Selected: ' + pickedNote + '.'));
      if (!found.length) p.append(el('div', 'cw-lbl', 'Checked ' + words + ' words' + (eng ? ' as English (' + eng.toUpperCase() + ')' : '') + ': nothing unknown.'));
      found.slice(0, 60).forEach((i) => {
        const row = el('div', 'cw-row'), bad = chip(i.w, () => hostSelect(i.para, i.start, i.end, i.w));
        if (i.why) { const wy = el('div', 'cw-pos', i.why); row.append(wy); }
        bad.className = 'cw-chip cw-bad'; bad.title = 'Show it in the document'; row.append(bad);
        const fix = (w) => async () => {
          if (!(await hostSelect(i.para, i.start, i.end, i.w))) { row.append(el('span', 'cw-pos', ' (changed since; check again with F7)')); return; }
          await hx('text.insert', { text: w }); i.done = true; trace('LibraryCraft', 'spelling: ' + i.w + ' \u2192 ' + w);
          const d = w.length - i.w.length;
          found.forEach((j) => { if (j !== i && j.para === i.para && j.start > i.start) { j.start += d; j.end += d; } });
          draw();
        };
        i.suggest.forEach((sg) => row.append(chip(sg, fix(sg))));
        if (!i.suggest.length) row.append(el('span', 'cw-pos', 'no suggestions'));
        row.append(chip('Ignore', () => { found.forEach((j) => { if (j.n === i.n) j.done = true; }); draw(); }));
        row.append(chip('Add to my words', () => { addMine(i.n); found.forEach((j) => { if (j.n === i.n) j.done = true; }); draw(); }));
        p.append(row);
      });
      if (found.length > 60) p.append(el('div', 'cw-lbl', (found.length - 60) + ' more after these.'));
      const f = el('div', 'cw-foot'); f.append(el('span', null, 'F7 \u00b7 LibraryCraft\u2019s ' + Math.round(window.LC.count() / 1000) + 'K words'), englishPick(() => { close(); hostSpelling(); })); p.append(f);
    };
    draw();
    return found;
  }
  // the English to check against: Auto (the text's language), US, UK, or Any (both)
  function englishPick(again) {
    const s = el('select'); s.title = 'Which English to check against';
    [['auto', 'English: as the text'], ['us', 'English (US)'], ['uk', 'English (UK)'], ['any', 'Any English']].forEach(([v, t]) => { const o = el('option', null, t); o.value = v; s.append(o); });
    s.value = localStorage.getItem(DIALECT_KEY) || 'auto';
    s.onchange = () => { localStorage.setItem(DIALECT_KEY, s.value); varCache.clear(); trace('LibraryCraft', 'spelling: ' + s.options[s.selectedIndex].text); again(); };
    s.style.cssText = 'font:inherit;font-size:12px';
    return s;
  }

  // Replace everywhere: every match listed with its line, tick the ones to change (all by default), several pairs at once
  async function hostReplace() {
    const p = open('Find and replace everywhere', hostBox());
    p.style.width = '440px';
    const form = el('div');
    const inp = (ph) => { const i = el('input'); i.placeholder = ph; i.style.cssText = 'width:100%;box-sizing:border-box;margin:2px 0;padding:4px;font:inherit'; return i; };
    const pairs = el('textarea'); pairs.placeholder = 'Or several at once, one pair a line:  old => new'; pairs.rows = 2; pairs.style.cssText = 'width:100%;box-sizing:border-box;margin:2px 0;font:inherit';
    const fi = inp('Find'), ri = inp('Replace with');
    const opt = (lbl) => { const l = el('label'); const c = el('input'); c.type = 'checkbox'; l.append(c, ' ' + lbl + ' '); l.style.marginRight = '8px'; return [l, c]; };
    const [l1, cs] = opt('Match case'), [l2, ww] = opt('Whole words'), [l3, rx] = opt('Pattern (regex)');
    const go = chip('List matches', () => list()), list_ = el('div');
    form.append(fi, ri, pairs, l1, l2, l3, el('br'), go); p.append(form, list_);
    fi.addEventListener('keydown', (e) => { if (e.key === 'Enter') list(); });
    fi.focus();
    let hits = [];
    async function list() {
      list_.textContent = '';
      const rules = [];
      if (fi.value) rules.push([fi.value, ri.value]);
      pairs.value.split('\n').forEach((ln) => { const m = /^(.*?)\s*=>\s*(.*)$/.exec(ln); if (m && m[1]) rules.push([m[1], m[2]]); });
      if (!rules.length) return;
      const paras = await hostParas();
      hits = [];
      for (const [f, r] of rules) {
        let re;
        try { re = new RegExp((rx.checked ? f : f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).replace(/^/, ww.checked ? '(?<![\\p{L}\\p{N}])' : '') + (ww.checked ? '(?![\\p{L}\\p{N}])' : ''), 'gu' + (cs.checked ? '' : 'i')); }
        catch (e) { list_.append(el('div', 'cw-lbl', 'Pattern problem: ' + e.message)); return; }
        paras.forEach((t, i) => { for (const m of t.matchAll(re)) if (m[0]) hits.push({ para: i, start: m.index, end: m.index + m[0].length, w: m[0], to: rx.checked ? m[0].replace(new RegExp(re.source, re.flags.replace('g', '')), r) : r, line: t, on: true }); });
      }
      hits.sort((a, b) => a.para - b.para || a.start - b.start);
      list_.append(el('div', 'cw-lbl', hits.length + ' match' + (hits.length === 1 ? '' : 'es') + (hits.length ? ' (untick any to keep)' : '')));
      hits.slice(0, 300).forEach((h) => {
        const row = el('div', 'cw-row'), c = el('input'); c.type = 'checkbox'; c.checked = true; c.onchange = () => { h.on = c.checked; };
        const ctx = el('span'); ctx.style.cursor = 'pointer'; ctx.title = 'Show it in the document'; ctx.onclick = () => hostSelect(h.para, h.start, h.end, h.w);
        ctx.append(h.line.slice(Math.max(0, h.start - 30), h.start), Object.assign(el('b', null, h.w), { style: 'background:#fde68a' }), ' \u2192 ', Object.assign(el('b', null, h.to), { style: 'color:#1a56c4' }), h.line.slice(h.end, h.end + 30));
        row.append(c, ' ', ctx); list_.append(row);
      });
      if (hits.length > 300) list_.append(el('div', 'cw-lbl', 'Showing the first 300; Replace changes all ticked matches.'));
      if (hits.length) list_.append(chip('Replace ticked', replace));
    }
    async function replace() {
      let n = 0, skipped = 0;
      const todo = hits.filter((h) => h.on).sort((a, b) => b.para - a.para || b.start - a.start);   // from the end, so earlier places stay put
      for (const h of todo) { if (await hostSelect(h.para, h.start, h.end, h.w)) { await hx('text.insert', { text: h.to }); n++; } else skipped++; }
      trace('Craft replace', 'replaced ' + n + (skipped ? ', skipped ' + skipped : ''), !!skipped && !n);
      list_.textContent = ''; list_.append(el('div', 'cw-lbl', 'Replaced ' + n + (skipped ? ', skipped ' + skipped + ' that had changed' : '') + '. Undo (Ctrl+Z) steps back one at a time.'));
    }
    return p;
  }

  // ---- keys --------------------------------------------------------------------------------------------------------
  let lastBox = null;
  addEventListener('focusin', (e) => { if (isBox(e.target)) lastBox = e.target; }, true);
  addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && panel) { close(); return; }
    if (e.key !== 'F7' || e.ctrlKey || e.altKey || e.metaKey) return;
    const box = isBox(document.activeElement) ? document.activeElement : (host() ? null : lastBox);
    if (!box && !host()) return;
    e.preventDefault(); e.stopPropagation();
    if (box) (e.shiftKey ? thesaurus : spelling)(box);
    else (e.shiftKey ? hostThesaurus : hostSpelling)();
  }, true);
  addEventListener('keydown', (e) => {   // Ctrl+Shift+H: replace everywhere (WordCraft keeps its own Ctrl+H)
    if (!host() || isBox(document.activeElement) || !(e.ctrlKey || e.metaKey) || !e.shiftKey || e.key.toLowerCase() !== 'h') return;
    e.preventDefault(); e.stopPropagation(); hostReplace();
  }, true);

  window.CraftWords = { ready, has: (w) => !!(window.LC && window.LC.ready && window.LC.has(window.LC.norm(w))), check, suggest, lookup, spelling, thesaurus, close, replaceEverywhere: () => host() && hostReplace(), docSpelling: () => host() && hostSpelling(), docThesaurus: () => host() && hostThesaurus(), mine: () => [...mineSet()], base: BASE };
})();
