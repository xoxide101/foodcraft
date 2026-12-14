/* FoodCraft Culinary Data Layering Engine (js/foodcraft-studio-layers.js)
 * Provides layered visibility & rule overlays across recipes:
 * - Compact vs Expanded Card Layer
 * - Dietary & Protein Rule Layer (No Beef/Pork/Chicken, White Fish OK, Dairy-Free, Gluten-Free)
 * - Nutrition, Pantry Match, and Cookbook Tag Layers */
(function () {
  'use strict';

  const KEY = 'foodcraft-data-layers-v1';
  const RULES = [
    { id: 'no-red-meat', label: 'No Beef / Pork', exclude: /\b(beef|steak|brisket|pork|bacon|ham|sausage|veal|lamb|salami|prosciutto)\b/i },
    { id: 'no-poultry', label: 'No Chicken / Turkey', exclude: /\b(chicken|turkey|duck|poultry)\b/i },
    { id: 'white-fish-ok', label: 'White Fish OK', allow: /\b(haddock|tilapia|cod|halibut|pollock|salmon|imitation crab|surimi|white fish)\b/i },
    { id: 'dairy-free', label: 'Dairy-Free', exclude: /\b(milk|cheese|butter|cream|yogurt|cheddar|mozzarella|parmesan|whey)\b/i },
    { id: 'gluten-free', label: 'Gluten-Free', exclude: /\b(wheat|flour|pasta|bread|barley|rye|soy sauce|couscous)\b/i },
  ];

  let state = { compact: false, nutrition: true, pantry: true, cookbook: true, rules: [] };
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (saved && typeof saved === 'object') state = { ...state, ...saved };
  } catch {}
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch {} };

  let applying = false;
  function applyLayers() {
    if (applying) return;
    applying = true;
    try {
      document.body.classList.toggle('food-layer-compact', !!state.compact);
      document.body.classList.toggle('food-hide-nutrition', !state.nutrition);
      document.body.classList.toggle('food-hide-pantry', !state.pantry);
      document.body.classList.toggle('food-hide-cookbook', !state.cookbook);

      const activeRules = RULES.filter((r) => state.rules.includes(r.id));
      const cards = document.querySelectorAll('.fc-recipe-card, .fl-card, .fl-row, [data-recipe-id]');
      let shown = 0, dimmed = 0;
      cards.forEach((card) => {
        card.classList.remove('food-rule-excluded', 'food-rule-matched');
        if (!activeRules.length) { shown++; return; }
        const txt = (card.textContent || '').toLowerCase();
        const allowedByWhiteFish = state.rules.includes('white-fish-ok') && RULES[2].allow.test(txt);
        const blocked = activeRules.some((r) => r.exclude && r.exclude.test(txt));
        if (blocked && !allowedByWhiteFish) {
          card.classList.add('food-rule-excluded');
          dimmed++;
        } else {
          if (allowedByWhiteFish) card.classList.add('food-rule-matched');
          shown++;
        }
      });
      const stat = document.getElementById('food-dl-stat');
      if (stat) {
        const msg = cards.length ? `${shown} matched · ${dimmed} dimmed by dietary layer` : 'Active on recipe lists & cards';
        if (stat.textContent !== msg) stat.textContent = msg;
      }
    } finally {
      applying = false;
    }
  }

  function openPanel() {
    const old = document.getElementById('food-dl-pop');
    if (old) { old.remove(); return; }

    const pop = document.createElement('div');
    pop.id = 'food-dl-pop';
    pop.className = 'food-dl-pop';

    const hd = document.createElement('div');
    hd.className = 'food-dl-head';
    hd.innerHTML = '<strong>Culinary Data Layers</strong>';
    const x = document.createElement('button'); x.type = 'button'; x.className = 'food-dl-btn'; x.textContent = '✕';
    x.onclick = () => pop.remove();
    hd.appendChild(x);

    const mkToggle = (lbl, key) => {
      const row = document.createElement('div'); row.className = 'food-dl-row';
      const l = document.createElement('label');
      const cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = !!state[key];
      cb.onchange = () => { state[key] = cb.checked; save(); applyLayers(); };
      l.append(cb, document.createTextNode(lbl));
      row.appendChild(l);
      return row;
    };

    const ruleBox = document.createElement('div');
    ruleBox.style.cssText = 'display:grid;gap:6px;padding:8px;border:1px solid var(--fc-border);border-radius:6px;background:var(--fc-subtle)';
    ruleBox.innerHTML = '<div style="font-weight:700;font-size:11px;text-transform:uppercase;color:var(--fc-muted);letter-spacing:.04em">Dietary &amp; Protein Rule Layer</div>';
    const chips = document.createElement('div'); chips.className = 'food-dl-chips';
    RULES.forEach((r) => {
      const b = document.createElement('button'); b.type = 'button';
      b.className = 'food-dl-chip' + (state.rules.includes(r.id) ? ' on' : '');
      b.textContent = r.label;
      b.onclick = () => {
        if (state.rules.includes(r.id)) state.rules = state.rules.filter((id) => id !== r.id);
        else state.rules.push(r.id);
        b.classList.toggle('on', state.rules.includes(r.id));
        save(); applyLayers();
      };
      chips.appendChild(b);
    });
    ruleBox.appendChild(chips);

    const stat = document.createElement('div');
    stat.id = 'food-dl-stat';
    stat.style.cssText = 'font-size:11px;color:var(--fc-muted)';

    const foot = document.createElement('div');
    foot.style.cssText = 'display:flex;gap:6px;padding-top:6px;border-top:1px solid var(--fc-border)';
    const bReset = document.createElement('button'); bReset.type = 'button'; bReset.className = 'food-dl-btn pri'; bReset.style.flex = '1'; bReset.textContent = 'Reset All Layers';
    bReset.onclick = () => { state = { compact: false, nutrition: true, pantry: true, cookbook: true, rules: [] }; save(); pop.remove(); applyLayers(); openPanel(); };
    foot.appendChild(bReset);

    pop.append(
      hd,
      mkToggle('Compact Studio Card Density', 'compact'),
      mkToggle('Nutrition & Calorie Layer', 'nutrition'),
      mkToggle('Pantry Match & Cook-Time Layer', 'pantry'),
      mkToggle('Cookbook & Holiday Sets Layer', 'cookbook'),
      ruleBox,
      stat,
      foot,
    );
    document.body.appendChild(pop);
    applyLayers();
  }

  function injectFab() {
    if (document.getElementById('food-dl-fab')) return;
    const btn = document.createElement('button');
    btn.type = 'button'; btn.id = 'food-dl-fab'; btn.className = 'food-dl-fab';
    btn.title = 'Culinary Data Layers & Dietary Rule Overlays';
    btn.innerHTML = '<svg viewBox="0 0 16 16"><polygon points="8,2 14,5.5 8,9 2,5.5"/><polyline points="2,8.5 8,12 14,8.5"/><polyline points="2,11.5 8,15 14,11.5"/></svg><span>Data Layers</span>';
    btn.onclick = openPanel;
    document.body.appendChild(btn);
  }

  function init() {
    injectFab();
    applyLayers();
    let timer = 0;
    const obs = new MutationObserver((muts) => {
      if (!state.rules.length || applying) return;
      const pop = document.getElementById('food-dl-pop');
      if (pop && muts.every((m) => pop.contains(m.target))) return;
      clearTimeout(timer);
      timer = setTimeout(applyLayers, 180);
    });
    const root = document.getElementById('root') || document.body;
    obs.observe(root, { childList: true, subtree: true });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  window.FoodCraftDataLayers = { open: openPanel, apply: applyLayers };
})();
