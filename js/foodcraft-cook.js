/* FoodCraft Cook Mode, Live Servings Scaler, Auto-Detected Step Timers,
   Weekly Meal Planner, and Duplicate Recipe Card Cleaner.
   100% browser-local, zero dependencies. */
(function () {
  'use strict';

  const PLAN_KEY = 'foodcraft-mealplan-v1';
  const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const SLOTS = ['Breakfast', 'Lunch', 'Dinner'];
  const SCALES = [0.5, 1, 2, 3, 4];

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

  if (document.head && !document.getElementById('fcc-css')) {
    const st = mk('style');
    st.id = 'fcc-css';
    st.textContent = `
      /* Polish existing ribbon & toolbar rough edges */
      .fca-toolbar .fca-btn, .fca-btn[href] { text-decoration: none !important; }
      .fca-toolbar { row-gap: 6px; }
      /* Cook Mode overlay */
      .fcc-backdrop{position:fixed;inset:0;z-index:4200;background:rgba(12,14,18,.78);display:grid;place-items:center;padding:16px}
      .fcc-win{width:min(960px,96vw);max-height:92vh;overflow:auto;background:var(--fc-surface,#fff);color:var(--fc-ink,#1c1917);border:1px solid var(--fc-edge,#ddd);border-radius:16px;padding:20px 24px;display:flex;flex-direction:column;gap:14px;box-shadow:0 24px 60px rgba(0,0,0,.45)}
      .fcc-head{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;border-bottom:1px solid var(--fc-edge,#ddd);padding-bottom:12px}
      .fcc-head h2{margin:0;font-size:20px}
      .fcc-scale-bar{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
      .fcc-scale-btn{padding:4px 10px;border-radius:999px;border:1px solid var(--fc-edge,#ccc);background:var(--fc-subtle,#f3f0e8);color:var(--fc-ink,#1c1917);font:600 12.5px/1.2 inherit;cursor:pointer}
      .fcc-scale-btn.active{background:var(--fc-accent,#1f6f54);border-color:var(--fc-accent,#1f6f54);color:#fff}
      .fcc-body{display:grid;grid-template-columns:minmax(240px,310px) minmax(0,1fr);gap:18px;align-items:start}
      @media(max-width:780px){.fcc-body{grid-template-columns:1fr}}
      .fcc-ing-box{background:var(--fc-subtle,#f3f0e8);border:1px solid var(--fc-edge,#ddd);border-radius:12px;padding:12px 14px}
      .fcc-ing-list{list-style:none;margin:8px 0 0;padding:0;display:flex;flex-direction:column;gap:6px;font-size:13.5px}
      .fcc-ing-list li{display:flex;align-items:flex-start;gap:8px}
      .fcc-ing-list li.done span{text-decoration:line-through;opacity:.55}
      .fcc-step-card{background:var(--fc-subtle,#f3f0e8);border:1px solid var(--fc-edge,#ddd);border-left:4px solid var(--fc-accent,#1f6f54);border-radius:12px;padding:18px 20px;display:flex;flex-direction:column;gap:14px}
      .fcc-step-num{font-size:12px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:var(--fc-accent,#1f6f54)}
      .fcc-step-text{font-size:19px;line-height:1.55;margin:0}
      .fcc-timers{display:flex;flex-wrap:wrap;gap:8px}
      .fcc-timer-pill{display:inline-flex;align-items:center;gap:8px;padding:7px 12px;border-radius:999px;border:1px solid var(--fc-accent,#1f6f54);background:var(--fc-surface,#fff);color:var(--fc-ink,#1c1917);font:600 13px/1 inherit;cursor:pointer}
      .fcc-timer-pill.running{background:var(--fc-accent,#1f6f54);color:#fff}
      .fcc-timer-pill.done{background:#dc2626;border-color:#dc2626;color:#fff}
      .fcc-step-nav{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-top:4px}
      .fcc-modal-bar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;padding:8px 0;margin:6px 0;border-top:1px solid var(--fc-edge,#ddd);border-bottom:1px solid var(--fc-edge,#ddd)}
      /* Meal Plan Grid */
      .fcmp-grid{display:grid;grid-template-columns:88px repeat(7,minmax(108px,1fr));gap:6px;overflow-x:auto;padding-bottom:6px}
      .fcmp-head{font-size:12px;font-weight:700;text-align:center;padding:6px;border-radius:7px;background:var(--fc-subtle,#f3f0e8);border:1px solid var(--fc-edge,#ddd)}
      .fcmp-slot-lbl{font-size:11.5px;font-weight:700;color:var(--fc-muted,#666);display:flex;align-items:center;padding:4px}
      .fcmp-cell{min-height:68px;padding:6px;border:1px solid var(--fc-edge,#ddd);border-radius:8px;background:var(--fc-subtle,#f3f0e8);display:flex;flex-direction:column;justify-content:space-between;gap:4px;font-size:11.5px;cursor:pointer}
      .fcmp-cell:hover{border-color:var(--fc-accent,#1f6f54)}
      .fcmp-cell strong{font-size:12px;line-height:1.25;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
      .fcmp-cell-clear{align-self:flex-end;border:0;background:none;color:var(--fc-muted,#666);cursor:pointer;font-size:11px;padding:0 2px}
      /* Direct Recipe Editor */
      .fce-row{display:grid;grid-template-columns:110px 1fr auto;gap:6px;align-items:center;margin-bottom:6px}
      .fce-step-row{display:grid;grid-template-columns:24px 1fr auto;gap:6px;align-items:start;margin-bottom:6px}
      .fce-meta-grid{display:grid;grid-template-columns:2fr repeat(3,90px);gap:8px;align-items:end}
      @media(max-width:700px){.fce-meta-grid{grid-template-columns:1fr 1fr}}
    `;
    document.head.append(st);
  }

  /* ------------------------------------------------ Servings Scaler */
  function parseFraction(str) {
    const s = str.trim();
    if (/^\d+\s+\d+\/\d+$/.test(s)) {
      const [w, f] = s.split(/\s+/);
      const [n, d] = f.split('/');
      return Number(w) + Number(n) / Number(d);
    }
    if (/^\d+\/\d+$/.test(s)) {
      const [n, d] = s.split('/');
      return Number(n) / Number(d);
    }
    return Number(s);
  }

  function formatQty(val) {
    if (!Number.isFinite(val)) return '';
    const rounded = Math.round(val * 100) / 100;
    const whole = Math.floor(rounded);
    const frac = rounded - whole;
    const map = [[0.25, '¼'], [0.33, '⅓'], [0.5, '½'], [0.67, '⅔'], [0.75, '¾']];
    for (const [f, sym] of map) {
      if (Math.abs(frac - f) < 0.04) return whole > 0 ? `${whole} ${sym}` : sym;
    }
    return String(Number(rounded.toFixed(2)));
  }

  function ingToText(raw) {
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

  function scaleIngredient(raw, factor) {
    const line = ingToText(raw);
    if (!line || factor === 1) return line;
    return line.replace(/^(\d+\s+\d+\/\d+|\d+\/\d+|\d+(?:\.\d+)?)/, (m) => {
      const num = parseFraction(m);
      return Number.isFinite(num) && num > 0 ? formatQty(num * factor) : m;
    });
  }

  /* ------------------------------------------------ Auto-Timer Parser */
  function extractTimers(stepText) {
    const timers = [];
    const rx = /(\d+(?:\.\d+)?)\s*(?:-\s*(\d+(?:\.\d+)?)\s*)?(hours?|hrs?|hr|minutes?|mins?|min|seconds?|secs?|sec)\b/gi;
    let m;
    while ((m = rx.exec(String(stepText || ''))) !== null) {
      const val = Number(m[2] || m[1]);
      const unit = m[3].toLowerCase();
      const seconds = unit.startsWith('h') ? Math.round(val * 3600) : unit.startsWith('m') ? Math.round(val * 60) : Math.round(val);
      if (seconds >= 5 && seconds <= 14400) {
        timers.push({ label: m[0], seconds });
      }
    }
    return timers;
  }

  function formatCountdown(sec) {
    const s = Math.max(0, Math.floor(sec));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const r = s % 60;
    return h > 0
      ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`
      : `${m}:${String(r).padStart(2, '0')}`;
  }

  function beepDone() {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = 880;
      gain.gain.value = 0.12;
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      setTimeout(() => { osc.stop(); ctx.close(); }, 350);
    } catch {}
  }

  /* ------------------------------------------------ Hands-Free Cook Mode */
  function openCookMode(recipe) {
    const rec = recipe || (A() && A().state && (A().state.selectedRecipe || (A().state.recipes || [])[0]));
    if (!rec) {
      if (A() && A().showToast) A().showToast('Open or select a recipe first to start Cook Mode.');
      return;
    }

    const steps = Array.isArray(rec.instructions) && rec.instructions.length
      ? rec.instructions
      : ['Follow the recipe ingredients and prepare to taste.'];
    const ings = Array.isArray(rec.ingredients) ? rec.ingredients : [];

    let stepIdx = 0;
    let scale = 1;
    let unitSystem = (function () { try { return localStorage.getItem('foodcraft-units') || 'us'; } catch { return 'us'; } })();
    const checkedIngs = new Set();
    const activeIntervals = [];

    const back = mk('div', 'fcc-backdrop');
    const win = mk('div', 'fcc-win');
    win.setAttribute('role', 'dialog');
    win.setAttribute('aria-modal', 'true');
    win.setAttribute('aria-label', 'Cook Mode');
    back.append(win);

    const cleanup = () => {
      activeIntervals.forEach((id) => clearInterval(id));
      document.removeEventListener('keydown', onKey);
      back.remove();
    };
    const onKey = (e) => {
      if (e.key === 'Escape') cleanup();
      else if (e.key === 'ArrowRight' && stepIdx < steps.length - 1) { stepIdx += 1; draw(); }
      else if (e.key === 'ArrowLeft' && stepIdx > 0) { stepIdx -= 1; draw(); }
    };
    document.addEventListener('keydown', onKey);
    back.addEventListener('mousedown', (e) => { if (e.target === back) cleanup(); });

    function draw() {
      activeIntervals.forEach((id) => clearInterval(id));
      activeIntervals.length = 0;
      win.textContent = '';

      const head = mk('div', 'fcc-head');
      const titleWrap = mk('div');
      titleWrap.append(
        mk('h2', null, `🍳 ${rec.title}`),
        mk('div', 'fcp-note', `${(rec.prepMinutes || 0) + (rec.cookMinutes || 0)} min total · ${Math.round((Number(rec.servings) || 2) * scale)} servings`),
      );
      const scaleBar = mk('div', 'fcc-scale-bar');
      scaleBar.append(mk('span', 'fcp-note', 'Scale:'));
      SCALES.forEach((s) => {
        const sb = mk('button', 'fcc-scale-btn' + (scale === s ? ' active' : ''), s === 0.5 ? '½×' : `${s}×`);
        sb.type = 'button';
        sb.onclick = () => { scale = s; draw(); };
        scaleBar.append(sb);
      });
      if (window.FoodCraftPro) {
        const uBtn = mk('button', 'fcc-scale-btn' + (unitSystem === 'metric' ? ' active' : ''), unitSystem === 'metric' ? 'Metric (g/°C)' : 'US (cup/°F)');
        uBtn.type = 'button';
        uBtn.title = 'Switch between US and Metric units';
        uBtn.onclick = () => {
          unitSystem = unitSystem === 'metric' ? 'us' : 'metric';
          try { localStorage.setItem('foodcraft-units', unitSystem); } catch {}
          draw();
        };
        scaleBar.append(uBtn);
        const pBtn = mk('button', 'fcc-scale-btn', '🖨 Export');
        pBtn.type = 'button';
        pBtn.title = 'Print, Share & Export as Image or PDF (150–2400 DPI)';
        pBtn.onclick = () => window.FoodCraftPro.openShareCard(rec);
        scaleBar.append(pBtn);
      }
      scaleBar.append(btn('✕ Exit', '', cleanup));
      head.append(titleWrap, scaleBar);

      const body = mk('div', 'fcc-body');

      // Left: Scaled Ingredient Checklist
      const ingBox = mk('div', 'fcc-ing-box');
      ingBox.append(mk('strong', null, `Ingredients (${ings.length})`));
      const ul = mk('ul', 'fcc-ing-list');
      ings.forEach((raw, idx) => {
        let scaled = scaleIngredient(raw, scale);
        if (window.FoodCraftPro && unitSystem === 'metric') scaled = window.FoodCraftPro.convertUnits(scaled, 'metric');
        const li = mk('li', checkedIngs.has(idx) ? 'done' : '');
        const cb = mk('input');
        cb.type = 'checkbox';
        cb.checked = checkedIngs.has(idx);
        cb.onchange = () => {
          if (cb.checked) checkedIngs.add(idx);
          else checkedIngs.delete(idx);
          li.classList.toggle('done', cb.checked);
        };
        li.append(cb, mk('span', null, scaled));
        ul.append(li);
      });
      ingBox.append(ul);
      if (window.FoodCraftPantry) {
        const addBtn = btn('+ Add unchecked to Shopping List', 'fca-btn-sm', () => {
          const toAdd = ings.filter((_, i) => !checkedIngs.has(i)).map((l) => scaleIngredient(l, scale));
          if (!toAdd.length) return;
          const cur = window.FoodCraftPantry.shopping();
          try {
            localStorage.setItem('foodcraft-shopping', JSON.stringify([...new Set([...cur, ...toAdd])]));
          } catch {}
          if (A() && A().showToast) A().showToast(`Added ${toAdd.length} ingredient(s) to shopping list.`);
        });
        addBtn.style.marginTop = '10px';
        ingBox.append(addBtn);
      }

      // Right: Step-by-Step + Auto-Detected Timers
      const stepCard = mk('div', 'fcc-step-card');
      const stepText = window.FoodCraftPro && unitSystem === 'metric'
        ? window.FoodCraftPro.convertUnits(steps[stepIdx], 'metric')
        : steps[stepIdx];
      stepCard.append(
        mk('div', 'fcc-step-num', `Step ${stepIdx + 1} of ${steps.length}`),
        mk('p', 'fcc-step-text', stepText),
      );

      const timers = extractTimers(steps[stepIdx]);
      if (timers.length) {
        const tRow = mk('div', 'fcc-timers');
        timers.forEach((t) => {
          let rem = t.seconds;
          let iv = null;
          const pill = mk('button', 'fcc-timer-pill', `⏱ ${t.label} (${formatCountdown(rem)})`);
          pill.type = 'button';
          pill.title = 'Click to Start / Pause timer';
          pill.onclick = () => {
            if (iv) {
              clearInterval(iv);
              iv = null;
              pill.classList.remove('running');
              pill.textContent = `⏱ Paused ${formatCountdown(rem)}`;
              return;
            }
            if (rem <= 0) rem = t.seconds;
            pill.classList.remove('done');
            pill.classList.add('running');
            pill.textContent = `⏱ ${formatCountdown(rem)} (Pause)`;
            iv = setInterval(() => {
              rem -= 1;
              if (rem <= 0) {
                clearInterval(iv);
                iv = null;
                pill.classList.remove('running');
                pill.classList.add('done');
                pill.textContent = `🔔 ${t.label} DONE!`;
                beepDone();
              } else {
                pill.textContent = `⏱ ${formatCountdown(rem)} (Pause)`;
              }
            }, 1000);
            activeIntervals.push(iv);
          };
          tRow.append(pill);
        });
        stepCard.append(tRow);
      }

      const nav = mk('div', 'fcc-step-nav');
      const prevBtn = btn('‹ Previous Step', '', () => { if (stepIdx > 0) { stepIdx -= 1; draw(); } });
      prevBtn.disabled = stepIdx === 0;
      const nextBtn = btn(stepIdx === steps.length - 1 ? '✓ Done Cooking!' : 'Next Step ›', 'fca-btn-primary', () => {
        if (stepIdx < steps.length - 1) { stepIdx += 1; draw(); }
        else cleanup();
      });
      nav.append(prevBtn, mk('span', 'fcp-note', 'Use ← / → arrow keys'), nextBtn);
      stepCard.append(nav);

      body.append(ingBox, stepCard);
      const nutNode = window.FoodCraftNutrition ? window.FoodCraftNutrition.renderNutritionWidget(rec, scale) : null;
      win.append(head, ...(nutNode ? [nutNode] : []), body);
    }

    draw();
    document.body.append(back);
  }

  /* ------------------------------------------------ Weekly Meal Planner */
  function loadPlan() {
    try { return JSON.parse(localStorage.getItem(PLAN_KEY) || '{}') || {}; } catch { return {}; }
  }
  function savePlan(p) {
    try { localStorage.setItem(PLAN_KEY, JSON.stringify(p)); } catch {}
  }

  function openMealPlan() {
    const plan = loadPlan();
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
    win.setAttribute('role', 'dialog');
    win.setAttribute('aria-modal', 'true');
    win.setAttribute('aria-label', 'Weekly Meal Planner');
    back.append(win);

    const close = () => back.remove();
    back.addEventListener('mousedown', (e) => { if (e.target === back) close(); });

    function draw() {
      win.textContent = '';
      const head = mk('div', 'fcc-head');
      head.append(
        mk('h2', null, '📅 Weekly Meal Planner'),
        (() => {
          const acts = mk('div', 'fcc-scale-bar');
          acts.append(
            btn('✨ Auto-Fill Dinners', 'fca-btn-sm', () => {
              if (!pool.length) return;
              DAYS.forEach((d, i) => {
                const r = pool[i % pool.length];
                plan[`${d}:Dinner`] = { id: r.id, title: r.title, ingredients: r.ingredients || [] };
              });
              savePlan(plan);
              draw();
            }),
            btn('🛒 Build Shopping List', 'fca-btn-primary fca-btn-sm', () => {
              const pantrySet = new Set(((window.FoodCraftPantry && window.FoodCraftPantry.pantry()) || []).map((x) => x.toLowerCase()));
              const needed = [];
              Object.values(plan).forEach((entry) => {
                (entry.ingredients || []).forEach((ing) => {
                  const text = ingToText(ing);
                  if (!text) return;
                  const low = text.toLowerCase();
                  if (![...pantrySet].some((p) => low.includes(p))) needed.push(text);
                });
              });
              if (!needed.length) {
                if (A() && A().showToast) A().showToast('Add meals to the week first.');
                return;
              }
              try {
                const cur = JSON.parse(localStorage.getItem('foodcraft-shopping') || '[]');
                localStorage.setItem('foodcraft-shopping', JSON.stringify([...new Set([...cur, ...needed])]));
              } catch {}
              if (A() && A().showToast) A().showToast(`Added ${needed.length} weekly meal ingredient(s) to Shopping List.`);
              if (window.FoodCraftPantry) window.FoodCraftPantry.showShopping();
            }),
            btn('Clear Week', 'fca-btn-sm', () => {
              Object.keys(plan).forEach((k) => delete plan[k]);
              savePlan(plan);
              draw();
            }),
            btn('✕', '', close),
          );
          return acts;
        })(),
      );

      const grid = mk('div', 'fcmp-grid');
      grid.append(mk('div', 'fcmp-slot-lbl', 'Meal'));
      DAYS.forEach((d) => grid.append(mk('div', 'fcmp-head', d)));

      SLOTS.forEach((slot) => {
        grid.append(mk('div', 'fcmp-slot-lbl', slot));
        DAYS.forEach((day) => {
          const key = `${day}:${slot}`;
          const entry = plan[key];
          const cell = mk('div', 'fcmp-cell');
          if (entry) {
            cell.append(mk('strong', null, entry.title));
            const clr = mk('button', 'fcmp-cell-clear', '✕');
            clr.type = 'button';
            clr.onclick = (e) => {
              e.stopPropagation();
              delete plan[key];
              savePlan(plan);
              draw();
            };
            cell.append(clr);
          } else {
            cell.append(mk('span', 'fcp-note', '+ Assign'));
          }
          cell.onclick = () => {
            const pick = pool.length ? pool[Math.floor(Math.random() * pool.length)] : null;
            const custom = prompt(
              `Assign ${day} ${slot} (leave as suggested or type a meal name):`,
              entry ? entry.title : pick ? pick.title : '',
            );
            if (custom === null) return;
            const trimmed = custom.trim();
            if (!trimmed) delete plan[key];
            else {
              const matched = pool.find((r) => r.title.toLowerCase() === trimmed.toLowerCase());
              plan[key] = matched
                ? { id: matched.id, title: matched.title, ingredients: matched.ingredients || [] }
                : { id: null, title: trimmed, ingredients: [] };
            }
            savePlan(plan);
            draw();
          };
          grid.append(cell);
        });
      });

      // Daily Nutrition Totals row in Weekly Meal Planner (USDA/FDA per serving)
      if (window.FoodCraftNutrition) {
        grid.append(mk('div', 'fcmp-slot-lbl', 'Daily Est.'));
        DAYS.forEach((day) => {
          let kcal = 0, prot = 0, sod = 0;
          SLOTS.forEach((slot) => {
            const entry = plan[`${day}:${slot}`];
            if (entry && entry.ingredients && entry.ingredients.length) {
              const a = window.FoodCraftNutrition.analyzeRecipe({ ingredients: entry.ingredients, servings: entry.servings || 2 }, 1);
              kcal += a.perServing.kcal;
              prot += a.perServing.protein;
              sod += a.perServing.sodium;
            }
          });
          const tot = mk('div', 'fcmp-head');
          tot.style.fontWeight = '600';
          tot.style.fontSize = '10.5px';
          tot.textContent = kcal ? `${kcal} kcal · ${Math.round(prot)}g P · ${sod}mg Na` : '—';
          grid.append(tot);
        });
      }

      win.append(head, mk('div', 'fcp-note', 'Click any slot to assign a recipe, or press Auto-Fill Dinners to populate the week and build a combined shopping list.'), grid);
    }

    draw();
    document.body.append(back);
  }

  /* ------------------------------------------------ Direct Recipe Editor */
  const EDITS_KEY = 'foodcraft-local-edits-v1';
  function loadLocalEdits() {
    try { return JSON.parse(localStorage.getItem(EDITS_KEY) || '{}') || {}; } catch { return {}; }
  }
  function saveLocalEdit(id, patch) {
    try {
      const all = loadLocalEdits();
      all[String(id)] = patch;
      localStorage.setItem(EDITS_KEY, JSON.stringify(all));
    } catch {}
  }

  function applyLocalEditsToState() {
    const edits = loadLocalEdits();
    const list = (A() && A().state && A().state.recipes) || [];
    list.forEach((r) => {
      const e = edits[String(r.id)];
      if (e) Object.assign(r, e);
    });
  }

  function openDirectEditor(recipe) {
    const rec = recipe || (A() && A().state && A().state.selectedRecipe);
    if (!rec) return;

    const draft = {
      title: String(rec.title || ''),
      servings: Number(rec.servings) || 4,
      prepMinutes: Number(rec.prepMinutes) || 0,
      cookMinutes: Number(rec.cookMinutes) || 0,
      ingredients: (Array.isArray(rec.ingredients) ? rec.ingredients : []).map((raw) => {
        if (raw && typeof raw === 'object') {
          return { amount: String(raw.amount ?? raw.quantity ?? ''), item: String(raw.item ?? raw.name ?? raw.raw ?? '') };
        }
        const m = String(raw || '').trim().match(/^(\d+(?:\.\d+)?(?:\s+\d+\/\d+)?|\d+\/\d+)\s*(cups?|tbsp|tsp|oz|lbs?|g|kg|ml|cans?|cloves?|heads?|bunch)?\s*(.*)$/i);
        return m ? { amount: [m[1], m[2]].filter(Boolean).join(' '), item: m[3] || '' } : { amount: '', item: String(raw || '') };
      }),
      instructions: (Array.isArray(rec.instructions) ? rec.instructions : []).map((s) => String(s || '')),
    };

    const back = mk('div', 'fcc-backdrop');
    const win = mk('div', 'fcc-win');
    win.setAttribute('role', 'dialog');
    win.setAttribute('aria-modal', 'true');
    win.setAttribute('aria-label', 'Edit Recipe');
    back.append(win);

    const close = () => { document.removeEventListener('keydown', onKey); back.remove(); };
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);
    back.addEventListener('mousedown', (e) => { if (e.target === back) close(); });

    function draw() {
      win.textContent = '';
      const head = mk('div', 'fcc-head');
      head.append(mk('h2', null, `✎ Edit Recipe: ${draft.title || 'Untitled'}`), btn('✕ Cancel', '', close));

      // Live FDA nutrition preview for the draft
      const previewNut = window.FoodCraftNutrition
        ? window.FoodCraftNutrition.renderNutritionWidget({
            id: 'draft-' + Date.now(),
            servings: draft.servings,
            ingredients: draft.ingredients.filter((x) => x.item.trim()),
          }, 1)
        : null;

      // Meta row
      const metaGrid = mk('div', 'fce-meta-grid');
      const field = (lbl, inputEl) => {
        const w = mk('label');
        w.style.cssText = 'display:flex;flex-direction:column;gap:3px;font-size:11.5px;font-weight:700;color:var(--fc-muted)';
        w.append(mk('span', null, lbl), inputEl);
        return w;
      };
      const titleIn = mk('input', 'fca-input'); titleIn.value = draft.title; titleIn.oninput = (e) => { draft.title = e.target.value; };
      const srvIn = mk('input', 'fca-input'); srvIn.type = 'number'; srvIn.min = '1'; srvIn.value = String(draft.servings); srvIn.onchange = (e) => { draft.servings = Math.max(1, Number(e.target.value) || 1); draw(); };
      const prepIn = mk('input', 'fca-input'); prepIn.type = 'number'; prepIn.min = '0'; prepIn.value = String(draft.prepMinutes); prepIn.oninput = (e) => { draft.prepMinutes = Math.max(0, Number(e.target.value) || 0); };
      const cookIn = mk('input', 'fca-input'); cookIn.type = 'number'; cookIn.min = '0'; cookIn.value = String(draft.cookMinutes); cookIn.oninput = (e) => { draft.cookMinutes = Math.max(0, Number(e.target.value) || 0); };
      metaGrid.append(field('Title', titleIn), field('Servings', srvIn), field('Prep (m)', prepIn), field('Cook (m)', cookIn));

      const cols = mk('div', 'fcc-body');

      // Left: Editable Ingredients
      const ingBox = mk('div', 'fcc-ing-box');
      const ingHead = mk('div', 'fcp-row');
      ingHead.style.justifyContent = 'space-between';
      ingHead.style.marginBottom = '8px';
      ingHead.append(
        mk('strong', null, `Ingredients (${draft.ingredients.length})`),
        btn('+ Add Ingredient', 'fca-btn-sm', () => { draft.ingredients.push({ amount: '', item: '' }); draw(); }),
      );
      ingBox.append(ingHead);
      draft.ingredients.forEach((row, idx) => {
        const rEl = mk('div', 'fce-row');
        const amtIn = mk('input', 'fca-input'); amtIn.placeholder = '1 cup'; amtIn.value = row.amount;
        amtIn.onchange = (e) => { row.amount = e.target.value; draw(); };
        const itmIn = mk('input', 'fca-input'); itmIn.placeholder = 'Ingredient name'; itmIn.value = row.item;
        itmIn.onchange = (e) => { row.item = e.target.value; draw(); };
        const delBtn = btn('✕', 'fca-btn-sm', () => { draft.ingredients.splice(idx, 1); draw(); }, 'Remove ingredient');
        rEl.append(amtIn, itmIn, delBtn);
        ingBox.append(rEl);
      });

      // Right: Editable Directions
      const stepBox = mk('div', 'fcc-ing-box');
      const stepHead = mk('div', 'fcp-row');
      stepHead.style.justifyContent = 'space-between';
      stepHead.style.marginBottom = '8px';
      stepHead.append(
        mk('strong', null, `Directions (${draft.instructions.length} steps)`),
        btn('+ Add Step', 'fca-btn-sm', () => { draft.instructions.push(''); draw(); }),
      );
      stepBox.append(stepHead);
      draft.instructions.forEach((st, idx) => {
        const rEl = mk('div', 'fce-step-row');
        const num = mk('span', 'fcp-note', `${idx + 1}.`);
        num.style.paddingTop = '6px';
        const ta = mk('textarea', 'fca-input');
        ta.rows = 2;
        ta.value = st;
        ta.oninput = (e) => { draft.instructions[idx] = e.target.value; };
        const delBtn = btn('✕', 'fca-btn-sm', () => { draft.instructions.splice(idx, 1); draw(); }, 'Remove step');
        rEl.append(num, ta, delBtn);
        stepBox.append(rEl);
      });

      cols.append(ingBox, stepBox);

      const foot = mk('div', 'fcp-row');
      foot.append(
        btn('✓ Save Changes', 'fca-btn-primary', async () => {
          const patch = {
            title: draft.title.trim() || rec.title,
            servings: draft.servings,
            prepMinutes: draft.prepMinutes,
            cookMinutes: draft.cookMinutes,
            ingredients: draft.ingredients.filter((x) => x.item.trim()).map((x) => ({ amount: x.amount.trim(), item: x.item.trim() })),
            instructions: draft.instructions.map((s) => s.trim()).filter(Boolean),
          };
          Object.assign(rec, patch);
          saveLocalEdit(rec.id, patch);
          // Also save to MariaDB if logged in with edit permissions
          if (rec.canEdit && A() && A().api) {
            try {
              await A().api('/api/recipes/' + rec.id, { method: 'PUT', body: patch });
            } catch {}
          }
          close();
          if (A() && A().showToast) A().showToast('Recipe changes saved.');
          if (A() && A().render) A().render();
        }),
        btn('🍳 Cook This Version', '', () => {
          const temp = Object.assign({}, rec, {
            title: draft.title.trim() || rec.title,
            servings: draft.servings,
            ingredients: draft.ingredients.filter((x) => x.item.trim()),
            instructions: draft.instructions.map((s) => s.trim()).filter(Boolean),
          });
          close();
          openCookMode(temp);
        }),
        mk('span', 'grow'),
        btn('Cancel', '', close),
      );

      win.append(head, metaGrid, ...(previewNut ? [previewNut] : []), cols, foot);
    }

    draw();
    document.body.append(back);
  }

  /* ------------------------------------------------ Live DOM Enhancements */
  function enhanceRenderedDom() {
    // 1. Deduplicate identical triplicate recipe cards in the grid view
    const grid = document.querySelector('.fci-grid, .fca-grid');
    if (grid) {
      const seenTitles = new Set();
      [...grid.children].forEach((child) => {
        const titleEl = child.querySelector('h3, .fci-title, .fca-card-title');
        const key = titleEl ? titleEl.textContent.trim().toLowerCase() : '';
        if (!key) return;
        if (seenTitles.has(key)) {
          child.style.display = 'none';
          child.dataset.fcDeduped = '1';
        } else {
          seenTitles.add(key);
        }
      });
    }

    // 2. Inject Cook Mode, Direct Edit & Smart Modify buttons into any open Recipe Detail Modal
    const modal = document.querySelector('.fca-modal');
    const sel = A() && A().state && A().state.selectedRecipe;
    if (modal && sel && !modal.querySelector('.fcc-modal-bar')) {
      const bar = mk('div', 'fcc-modal-bar');
      bar.append(
        btn('🍳 Cook Mode (Steps + Timers + Scale)', 'fca-btn-primary fca-btn-sm', () => openCookMode(sel)),
        btn('✎ Edit Ingredients & Steps', 'fca-btn-sm', () => openDirectEditor(sel)),
        window.FoodCraftModifier
          ? btn('🧬 Smart Modify (Protein / Dairy-Free…)', 'fca-btn-sm', () => window.FoodCraftModifier.openModifier(sel))
          : null,
        btn('📅 Add to Meal Plan', 'fca-btn-sm', () => openMealPlan()),
      );
      const h = modal.querySelector('h2, h1');
      if (h && h.parentElement) h.after(bar);
      else modal.prepend(bar);
    }
  }

  window.addEventListener('foodcraft-render', () => { applyLocalEditsToState(); requestAnimationFrame(enhanceRenderedDom); });
  window.addEventListener('foodcraft-ready', () => { applyLocalEditsToState(); requestAnimationFrame(enhanceRenderedDom); });
  setTimeout(() => { applyLocalEditsToState(); enhanceRenderedDom(); }, 900);

  window.FoodCraftCook = { openCookMode, openDirectEditor, openMealPlan, scaleIngredient, extractTimers, version: 2 };
})();
