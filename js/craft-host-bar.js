/* Craft bar for ArtCraft's apps (storytold: WordCraft, PdfCraft, DeckCraft, GridCraft…), round the app as it is.
   One thing is added: the Craft account (Log in / Log out), My files (open from it, save to it) and the apps bar.
   Nothing inside the app is changed. The script tag says which app:
     <script src="js/craft-host-bar.js?v=…" data-app="pdfcraft" data-name="PdfCraft" data-canvas="pdfcraft" data-mode="host"></script>
   data-mode="host": the app's own host mode (data-host="page" on its canvas; craft-web-host's messages as events on the
     canvas: <app>:ready, <app>:open { name, bytes }, <app>:save { name, bytes, saveAs, id? }, <app>:saved, <app>:dirty).
   data-mode="drop" (a build without host mode): a file from My files is dropped on the app as from the desktop, and the
     files it would download (a link with download, or the browser's save picker) are kept in My files instead.
   Logged in, the app's own saves go to My files › <name>; logged out, they download as before. Save to this computer
   downloads once. Master in AccountCraft (craft-host-bar.js); each app keeps a copy in js/. */
(() => {
  'use strict';
  const me = document.currentScript, APP = me.dataset.app, NAME = me.dataset.name || APP, MODE = me.dataset.mode === 'host' ? 'host' : me.dataset.mode === 'page' ? 'page' : 'drop';   // page: an ordinary web page (no canvas): the bar and the apps bar above and beside it
  const $ = (id) => document.getElementById(id);
  const canvas = $(me.dataset.canvas || APP + '_canvas') || document.querySelector('canvas');
  const A = () => (window.CraftAccount && CraftAccount.user() ? CraftAccount : null), F = () => window.CraftFiles;
  const TYPES = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', csv: 'text/csv', txt: 'text/plain', json: 'application/json', wav: 'audio/wav', mp3: 'audio/mpeg', mp4: 'video/mp4', webm: 'video/webm', stl: 'model/stl', obj: 'model/obj', zip: 'application/zip' };
  const typeOf = (n) => TYPES[(String(n).split('.').pop() || '').toLowerCase()] || 'application/octet-stream';
  let ready = MODE !== 'host', waiting = [], dirty = false, docName = '', once = '', msgT = 0, lastSave = null, saveWaits = [];

  // ---- the bar along the top (the app's canvas moves down under it and right of the apps bar)
  const css = document.createElement('style');
  css.textContent = `#chbar{position:fixed;top:0;left:var(--craft-rail,0px);right:0;height:34px;box-sizing:border-box;display:flex;align-items:center;gap:6px;padding:0 8px;background:#20232b;color:#e8e9ee;font:13px/1 "Segoe UI",system-ui,sans-serif;border-bottom:1px solid #3a3e4c;white-space:nowrap;overflow-x:auto;scrollbar-width:none;z-index:2300}
#chbar::-webkit-scrollbar{display:none}#chbar button{flex:none;height:26px;padding:0 10px;border-radius:6px;border:1px solid #3a3e4c;background:#2a2d38;color:inherit;font:inherit;cursor:pointer}
#chbar button:hover:not(:disabled){border-color:#5b8cf0}#chbar button:disabled{opacity:.45;cursor:default}
#chbar .chb-name{flex:0 1 auto;min-width:40px;overflow:hidden;text-overflow:ellipsis;font-weight:600;margin-right:4px}
#chbar .chb-msg{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;color:#9aa0b0;font-size:12px}#chbar .chb-msg.bad{color:#f07070}
html.chbarred body>canvas,html.chbarred #${CSS.escape(canvas ? canvas.id : 'x')}{position:fixed!important;top:34px!important;left:var(--craft-rail,0px)!important;right:0!important;bottom:0!important;width:calc(100% - var(--craft-rail,0px))!important;height:calc(100% - 34px)!important;inset:auto}
html.chbarred.chpage body{padding-top:34px!important;padding-left:var(--craft-rail,0px)!important;box-sizing:border-box}
@media(max-width:700px){#chbar .lb{display:none}}`;
  document.head.append(css); document.documentElement.classList.add('chbarred'); if (MODE === 'page') document.documentElement.classList.add('chpage');
  const bar = document.createElement('div'); bar.id = 'chbar'; bar.setAttribute('role', 'toolbar'); bar.setAttribute('aria-label', 'Craft account and My files');
  bar.innerHTML = `<span class="chb-name" id="chb-doc"></span>
    <button type="button" id="chb-open">📂 <span class="lb">Open from My files</span></button>
    <button type="button" id="chb-save">☁ <span class="lb">Save to My files</span></button>
    <button type="button" id="chb-down" title="Save a copy to this computer (your Downloads folder)">⤓ <span class="lb">Save to this computer</span></button>
    <span class="chb-msg" id="chb-msg" aria-live="polite"></span><span id="chb-acct"></span>`;
  document.body.prepend(bar);
  if (window.CraftAccount && CraftAccount.button) $('chb-acct').append(CraftAccount.button());
  // page mode: the file buttons show only when the page offers window.CraftPage = { open(name, blob), save() → { name, blob } } (added when the app is integrated)
  if (MODE === 'page') addEventListener('load', () => { const has = !!window.CraftPage; for (const id of ['chb-open', 'chb-save', 'chb-down']) $(id).style.display = has ? '' : 'none'; });
  const say = (t, bad) => { const m = $('chb-msg'); m.textContent = t; m.classList.toggle('bad', !!bad); clearTimeout(msgT); msgT = setTimeout(() => { m.textContent = ''; }, 6000); };
  function paint() {
    $('chb-doc').textContent = (docName || NAME) + (dirty ? ' •' : ''); $('chb-doc').title = dirty ? 'Unsaved changes' : '';
    const where = A() ? 'your account' : 'this browser: log in for your account';
    $('chb-open').title = `Open a file from My files (${where})`;
    $('chb-save').title = `Save to My files › ${NAME} (${where})${A() ? `; ${NAME}'s own Save does the same` : ''}`;
    for (const id of ['chb-open', 'chb-save']) $(id).disabled = !ready;
  }
  window.addEventListener('craft-account', paint);
  const download = (name, blob) => { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.dataset.craftPass = '1'; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); };
  // a file the app saves: to My files (logged in, or Save to My files) or to this computer
  async function keep(name, blob) {
    const toFiles = once ? once === 'files' : !!A(); once = '';
    let done = { name, size: blob.size, where: 'computer' };
    if (toFiles && F()) {
      try { await F().saveFile({ folder: NAME, name, blob }); say(`Saved to My files › ${NAME} › ${name}${A() ? '' : ' (this browser)'}`); done = { name, size: blob.size, where: A() ? 'account' : 'browser', path: NAME + '/' + name }; }
      catch (err) { say(`Could not save to My files (${err.message}): downloaded instead`, true); download(name, blob); }
    } else { download(name, blob); say(`${name} is in your Downloads folder`); }
    lastSave = { ...done, time: Date.now() }; saveWaits.splice(0).forEach((fn) => fn(lastSave));
    return done.where !== 'computer';
  }

  if (MODE === 'host') {
    // ---- the app's host mode
    if (canvas) canvas.setAttribute('data-host', 'page');
    const send = (type, detail) => canvas.dispatchEvent(new CustomEvent(APP + ':' + type, { detail }));
    canvas.addEventListener(APP + ':ready', () => { ready = true; waiting.splice(0).forEach((fn) => fn()); paint(); });
    canvas.addEventListener(APP + ':failed', (e) => say(`${NAME}: ${(e.detail && e.detail.error) || 'something went wrong'}`, true));
    canvas.addEventListener(APP + ':dirty', (e) => { dirty = !!(e.detail && e.detail.dirty); paint(); });
    canvas.addEventListener(APP + ':save', async (e) => {
      const d = e.detail || {}, name = String(d.name || 'Untitled'), raw = d.bytes || d.file;
      const blob = raw instanceof Blob ? raw : new Blob([raw instanceof ArrayBuffer ? raw : raw && raw.buffer ? raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) : new ArrayBuffer(0)], { type: typeOf(name) });
      await keep(name, blob);
      if (d.id) send('saved', { id: d.id });
      if (d.saveAs || !docName) docName = name; paint();
    });
    var openFile = (name, blob) => blob.arrayBuffer().then((bytes) => { const go = () => { send('open', { name, bytes }); docName = name; dirty = false; paint(); say('Opened ' + name); }; if (ready) go(); else waiting.push(go); });
  } else if (MODE === 'page') {
    // ---- an ordinary web page: nothing is caught or dropped; files go through window.CraftPage once the app offers it
    var openFile = (name, blob) => window.CraftPage && window.CraftPage.open ? Promise.resolve(window.CraftPage.open(name, blob)).then(() => { docName = name; paint(); say('Opened ' + name); }) : Promise.resolve(say(`${NAME} cannot open files from here yet.`, true));
  } else {
    // ---- no host mode: drop the file on the app; keep what it downloads
    var openFile = (name, blob) => { const dt = new DataTransfer(); dt.items.add(new File([blob], name, { type: blob.type || typeOf(name), lastModified: Date.now() })); const at = canvas.getBoundingClientRect(), o = { bubbles: true, cancelable: true, dataTransfer: dt, clientX: at.left + at.width / 2, clientY: at.top + at.height / 2 };
      for (const t of ['dragenter', 'dragover', 'drop']) canvas.dispatchEvent(new DragEvent(t, o)); docName = name; paint(); say('Opened ' + name); return Promise.resolve(); };
    const click = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      if (this.download && !this.dataset.craftPass && /^(blob|data):/.test(this.href) && (A() || once === 'files')) { const n = this.download; fetch(this.href).then((r) => r.blob()).then((b) => keep(n, b)).catch(() => click.call(this)); return; }
      return click.call(this);
    };
    // the browser's save picker (https only): a handle that keeps the file in My files
    if (window.showSaveFilePicker) { const pick = window.showSaveFilePicker.bind(window); window.showSaveFilePicker = function (o = {}) { if (!(A() || once === 'files')) return pick(o); const name = o.suggestedName || 'Untitled'; const parts = []; return Promise.resolve({ kind: 'file', name, getFile: async () => new File(parts, name), createWritable: async () => ({ write: async (d) => { parts.push(d && d.data !== undefined ? d.data : d); }, seek: async () => {}, truncate: async () => {}, close: async () => { await keep(name, new Blob(parts, { type: typeOf(name) })); } }) }); }; }
  }

  // ---- the buttons
  $('chb-open').onclick = async () => {
    if (!F()) return say('My files is not in this copy.', true);
    if (dirty && !confirm('Open another file? The changes that are not saved are lost.')) return;
    const f = await F().pick({ app: NAME, folder: NAME, title: `Open in ${NAME}` }); if (!f) return;
    await openFile(f.name, f.blob);
  };
  // a save asked for here: done when the app's file has been kept (or after 20 s without one)
  function runSave(where) {
    const p = new Promise((ok) => { const t = setTimeout(() => ok(null), 20000); saveWaits.push((x) => { clearTimeout(t); ok(x); }); });
    askSave(where); return p;
  }
  // the app's own command for save / new / close (its command list says: file.save in WordCraft, save in CadCraft…)
  const cmdIds = {};
  async function cmdFor(kind) {
    if (kind in cmdIds) return cmdIds[kind];
    const W = window[APP], want = { save: ['file.save', 'save', 'qsave', 'document.save'], new: ['file.new', 'new', 'qnew', 'document.new'], close: ['file.close', 'close', 'document.close'] }[kind];
    let id = null;
    try { const r = W && (typeof W.commands === 'function' ? await W.commands() : typeof W.request === 'function' ? await W.request('engine.commands', { search: kind }) : null); const l = Array.isArray(r) ? r : (r && (r.commands || r.result)) || []; const ids = new Set(l.map((x) => (typeof x === 'string' ? x : x && x.id)).filter(Boolean)); id = want.find((w) => ids.has(w)) || null; } catch (e) { /* none */ }
    cmdIds[kind] = id; return id;
  }
  async function runCmd(kind, params) { const W = window[APP], id = await cmdFor(kind); if (!id || !W || typeof W.execute !== 'function') return null; const r = await W.execute(id, params); if (r && r.ok === false) throw new Error(r.error || kind + ' did not work'); return r || {}; }
  async function askSave(where) {
    once = where;
    try { if (await runCmd('save')) return; } catch (err) { /* the keys instead */ }
    if (canvas) canvas.focus();
    for (const t of ['keydown', 'keyup']) for (const el of [canvas, document]) if (el) el.dispatchEvent(new KeyboardEvent(t, { key: 's', code: 'KeyS', keyCode: 83, ctrlKey: true, bubbles: true, cancelable: true }));
  }
  $('chb-save').onclick = () => runSave('files');
  $('chb-down').onclick = () => runSave('download');
  window.addEventListener('beforeunload', (e) => { if (dirty) { e.preventDefault(); e.returnValue = ''; } });
  paint();
  // ---- the same as commands, for scripts and helpers (Claude too): open, change (through the app's own API), save, close
  const whenReady = () => (ready ? Promise.resolve() : new Promise((ok) => waiting.push(ok)));
  window.CraftHostBar = {
    app: APP, name: NAME, mode: MODE,
    state: () => ({ ready, dirty, docName, loggedIn: !!A(), folder: NAME, lastSave }),
    files: () => F().listFiles({ folder: NAME }),
    async open(name) { await whenReady(); const blob = await F().readFile({ folder: NAME, name }); if (!blob) throw new Error(`${name} is not in My files › ${NAME}`); await openFile(name, blob); return { opened: name, size: blob.size }; },
    openBlob: async (name, blob) => { await whenReady(); await openFile(name, blob); return { opened: name }; },
    put: (name, blob) => F().saveFile({ folder: NAME, name, blob }),          // a file straight into My files › name
    read: (name) => F().readFile({ folder: NAME, name }),
    save: (where = 'files') => runSave(where),                               // → { name, size, where, path } once kept
    async close() { try { await runCmd('close', { force: true }); } catch (e) { /* none */ } docName = ''; dirty = false; paint(); },
    newDoc: async () => { const r = await runCmd('new'); if (!r) throw new Error(`${NAME} has no New command here`); docName = ''; paint(); return r; },
    run: (command, params) => { const W = window[APP]; if (!W || typeof W.execute !== 'function') throw new Error(`${NAME} has no command API in this build`); return W.execute(command, params); },
    commands: () => { const W = window[APP]; return W && typeof W.commands === 'function' ? W.commands() : W && W.request ? W.request('engine.commands', {}) : Promise.resolve([]); },
    api: () => window[APP] || null,                                          // the app's own page API (host-mode builds)
  };
})();
