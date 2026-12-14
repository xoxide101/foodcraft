/* FoodCraft FastList Power Bar, Context Search, Pinned Favorites Shelf,
   Multi-Select Bulk Actions & Shareable Gift/Holiday Cookbook Studio.
   100% browser-local, zero dependencies. */
(function () {
  'use strict';

  const PIN_KEY = 'foodcraft-pinned-v1';
  const A = () => window.FoodCraftApp;
  const selectedIds = new Map(); // id -> recipe snapshot
  let jumpTimer = null;

  const CONTEXT_PRESETS = [
    { id: 'holiday', label: '🎄 Holiday', q: 'christmas', tip: 'Search ALL recipes for Holiday & Christmas ideas' },
    { id: 'thanksgiving', label: '🦃 Thanksgiving', q: 'thanksgiving', tip: 'Search ALL recipes for Thanksgiving dishes' },
    { id: 'cookies', label: '🍪 Baking & Cookies', q: 'cookie', tip: 'Search ALL recipes for cookies & holiday baking' },
    { id: 'soup', label: '🍲 Soup & Stew', q: 'soup', tip: 'Search ALL recipes for cozy soups & stews' },
    { id: 'quick', label: '⚡ Quick <30m', maxMinutes: '30', sort: 'time_asc', tip: 'Show fastest recipes under 30 minutes across ALL letters' },
    { id: 'taco', label: '🌮 Mexican / Taco', q: 'taco', tip: 'Search ALL recipes for tacos & Mexican dishes' },
    { id: 'breakfast', label: '🥐 Breakfast', q: 'breakfast', tip: 'Search ALL recipes for breakfast & brunch' },
    { id: 'veg', label: '🥗 Vegetarian', lifestyle: 'Vegetarian', tip: 'Filter ALL recipes tagged Vegetarian' },
  ];

  const COOKBOOK_THEMES = {
    classic: { name: 'Classic Cream', bg: '#fbf8f1', card: '#ffffff', ink: '#1c1917', accent: '#1f6f54', border: '#dfd7c5', coverBg: 'linear-gradient(135deg,#1f6f54,#144736)' },
    holiday: { name: '🎄 Holiday Crimson & Pine', bg: '#fcf8f6', card: '#ffffff', ink: '#231815', accent: '#991b1b', border: '#e5d3ce', coverBg: 'linear-gradient(135deg,#991b1b,#14532d)' },
    harvest: { name: '🍂 Autumn Harvest', bg: '#fdf9f3', card: '#ffffff', ink: '#291d12', accent: '#b45309', border: '#e8d8c3', coverBg: 'linear-gradient(135deg,#9a3412,#b45309)' },
    modern: { name: '🌿 Modern Kitchen', bg: '#f5f7f6', card: '#ffffff', ink: '#0f172a', accent: '#0f766e', border: '#d4dfdc', coverBg: 'linear-gradient(135deg,#0f172a,#0f766e)' },
  };

  const mk = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = String(text);
    return e;
  };

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  function ingText(raw) {
    if (raw == null) return '';
    if (typeof raw === 'string') return raw.trim();
    if (typeof raw === 'object') {
      if (raw.raw || raw.text || raw.line) return String(raw.raw || raw.text || raw.line).trim();
      return [raw.amount ?? raw.quantity ?? raw.qty, raw.unit, raw.item ?? raw.name ?? raw.ingredient]
        .map((x) => (x == null ? '' : String(x).trim()))
        .filter(Boolean)
        .join(' ');
    }
    return String(raw).trim();
  }

  function loadPinned() {
    try {
      const arr = JSON.parse(localStorage.getItem(PIN_KEY) || '[]');
      return Array.isArray(arr) ? arr : [];
    } catch { return []; }
  }

  function savePinned(arr) {
    try { localStorage.setItem(PIN_KEY, JSON.stringify(arr.slice(0, 60))); } catch {}
  }

  function isPinned(id) {
    return loadPinned().some((r) => String(r.id) === String(id));
  }

  function togglePin(recipe) {
    const list = loadPinned();
    const idx = list.findIndex((r) => String(r.id) === String(recipe.id));
    if (idx >= 0) {
      list.splice(idx, 1);
      savePinned(list);
      if (A() && A().showToast) A().showToast(`Unpinned "${recipe.title}"`);
    } else {
      list.unshift({
        id: recipe.id,
        title: recipe.title,
        category: recipe.category || '',
        cuisine: recipe.cuisine || '',
        servings: recipe.servings || 4,
        prepMinutes: recipe.prepMinutes || 0,
        cookMinutes: recipe.cookMinutes || 0,
        ingredients: Array.isArray(recipe.ingredients) ? recipe.ingredients : [],
        instructions: Array.isArray(recipe.instructions) ? recipe.instructions : [],
        description: recipe.description || '',
      });
      savePinned(list);
      if (A() && A().showToast) A().showToast(`★ Pinned "${recipe.title}" for 0ms instant access`);
    }
    mountFastList();
  }

  if (document.head && !document.getElementById('fc-fastlist-css')) {
    const st = mk('style');
    st.id = 'fc-fastlist-css';
    st.textContent = `
      .fcfl-wrap{display:flex;flex-direction:column;gap:7px;margin-bottom:10px}
      .fcfl-bar{display:flex;flex-wrap:wrap;align-items:center;gap:7px;padding:8px 11px;border-radius:11px;border:1px solid var(--fc-edge,#d8d1c2);background:var(--fc-surface,#fff)}
      .fcfl-ctx{display:flex;flex-wrap:wrap;align-items:center;gap:6px;padding:6px 11px;border-radius:10px;border:1px solid var(--fc-edge,#e3dccb);background:var(--fc-subtle,#f6f2e8);font-size:12px}
      .fcfl-jump{display:flex;align-items:center;gap:5px;flex:1;min-width:200px;max-width:330px;background:var(--fc-subtle,#f3f0e8);border:1px solid var(--fc-edge,#ccc);border-radius:8px;padding:3px 8px}
      .fcfl-jump input{border:0;background:transparent;outline:none;flex:1;min-width:90px;color:var(--fc-ink,#1c1917);font:600 12.5px/1.3 inherit}
      .fcfl-pill{padding:3px 9px;border-radius:999px;border:1px solid var(--fc-edge,#ccc);background:var(--fc-subtle,#f3f0e8);color:var(--fc-ink,#1c1917);font:700 11.5px/1.2 inherit;cursor:pointer;white-space:nowrap}
      .fcfl-pill:hover{border-color:var(--fc-accent,#1f6f54)}
      .fcfl-pill.active{background:var(--fc-accent,#1f6f54);border-color:var(--fc-accent,#1f6f54);color:#fff}
      .fcfl-pill.warn{background:#b45309;border-color:#b45309;color:#fff}
      .fcfl-speed{font:700 11px/1.2 ui-monospace,Consolas,monospace;padding:3px 8px;border-radius:999px;background:rgba(21,128,61,.12);color:#15803d;white-space:nowrap}
      .dark .fcfl-speed{background:rgba(74,222,128,.15);color:#86efac}
      .fcfl-scope{font-size:12px;font-weight:700;color:var(--fc-ink,#1c1917);margin-right:4px;white-space:nowrap}
      .fcfl-pagejump{display:inline-flex;align-items:center;gap:4px;font-size:12px;color:var(--fc-muted,#666)}
      .fcfl-pagejump input{width:56px;padding:3px 6px;border-radius:6px;border:1px solid var(--fc-edge,#ccc);background:var(--fc-subtle,#f3f0e8);color:var(--fc-ink,#1c1917);font:600 12px inherit;text-align:center}
      .fcfl-pins{display:flex;flex-wrap:wrap;align-items:center;gap:6px;padding:7px 11px;border-radius:10px;border:1px dashed var(--fc-edge,#ccc);background:var(--fc-subtle,#f7f3e9)}
      .fcfl-pin-chip{display:inline-flex;align-items:center;gap:5px;padding:4px 9px;border-radius:999px;border:1px solid var(--fc-edge,#d0c8b6);background:var(--fc-surface,#fff);color:var(--fc-ink,#1c1917);font:600 12px/1.2 inherit;cursor:pointer;max-width:240px}
      .fcfl-pin-chip:hover{border-color:var(--fc-accent,#1f6f54)}
      .fcfl-pin-chip span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .fcfl-bulk{display:flex;flex-wrap:wrap;align-items:center;gap:7px;padding:7px 11px;border-radius:10px;background:var(--fc-accent,#1f6f54);color:#fff;font-size:12.5px}
      .fcfl-bulk button{padding:4px 10px;border-radius:7px;border:1px solid rgba(255,255,255,.35);background:rgba(255,255,255,.15);color:#fff;font:700 11.5px/1.2 inherit;cursor:pointer}
      .fcfl-bulk button:hover{background:rgba(255,255,255,.28)}
      .fcfl-card-ctl{position:absolute;top:7px;right:7px;display:inline-flex;gap:4px;z-index:4}
      .fcfl-icon-btn{width:24px;height:24px;border-radius:6px;border:1px solid var(--fc-edge,#ccc);background:var(--fc-surface,#fff);color:var(--fc-ink,#1c1917);font-size:12px;line-height:1;display:grid;place-items:center;cursor:pointer;opacity:.88}
      .fcfl-icon-btn:hover{opacity:1;border-color:var(--fc-accent,#1f6f54)}
      .fcfl-icon-btn.on{background:#d97706;border-color:#d97706;color:#fff;opacity:1}
      .fcfl-icon-btn.sel{background:var(--fc-accent,#1f6f54);border-color:var(--fc-accent,#1f6f54);color:#fff;opacity:1}
      .fccb-back{position:fixed;inset:0;z-index:9999;background:rgba(0,0,0,.55);display:grid;place-items:center;padding:16px}
      .fccb-win{width:min(860px,96vw);max-height:92vh;overflow:auto;background:var(--fc-surface,#fff);color:var(--fc-ink,#1c1917);border-radius:14px;border:1px solid var(--fc-edge,#ccc);padding:18px 20px;box-shadow:0 20px 60px rgba(0,0,0,.35);display:flex;flex-direction:column;gap:12px}
      .fccb-grid{display:grid;grid-template-columns:1fr 1fr;gap:10px}
      @media(max-width:720px){.fccb-grid{grid-template-columns:1fr}}
      .fccb-field{display:flex;flex-direction:column;gap:4px;font-size:12px;font-weight:700}
      .fccb-field input,.fccb-field textarea,.fccb-field select{padding:7px 9px;border-radius:8px;border:1px solid var(--fc-edge,#ccc);background:var(--fc-subtle,#f3f0e8);color:var(--fc-ink,#1c1917);font:500 13px/1.35 inherit}
      .fccb-list{max-height:220px;overflow:auto;border:1px solid var(--fc-edge,#ddd);border-radius:9px;padding:6px;background:var(--fc-subtle,#f6f3eb);display:flex;flex-direction:column;gap:4px}
      .fccb-item{display:flex;align-items:center;gap:8px;padding:5px 8px;border-radius:7px;background:var(--fc-surface,#fff);border:1px solid var(--fc-edge,#e3ddd0);font-size:12.5px}
      .fccb-item span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600}
      .fccb-actions{display:flex;flex-wrap:wrap;gap:8px;align-items:center;padding-top:6px;border-top:1px solid var(--fc-edge,#ddd)}
    `;
    document.head.append(st);
  }

  function resetAllFilters() {
    const app = A();
    if (!app) return;
    Object.assign(app.state.filters, {
      q: '', include: '', exclude: '', lifestyle: '', cuisine: '', category: '',
      startsWith: '', prefix: '', maxMinutes: '', collectionId: '', sourceBatch: '', sort: 'title_asc',
    });
    app.loadRecipes(true).then(() => app.render()).catch(() => {});
  }

  function applyContextPreset(preset) {
    const app = A();
    if (!app) return;
    const f = app.state.filters;
    f.startsWith = ''; // Always search ALL letters
    f.prefix = '';
    f.q = preset.q || '';
    f.lifestyle = preset.lifestyle || '';
    f.maxMinutes = preset.maxMinutes || '';
    if (preset.sort) f.sort = preset.sort;
    app.loadRecipes(true).then(() => app.render()).catch(() => {});
  }

  function triggerPrefixJump(val) {
    const app = A();
    if (!app) return;
    const v = String(val || '').trim();
    app.state.filters.prefix = v;
    if (v) {
      app.state.filters.startsWith = '';
      app.state.filters.q = '';
    }
    app.loadRecipes(true).then(() => app.render()).catch(() => {});
  }

  function addSelectedToShopping() {
    const app = A();
    const list = [...selectedIds.values()];
    if (!list.length) return;
    const ings = [];
    list.forEach((r) => (r.ingredients || []).forEach((x) => { const t = ingText(x); if (t) ings.push(t); }));
    try {
      const cur = JSON.parse(localStorage.getItem('foodcraft-shopping') || '[]');
      localStorage.setItem('foodcraft-shopping', JSON.stringify([...new Set([...cur, ...ings])]));
      if (app && app.showToast) app.showToast(`🛒 Added ${ings.length} ingredients from ${list.length} recipe(s) to Shopping List.`);
    } catch {}
  }

  function addSelectedToMealPlan() {
    const app = A();
    const list = [...selectedIds.values()];
    if (!list.length) return;
    const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
    try {
      const plan = JSON.parse(localStorage.getItem('foodcraft-mealplan-v1') || '{}');
      list.slice(0, 7).forEach((r, i) => {
        const day = days[i % 7];
        if (!plan[day]) plan[day] = {};
        plan[day].dinner = { id: r.id, title: r.title };
      });
      localStorage.setItem('foodcraft-mealplan-v1', JSON.stringify(plan));
      if (app && app.showToast) app.showToast(`📅 Added ${Math.min(list.length, 7)} recipe(s) to Weekly Meal Plan (Dinners).`);
    } catch {}
  }

  /* =========================================================================
     SHAREABLE GIFT & HOLIDAY COOKBOOK STUDIO
     Generates:
       1. Standalone Interactive Offline HTML Cookbook (.html) to email/send
       2. Clean Print / Save-as-PDF Cookbook
       3. Shareable Plain-Text / Email Recipe Pack
     ========================================================================= */
  function buildMasterGroceryList(recipes) {
    const seen = new Set();
    const out = [];
    recipes.forEach((r) => {
      (r.ingredients || []).forEach((raw) => {
        const line = ingText(raw);
        const key = line.toLowerCase();
        if (line && !seen.has(key)) {
          seen.add(key);
          out.push(line);
        }
      });
    });
    return out;
  }

  function buildStandaloneCookbookHtml(opts) {
    const th = COOKBOOK_THEMES[opts.theme] || COOKBOOK_THEMES.classic;
    const recipes = opts.recipes || [];
    const grocery = opts.includeGrocery ? buildMasterGroceryList(recipes) : [];
    const N = window.FoodCraftNutrition;

    const tocHtml = opts.includeToc ? `
      <section class="card toc">
        <h2>Table of Contents (${recipes.length} Recipes)</h2>
        <ol>${recipes.map((r, i) => `<li><a href="#rec-${i}">${esc(r.title)}</a> <span class="meta">${esc([r.category, ((r.prepMinutes || 0) + (r.cookMinutes || 0)) ? ((r.prepMinutes || 0) + (r.cookMinutes || 0)) + 'm' : ''].filter(Boolean).join(' · '))}</span></li>`).join('')}</ol>
      </section>` : '';

    const groceryHtml = grocery.length ? `
      <section class="card grocery">
        <h2>🛒 Combined Master Shopping List (${grocery.length} items)</h2>
        <p class="meta">Check items off as you shop — saved automatically in your browser.</p>
        <ul class="chk-list">${grocery.map((g, i) => `<li><label><input type="checkbox" data-gk="g-${i}"> <span>${esc(g)}</span></label></li>`).join('')}</ul>
      </section>` : '';

    const recipesHtml = recipes.map((r, idx) => {
      const ings = (r.ingredients || []).map(ingText).filter(Boolean);
      const steps = Array.isArray(r.instructions) ? r.instructions.filter(Boolean) : [];
      const nut = (opts.includeNutrition && N && N.analyzeRecipe) ? N.analyzeRecipe(r, 1).perServing : null;
      const nutLine = nut ? `<div class="nut-pill">Per serving: <b>${nut.kcal} kcal</b> · Protein <b>${nut.protein}g</b> · Carbs <b>${nut.carbs}g</b> · Fat <b>${nut.fat}g</b> · Sodium <b>${nut.sodium}mg</b></div>` : '';
      return `
      <article class="card recipe" id="rec-${idx}" data-title="${esc(String(r.title || '').toLowerCase())}">
        <div class="rec-head">
          <div>
            <div class="meta">${esc([r.category, r.cuisine, (r.servings || 4) + ' servings', ((r.prepMinutes || 0) + (r.cookMinutes || 0)) ? ((r.prepMinutes || 0) + (r.cookMinutes || 0)) + ' min total' : ''].filter(Boolean).join(' · '))}</div>
            <h2>${idx + 1}. ${esc(r.title)}</h2>
          </div>
          <span class="badge no-print">#${idx + 1}</span>
        </div>
        ${r.description ? `<p class="desc">${esc(r.description)}</p>` : ''}
        ${nutLine}
        <div class="cols">
          <div>
            <h3>Ingredients</h3>
            <ul class="chk-list">${ings.map((line, j) => `<li><label><input type="checkbox" data-gk="r${idx}-i${j}"> <span>${esc(line)}</span></label></li>`).join('')}</ul>
          </div>
          <div>
            <h3>Directions</h3>
            <ol class="steps">${steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>
          </div>
        </div>
      </article>`;
    }).join('\n');

    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(opts.title || 'FoodCraft Cookbook')}</title>
<style>
*{box-sizing:border-box}
body{margin:0;background:${th.bg};color:${th.ink};font:15px/1.55 Georgia,"Segoe UI",system-ui,serif}
main{max-width:880px;margin:0 auto;padding:20px 18px 60px}
.cover{background:${th.coverBg};color:#fff;border-radius:16px;padding:34px 28px;margin-bottom:20px;box-shadow:0 12px 30px rgba(0,0,0,.15)}
.cover h1{margin:0 0 8px;font-size:2rem;line-height:1.15}
.cover .for{font-size:1.05rem;opacity:.92;font-weight:600}
.cover .note{margin-top:14px;padding:12px 14px;border-radius:10px;background:rgba(255,255,255,.14);font-style:italic;white-space:pre-wrap}
.cover .from{margin-top:12px;font-size:.9rem;opacity:.88}
.toolbar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:16px;font-family:"Segoe UI",system-ui,sans-serif}
.toolbar input{flex:1;min-width:180px;padding:8px 11px;border-radius:9px;border:1px solid ${th.border};background:#fff;font:14px inherit}
.toolbar button{padding:8px 13px;border-radius:9px;border:1px solid ${th.accent};background:${th.accent};color:#fff;font:700 13px inherit;cursor:pointer}
.card{background:${th.card};border:1px solid ${th.border};border-radius:13px;padding:20px 22px;margin-bottom:18px}
h2{margin:0 0 8px;color:${th.accent};font-size:1.35rem}
h3{margin:0 0 8px;font-size:1rem;text-transform:uppercase;letter-spacing:.05em;color:${th.accent};font-family:"Segoe UI",system-ui,sans-serif}
.meta{font-family:"Segoe UI",system-ui,sans-serif;font-size:12px;color:#666}
.desc{margin:6px 0 10px;color:#444}
.nut-pill{font-family:"Segoe UI",system-ui,sans-serif;font-size:12px;padding:6px 10px;border-radius:8px;background:${th.bg};border:1px solid ${th.border};margin-bottom:12px}
.rec-head{display:flex;justify-content:space-between;align-items:flex-start;gap:10px}
.badge{font-family:"Segoe UI",system-ui,sans-serif;font-size:12px;font-weight:700;padding:3px 9px;border-radius:999px;background:${th.bg};border:1px solid ${th.border};color:${th.accent}}
.cols{display:grid;grid-template-columns:1fr 1.35fr;gap:20px;margin-top:10px}
@media(max-width:680px){.cols{grid-template-columns:1fr}}
.toc ol{columns:2;gap:24px;padding-left:20px;margin:8px 0 0}
.toc a{color:${th.ink};text-decoration:none;font-weight:600}
.toc a:hover{color:${th.accent};text-decoration:underline}
.chk-list{list-style:none;padding:0;margin:0;display:flex;flex-direction:column;gap:5px;font-family:"Segoe UI",system-ui,sans-serif;font-size:14px}
.chk-list input:checked + span{text-decoration:line-through;opacity:.55}
.steps{padding-left:20px;margin:0;display:flex;flex-direction:column;gap:8px}
footer{text-align:center;font-family:"Segoe UI",system-ui,sans-serif;font-size:12px;color:#777;margin-top:26px}
@media print{
  body{background:#fff}
  .no-print{display:none!important}
  .cover,.toc,.grocery,.recipe{break-after:page;page-break-after:always;box-shadow:none;border-color:#ccc}
  .recipe:last-of-type{break-after:auto;page-break-after:auto}
}
</style>
</head>
<body>
<main>
  <header class="cover">
    <h1>${esc(opts.title || 'Recipe Collection')}</h1>
    ${opts.recipient ? `<div class="for">Prepared for: ${esc(opts.recipient)}</div>` : ''}
    ${opts.note ? `<div class="note">${esc(opts.note)}</div>` : ''}
    <div class="from">${opts.from ? 'From ' + esc(opts.from) + ' · ' : ''}${recipes.length} recipes · Made with FoodCraft</div>
  </header>
  <div class="toolbar no-print">
    <input id="cbFilter" type="search" placeholder="Filter recipes in this cookbook...">
    <button type="button" onclick="window.print()">🖨 Print / Save PDF</button>
  </div>
  ${tocHtml}
  ${groceryHtml}
  ${recipesHtml}
  <footer>Created offline with FoodCraft — Craft Suite</footer>
</main>
<script>
(function(){
  const inp = document.getElementById('cbFilter');
  if (inp) inp.addEventListener('input', function(){
    const q = inp.value.trim().toLowerCase();
    document.querySelectorAll('.recipe').forEach(function(el){
      el.style.display = (!q || (el.getAttribute('data-title') || '').includes(q)) ? '' : 'none';
    });
  });
  const key = 'fc-cookbook-chk-' + document.title.slice(0, 40);
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(key) || '{}'); } catch(e){}
  document.querySelectorAll('input[data-gk]').forEach(function(cb){
    const k = cb.getAttribute('data-gk');
    if (saved[k]) cb.checked = true;
    cb.addEventListener('change', function(){
      saved[k] = cb.checked;
      try { localStorage.setItem(key, JSON.stringify(saved)); } catch(e){}
    });
  });
})();
<\/script>
</body>
</html>`;
  }

  function openCookbookStudio(initialList) {
    const app = A();
    const st = app ? app.state : {};
    const defaultRecipes = (Array.isArray(initialList) && initialList.length)
      ? [...initialList]
      : (selectedIds.size ? [...selectedIds.values()] : (loadPinned().length ? loadPinned() : (st.recipes || []).slice(0, 12)));

    let bookRecipes = [...defaultRecipes];
    let title = st.filters && st.filters.q ? `${st.filters.q.charAt(0).toUpperCase() + st.filters.q.slice(1)} Recipe Collection` : 'Holiday & Family Recipe Ideas';
    let recipient = '';
    let fromName = (st.user && (st.user.displayName || st.user.username)) || '';
    let note = 'Here are some recipe ideas I put together for you — open this on your phone or computer, check off ingredients, or print!';
    let theme = 'holiday';
    let includeToc = true;
    let includeGrocery = true;
    let includeNutrition = true;

    const back = mk('div', 'fccb-back');
    const win = mk('div', 'fccb-win');
    win.setAttribute('role', 'dialog');
    win.setAttribute('aria-modal', 'true');
    back.append(win);

    const close = () => {
      document.removeEventListener('keydown', onKey);
      back.remove();
    };
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);
    back.addEventListener('mousedown', (e) => { if (e.target === back) close(); });

    function drawModal() {
      win.textContent = '';

      const head = mk('div');
      head.style.cssText = 'display:flex;justify-content:space-between;align-items:center;gap:10px';
      const hTitle = mk('div');
      hTitle.append(
        mk('h2', null, '📖 Shareable Gift & Holiday Cookbook Studio'),
        mk('div', 'fcp-note', 'Package a set of recipes with a cover page, Table of Contents & combined shopping list to email, print as PDF, or share as a standalone offline HTML cookbook.'),
      );
      const xBtn = mk('button', 'fca-btn fca-btn-sm', '✕ Close');
      xBtn.type = 'button';
      xBtn.onclick = close;
      head.append(hTitle, xBtn);
      win.append(head);

      // Quick source loader pills
      const srcBar = mk('div');
      srcBar.style.cssText = 'display:flex;flex-wrap:wrap;gap:6px;align-items:center';
      srcBar.append(mk('span', 'fcp-note', 'Load set from:'));
      const addSrc = (lbl, fn) => {
        const b = mk('button', 'fcfl-pill', lbl);
        b.type = 'button';
        b.onclick = () => { fn(); drawModal(); };
        srcBar.append(b);
      };
      if (selectedIds.size) addSrc(`☑ Selected (${selectedIds.size})`, () => { bookRecipes = [...selectedIds.values()]; });
      const pins = loadPinned();
      if (pins.length) addSrc(`★ Pinned (${pins.length})`, () => { bookRecipes = [...pins]; });
      if (st.recipes && st.recipes.length) addSrc(`📄 Current Page (${Math.min(st.recipes.length, 24)})`, () => { bookRecipes = st.recipes.slice(0, 24); });
      win.append(srcBar);

      // Form fields
      const grid = mk('div', 'fccb-grid');
      const fTitle = mk('label', 'fccb-field', 'Cookbook Title');
      const iTitle = mk('input'); iTitle.value = title; iTitle.oninput = () => { title = iTitle.value; };
      fTitle.append(iTitle);

      const fRecip = mk('label', 'fccb-field', 'Prepared For (Recipient)');
      const iRecip = mk('input'); iRecip.value = recipient; iRecip.placeholder = 'e.g. Mom, Sarah, Holiday Guests'; iRecip.oninput = () => { recipient = iRecip.value; };
      fRecip.append(iRecip);

      const fFrom = mk('label', 'fccb-field', 'From');
      const iFrom = mk('input'); iFrom.value = fromName; iFrom.placeholder = 'Your name'; iFrom.oninput = () => { fromName = iFrom.value; };
      fFrom.append(iFrom);

      const fTheme = mk('label', 'fccb-field', 'Cookbook Theme');
      const sTheme = mk('select');
      Object.entries(COOKBOOK_THEMES).forEach(([k, v]) => {
        const opt = mk('option', null, v.name);
        opt.value = k;
        if (k === theme) opt.selected = true;
        sTheme.append(opt);
      });
      sTheme.onchange = () => { theme = sTheme.value; };
      fTheme.append(sTheme);

      grid.append(fTitle, fRecip, fFrom, fTheme);
      win.append(grid);

      const fNote = mk('label', 'fccb-field', 'Personal Gift Note / Intro');
      const tNote = mk('textarea'); tNote.rows = 2; tNote.value = note; tNote.oninput = () => { note = tNote.value; };
      fNote.append(tNote);
      win.append(fNote);

      // Include options
      const optRow = mk('div');
      optRow.style.cssText = 'display:flex;flex-wrap:wrap;gap:14px;font-size:12.5px;font-weight:600';
      const mkChk = (lbl, val, onChg) => {
        const l = mk('label');
        l.style.cssText = 'display:inline-flex;align-items:center;gap:5px;cursor:pointer';
        const c = mk('input'); c.type = 'checkbox'; c.checked = val; c.onchange = () => onChg(c.checked);
        l.append(c, document.createTextNode(lbl));
        return l;
      };
      optRow.append(
        mkChk('Table of Contents', includeToc, (v) => { includeToc = v; }),
        mkChk('Combined Master Shopping List', includeGrocery, (v) => { includeGrocery = v; }),
        mkChk('FDA Nutrition Summary', includeNutrition, (v) => { includeNutrition = v; }),
      );
      win.append(optRow);

      // Recipe list in this cookbook
      const listHead = mk('div');
      listHead.style.cssText = 'font-size:12.5px;font-weight:700';
      listHead.textContent = `Recipes in this Cookbook (${bookRecipes.length}) — ${buildMasterGroceryList(bookRecipes).length} combined grocery items`;
      win.append(listHead);

      const listBox = mk('div', 'fccb-list');
      if (!bookRecipes.length) {
        listBox.append(mk('div', 'fcp-note', 'No recipes selected yet. Click "Current Page" above or check ☐ recipes in the Explorer.'));
      } else {
        bookRecipes.forEach((r, idx) => {
          const row = mk('div', 'fccb-item');
          row.append(mk('span', null, `${idx + 1}. ${r.title}`));
          const up = mk('button', 'fcfl-pill', '↑'); up.type = 'button'; up.disabled = idx === 0;
          up.onclick = () => { const tmp = bookRecipes[idx - 1]; bookRecipes[idx - 1] = bookRecipes[idx]; bookRecipes[idx] = tmp; drawModal(); };
          const rm = mk('button', 'fcfl-pill', '✕'); rm.type = 'button';
          rm.onclick = () => { bookRecipes.splice(idx, 1); drawModal(); };
          row.append(up, rm);
          listBox.append(row);
        });
      }
      win.append(listBox);

      // Export / Send Actions
      const acts = mk('div', 'fccb-actions');
      const getOpts = () => ({ title, recipient, from: fromName, note, theme, includeToc, includeGrocery, includeNutrition, recipes: bookRecipes });

      const dlHtml = mk('button', 'fca-btn fca-btn-primary', '📦 Download Interactive HTML Cookbook');
      dlHtml.type = 'button';
      dlHtml.disabled = !bookRecipes.length;
      dlHtml.onclick = () => {
        const html = buildStandaloneCookbookHtml(getOpts());
        const slug = (title || 'cookbook').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'cookbook';
        const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `${slug}.html`;
        document.body.appendChild(a);
        a.click();
        setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
        if (app && app.showToast) app.showToast(`📦 Downloaded ${slug}.html (${bookRecipes.length} recipes) — ready to email or share!`);
      };

      const printPdf = mk('button', 'fca-btn', '🖨 Print / Save PDF');
      printPdf.type = 'button';
      printPdf.disabled = !bookRecipes.length;
      printPdf.onclick = () => {
        const w = window.open('', '_blank', 'width=920,height=900');
        if (!w) { if (app && app.showToast) app.showToast('Allow popups to open Print / PDF preview.', true); return; }
        w.document.open();
        w.document.write(buildStandaloneCookbookHtml(getOpts()));
        w.document.close();
        setTimeout(() => { try { w.print(); } catch {} }, 350);
      };

      const copyTxt = mk('button', 'fca-btn', '📋 Copy Email / Text Pack');
      copyTxt.type = 'button';
      copyTxt.disabled = !bookRecipes.length;
      copyTxt.onclick = () => {
        const lines = [
          `=== ${title} ===`,
          recipient ? `For: ${recipient}` : '',
          note || '',
          '',
          ...bookRecipes.flatMap((r, i) => [
            `${i + 1}. ${r.title}`,
            'Ingredients:',
            ...(r.ingredients || []).map((x) => '  - ' + ingText(x)),
            'Directions:',
            ...(r.instructions || []).map((x, j) => `  ${j + 1}. ${x}`),
            '',
          ]),
        ].filter((x) => x !== undefined);
        const text = lines.join('\n');
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).then(() => app && app.showToast(`📋 Copied ${bookRecipes.length}-recipe pack to clipboard!`));
        }
      };

      acts.append(dlHtml, printPdf, copyTxt);
      win.append(acts);
    }

    drawModal();
    document.body.appendChild(back);
  }

  function makeCtlButtons(rec, inline) {
    const ctl = mk('div', inline ? 'fcfl-card-ctl-inline' : 'fcfl-card-ctl');
    if (inline) ctl.style.cssText = 'display:inline-flex;gap:4px;margin-right:6px;vertical-align:middle';

    const pinned = isPinned(rec.id);
    const pinBtn = mk('button', 'fcfl-icon-btn' + (pinned ? ' on' : ''), pinned ? '★' : '☆');
    pinBtn.type = 'button';
    pinBtn.title = pinned ? 'Unpin favorite' : 'Pin to Favorites (0ms open)';
    pinBtn.onclick = (e) => { e.stopPropagation(); togglePin(rec); };

    const isSel = selectedIds.has(String(rec.id));
    const selBtn = mk('button', 'fcfl-icon-btn' + (isSel ? ' sel' : ''), isSel ? '☑' : '☐');
    selBtn.type = 'button';
    selBtn.title = isSel ? 'Deselect recipe' : 'Select for bulk actions / cookbook';
    selBtn.onclick = (e) => {
      e.stopPropagation();
      const k = String(rec.id);
      if (selectedIds.has(k)) selectedIds.delete(k);
      else selectedIds.set(k, rec);
      mountFastList();
    };

    ctl.append(pinBtn, selBtn);
    return ctl;
  }

  function decorateRecipeCards(mainEl, recipes) {
    if (!Array.isArray(recipes) || !recipes.length) return;
    const byTitle = new Map();
    recipes.forEach((r) => byTitle.set(String(r.title || '').trim().toLowerCase(), r));

    const cards = mainEl.querySelectorAll('.fca-card, .fci-card, .fca-cards-grid > article, .fca-cards-grid > div:not(.fci-cell)');
    cards.forEach((card, idx) => {
      if (card.querySelector('.fcfl-card-ctl')) return;
      const titleEl = card.querySelector('h3, h4, .fca-card-title, .fci-title, strong');
      const titleKey = titleEl ? titleEl.textContent.trim().toLowerCase() : '';
      const rec = byTitle.get(titleKey) || recipes[idx];
      if (!rec) return;
      const pos = getComputedStyle(card).position;
      if (pos === 'static') card.style.position = 'relative';
      card.append(makeCtlButtons(rec, false));
    });

    const rows = mainEl.querySelectorAll('.fca-table tbody tr');
    rows.forEach((tr, idx) => {
      if (tr.querySelector('.fcfl-card-ctl-inline')) return;
      const firstTd = tr.querySelector('td');
      if (!firstTd) return;
      const titleKey = firstTd.textContent.trim().toLowerCase();
      const rec = byTitle.get(titleKey) || recipes[idx];
      if (!rec) return;
      firstTd.prepend(makeCtlButtons(rec, true));
    });
  }

  function mountFastList() {
    const app = A();
    if (!app || !app.state || app.state.activeTab !== 'explorer') return;
    const main = document.querySelector('.fca-main');
    if (!main) return;

    const existing = document.getElementById('fc-fastlist-wrap');
    if (existing) existing.remove();

    const st = app.state;
    const f = st.filters;
    const wrap = mk('div', 'fcfl-wrap');
    wrap.id = 'fc-fastlist-wrap';

    // 1. Main FastList Power Bar
    const bar = mk('div', 'fcfl-bar');

    const jumpBox = mk('div', 'fcfl-jump');
    jumpBox.append(mk('span', null, '⚡'));
    const jumpInp = mk('input');
    jumpInp.id = 'fcfl-jump-input';
    jumpInp.type = 'search';
    jumpInp.placeholder = 'Instant title-starts-with jump (e.g. chili)... [ / ]';
    jumpInp.value = f.prefix || '';
    jumpInp.oninput = () => {
      if (jumpTimer) clearTimeout(jumpTimer);
      jumpTimer = setTimeout(() => triggerPrefixJump(jumpInp.value), 220);
    };
    jumpInp.onkeydown = (e) => {
      if (e.key === 'Enter') {
        if (jumpTimer) clearTimeout(jumpTimer);
        triggerPrefixJump(jumpInp.value);
      } else if (e.key === 'Escape' && jumpInp.value) {
        jumpInp.value = '';
        triggerPrefixJump('');
      }
    };
    jumpBox.append(jumpInp);
    if (f.prefix) {
      const clr = mk('button', 'fcfl-pill', '✕');
      clr.type = 'button';
      clr.title = 'Clear instant prefix jump';
      clr.onclick = () => triggerPrefixJump('');
      jumpBox.append(clr);
    }
    bar.append(jumpBox);

    // Page size pills (24 / 48 / 100)
    const szLabel = mk('span', null, 'Per page:');
    szLabel.style.cssText = 'font-size:11.5px;color:var(--fc-muted,#666);font-weight:700';
    bar.append(szLabel);
    [24, 48, 100].forEach((n) => {
      const p = mk('button', 'fcfl-pill' + (Number(st.pageSize || 24) === n ? ' active' : ''), String(n));
      p.type = 'button';
      p.title = `Show ${n} recipes per page`;
      p.onclick = () => app.setPageSize && app.setPageSize(n);
      bar.append(p);
    });

    // Jump-to-page input
    const pj = mk('div', 'fcfl-pagejump');
    pj.append(mk('span', null, 'Page'));
    const pInp = mk('input');
    pInp.type = 'number';
    pInp.min = '1';
    pInp.max = String(Math.max(1, st.totalPages || 1));
    pInp.value = String(st.page || 1);
    pInp.title = 'Type page number and press Enter';
    pInp.onchange = () => {
      const target = Math.max(1, Math.min(st.totalPages || 1, Number(pInp.value) || 1));
      st.page = target;
      app.loadRecipes(false).then(() => app.render());
    };
    pj.append(pInp, mk('span', null, `/ ${(st.totalPages || 1).toLocaleString()}`));
    bar.append(pj);

    // Select All on Page + Cookbook Studio buttons
    const selAllBtn = mk('button', 'fcfl-pill', selectedIds.size ? `☑ ${selectedIds.size} selected` : '☐ Select page');
    selAllBtn.type = 'button';
    selAllBtn.onclick = () => {
      const recs = st.recipes || [];
      const allOnPage = recs.length > 0 && recs.every((r) => selectedIds.has(String(r.id)));
      if (allOnPage) recs.forEach((r) => selectedIds.delete(String(r.id)));
      else recs.forEach((r) => selectedIds.set(String(r.id), r));
      mountFastList();
    };
    const cbBtn = mk('button', 'fcfl-pill active', '📖 Send Cookbook');
    cbBtn.type = 'button';
    cbBtn.title = 'Build & send a shareable Gift/Holiday Cookbook (Interactive HTML, PDF, or Text)';
    cbBtn.onclick = () => openCookbookStudio();

    const speedTxt = st.lastLoadCached ? `⚡ ${st.lastLoadMs || 0}ms cached` : `⚡ ${st.lastLoadMs || 0}ms`;
    const speedBadge = mk('span', 'fcfl-speed', speedTxt);
    speedBadge.title = 'Recipe page load time (LRU cache + next-page prefetch + keyset seek)';

    bar.append(selAllBtn, cbBtn, speedBadge);
    wrap.append(bar);

    // 2. Context & Holiday Presets + Crystal-Clear Active Scope / Results Summary
    const ctx = mk('div', 'fcfl-ctx');
    const startIdx = st.total ? ((st.page - 1) * (st.pageSize || 24)) + 1 : 0;
    const endIdx = st.total ? Math.min(st.total, startIdx + (st.recipes ? st.recipes.length : 0) - 1) : 0;
    const scopeText = st.total
      ? `Showing ${startIdx.toLocaleString()}–${endIdx.toLocaleString()} of ${st.total.toLocaleString()} matches`
      : '0 matches';
    ctx.append(mk('span', 'fcfl-scope', scopeText));

    // Active filter chips (so you ALWAYS see if a letter, prefix, or search is narrowing results!)
    const activeChips = [];
    if (f.startsWith) activeChips.push({ lbl: `Letter: ${f.startsWith} ✕`, warn: true, clr: () => { f.startsWith = ''; app.loadRecipes(true).then(() => app.render()); } });
    if (f.prefix) activeChips.push({ lbl: `Starts with: "${f.prefix}" ✕`, warn: true, clr: () => { f.prefix = ''; app.loadRecipes(true).then(() => app.render()); } });
    if (f.q) activeChips.push({ lbl: `Search: "${f.q}" ✕`, warn: false, clr: () => { f.q = ''; app.loadRecipes(true).then(() => app.render()); } });
    if (f.lifestyle) activeChips.push({ lbl: `Diet: ${f.lifestyle} ✕`, warn: false, clr: () => { f.lifestyle = ''; app.loadRecipes(true).then(() => app.render()); } });
    if (f.category) activeChips.push({ lbl: `Cat: ${f.category} ✕`, warn: false, clr: () => { f.category = ''; app.loadRecipes(true).then(() => app.render()); } });
    if (f.maxMinutes) activeChips.push({ lbl: `≤ ${f.maxMinutes}m ✕`, warn: false, clr: () => { f.maxMinutes = ''; app.loadRecipes(true).then(() => app.render()); } });

    activeChips.forEach((ch) => {
      const b = mk('button', 'fcfl-pill ' + (ch.warn ? 'warn' : 'active'), ch.lbl);
      b.type = 'button';
      b.title = 'Click to remove this filter';
      b.onclick = ch.clr;
      ctx.append(b);
    });
    if (activeChips.length > 0) {
      const rst = mk('button', 'fcfl-pill', '↺ Show All');
      rst.type = 'button';
      rst.onclick = resetAllFilters;
      ctx.append(rst);
    }

    // 1-click Holiday & Context Ideas chips
    CONTEXT_PRESETS.forEach((pr) => {
      const isOn = (pr.q && f.q === pr.q) || (pr.lifestyle && f.lifestyle === pr.lifestyle) || (pr.maxMinutes && f.maxMinutes === pr.maxMinutes);
      const b = mk('button', 'fcfl-pill' + (isOn ? ' active' : ''), pr.label);
      b.type = 'button';
      b.title = pr.tip;
      b.onclick = () => (isOn ? resetAllFilters() : applyContextPreset(pr));
      ctx.append(b);
    });
    wrap.append(ctx);

    // 3. Pinned Favorites Shelf (0ms instant local open)
    const pinned = loadPinned();
    if (pinned.length > 0) {
      const shelf = mk('div', 'fcfl-pins');
      const lbl = mk('strong', null, `★ Pinned (${pinned.length}):`);
      lbl.style.fontSize = '12px';
      shelf.append(lbl);
      pinned.slice(0, 12).forEach((rec) => {
        const chip = mk('button', 'fcfl-pin-chip');
        chip.type = 'button';
        chip.title = `Open "${rec.title}" instantly (0ms local)`;
        chip.append(mk('span', null, rec.title));
        chip.onclick = () => { st.selectedRecipe = rec; app.render(); };
        shelf.append(chip);
      });
      wrap.append(shelf);
    }

    // 4. Bulk Actions Bar (shown when >= 1 recipe is selected)
    if (selectedIds.size > 0) {
      const bulk = mk('div', 'fcfl-bulk');
      bulk.append(mk('strong', null, `${selectedIds.size} recipe${selectedIds.size === 1 ? '' : 's'} selected:`));
      const bShop = mk('button', null, '🛒 Add to Shopping List');
      bShop.type = 'button';
      bShop.onclick = addSelectedToShopping;
      const bMeal = mk('button', null, '📅 Add to Meal Plan');
      bMeal.type = 'button';
      bMeal.onclick = addSelectedToMealPlan;
      const bCook = mk('button', null, '📖 Create & Send Cookbook');
      bCook.type = 'button';
      bCook.onclick = () => openCookbookStudio([...selectedIds.values()]);
      const bPin = mk('button', null, '★ Pin All');
      bPin.type = 'button';
      bPin.onclick = () => { selectedIds.forEach((r) => { if (!isPinned(r.id)) togglePin(r); }); };
      const bClr = mk('button', null, '✕ Clear');
      bClr.type = 'button';
      bClr.onclick = () => { selectedIds.clear(); mountFastList(); };
      bulk.append(bShop, bMeal, bCook, bPin, bClr);
      wrap.append(bulk);
    }

    main.prepend(wrap);
    decorateRecipeCards(main, st.recipes || []);
  }

  document.addEventListener('keydown', (e) => {
    const tag = (e.target && e.target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select' || (e.target && e.target.isContentEditable)) return;
    const app = A();
    if (!app || !app.state || app.state.activeTab !== 'explorer' || app.state.selectedRecipe) return;
    if (e.key === '/') {
      const inp = document.getElementById('fcfl-jump-input');
      if (inp) { e.preventDefault(); inp.focus(); inp.select(); }
    } else if (e.key === '[' && app.state.page > 1) {
      e.preventDefault();
      app.state.page -= 1;
      app.loadRecipes(false).then(() => app.render());
    } else if (e.key === ']' && app.state.page < (app.state.totalPages || 1)) {
      e.preventDefault();
      app.state.page += 1;
      app.loadRecipes(false).then(() => app.render());
    }
  });

  window.addEventListener('foodcraft-render', mountFastList);
  window.addEventListener('foodcraft-ready', mountFastList);
  if (document.readyState === 'complete' || document.readyState === 'interactive') {
    setTimeout(mountFastList, 80);
  }

  window.FoodCraftFastList = { mount: mountFastList, loadPinned, togglePin, selectedIds, openCookbookStudio, buildStandaloneCookbookHtml };
})();
