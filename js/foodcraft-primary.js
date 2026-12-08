/* FoodCraft Primary-Ingredient 64-Bit Bitmask Filter, "Use It Up" Fridge
   Expiry Tracker, and Printable Family Cookbook Generator.
   100% browser-local, zero dependencies. */
(function () {
  'use strict';

  const FRIDGE_KEY = 'foodcraft-fridge-v1';
  const A = () => window.FoodCraftApp;
  const mk = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  };
  const btn = (text, cls, on, title) => {
    const b = mk('button', 'fca-btn' + (cls ? ' ' + cls : ''), text);
    b.type = 'button';
    if (title) b.title = title;
    b.onclick = on;
    return b;
  };

  // Top primary anchor ingredients (bit positions 0..15 mirror a 64-bit BIGINT UNSIGNED MariaDB primary_mask)
  const PRIMARIES = [
    { bit: 0, id: 'chicken', icon: '🍗', label: 'Chicken', rx: /\bchicken\b/i },
    { bit: 1, id: 'beef', icon: '🥩', label: 'Beef', rx: /\b(beef|steak|sirloin|chuck|brisket)\b/i },
    { bit: 2, id: 'turkey', icon: '🦃', label: 'Turkey', rx: /\bturkey\b/i },
    { bit: 3, id: 'pork', icon: '🥓', label: 'Pork', rx: /\b(pork|bacon|ham|sausage)\b/i },
    { bit: 4, id: 'salmon', icon: '🐟', label: 'Salmon / Fish', rx: /\b(salmon|tuna|cod|tilapia|halibut|fish|shrimp)\b/i },
    { bit: 5, id: 'eggs', icon: '🥚', label: 'Eggs', rx: /\beggs?\b/i },
    { bit: 6, id: 'beans', icon: '🫘', label: 'Lentils / Beans', rx: /\b(lentils?|beans?|chickpeas?|garbanzo|tofu|tempeh|edamame)\b/i },
    { bit: 7, id: 'pasta', icon: '🍝', label: 'Pasta / Ramen', rx: /\b(pasta|spaghetti|ramen|noodles|macaroni|penne)\b/i },
    { bit: 8, id: 'rice', icon: '🍚', label: 'Rice / Grains', rx: /\b(rice|quinoa|oats|couscous|barley)\b/i },
    { bit: 9, id: 'greens', icon: '🥬', label: 'Greens / Cabbage', rx: /\b(spinach|lettuce|cabbage|kale|broccoli|asparagus|zucchini)\b/i },
    { bit: 10, id: 'cheese', icon: '🧀', label: 'Cheese / Dairy', rx: /\b(cheese|parmesan|cheddar|mozzarella|feta|cream|butter|yogurt)\b/i },
    { bit: 11, id: 'chocolate', icon: '🍫', label: 'Baking / Sweets', rx: /\b(chocolate|cocoa|sugar|cookie|cake|vanilla|flour)\b/i },
  ];

  const selectedBits = new Set();

  if (document.head && !document.getElementById('fcpri-css')) {
    const st = mk('style');
    st.id = 'fcpri-css';
    st.textContent = `
      .fcpri-bar{display:flex;align-items:center;gap:6px;flex-wrap:wrap;padding:7px 10px;margin:0 0 10px;border:1px solid var(--fc-edge,#ddd);border-radius:10px;background:var(--fc-surface,#fff)}
      .fcpri-lbl{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:var(--fc-muted,#666);margin-right:2px}
      .fcpri-pill{display:inline-flex;align-items:center;gap:4px;padding:4px 9px;border-radius:999px;border:1px solid var(--fc-edge,#ccc);background:var(--fc-subtle,#f3f0e8);color:var(--fc-ink,#1c1917);font:600 12px/1.2 inherit;cursor:pointer;transition:all .1s ease}
      .fcpri-pill:hover{border-color:var(--fc-accent,#1f6f54)}
      .fcpri-pill.active{background:var(--fc-accent,#1f6f54);border-color:var(--fc-accent,#1f6f54);color:#fff}
      .fcpri-count{font-size:11.5px;color:var(--fc-muted,#666);margin-left:auto}
      .fcfr-row{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:8px 10px;border-radius:8px;border:1px solid var(--fc-edge,#ddd);background:var(--fc-subtle,#f3f0e8);margin-bottom:6px;font-size:13px}
      .fcfr-row.urgent{border-left:4px solid #dc2626;background:rgba(220,38,38,.08)}
      .fcfr-row.soon{border-left:4px solid #d97706;background:rgba(217,119,6,.08)}
    `;
    document.head.append(st);
  }

  function ingText(raw) {
    if (raw == null) return '';
    if (typeof raw === 'string') return raw;
    if (typeof raw === 'object') return [raw.amount, raw.unit, raw.item || raw.name || raw.raw].filter(Boolean).join(' ');
    return String(raw);
  }

  function computePrimaryMask(recipe) {
    const hay = `${recipe.title || ''} ${(Array.isArray(recipe.ingredients) ? recipe.ingredients.map(ingText).join(' ') : '')}`;
    let mask = 0;
    for (const p of PRIMARIES) {
      if (p.rx.test(hay)) mask |= (1 << p.bit);
    }
    return mask;
  }

  function applyPrimaryFilter() {
    const grid = document.querySelector('.fci-grid, .fca-grid');
    if (!grid) return;
    let wantMask = 0;
    selectedBits.forEach((b) => { wantMask |= (1 << b); });

    const recipes = (A() && A().state && A().state.recipes) || [];
    const byTitle = new Map();
    recipes.forEach((r) => byTitle.set(String(r.title || '').trim().toLowerCase(), r));

    let shown = 0;
    let totalUnique = 0;
    [...grid.children].forEach((child) => {
      if (child.dataset.fcDeduped === '1') return;
      totalUnique += 1;
      if (!wantMask) {
        child.style.display = '';
        shown += 1;
        return;
      }
      const titleEl = child.querySelector('h3, .fci-title, .fca-card-title');
      const key = titleEl ? titleEl.textContent.trim().toLowerCase() : '';
      const rec = byTitle.get(key);
      const mask = rec ? computePrimaryMask(rec) : 0;
      const hit = (mask & wantMask) === wantMask;
      child.style.display = hit ? '' : 'none';
      if (hit) shown += 1;
    });

    const cnt = document.getElementById('fcpri-count');
    if (cnt) {
      cnt.textContent = wantMask ? `${shown} of ${totalUnique} on page` : '';
    }
  }

  function injectPrimaryBar() {
    const grid = document.querySelector('.fci-grid, .fca-grid');
    if (!grid || !grid.parentElement) return;
    if (A() && A().state && A().state.activeTab !== 'explorer') return;

    let bar = document.getElementById('fcpri-bar');
    if (!bar) {
      bar = mk('div', 'fcpri-bar');
      bar.id = 'fcpri-bar';
      grid.parentElement.insertBefore(bar, grid);
    }
    bar.textContent = '';
    bar.append(mk('span', 'fcpri-lbl', 'Primary:'));

    PRIMARIES.forEach((p) => {
      const on = selectedBits.has(p.bit);
      const pill = mk('button', 'fcpri-pill' + (on ? ' active' : ''), `${p.icon} ${p.label}`);
      pill.type = 'button';
      pill.onclick = () => {
        if (selectedBits.has(p.bit)) selectedBits.delete(p.bit);
        else selectedBits.add(p.bit);
        injectPrimaryBar();
        applyPrimaryFilter();
      };
      bar.append(pill);
    });

    if (selectedBits.size) {
      const terms = PRIMARIES.filter((p) => selectedBits.has(p.bit)).map((p) => p.id).join(' ');
      bar.append(
        btn('🔍 Search all 2.2M', 'fca-btn-primary fca-btn-sm', () => {
          const inp = document.getElementById('fca-search-input');
          if (inp) {
            inp.value = terms;
            inp.dispatchEvent(new Event('input', { bubbles: true }));
            inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
          }
          if (A() && A().state) {
            A().state.search = terms;
            A().state.page = 1;
            if (A().loadRecipes) A().loadRecipes(true).then(() => A().render());
          }
        }, 'Search the full MariaDB archive for these primary ingredients'),
        btn('Clear', 'fca-btn-sm', () => {
          selectedBits.clear();
          injectPrimaryBar();
          applyPrimaryFilter();
        }),
      );
    }

    const cnt = mk('span', 'fcpri-count');
    cnt.id = 'fcpri-count';
    bar.append(cnt);
    applyPrimaryFilter();
  }

  /* ======================================================== "USE IT UP" FRIDGE TRACKER */
  function loadFridge() {
    try { return JSON.parse(localStorage.getItem(FRIDGE_KEY) || '[]') || []; } catch { return []; }
  }
  function saveFridge(list) {
    try { localStorage.setItem(FRIDGE_KEY, JSON.stringify(list)); } catch {}
  }

  function daysUntil(isoDate) {
    const today = new Date();
    today.setHours(12, 0, 0, 0);
    const target = new Date(`${isoDate}T12:00:00`);
    if (Number.isNaN(target.getTime())) return 99;
    return Math.round((target - today) / 86400000);
  }

  function openFridgeTracker() {
    const back = mk('div', 'fcc-backdrop');
    const win = mk('div', 'fcc-win');
    win.style.width = 'min(620px, 95vw)';
    back.append(win);
    const close = () => back.remove();
    back.addEventListener('mousedown', (e) => { if (e.target === back) close(); });

    function draw() {
      const items = loadFridge().sort((a, b) => String(a.expires).localeCompare(String(b.expires)));
      win.textContent = '';

      const head = mk('div', 'fcc-head');
      head.append(mk('h2', null, '🧊 "Use It Up" Fridge Expiry Tracker'), btn('✕ Close', '', close));

      const addRow = mk('div', 'fcp-row');
      const nameIn = mk('input', 'fca-input grow');
      nameIn.placeholder = 'Perishable item (e.g. ground turkey, spinach, salmon…)';
      const expIn = mk('input', 'fca-input');
      expIn.type = 'date';
      const defDate = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
      expIn.value = defDate;
      const addItem = () => {
        if (!nameIn.value.trim()) return;
        const next = [...loadFridge(), { id: Date.now().toString(36), name: nameIn.value.trim(), expires: expIn.value || defDate }];
        saveFridge(next);
        draw();
      };
      nameIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') addItem(); });
      addRow.append(nameIn, expIn, btn('+ Add', 'fca-btn-primary', addItem));

      const listEl = mk('div');
      listEl.style.marginTop = '10px';
      if (!items.length) {
        listEl.append(mk('p', 'fcp-note', 'Nothing tracked yet. Add items in your fridge that expire soon, then click "Find Recipes" to use them up before they spoil.'));
      } else {
        items.forEach((it) => {
          const d = daysUntil(it.expires);
          const cls = d <= 1 ? 'fcfr-row urgent' : d <= 3 ? 'fcfr-row soon' : 'fcfr-row';
          const row = mk('div', cls);
          const lbl = d < 0 ? `Expired ${Math.abs(d)}d ago` : d === 0 ? 'Expires TODAY' : d === 1 ? 'Expires tomorrow' : `Expires in ${d} days`;
          row.append(
            mk('strong', null, it.name),
            mk('span', 'fcp-note', `${lbl} (${it.expires})`),
            btn('✕', 'fca-btn-sm', () => { saveFridge(loadFridge().filter((x) => x.id !== it.id)); draw(); }),
          );
          listEl.append(row);
        });
      }

      const foot = mk('div', 'fcp-row');
      foot.style.marginTop = '10px';
      if (items.length && window.FoodCraftPantry) {
        foot.append(
          btn('🍳 Find Recipes Using Expiring Items', 'fca-btn-primary', () => {
            const urgent = items.slice(0, 5).map((x) => x.name).join(', ');
            window.FoodCraftPantry.addItems(urgent);
            close();
            if (A()) { A().state.ideasClassic = false; A().goTab('ideas'); }
            setTimeout(() => window.FoodCraftPantry.find(), 120);
          }),
        );
      }
      foot.append(mk('span', 'grow'), btn('Close', '', close));
      win.append(head, mk('div', 'fcp-note', 'Track perishables so you cook them first and cut food waste.'), addRow, listEl, foot);
    }
    draw();
    document.body.append(back);
  }

  /* ======================================================== FAMILY COOKBOOK GENERATOR */
  function openCookbookMaker() {
    const pool = [];
    const seen = new Set();
    for (const r of (A() && A().state && A().state.recipes) || []) {
      const k = r.checksum || String(r.title || '').toLowerCase().trim();
      if (k && seen.has(k)) continue;
      if (k) seen.add(k);
      pool.push(r);
    }

    const back = mk('div', 'fcc-backdrop');
    const win = mk('div', 'fcc-win');
    win.style.width = 'min(620px, 95vw)';
    back.append(win);
    const close = () => back.remove();
    back.addEventListener('mousedown', (e) => { if (e.target === back) close(); });

    const head = mk('div', 'fcc-head');
    head.append(mk('h2', null, '📖 Printable Family Cookbook Maker'), btn('✕ Close', '', close));

    const titleIn = mk('input', 'fca-input');
    titleIn.value = 'Family Kitchen Favorites';
    const subIn = mk('input', 'fca-input');
    subIn.value = 'Curated from FoodCraft · Includes USDA/FDA Nutrition Facts';

    const printCookbook = () => {
      const esc = (s) => String(s || '').replace(/[<&>]/g, (c) => ({ '<': '&lt;', '&': '&amp;', '>': '&gt;' }[c]));
      const chapters = pool.slice(0, 20).map((r, i) => {
        const N = window.FoodCraftNutrition ? window.FoodCraftNutrition.cardSummary(r) : null;
        const ings = (Array.isArray(r.ingredients) ? r.ingredients : []).map(ingText).filter(Boolean);
        const steps = Array.isArray(r.instructions) ? r.instructions : [];
        return `
          <section class="cb-rec">
            <div class="cb-head"><h2>${i + 1}. ${esc(r.title)}</h2><span>${(r.prepMinutes || 0) + (r.cookMinutes || 0)}m · ${r.servings || 4} srv${N ? ' · ' + esc(N.topTag) : ''}</span></div>
            ${N ? `<div class="cb-nut">${esc(N.mealHint ? N.mealHint + ' — ' : '')}${esc(N.factsLine)}</div>` : ''}
            <div class="cb-cols">
              <div><h4>Ingredients</h4><ul>${ings.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>
              <div><h4>Directions</h4><ol>${steps.map((x) => `<li>${esc(x)}</li>`).join('')}</ol></div>
            </div>
          </section>`;
      }).join('');

      const w = window.open('', '_blank');
      if (!w) return;
      w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(titleIn.value)}</title><style>
        body{font-family:Georgia,serif;color:#1c1917;margin:0;padding:24px;line-height:1.45}
        .cover{page-break-after:always;text-align:center;padding:140px 24px;border:3px double #1f6f54;border-radius:12px}
        .cover h1{font-size:40px;margin:0 0 12px;color:#1f6f54}.cover p{font-size:16px;color:#57534e}
        .toc{page-break-after:always}.toc h2{border-bottom:2px solid #1f6f54;padding-bottom:6px}
        .cb-rec{break-inside:avoid;margin-bottom:26px;padding-bottom:16px;border-bottom:1px solid #d6d3d1}
        .cb-head{display:flex;justify-content:space-between;align-items:baseline;gap:12px}.cb-head h2{margin:0;font-size:19px;color:#1f6f54}
        .cb-head span{font-family:monospace;font-size:12px;color:#57534e}
        .cb-nut{font-family:monospace;font-size:11px;background:#f5f5f4;padding:4px 8px;border-radius:4px;margin:6px 0 10px}
        .cb-cols{display:grid;grid-template-columns:1fr 1.4fr;gap:18px;font-size:13px}
        .cb-cols h4{margin:0 0 5px;font-family:sans-serif;text-transform:uppercase;font-size:11px;letter-spacing:.06em;color:#57534e}
        ul,ol{margin:0;padding-left:18px}li{margin-bottom:4px}
      </style></head><body>
        <div class="cover"><h1>${esc(titleIn.value)}</h1><p>${esc(subIn.value)}</p><p style="margin-top:40px;font-size:13px">${pool.slice(0, 20).length} Recipes · Generated ${new Date().toLocaleDateString()}</p></div>
        <div class="toc"><h2>Table of Contents</h2><ol>${pool.slice(0, 20).map((r) => `<li>${esc(r.title)} (${r.servings || 4} srv)</li>`).join('')}</ol></div>
        ${chapters}
      </body></html>`);
      w.document.close();
      w.print();
    };

    const foot = mk('div', 'fcp-row');
    foot.append(btn(`🖨 Print / Save PDF (${Math.min(20, pool.length)} recipes)`, 'fca-btn-primary', printCookbook), mk('span', 'grow'), btn('Close', '', close));
    win.append(
      head,
      mk('div', 'fcp-note', 'Generates a formatted printable Cookbook with Cover Page, Table of Contents, 2-column ingredients & directions, and per-serving FDA Nutrition Facts.'),
      mk('strong', null, 'Cookbook Title'),
      titleIn,
      mk('strong', null, 'Subtitle'),
      subIn,
      foot,
    );
    document.body.append(back);
  }

  window.addEventListener('foodcraft-render', () => requestAnimationFrame(injectPrimaryBar));
  window.addEventListener('foodcraft-ready', () => requestAnimationFrame(injectPrimaryBar));
  setTimeout(injectPrimaryBar, 1000);

  window.FoodCraftPrimary = { PRIMARIES, computePrimaryMask, openFridgeTracker, openCookbookMaker, version: 1 };
})();
