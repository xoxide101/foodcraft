/* FoodCraft: What can I make? (your pantry against the real recipes) and Speed up (the owner's index jobs).
   The server only finds and stores (api.php /api/pantry/match, /api/speed/*); the choosing, your diet and your lists
   stay in the browser. */
(function () {
  'use strict';
  const A = () => window.FoodCraftApp;
  const mk = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const btn = (text, cls, on, title) => { const b = mk('button', 'fca-btn' + (cls ? ' ' + cls : ''), text); b.type = 'button'; if (title) b.title = title; b.onclick = on; return b; };
  const loggedIn = () => !!(window.CraftAccount && CraftAccount.user && CraftAccount.user());

  if (document.head && !document.getElementById('fcp-css')) {
    const st = mk('style'); st.id = 'fcp-css';
    st.textContent = `
      .fcp{display:flex;flex-direction:column;gap:14px}
      .fcp-box{background:var(--fc-surface);border:1px solid var(--fc-edge);border-radius:12px;padding:14px 16px}
      .fcp-chips{display:flex;flex-wrap:wrap;gap:6px;margin:8px 0}
      .fcp-chip{display:inline-flex;align-items:center;gap:6px;padding:4px 6px 4px 10px;border-radius:999px;background:var(--fc-accent-soft);color:var(--fc-accent-text);font-size:13px}
      .fcp-chip button{border:0;background:none;color:inherit;cursor:pointer;font-size:14px;line-height:1;padding:0 3px}
      .fcp-row{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
      .fcp-row .grow{flex:1;min-width:200px}
      .fcp-res{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:12px}
      .fcp-card{background:var(--fc-surface);border:1px solid var(--fc-edge);border-radius:12px;padding:12px 14px;display:flex;flex-direction:column;gap:6px}
      .fcp-card h3{margin:0;font-size:15px;cursor:pointer}.fcp-card h3:hover{text-decoration:underline}
      .fcp-meter{height:6px;border-radius:3px;background:var(--fc-subtle);overflow:hidden}.fcp-meter i{display:block;height:100%;background:var(--fc-accent)}
      .fcp-miss{font-size:12.5px;color:var(--fc-muted)}.fcp-miss b{color:var(--fc-ink)}
      .fcp-acts{display:flex;flex-wrap:wrap;gap:6px;margin-top:auto}
      .fcp-note{color:var(--fc-muted);font-size:13px}
      .fcs-step{display:grid;grid-template-columns:28px 1fr auto;gap:10px;align-items:center;padding:10px 0;border-bottom:1px solid var(--fc-edge)}
      .fcs-step .n{width:26px;height:26px;border-radius:50%;display:grid;place-items:center;background:var(--fc-subtle);font-weight:700}
      .fcs-step.ok .n{background:var(--fc-accent);color:#fff}
      .fcs-step small{display:block;color:var(--fc-muted)}
      .fcs-bar{height:8px;border-radius:4px;background:var(--fc-subtle);overflow:hidden;margin-top:6px}.fcs-bar i{display:block;height:100%;background:var(--fc-accent);transition:width .3s}`;
    document.head.append(st);
  }

  // ---------------------------------------------------------------- lists kept like the diet: browser + account
  function keep(key, def) {
    const lk = 'foodcraft-' + key;
    let v; try { v = JSON.parse(localStorage.getItem(lk)); } catch { v = null; }
    if (v == null) v = def;
    return {
      get: () => v,
      set(nv) { v = nv; try { localStorage.setItem(lk, JSON.stringify(v)); } catch {} if (loggedIn() && CraftAccount.put) CraftAccount.put('foodcraft', key, { items: v, changed: new Date().toISOString() }).catch(() => {}); },
      async pull() { if (!loggedIn() || !CraftAccount.get) return; try { const d = await CraftAccount.get('foodcraft', key); if (d && Array.isArray(d.items)) { v = d.items; localStorage.setItem(lk, JSON.stringify(v)); } } catch {} },
    };
  }
  const pantry = keep('pantry', []);
  const shopping = keep('shopping', []);
  window.addEventListener('craft-account', () => { Promise.all([pantry.pull(), shopping.pull()]).then(() => { drawChips(); }); });
  setTimeout(() => { pantry.pull().then(drawChips); shopping.pull(); }, 1500);

  // ---------------------------------------------------------------- What can I make?
  let root = null, chips = null, results = null, info = null, maxMin = 0, busy = false, last = null;
  function drawChips() {
    if (!chips) return;
    chips.textContent = '';
    const list = pantry.get();
    if (!list.length) chips.append(mk('span', 'fcp-note', 'Nothing yet: type what you have, then Enter. Salt, pepper, water and oil are always counted as there.'));
    list.forEach((it) => {
      const c = mk('span', 'fcp-chip', it);
      const x = mk('button', null, '×'); x.type = 'button'; x.title = 'Take ' + it + ' out';
      x.onclick = () => { pantry.set(pantry.get().filter((y) => y !== it)); drawChips(); };
      c.append(x); chips.append(c);
    });
  }
  function addItems(text) {
    const add = String(text).split(/[,;\n]+/).map((s) => s.trim().toLowerCase()).filter(Boolean);
    if (!add.length) return;
    pantry.set([...new Set([...pantry.get(), ...add])]);
    drawChips();
  }

  const STAPLES = new Set(['salt', 'pepper', 'black pepper', 'sea salt', 'water', 'oil', 'olive oil', 'vegetable oil', 'cooking spray', 'ice']);

  function ingText(raw) {
    if (raw == null) return '';
    if (typeof raw === 'string') return raw.trim();
    if (typeof raw === 'object') {
      if (raw.raw || raw.text || raw.line) return String(raw.raw || raw.text || raw.line).trim();
      const parts = [raw.amount ?? raw.quantity ?? raw.qty, raw.unit, raw.item ?? raw.name ?? raw.ingredient, raw.notes ?? raw.note]
        .map((x) => (x == null ? '' : String(x).trim()))
        .filter(Boolean);
      return parts.join(' ');
    }
    return String(raw).trim();
  }

  function scoreLocally(recipes, pantryItems, maxMinutes) {
    const haveSet = pantryItems.map((s) => s.toLowerCase().trim()).filter(Boolean);
    const seen = new Set();
    const out = [];
    for (const r of recipes || []) {
      const dedupKey = r.checksum || String(r.title || '').toLowerCase().trim();
      if (dedupKey && seen.has(dedupKey)) continue;
      if (dedupKey) seen.add(dedupKey);
      const totalMin = (Number(r.prepMinutes) || 0) + (Number(r.cookMinutes) || 0);
      if (maxMinutes > 0 && totalMin > 0 && totalMin > maxMinutes) continue;

      const ings = Array.isArray(r.ingredients) ? r.ingredients : [];
      if (!ings.length) continue;
      let have = 0;
      let need = 0;
      const missing = [];
      for (const raw of ings) {
        const line = ingText(raw);
        if (!line) continue;
        const low = line.toLowerCase();
        if ([...STAPLES].some((st) => low === st || low.endsWith(' ' + st))) continue;
        need += 1;
        const matched = haveSet.some((item) => low.includes(item) || item.includes(low));
        if (matched) have += 1;
        else missing.push(line);
      }
      if (have > 0) {
        out.push(Object.assign({}, r, { pantry: { have, need: Math.max(1, need), missing } }));
      }
    }
    out.sort((a, b) => a.pantry.missing.length - b.pantry.missing.length || b.pantry.have - a.pantry.have);
    return out;
  }

  async function find() {
    if (busy || !A()) return;
    if (!pantry.get().length) { A().showToast('Add a few things from your pantry first.'); return; }
    busy = true; info.textContent = 'Looking through the recipes…'; results.textContent = '';
    const t0 = performance.now();
    try {
      const r = await A().api('/api/pantry/match', { method: 'POST', body: { items: pantry.get(), maxMinutes: maxMin, limit: 60 } });
      last = r.recipes || [];
      drawResults(Math.round(performance.now() - t0), r.note);
    } catch (e) {
      // Graceful browser-local fallback when the 2.2M CRC index isn't built yet
      try {
        let pool = Array.isArray(A().state && A().state.recipes) ? [...A().state.recipes] : [];
        if (pool.length < 40) {
          const q = pantry.get().slice(0, 3).join(' ');
          const resp = await A().api('/api/recipes?limit=100&search=' + encodeURIComponent(q)).catch(() => null);
          if (resp && Array.isArray(resp.recipes)) pool = pool.concat(resp.recipes);
        }
        last = scoreLocally(pool, pantry.get(), maxMin);
        const ms = Math.round(performance.now() - t0);
        const note = last.length
          ? `${last.length} recipe${last.length === 1 ? '' : 's'} matched locally (${(ms / 1000).toFixed(1)} s) · Tip: owner can build the CRC index under Manage › Speed up to match all 2.2M recipes.`
          : 'No accessible recipes matched those ingredients yet. Try adding common items (salmon, turkey, lentils, garlic) or build the CRC index under Manage › Speed up.';
        drawResults(ms, note);
      } catch (fallbackErr) {
        info.textContent = 'Couldn’t search: ' + e.message;
      }
    } finally { busy = false; }
  }

  function drawResults(ms, note) {
    results.textContent = '';
    const D = window.FoodCraftDiet, diet = D ? D.profile() : { diets: [] };
    let list = last || [];
    // your diet first: recipes that fit (or fit with swaps) before the rest
    if (D && diet.diets.length) {
      const rank = { fits: 0, swaps: 1, no: 2, none: 0 };
      list = list.map((r) => ({ r, v: D.check(r, diet.diets, diet.avoid).verdict })).sort((a, b) => rank[a.v] - rank[b.v] || a.r.pantry.missing.length - b.r.pantry.missing.length).map((x) => x.r);
    }
    const ready = list.filter((r) => !r.pantry.missing.length).length;
    info.textContent = note || (list.length ? list.length + ' recipes · ' + ready + ' you can make now · ' + (ms / 1000).toFixed(1) + ' s' : 'Nothing found with those. Try adding a main ingredient (chicken, beans, rice…).');
    list.forEach((r) => {
      const p = r.pantry, card = mk('article', 'fcp-card');
      const h = mk('h3', null, r.title); h.onclick = () => { A().state.selectedRecipe = r; A().render(); };
      const top = mk('div', 'fcp-row');
      top.append(mk('span', 'fca-card-cat', p.missing.length ? 'You have ' + p.have + ' of ' + p.need : '✓ You have everything'));
      if (D) { const b = D.badge(r); if (b) top.append(b); }
      top.append(mk('span', 'fca-card-time', ((r.prepMinutes || 0) + (r.cookMinutes || 0)) + 'm'));
      const meter = mk('div', 'fcp-meter'); const fill = mk('i'); fill.style.width = Math.round(100 * p.have / Math.max(1, p.need)) + '%'; meter.append(fill);
      card.append(top, h, meter);
      if (p.missing.length) { const m = mk('div', 'fcp-miss'); m.append(mk('b', null, 'Missing: ')); m.append(document.createTextNode(p.missing.slice(0, 5).join(' · ') + (p.missing.length > 5 ? ' …' : ''))); card.append(m); }
      const acts = mk('div', 'fcp-acts');
      acts.append(btn('Open', 'fca-btn-sm', () => { A().state.selectedRecipe = r; A().render(); }));
      if (window.FoodCraftCook) acts.append(btn('🍳 Cook', 'fca-btn-sm', () => window.FoodCraftCook.openCookMode(r)));
      if (D) acts.append(btn('⇄ Make it fit', 'fca-btn-sm', () => D.open(r)));
      if (p.missing.length) acts.append(btn('+ Shopping list', 'fca-btn-sm', () => {
        shopping.set([...new Set([...shopping.get(), ...p.missing])]);
        A().showToast(p.missing.length + ' item(s) added · ' + shopping.get().length + ' on your shopping list');
      }, 'Put the missing items on your shopping list'));
      card.append(acts);
      results.append(card);
    });
  }

  function view() {
    if (root) { drawChips(); return root; }
    root = mk('div', 'fcp');
    const box = mk('div', 'fcp-box');
    box.append(mk('h2', 'fc-editorial', 'What can I make?'));
    box.append(mk('div', 'fcp-note', 'Put in what you have. FoodCraft looks through every recipe you can see and puts the ones you can make now first, then the ones missing one or two things. Your diet (Cook › My diet) sorts them too.'));
    const row = mk('div', 'fcp-row'); row.style.marginTop = '10px';
    const input = mk('input', 'fca-input grow'); input.placeholder = 'chicken, rice, broccoli, garlic…  (Enter to add)';
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addItems(input.value); input.value = ''; } });
    input.addEventListener('blur', () => { if (input.value.trim()) { addItems(input.value); input.value = ''; } });
    const time = mk('select', 'fca-input');
    [['0', 'Any time'], ['20', '20 min or less'], ['30', '30 min or less'], ['45', '45 min or less'], ['60', '1 hour or less']].forEach(([v, l]) => { const o = mk('option', null, l); o.value = v; time.append(o); });
    time.onchange = () => { maxMin = Number(time.value) || 0; };
    row.append(input, time, btn('Find recipes', 'fca-btn-primary', () => { if (input.value.trim()) { addItems(input.value); input.value = ''; } find(); }),
      btn('Clear', '', () => { if (confirm('Clear your pantry list?')) { pantry.set([]); drawChips(); } }, 'Empty the pantry list'));
    chips = mk('div', 'fcp-chips');
    box.append(row, chips);
    const shop = mk('div', 'fcp-row');
    shop.append(btn('🛒 Shopping list', 'fca-btn-sm', showShopping, 'What you still need to buy'),
      btn('✨ AI ideas (optional)', 'fca-btn-sm', () => { A().state.ideasClassic = true; A().render(); }, 'The older idea maker: uses your own llama.cpp / Ollama or the browser AI when set up in Setup & AI'));
    box.append(shop);
    info = mk('div', 'fcp-note');
    results = mk('div', 'fcp-res');
    root.append(box, info, results);
    drawChips();
    return root;
  }

  function showShopping() {
    const items = shopping.get();
    const back = mk('div', 'fca-modal-backdrop'); back.style.zIndex = '4000';
    const win = mk('div', 'fca-modal'); win.style.width = 'min(560px,94vw)'; back.append(win);
    const close = () => back.remove();
    back.addEventListener('mousedown', (e) => { if (e.target === back) close(); });
    win.append(mk('h2', 'fc-editorial', 'Shopping list'));
    const ul = mk('ul'); ul.style.cssText = 'list-style:none;padding:0;margin:10px 0;max-height:50vh;overflow:auto';
    const draw = () => {
      ul.textContent = '';
      const cur = shopping.get();
      if (!cur.length) ul.append(mk('li', 'fcp-note', 'Empty. “+ Shopping list” on a recipe adds what you’re missing.'));
      cur.forEach((it) => {
        const li = mk('li'); li.style.cssText = 'display:flex;gap:8px;align-items:center;padding:5px 0;border-bottom:1px solid var(--fc-edge)';
        const c = mk('input'); c.type = 'checkbox'; c.title = 'Bought: take it off and put it in the pantry';
        c.onchange = () => { shopping.set(shopping.get().filter((y) => y !== it)); addItems(it.replace(/^[\d\s\/.½¼¾⅓⅔-]+(c\.|cups?|tbsp|tsp|oz|lbs?|g|kg|ml)?\.?\s*/i, '')); draw(); };
        li.append(c, mk('span', null, it)); ul.append(li);
      });
    };
    draw();
    const acts = mk('div', 'fcp-row');
    acts.append(btn('Copy', '', () => navigator.clipboard && navigator.clipboard.writeText(shopping.get().map((x) => '☐ ' + x).join('\n')).then(() => A().showToast('Copied.'))),
      btn('Print', '', () => { const w = window.open('', '_blank'); if (!w) return; w.document.write('<title>Shopping list</title><h2 style="font-family:sans-serif">Shopping list</h2><ul style="font:16px/1.8 sans-serif;list-style:none">' + shopping.get().map((x) => '<li>☐ ' + x.replace(/[<&]/g, (c) => (c === '<' ? '&lt;' : '&amp;')) + '</li>').join('') + '</ul>'); w.document.close(); w.print(); }),
      btn('Empty', '', () => { if (confirm('Empty the shopping list?')) { shopping.set([]); draw(); } }), mk('span', 'grow'), btn('Close', 'fca-btn-primary', close));
    win.append(ul, acts);
    document.body.append(back);
  }

  // ---------------------------------------------------------------- Speed up (owner)
  function openSpeed() {
    const back = mk('div', 'fca-modal-backdrop'); back.style.zIndex = '4000';
    const win = mk('div', 'fca-modal'); win.style.width = 'min(700px,95vw)'; back.append(win);
    let running = false, stop = false;
    const close = () => { stop = true; back.remove(); };
    back.addEventListener('mousedown', (e) => { if (e.target === back && !running) close(); });
    win.append(mk('h2', 'fc-editorial', 'Speed up the recipe database'));
    win.append(mk('div', 'fcp-note', 'Three jobs, in order. Each can be run again safely; the long one goes in small steps, so you can stop it and carry on later. The site keeps working while they run.'));
    const steps = mk('div'); const msg = mk('div', 'fcp-note'); msg.style.marginTop = '8px';
    win.append(steps, msg);
    const foot = mk('div', 'fcp-row'); foot.style.marginTop = '12px'; foot.append(mk('span', 'grow'), btn('Close', '', close)); win.append(foot);
    document.body.append(back);

    async function call(task, extra) { return A().api('/api/speed/step', { method: 'POST', body: Object.assign({ task }, extra || {}) }); }
    async function draw() {
      let s;
      try { s = await A().api('/api/speed/status'); } catch (e) { msg.textContent = e.message; return; }
      steps.textContent = '';
      const row = (n, ok, title, sub, action) => {
        const r = mk('div', 'fcs-step' + (ok ? ' ok' : '')); const t = mk('div'); t.append(mk('b', null, title), mk('small', null, sub));
        r.append(mk('span', 'n', ok ? '✓' : String(n)), t, action || mk('span')); steps.append(r); return t;
      };
      const colsOk = s.columns.title_key && s.columns.first_letter;
      row(1, colsOk, 'Sort columns', 'Title key and first letter, worked out by MariaDB from each title (added instantly, never out of date).',
        colsOk ? null : btn('Add', 'fca-btn-primary fca-btn-sm', () => run('columns')));
      const idxOk = s.indexes.idx_recipes_title_key && s.indexes.idx_recipes_vis_letter;
      row(2, idxOk, 'Sort and A–Z indexes', 'Pages read 24 recipes in order and stop, instead of sorting every recipe. A few minutes on 2.2 million recipes; the site stays usable.',
        idxOk ? null : btn('Build', 'fca-btn-primary fca-btn-sm', () => run('indexes'), colsOk ? '' : 'Add the sort columns first'));
      const pct = s.maxId ? Math.min(100, Math.round(100 * s.words.cursor / s.maxId)) : 0;
      const t = row(3, s.words.done, 'Ingredient index (CRC)', 'Every ingredient word as a CRC32 number, for What can I make?. ' + (s.words.distinctWords ? s.words.distinctWords.toLocaleString() + ' different words so far. ' : '') + (s.words.done ? 'Done.' : pct + '% done.'),
        s.words.done ? btn('Rebuild', 'fca-btn-sm', () => { if (confirm('Clear the ingredient index and build it again?')) run('words-restart'); }) : btn(s.words.cursor ? 'Carry on' : 'Build', 'fca-btn-primary fca-btn-sm', words));
      const bar = mk('div', 'fcs-bar'); const fill = mk('i'); fill.style.width = pct + '%'; bar.append(fill); t.append(bar);
      msg.textContent = s.version ? 'Database: ' + s.version + ' · ' + s.maxId.toLocaleString() + ' recipes' : '';
    }
    async function run(task) {
      if (running) return; running = true; msg.textContent = 'Working… (' + task + ')';
      try { const r = await call(task); msg.textContent = (r.text || 'Done') + (r.ms ? ' · ' + (r.ms / 1000).toFixed(1) + ' s' : ''); }
      catch (e) { msg.textContent = 'Stopped: ' + e.message + ' (an index build may still be finishing on the server; check again in a minute)'; }
      running = false; draw();
    }
    async function words() {
      if (running) return; running = true; stop = false;
      const stopBtn = btn('Pause', 'fca-btn-sm', () => { stop = true; stopBtn.disabled = true; stopBtn.textContent = 'Pausing…'; });
      foot.prepend(stopBtn);
      let chunk = 2000, t0 = performance.now(), done = 0;
      try {
        while (!stop) {
          const r = await call('words', { chunk });
          done += r.count;
          // aim for about 3 s per step, so the 2-thread server stays responsive for everyone else
          chunk = Math.max(300, Math.min(5000, Math.round(chunk * (3000 / Math.max(300, r.ms)))));
          const pct = Math.round(100 * r.cursor / r.maxId), rate = done / ((performance.now() - t0) / 1000);
          const left = rate > 0 ? Math.round((r.maxId - r.cursor) / rate / 60) : 0;
          msg.textContent = pct + '% · ' + Math.round(rate) + ' recipes/s · about ' + left + ' min left';
          const f = steps.querySelector('.fcs-bar i'); if (f) f.style.width = pct + '%';
          if (r.done) { msg.textContent = 'The ingredient index is ready.'; break; }
        }
      } catch (e) { msg.textContent = 'Stopped: ' + e.message + ' (Carry on picks up from here)'; }
      stopBtn.remove(); running = false; draw();
    }
    draw();
  }

  window.FoodCraftPantry = { view, find, addItems, pantry: () => pantry.get(), shopping: () => shopping.get(), showShopping, openSpeed, version: 1 };
})();
