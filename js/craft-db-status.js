/* craft-db-status.js: the database light on the status bar of every Craft app with a database (master: pluginscraft/include).
   Shows every database the app may use: green = alive, yellow = unconfigured for use on that server, red = down, grey = off;
   ★ = preferred, ▶ = in use; a blink when a request used it. Click: the window with the list, activity, debug and (owner)
   Add / edit / order / on-off / remove, and Diagnostics (speeds, server facts, every table).
   Server side: craft-db.php (routes /api/db/status, /api/db/check, /api/db/servers, /api/db/diag, /api/db/now).
     CraftDbStatus.mount(statusBarElement, { app: 'FoodCraft', request: (path, method, body) => Promise<json>, isOwner: () => bool })
     CraftDbStatus.status() / .check() / .open() / .pulse() / .diag(id) / .now() (what the database runs right now, by computer)          (the same for people and agents) */
(function () {
  'use strict';
  const CSS = `.cdb-chip{display:inline-flex;align-items:center;gap:6px;cursor:pointer;background:none;border:0;color:inherit;font:inherit;padding:0 6px}
.cdb-dot{width:9px;height:9px;border-radius:50%;display:inline-block;background:#888;box-shadow:0 0 0 1px rgba(0,0,0,.25)}
.cdb-alive{background:#2fb344}.cdb-unconfigured{background:#e6b800}.cdb-down{background:#d63939}.cdb-off,.cdb-unknown{background:#888}
.cdb-blink{animation:cdbBlink .6s ease-out}@keyframes cdbBlink{0%{box-shadow:0 0 0 4px rgba(47,179,68,.7)}100%{box-shadow:0 0 0 1px rgba(0,0,0,.25)}}
.cdb-back{position:fixed;inset:0;background:rgba(0,0,0,.35);z-index:99990;display:flex;align-items:center;justify-content:center}
.cdb-win{background:var(--cdb-bg,#fff);color:var(--cdb-fg,#1d1d1d);width:min(980px,96vw);max-height:90vh;overflow:auto;border-radius:10px;box-shadow:0 12px 40px rgba(0,0,0,.35);font:13px system-ui,Segoe UI,sans-serif}
@media (prefers-color-scheme:dark){.cdb-win{--cdb-bg:#22252b;--cdb-fg:#e8e8e8}}
.cdb-win header{display:flex;align-items:center;gap:8px;padding:10px 14px;border-bottom:1px solid rgba(128,128,128,.3);position:sticky;top:0;background:inherit}
.cdb-win header h3{margin:0;font-size:15px;flex:1}.cdb-win section{padding:10px 14px}.cdb-win h4{margin:4px 0 6px;font-size:13px}
.cdb-win table{border-collapse:collapse;width:100%}.cdb-win td,.cdb-win th{padding:4px 6px;border-bottom:1px solid rgba(128,128,128,.2);text-align:left;vertical-align:top}
.cdb-win th{font-weight:600;opacity:.75}.cdb-win button{font:inherit;padding:3px 9px;border-radius:5px;border:1px solid rgba(128,128,128,.5);background:transparent;color:inherit;cursor:pointer}
.cdb-win button:hover{background:rgba(128,128,128,.15)}.cdb-win input{font:inherit;padding:3px 6px;border-radius:4px;border:1px solid rgba(128,128,128,.5);background:transparent;color:inherit;width:100%;box-sizing:border-box}
.cdb-tabs{display:flex;gap:4px;padding:6px 14px;border-bottom:1px solid rgba(128,128,128,.3)}.cdb-tabs button.on{background:rgba(128,128,128,.25);font-weight:600}
.cdb-mono{font-family:Consolas,monospace;font-size:12px}.cdb-muted{opacity:.65}.cdb-err{color:#d63939}.cdb-warn{color:#b38f00}
.cdb-form{display:grid;grid-template-columns:repeat(7,1fr) auto;gap:6px;align-items:end}.cdb-form label{font-size:11px;opacity:.75}
.cdb-num{text-align:right;font-variant-numeric:tabular-nums}`;
  const WORD = { alive: 'alive', unconfigured: 'unconfigured for use on that server', down: 'down', off: 'switched off', unknown: 'not checked yet' };
  let opt = null, chip = null, last = null, timer = null, win = null, tab = 'list', diagData = null;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const bytes = (n) => { n = Number(n) || 0; const u = ['B', 'KB', 'MB', 'GB', 'TB']; let i = 0; while (n >= 1024 && i < 4) { n /= 1024; i++; } return n.toFixed(i ? 1 : 0) + ' ' + u[i]; };
  let skew = 0;   // the server's clock minus this computer's (so "checked 5 s ago" is right even when the clocks differ)
  const ago = (t) => { if (!t) return '—'; const s = Math.max(0, Math.round(Date.now() / 1000 + skew - t)); return s < 60 ? s + ' s ago' : s < 3600 ? Math.round(s / 60) + ' min ago' : Math.round(s / 3600) + ' h ago'; };
  const owner = () => { try { return !!(opt && opt.isOwner && opt.isOwner()); } catch (e) { return false; } };
  function req(path, method, body) { return opt.request(path, method || 'GET', body); }

  function drawChip() {
    if (!chip) return;
    const s = last; const list = s ? s.servers : [];
    const use = list.find((x) => x.inUse); const pref = list.find((x) => x.preferred);
    const alive = list.filter((x) => x.state === 'alive').length;
    const state = use ? (use.preferred ? 'alive' : 'unconfigured') : (s ? 'down' : 'unknown');
    chip.innerHTML = '<span class="cdb-dot cdb-' + state + '"></span><span>' + (s ? (use ? 'DB ' + esc(use.name) : 'No database') + ' · ' + alive + '/' + list.length + ' alive' : 'Database…') + '</span>';
    chip.title = !s ? 'Checking the databases…' : list.map((x) => (x.inUse ? '▶ ' : '   ') + (x.preferred ? '★ ' : '') + x.name + ': ' + (WORD[x.state] || x.state) + (x.ms != null ? ' (' + x.ms + ' ms)' : '')).join('\n')
      + (use && pref && !use.preferred ? '\nUsing a stand-in: the preferred one is ' + (WORD[pref.state] || pref.state) : '') + '\nClick for details';
  }
  function pulse() { const d = chip && chip.querySelector('.cdb-dot'); if (!d) return; d.classList.remove('cdb-blink'); void d.offsetWidth; d.classList.add('cdb-blink'); }
  async function status() { try { const s = await req('api/db/status'); const prevAt = last && last.activity.length ? last.activity[last.activity.length - 1].at : 0; last = s; if (last && last.now) skew = last.now - Date.now() / 1000; drawChip(); if (s.activity.length && s.activity[s.activity.length - 1].at > prevAt) pulse(); if (win) drawWin(); return s; } catch (e) { last = last || null; drawChip(); throw e; } }
  async function check() { last = await req('api/db/check', 'POST', {}); if (last && last.now) skew = last.now - Date.now() / 1000; drawChip(); if (win) drawWin(); return last; }
  async function change(body) { try { last = await req('api/db/servers', 'POST', body); if (last && last.now) skew = last.now - Date.now() / 1000; drawChip(); drawWin(); } catch (e) { alert(e.message || e); } }
  async function diag(id) { const d = await req('api/db/diag' + (id ? '?id=' + encodeURIComponent(id) : '')); diagData = d; if (win && tab === 'diag') drawWin(); return d; }

  function listHtml() {
    const s = last; if (!s) return '<p>Checking…</p>';
    const own = owner(); const n = s.servers.length;
    let h = '<table><tr><th></th><th>Database</th><th>Address</th><th>State</th><th class="cdb-num">Answer</th><th>Checked</th><th></th></tr>';
    s.servers.forEach((x, i) => {
      h += '<tr><td><span class="cdb-dot cdb-' + x.state + '"></span></td><td><b>' + esc(x.name) + '</b>' + (x.chosen ? ' 📌 chosen' : x.preferred ? ' ★ preferred' : '') + (x.inUse ? ' ▶ in use' : '') + (x.thisServer ? ' <span class="cdb-muted">(this server)</span>' : '')
        + '</td><td class="cdb-mono">' + (x.host ? esc(x.host + ':' + x.port + '/' + x.database) + (x.user ? '<br><span class="cdb-muted">login ' + esc(x.user) + (x.ownLogin ? '' : ' (the app’s own)') + '</span>' : '') : '<span class="cdb-muted">hidden away from home</span>')
        + '</td><td class="' + (x.state === 'down' ? 'cdb-err' : x.state === 'unconfigured' ? 'cdb-warn' : '') + '">' + esc(WORD[x.state] || x.state) + (x.error ? '<br><span class="cdb-muted">' + esc(x.error) + '</span>' : '') + (x.version ? '<br><span class="cdb-muted">' + esc(x.version) + '</span>' : '')
        + '</td><td class="cdb-num">' + (x.ms != null ? x.ms + ' ms' : '—') + '</td><td>' + ago(x.checkedAt) + '</td><td style="white-space:nowrap">'
        + (own ? (x.chosen ? '<button data-a="use" data-id="" title="Go back to the automatic order">Automatic</button> ' : '<button data-a="use" data-id="' + x.id + '" title="Use this database for this app on this server (the others stand in only if it is down)">Use this one</button> ')
          + '<button data-a="up" data-id="' + x.id + '"' + (i ? '' : ' disabled') + ' title="Prefer it more">↑</button> <button data-a="down" data-id="' + x.id + '"' + (i < n - 1 ? '' : ' disabled') + ' title="Prefer it less">↓</button> '
          + '<button data-a="enable" data-on="' + (x.enabled ? 0 : 1) + '" data-id="' + x.id + '">' + (x.enabled ? 'Off' : 'On') + '</button> <button data-a="edit" data-id="' + x.id + '">Edit</button> <button data-a="remove" data-id="' + x.id + '">✕</button>' : '')
        + '</td></tr>';
    });
    const ch = s.servers.find((x) => x.chosen);
    h += '</table><p class="cdb-muted">' + (ch ? '📌 Chosen by hand: <b>' + esc(ch.name) + '</b> goes first (the others stand in only if it is down). ' : '') + 'Order = preference. ' + (s.ownFirst ? 'This server’s own database goes first (“own server first” is on).' : 'Own server first is off: the list order alone decides.') + ' Checked ' + ago(s.checkedAt) + (s.me ? ' from ' + esc(s.me) : '') + '.</p>';
    if (own) {
      h += '<label><input type="checkbox" id="cdb-own" style="width:auto"' + (s.ownFirst ? ' checked' : '') + '> Own server first (each server uses its own database while it is alive)</label>'
        + '<h4 id="cdb-form-title">Add a database</h4><div class="cdb-form" id="cdb-form">'
        + ['name|Name', 'host|Address', 'port|Port', 'database|Database', 'user|Login (blank = the app’s)', 'password|Password (blank = keep / the app’s)'].map((f) => { const [k, l] = f.split('|'); return '<div><label>' + l + '</label><input data-f="' + k + '"' + (k === 'password' ? ' type="password" autocomplete="new-password"' : '') + (k === 'port' ? ' placeholder="3307"' : '') + '></div>'; }).join('')
        + '<div></div><div><button id="cdb-save">Add</button> <button id="cdb-cancel" style="display:none">Cancel</button></div></div>';
    }
    return h;
  }
  // Live activity: what the database is running right now (labelled with the computer behind each query), the requests still
  // in progress, and every recent request with its computer, person, database, result and time. Refreshes every 2 s while open.
  let nowData = null, liveTimer = null, livePaused = false;
  const secsCls = (x) => (x >= 30 ? 'cdb-err' : x >= 5 ? 'cdb-warn' : '');
  const who = (x) => (x.device || x.ip ? esc(x.device || '') + (x.ip ? ' <span class="cdb-mono cdb-muted">' + esc(x.ip) + '</span>' : '') : '<span class="cdb-muted">—</span>');
  async function now() { const d = await req('api/db/now'); nowData = d; return d; }
  function liveTick() { if (!win || tab !== 'activity' || livePaused) return; Promise.all([status().catch(() => {}), owner() ? now().catch((e) => { nowData = { error: e.message || String(e) }; }) : null]).then(() => { if (win && tab === 'activity') drawWin(); }); }
  function liveStart() { if (!liveTimer) { liveTimer = setInterval(liveTick, 2000); liveTick(); } }
  function liveStop() { clearInterval(liveTimer); liveTimer = null; }
  function activityHtml() {
    const s = last; if (!s) return '<p>Checking…</p>';
    const name = {}; s.servers.forEach((x) => { name[x.id] = x.name; });
    let h = '<p><button id="cdb-pause">' + (livePaused ? '▶ Resume' : '⏸ Pause') + '</button> <span class="cdb-muted">' + (livePaused ? 'Paused.' : 'Live: refreshes every 2 seconds.') + ' Yellow = 5 s or more, red = 30 s or more.</span></p>';
    if (owner()) {
      const d = nowData;
      h += '<h4>Right now on ' + esc(d && d.name ? d.name : 'the database in use') + '</h4>';
      if (!d) h += '<p class="cdb-muted">Asking the database…</p>';
      else if (d.error && !d.queries) h += '<p class="cdb-err">' + esc(d.error) + '</p>';
      else {
        if (d.error) h += '<p class="cdb-err">' + esc(d.error) + '</p>';
        h += !d.queries.length ? '<p class="cdb-muted">The database is idle: nothing running.</p>'
          : '<table><tr><th class="cdb-num">Running</th><th>For computer</th><th>Request</th><th>Doing</th><th>Query</th></tr>' + d.queries.map((q) => '<tr><td class="cdb-num ' + secsCls(q.secs) + '">' + q.secs + ' s</td><td>'
            + (q.computer ? who({ device: q.device, ip: q.computer }) : '<span class="cdb-muted">not from this web server: ' + esc(q.user) + ' @ ' + esc(q.from) + '</span>') + '</td><td class="cdb-mono">' + esc(q.request || '') + '</td><td>' + esc(q.state) + '</td><td class="cdb-mono" title="' + esc(q.sql) + '">' + esc((q.sql || '').slice(0, 160)) + '</td></tr>').join('') + '</table>';
        const r = (d.requests || []).filter((x) => x.secs >= 1);
        if (r.length) h += '<h4>Waiting on this web server</h4><table><tr><th class="cdb-num">For</th><th>Computer</th><th>Request</th><th>Database</th></tr>' + r.map((x) => '<tr><td class="cdb-num ' + secsCls(x.secs) + '">' + x.secs + ' s</td><td>' + who(x) + '</td><td class="cdb-mono">' + esc(x.what) + '</td><td>' + esc(name[x.db] || x.db) + '</td></tr>').join('') + '</table>';
      }
    }
    const a = s.activity.slice().reverse();
    h += '<h4>Recent requests</h4>';
    if (!a.length) return h + '<p class="cdb-muted">No requests yet.</p>';
    return h + '<table><tr><th>When</th><th>Computer</th><th>Who</th><th>Database</th><th>What</th><th class="cdb-num">Time</th><th>Result</th></tr>' + a.map((x) => '<tr><td>' + new Date(x.at * 1000).toLocaleTimeString() + '</td><td>' + who(x) + '</td><td>' + esc(x.who || '') + '</td><td>' + esc(name[x.db] || x.db) + '</td><td class="cdb-mono">' + esc(x.what) + '</td><td class="cdb-num ' + secsCls(x.ms / 1000) + '">' + (x.ms >= 1000 ? (x.ms / 1000).toFixed(1) + ' s' : x.ms + ' ms') + '</td><td class="' + (x.ok ? '' : 'cdb-err') + '">' + (x.ok ? 'ok' : esc(x.error)) + '</td></tr>').join('') + '</table>';
  }
  function diagHtml() {
    if (!owner()) return '<p>Diagnostics are for the owner.</p>';
    if (!diagData) return '<p><button id="cdb-diag-run">Run diagnostics</button> <span class="cdb-muted">Measures every database: answer speed, server facts and every table (a few seconds).</span></p>';
    let h = '<p><button id="cdb-diag-run">Run again</button> <span class="cdb-muted">' + new Date(diagData.at * 1000).toLocaleString() + ' from ' + esc(diagData.me) + '</span></p>';
    diagData.databases.forEach((d) => {
      h += '<h4>' + esc(d.name || d.id) + ' <span class="cdb-mono cdb-muted">' + esc((d.host || '') + ':' + (d.port || '') + '/' + (d.database || '')) + '</span></h4>';
      if (d.error) { h += '<p class="cdb-err">' + esc(d.error) + '</p>'; return; }
      if (d.probe && d.probe.state !== 'alive') { h += '<p class="' + (d.probe.state === 'down' ? 'cdb-err' : 'cdb-warn') + '">' + esc(WORD[d.probe.state]) + ': ' + esc(d.probe.error || '') + '</p>'; return; }
      const sp = d.speed, v = d.server.variables, g = d.server.status;
      h += '<table><tr><th>Hello + login</th><th>Connect</th><th>Ping (min / avg / max)</th><th>Catalog read</th><th>Version</th><th>Up</th><th>Connections</th><th>Cache hits</th><th>Queries/s</th><th>Slow</th></tr><tr>'
        + '<td class="cdb-num">' + d.probe.ms + ' ms</td><td class="cdb-num">' + sp.connectMs + ' ms</td><td class="cdb-num">' + sp.pingMs.min + ' / ' + sp.pingMs.avg + ' / ' + sp.pingMs.max + ' ms</td><td class="cdb-num">' + sp.catalogMs + ' ms</td>'
        + '<td>' + esc(v.version) + '</td><td>' + Math.round((g.Uptime || 0) / 3600) + ' h</td><td>' + esc(g.Threads_connected) + ' now (' + esc(g.Threads_running) + ' busy) · max ' + esc(g.Max_used_connections) + ' of ' + esc(v.max_connections) + '</td>'
        + '<td class="cdb-num">' + (d.server.cacheHitPercent != null ? d.server.cacheHitPercent + ' %' : '—') + '</td><td class="cdb-num">' + esc(d.server.queriesPerSecond) + '</td><td class="cdb-num">' + esc(g.Slow_queries) + '</td></tr></table>'
        + '<p class="cdb-muted">Memory cache ' + bytes(v.innodb_buffer_pool_size) + ' · change logs (binlog) ' + esc(v.log_bin) + (v.log_bin === 'ON' ? ', kept ' + (Number(v.binlog_expire_logs_seconds) ? Math.round(v.binlog_expire_logs_seconds / 86400) + ' days' : Number(v.expire_logs_days) ? v.expire_logs_days + ' days' : '<b class="cdb-warn">forever (they can fill the disk)</b>') : '') + ' · data folder ' + esc(v.datadir) + '</p>';
      h += '<table><tr><th>Table</th><th>Engine</th><th class="cdb-num">Rows (about)</th><th class="cdb-num">Data</th><th class="cdb-num">Indexes</th><th class="cdb-num">Free</th><th>Changed</th></tr>'
        + d.tables.map((t) => '<tr><td class="cdb-mono">' + esc(t.name) + '</td><td>' + esc(t.engine) + '</td><td class="cdb-num">' + Number(t.rows_estimate || 0).toLocaleString() + '</td><td class="cdb-num">' + bytes(t.data_bytes) + '</td><td class="cdb-num">' + bytes(t.index_bytes) + '</td><td class="cdb-num">' + bytes(t.free_bytes) + '</td><td>' + esc(t.updated || '') + '</td></tr>').join('')
        + '<tr><th>' + d.totals.tables + ' tables</th><th></th><th class="cdb-num">' + Number(d.totals.rows_estimate).toLocaleString() + '</th><th class="cdb-num">' + bytes(d.totals.data_bytes) + '</th><th class="cdb-num">' + bytes(d.totals.index_bytes) + '</th><th></th><th></th></tr></table>';
      if (d.processes && d.processes.length) h += '<p><b>Running now</b></p><table><tr><th>Id</th><th>Login</th><th>Doing</th><th class="cdb-num">Seconds</th><th>State</th><th>Query</th></tr>' + d.processes.map((p) => '<tr><td>' + esc(p.id) + '</td><td>' + esc(p.user) + '</td><td>' + esc(p.command) + '</td><td class="cdb-num">' + esc(p.seconds) + '</td><td>' + esc(p.state) + '</td><td class="cdb-mono">' + esc(p.query) + '</td></tr>').join('') + '</table>';
    });
    return h;
  }
  function debugHtml() {
    return '<p><button id="cdb-copy">Copy debug</button> <span class="cdb-muted">Everything below (no passwords): paste it to Claude or into a note.</span></p><pre class="cdb-mono" style="white-space:pre-wrap;max-height:50vh;overflow:auto">' + esc(JSON.stringify({ page: location.href, at: new Date().toISOString(), status: last, diagnostics: diagData }, null, 2)) + '</pre>';
  }
  function drawWin() {
    if (!win) return;
    const body = tab === 'list' ? listHtml() : tab === 'activity' ? activityHtml() : tab === 'diag' ? diagHtml() : debugHtml();
    win.querySelector('.cdb-tabs').innerHTML = [['list', 'Databases'], ['activity', 'Live activity'], ['diag', 'Diagnostics'], ['debug', 'Debug']].map(([k, l]) => '<button data-tab="' + k + '"' + (tab === k ? ' class="on"' : '') + '>' + l + '</button>').join('');
    const keep = win.querySelector('#cdb-form') ? [...win.querySelectorAll('#cdb-form input')].map((i) => i.value) : null;
    win.querySelector('section').innerHTML = body;
    if (keep && tab === 'list') win.querySelectorAll('#cdb-form input').forEach((i, n) => { i.value = keep[n] || ''; });
  }
  let editing = null;
  function open() {
    if (win) return;
    const back = document.createElement('div'); back.className = 'cdb-back';
    back.innerHTML = '<div class="cdb-win" role="dialog" aria-label="Databases"><header><h3>' + esc(opt.app) + ' databases</h3><button data-x="check">Check now</button><button data-x="close">Close</button></header><div class="cdb-tabs"></div><section></section></div>';
    document.body.appendChild(back); win = back.querySelector('.cdb-win');
    back.addEventListener('mousedown', (e) => { if (e.target === back) close(); });
    document.addEventListener('keydown', onKey);
    win.addEventListener('click', async (e) => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.tab) { tab = b.dataset.tab; if (tab === 'activity') liveStart(); else liveStop(); drawWin(); return; }
      if (b.id === 'cdb-pause') { livePaused = !livePaused; if (!livePaused) liveTick(); drawWin(); return; }
      if (b.dataset.x === 'close') return close();
      if (b.dataset.x === 'check') { b.disabled = true; b.textContent = 'Checking…'; try { await check(); } catch (x) { alert(x.message || x); } b.disabled = false; b.textContent = 'Check now'; return; }
      if (b.id === 'cdb-diag-run') { b.disabled = true; b.textContent = 'Measuring…'; try { await diag(); } catch (x) { alert(x.message || x); } drawWin(); return; }
      if (b.id === 'cdb-copy') { navigator.clipboard.writeText(win.querySelector('pre').textContent).then(() => { b.textContent = 'Copied'; }); return; }
      if (b.id === 'cdb-cancel') { editing = null; drawWin(); return; }
      if (b.id === 'cdb-save') {
        const v = {}; win.querySelectorAll('#cdb-form input').forEach((i) => { v[i.dataset.f] = i.value.trim(); });
        if (!v.host) { alert('Give the address of the database server (like 192.168.43.41).'); return; }
        const body = Object.assign({ action: editing ? 'update' : 'add', id: editing || undefined, keepPassword: !!editing }, v);
        editing = null; await change(body); return;
      }
      const id = b.dataset.id, a = b.dataset.a; if (!a) return;
      if (a === 'edit') {
        const x = last.servers.find((s) => s.id === id); editing = id;
        const f = win.querySelectorAll('#cdb-form input'); const vals = { name: x.name, host: x.host, port: x.port, database: x.database, user: x.ownLogin ? x.user : '', password: '' };
        f.forEach((i) => { i.value = vals[i.dataset.f] == null ? '' : vals[i.dataset.f]; });
        win.querySelector('#cdb-form-title').textContent = 'Edit ' + x.name; win.querySelector('#cdb-save').textContent = 'Save'; win.querySelector('#cdb-cancel').style.display = ''; return;
      }
      if (a === 'remove' && !confirm('Take this database out of the list? (Nothing in it is deleted.)')) return;
      await change({ action: a, id, on: b.dataset.on === '1' });
    });
    win.addEventListener('change', (e) => { if (e.target.id === 'cdb-own') change({ action: 'ownFirst', on: e.target.checked }); });
    drawWin(); status().catch(() => {});
  }
  function onKey(e) { if (e.key === 'Escape') close(); }
  function close() { liveStop(); if (!win) return; win.parentNode.remove(); win = null; editing = null; document.removeEventListener('keydown', onKey); }

  function mount(where, o) {
    opt = Object.assign({ app: 'Craft', every: 15000 }, o);
    if (!document.getElementById('cdb-css')) { const st = document.createElement('style'); st.id = 'cdb-css'; st.textContent = CSS; document.head.appendChild(st); }
    if (!chip) { chip = document.createElement('button'); chip.type = 'button'; chip.className = 'cdb-chip'; chip.onclick = open; }
    if (where && chip.parentNode !== where) where.appendChild(chip);
    drawChip();
    if (!timer) { status().catch(() => {}); timer = setInterval(() => { if (!document.hidden) status().catch(() => {}); }, opt.every); }
    return chip;
  }
  window.CraftDbStatus = { mount, status, check, open, close, pulse, diag, change, now, live: (on) => { tab = 'activity'; open(); liveStart(); drawWin(); }, get last() { return last; } };
})();
