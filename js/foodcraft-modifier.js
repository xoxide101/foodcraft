/* FoodCraft Intelligent Recipe Modifier ("Smart Modify").
   100% browser-local culinary swap engine that stacks goals (Add Protein,
   Make Dairy-Free, Gluten-Free, Low-Carb, Low-Sodium, Vegan, Lighter),
   rewrites ingredients + steps, and computes live Before -> After FDA nutrition. */
(function () {
  'use strict';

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

  const GOALS = [
    { id: 'protein', icon: '💪', label: 'Add Protein', desc: 'Boost protein per serving (choose your exact protein source)' },
    { id: 'dairyfree', icon: '🥛', label: 'Dairy-Free', desc: 'Swap butter, milk, cream, cheese & whey for plant alternatives' },
    { id: 'glutenfree', icon: '🌾', label: 'Gluten-Free', desc: 'Swap wheat flour, pasta, breadcrumbs & soy sauce' },
    { id: 'lowcarb', icon: '🥑', label: 'Low-Carb / Keto', desc: 'Swap sugar, white flour, rice & pasta' },
    { id: 'lowsodium', icon: '🧂', label: 'Low-Sodium', desc: 'Cut added salt, swap soy sauce & regular broth' },
    { id: 'vegan', icon: '🌱', label: 'Vegan', desc: 'Plant-based swaps for dairy, eggs, honey & meats' },
    { id: 'lighter', icon: '🔥', label: 'Lighter / Lower Cal', desc: 'Trim heavy fats & oils while keeping moisture' },
  ];

  const PROTEIN_SOURCES = [
    {
      id: 'pea',
      label: 'Pea / Plant Blend',
      tags: 'Dairy-Free · Vegan · Nut-Free · Soy-Free',
      dairy: false,
      vegan: true,
      bakingAdd: ['½ cup unflavored or vanilla pea/plant protein powder'],
      savoryAdd: ['½ cup cooked red lentils or 2 tbsp unflavored pea protein'],
      tip: 'Pea/plant protein absorbs more liquid — add 1–2 tbsp extra liquid if dough feels dry.',
    },
    {
      id: 'hemp',
      label: 'Hemp / Pumpkin Seed',
      tags: 'Dairy-Free · Vegan · Nut-Free · Soy-Free',
      dairy: false,
      vegan: true,
      bakingAdd: ['½ cup pumpkin seed or hemp protein powder'],
      savoryAdd: ['¼ cup shelled hemp hearts (stirred in before serving)'],
      tip: 'Hemp & pumpkin seed protein are ultra allergy-friendly and add a mild nutty flavor.',
    },
    {
      id: 'soy',
      label: 'Soy / Silken Tofu',
      tags: 'Dairy-Free · Vegan · Nut-Free',
      dairy: false,
      vegan: true,
      bakingAdd: ['½ cup soy protein isolate', '¼ cup blended silken tofu (for moisture)'],
      savoryAdd: ['6 oz extra-firm tofu or 1 cup shelled edamame'],
      tip: 'Silken tofu keeps baked goods ultra-moist with neutral flavor and zero dairy.',
    },
    {
      id: 'nutbutter',
      label: 'Peanut / Almond Butter',
      tags: 'Dairy-Free · Vegan · Whole-Food (Contains Nuts)',
      dairy: false,
      vegan: true,
      bakingAdd: ['½ cup natural peanut butter or almond butter', '¼ cup blanched almond flour'],
      savoryAdd: ['3 tbsp natural peanut butter or tahini (whisked into sauce)'],
      tip: 'Whole-food nut butter boosts protein naturally without any protein powder texture.',
    },
    {
      id: 'eggwhite',
      label: 'Egg White Protein',
      tags: 'Dairy-Free · Nut-Free · Soy-Free',
      dairy: false,
      vegan: false,
      bakingAdd: ['⅓ cup egg white protein powder (or 3 extra egg whites)'],
      savoryAdd: ['4 liquid egg whites folded in during cooking'],
      tip: 'Egg white protein gives light structure in baking — avoid over-whipping so cookies stay chewy.',
    },
    {
      id: 'collagen',
      label: 'Collagen Peptides',
      tags: 'Dairy-Free · Nut-Free · Soy-Free · Flavorless',
      dairy: false,
      vegan: false,
      bakingAdd: ['½ cup unflavored collagen peptides (dissolves invisibly)'],
      savoryAdd: ['¼ cup unflavored collagen peptides (whisked into sauce/broth)'],
      tip: 'Collagen peptides dissolve completely with zero chalky texture or flavor change.',
    },
    {
      id: 'whey',
      label: 'Whey Protein Isolate',
      tags: 'Contains Dairy · Nut-Free · Soy-Free',
      dairy: true,
      vegan: false,
      bakingAdd: ['½ cup vanilla or unflavored whey protein isolate'],
      savoryAdd: ['⅓ cup unflavored whey protein isolate (whisked off heat)'],
      tip: 'Whey bakes quickly and can dry out if overbaked — pull cookies 1–2 minutes early.',
    },
    {
      id: 'yogurt',
      label: 'Greek Yogurt / Cottage Cheese',
      tags: 'Contains Dairy · Whole-Food',
      dairy: true,
      vegan: false,
      bakingAdd: ['½ cup plain 2% Greek yogurt (boosts protein & moisture)'],
      savoryAdd: ['½ cup plain Greek yogurt or blended cottage cheese'],
      tip: 'Greek yogurt adds tender crumb and protein without any powder.',
    },
    {
      id: 'meat',
      label: 'Extra Lean Poultry / Fish',
      tags: 'Dairy-Free · Nut-Free · Savory Only',
      dairy: false,
      vegan: false,
      bakingAdd: ['⅓ cup unflavored egg white protein (poultry skipped for baking)'],
      savoryAdd: ['6 oz extra lean chicken breast, ground turkey, or wild salmon'],
      tip: 'Increasing lean meat/fish by ~35% adds ~35g complete protein to the batch.',
    },
  ];
  const PROT_KEY = 'foodcraft-modifier-protein-v1';

  const COOKIE_DEMO = {
    id: 'demo-cookies',
    title: 'Classic Chocolate Chip Cookies',
    category: 'Desserts & Baking',
    prepMinutes: 15,
    cookMinutes: 12,
    servings: 12,
    ingredients: [
      { amount: '2 cups', item: 'all-purpose flour' },
      { amount: '1 cup', item: 'unsalted butter, softened' },
      { amount: '1 cup', item: 'brown sugar' },
      { amount: '2', item: 'large eggs' },
      { amount: '2 tbsp', item: 'whole milk' },
      { amount: '1 tsp', item: 'vanilla extract' },
      { amount: '1 tsp', item: 'baking soda' },
      { amount: '1 tsp', item: 'sea salt' },
      { amount: '1.5 cups', item: 'chocolate chips' },
    ],
    instructions: [
      'Preheat oven to 350°F and line a baking sheet with parchment paper.',
      'Cream the softened butter and brown sugar together for 2 minutes until fluffy.',
      'Beat in the eggs, whole milk, and vanilla extract.',
      'Fold in the all-purpose flour, baking soda, salt, and chocolate chips until just combined.',
      'Scoop onto the baking sheet and bake for 11 minutes until edges are golden.',
    ],
  };

  if (document.head && !document.getElementById('fcm-css')) {
    const st = mk('style');
    st.id = 'fcm-css';
    st.textContent = `
      .fcm-goals{display:flex;flex-wrap:wrap;gap:7px;margin:8px 0}
      .fcm-prot-bar{display:flex;flex-wrap:wrap;align-items:center;gap:6px;padding:8px 10px;border-radius:10px;border:1px solid var(--fc-edge,#ddd);background:var(--fc-subtle,#f3f0e8);margin:4px 0 6px}
      .fcm-prot-pill{padding:4px 10px;border-radius:999px;border:1px solid var(--fc-edge,#ccc);background:var(--fc-surface,#fff);color:var(--fc-ink,#1c1917);font:600 11.5px/1.2 inherit;cursor:pointer}
      .fcm-prot-pill.active{background:var(--fc-accent,#1f6f54);border-color:var(--fc-accent,#1f6f54);color:#fff}
      .fcm-prot-pill:disabled{opacity:.38;cursor:not-allowed;text-decoration:line-through}
      .fcm-goal{display:inline-flex;align-items:center;gap:6px;padding:6px 12px;border-radius:999px;border:1px solid var(--fc-edge,#ccc);background:var(--fc-subtle,#f3f0e8);color:var(--fc-ink,#1c1917);font:600 12.5px/1.2 inherit;cursor:pointer;transition:all .12s ease}
      .fcm-goal:hover{border-color:var(--fc-accent,#1f6f54)}
      .fcm-goal.active{background:var(--fc-accent,#1f6f54);border-color:var(--fc-accent,#1f6f54);color:#fff}
      .fcm-diff-bar{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:8px;margin:10px 0}
      .fcm-kpi{padding:9px 11px;border-radius:10px;border:1px solid var(--fc-edge,#ddd);background:var(--fc-subtle,#f3f0e8);display:flex;flex-direction:column;gap:2px}
      .fcm-kpi small{font-size:10.5px;text-transform:uppercase;letter-spacing:.06em;color:var(--fc-muted,#666);font-weight:700}
      .fcm-kpi strong{font-size:15px}
      .fcm-delta-up{color:#15803d;font-weight:700;font-size:11.5px}
      .fcm-delta-dn{color:#0369a1;font-weight:700;font-size:11.5px}
      .fcm-cols{display:grid;grid-template-columns:1fr 1fr;gap:14px;align-items:start}
      @media(max-width:780px){.fcm-cols{grid-template-columns:1fr}}
      .fcm-box{padding:12px 14px;border:1px solid var(--fc-edge,#ddd);border-radius:11px;background:var(--fc-subtle,#f3f0e8)}
      .fcm-swap-list{list-style:none;margin:8px 0 0;padding:0;display:flex;flex-direction:column;gap:7px;font-size:12.5px}
      .fcm-swap-item{padding:7px 9px;border-radius:8px;background:var(--fc-surface,#fff);border:1px solid var(--fc-edge,#ddd)}
      .fcm-old{text-decoration:line-through;opacity:.6;margin-right:6px}
      .fcm-new{font-weight:700;color:var(--fc-accent,#1f6f54)}
      .fcm-why{display:block;font-size:11px;color:var(--fc-muted,#666);margin-top:2px}
      .fcm-tips{margin:8px 0 0;padding-left:18px;font-size:12.5px;display:flex;flex-direction:column;gap:4px}
    `;
    document.head.append(st);
  }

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

  function isBakingRecipe(recipe) {
    const hay = `${recipe.title || ''} ${recipe.category || ''} ${recipe.subcategory || ''}`.toLowerCase();
    return /cookie|cake|muffin|brownie|bread|pastry|pie|scone|pancake|waffle|bake|baking|dessert|biscuit|cupcake/.test(hay);
  }

  /**
   * Pure deterministic intelligent recipe modification engine.
   * Coordinates stacked goals (e.g., Add Protein + Dairy-Free uses plant protein
   * & vegan butter instead of whey/Greek yogurt).
   */
  function isProteinAllowed(src, { dairyFree, vegan }) {
    if (dairyFree && src.dairy) return false;
    if (vegan && !src.vegan) return false;
    if (window.FoodCraftPro && window.FoodCraftPro.loadAllergies) {
      const alg = window.FoodCraftPro.loadAllergies().allergens || [];
      if (alg.includes('dairy') && src.dairy) return false;
      if ((alg.includes('peanuts') || alg.includes('treenuts')) && src.id === 'nutbutter') return false;
      if (alg.includes('soy') && src.id === 'soy') return false;
      if (alg.includes('eggs') && src.id === 'eggwhite') return false;
    }
    return true;
  }

  function modifyRecipe(recipe, goalIds = [], proteinSourceId = 'pea') {
    const active = new Set(goalIds);
    const dairyFree = active.has('dairyfree') || active.has('vegan');
    const vegan = active.has('vegan');
    const glutenFree = active.has('glutenfree');
    const lowCarb = active.has('lowcarb');
    const lowSodium = active.has('lowsodium');
    const addProtein = active.has('protein');
    const lighter = active.has('lighter');
    const baking = isBakingRecipe(recipe);

    let chosenProt = PROTEIN_SOURCES.find((p) => p.id === proteinSourceId) || PROTEIN_SOURCES[0];
    if (!isProteinAllowed(chosenProt, { dairyFree, vegan })) {
      chosenProt = PROTEIN_SOURCES.find((p) => isProteinAllowed(p, { dairyFree, vegan })) || PROTEIN_SOURCES[0];
    }

    const origIngs = (Array.isArray(recipe.ingredients) ? recipe.ingredients : []).map(ingText).filter(Boolean);
    const origSteps = Array.isArray(recipe.instructions) ? [...recipe.instructions] : [];

    const newIngs = [];
    const swaps = [];
    const stepRewrites = [];
    const chefTips = [];

    const recordSwap = (from, to, why, stepFrom, stepTo) => {
      swaps.push({ from, to, why });
      if (stepFrom && stepTo) stepRewrites.push([stepFrom, stepTo]);
    };

    for (const line of origIngs) {
      let cur = line;
      const low = cur.toLowerCase();

      // 1. Dairy-Free & Vegan dairy swaps
      if (dairyFree) {
        if (/\b(unsalted\s+|salted\s+)?butter\b/.test(low) && !/peanut|almond|vegan|plant|apple/.test(low)) {
          const replacement = baking ? 'vegan plant butter (1:1)' : 'olive oil (¾ the amount)';
          const next = cur.replace(/\b(unsalted\s+|salted\s+)?butter\b/i, replacement);
          recordSwap(cur, next, 'Dairy-free fat swap keeps richness & texture', /\bbutter\b/gi, baking ? 'vegan butter' : 'olive oil');
          cur = next;
        } else if (/\b(heavy\s+cream|whipping\s+cream)\b/.test(low)) {
          const next = cur.replace(/\b(heavy\s+cream|whipping\s+cream)\b/i, 'full-fat coconut cream');
          recordSwap(cur, next, 'Dairy-free creamy emulsion', /\b(heavy\s+cream|whipping\s+cream|cream)\b/gi, 'coconut cream');
          cur = next;
        } else if (/\b(whole\s+milk|buttermilk|milk)\b/.test(low) && !/coconut|almond|oat|soy/.test(low)) {
          const milkSwap = addProtein ? 'unsweetened soy milk (+protein)' : 'unsweetened almond or oat milk';
          const next = cur.replace(/\b(whole\s+milk|buttermilk|milk)\b/i, milkSwap);
          recordSwap(cur, next, addProtein ? 'Dairy-free milk with 8g protein per cup' : '1:1 dairy-free milk swap', /\b(whole\s+milk|milk)\b/gi, addProtein ? 'soy milk' : 'plant milk');
          cur = next;
        } else if (/\bcream cheese\b/.test(low)) {
          const next = cur.replace(/\bcream cheese\b/i, 'dairy-free cream cheese');
          recordSwap(cur, next, 'Plant-based cream cheese (1:1)', /\bcream cheese\b/gi, 'dairy-free cream cheese');
          cur = next;
        } else if (/\b(greek\s+yogurt|yogurt|sour\s+cream)\b/.test(low)) {
          const next = cur.replace(/\b(greek\s+yogurt|yogurt|sour\s+cream)\b/i, 'unsweetened coconut or soy yogurt');
          recordSwap(cur, next, 'Dairy-free cultured tang & moisture', /\b(yogurt|sour cream)\b/gi, 'plant yogurt');
          cur = next;
        } else if (/\b(parmesan|cheddar|mozzarella|feta|cheese)\b/.test(low) && !/cream cheese|dairy-free/.test(low)) {
          const next = cur.replace(/\b(parmesan|cheddar|mozzarella|feta|cheese)\b/i, 'dairy-free cheese or nutritional yeast');
          recordSwap(cur, next, 'Savory umami without dairy', /\b(parmesan|cheddar|mozzarella|cheese)\b/gi, 'dairy-free cheese');
          cur = next;
        } else if (/\bchocolate chips\b/.test(low)) {
          const next = cur.replace(/\bchocolate chips\b/i, 'dairy-free dark chocolate chips');
          recordSwap(cur, next, 'Ensures zero milk fat or whey in chocolate', /\bchocolate chips\b/gi, 'dairy-free chocolate chips');
          cur = next;
        }
      }

      // 2. Vegan non-dairy swaps (eggs, honey, meat)
      if (vegan) {
        if (/\b(large\s+)?eggs?\b/.test(cur.toLowerCase())) {
          const m = cur.match(/^(\d+)/);
          const count = m ? Number(m[1]) : 1;
          const next = `${count} flax egg${count > 1 ? 's' : ''} (${count} tbsp ground flax + ${count * 3} tbsp water)`;
          recordSwap(cur, next, 'Vegan binder for baking', /\beggs?\b/gi, 'flax eggs');
          cur = next;
        } else if (/\bhoney\b/.test(cur.toLowerCase())) {
          const next = cur.replace(/\bhoney\b/i, 'maple syrup');
          recordSwap(cur, next, 'Plant-based liquid sweetener', /\bhoney\b/gi, 'maple syrup');
          cur = next;
        } else if (/\b(ground turkey|chicken breast|chicken|ground beef|beef|pork|salmon)\b/.test(cur.toLowerCase())) {
          const next = cur.replace(/\b(ground turkey|chicken breast|chicken|ground beef|beef|pork|salmon)\b/i, 'extra-firm tofu or tempeh');
          recordSwap(cur, next, 'High-protein plant-based swap', /\b(turkey|chicken|beef|pork|salmon)\b/gi, 'tofu/tempeh');
          cur = next;
        }
      }

      // 3. Gluten-Free swaps
      if (glutenFree) {
        if (/\b(all-purpose\s+|wheat\s+)?flour\b/.test(cur.toLowerCase()) && !/almond|coconut|gluten-free|oat/.test(cur.toLowerCase())) {
          const next = cur.replace(/\b(all-purpose\s+|wheat\s+)?flour\b/i, '1:1 gluten-free baking flour');
          recordSwap(cur, next, 'Direct gluten-free baking flour blend', /\b(all-purpose\s+)?flour\b/gi, 'gluten-free flour');
          cur = next;
        } else if (/\bsoy sauce\b/.test(cur.toLowerCase())) {
          const next = cur.replace(/\bsoy sauce\b/i, 'gluten-free tamari');
          recordSwap(cur, next, 'Naturally gluten-free soy flavor', /\bsoy sauce\b/gi, 'tamari');
          cur = next;
        } else if (/\b(pasta|spaghetti|ramen noodles|noodles)\b/.test(cur.toLowerCase())) {
          const next = cur.replace(/\b(pasta|spaghetti|ramen noodles|noodles)\b/i, 'gluten-free chickpea or brown rice noodles');
          recordSwap(cur, next, 'Gluten-free (plus extra protein if chickpea)', null, null);
          cur = next;
        }
      }

      // 4. Low-Carb / Keto swaps
      if (lowCarb) {
        if (/\b(brown\s+|granulated\s+|white\s+)?sugar\b/.test(cur.toLowerCase()) && !/monk|erythritol/.test(cur.toLowerCase())) {
          const next = cur.replace(/\b(brown\s+|granulated\s+|white\s+)?sugar\b/i, 'monk fruit sweetener (1:1)');
          recordSwap(cur, next, 'Zero-glycemic sweetness without sugar spike', /\b(brown\s+)?sugar\b/gi, 'monk fruit sweetener');
          cur = next;
        } else if (/\b(all-purpose\s+|wheat\s+)?flour\b/.test(cur.toLowerCase()) && !/almond/.test(cur.toLowerCase())) {
          const next = cur.replace(/\b(all-purpose\s+|wheat\s+|1:1 gluten-free baking\s+)?flour\b/i, 'blanched almond flour');
          recordSwap(cur, next, 'Low-carb nut flour adds healthy fats & protein', /\bflour\b/gi, 'almond flour');
          cur = next;
        } else if (/\b(white\s+|jasmine\s+|basmati\s+)?rice\b/.test(cur.toLowerCase()) && !/vinegar|cauliflower/.test(cur.toLowerCase())) {
          const next = cur.replace(/\b(white\s+|jasmine\s+|basmati\s+)?rice\b/i, 'riced cauliflower');
          recordSwap(cur, next, 'Cuts ~40g net carbs per cup', /\brice\b/gi, 'cauliflower rice');
          cur = next;
        }
      }

      // 5. Low-Sodium swaps
      if (lowSodium) {
        if (/\b(sea\s+|kosher\s+)?salt\b/.test(cur.toLowerCase()) && !/unsalted/.test(cur.toLowerCase())) {
          const next = '¼ tsp salt (reduced 75% for low-sodium)';
          recordSwap(cur, next, 'Cuts ~1,700mg sodium across the batch', null, null);
          cur = next;
        } else if (/\b(soy sauce|tamari)\b/.test(cur.toLowerCase()) && !/low-sodium/.test(cur.toLowerCase())) {
          const next = cur.replace(/\b(soy sauce|tamari)\b/i, 'low-sodium tamari (half amount + splash rice vinegar)');
          recordSwap(cur, next, 'Cuts ~40–60% sodium while keeping umami', null, null);
          cur = next;
        } else if (/\b(vegetable\s+|chicken\s+|beef\s+)?broth\b/.test(cur.toLowerCase())) {
          const next = cur.replace(/\bbroth\b/i, 'no-salt-added broth');
          recordSwap(cur, next, 'Eliminates ~800mg sodium per cup', null, null);
          cur = next;
        }
      }

      // 6. Lighter / Lower-Calorie tweaks
      if (lighter && baking && /\b(butter|oil)\b/.test(cur.toLowerCase())) {
        const next = `${cur} (use half + equal unsweetened applesauce)`;
        recordSwap(cur, next, 'Cuts ~50% fat calories while keeping baked goods moist', null, null);
        cur = next;
      }

      newIngs.push(cur);
    }

    // 7. Intelligent "Add Protein" additions using the user's chosen Protein Source
    if (addProtein) {
      const additions = baking ? chosenProt.bakingAdd : chosenProt.savoryAdd;
      additions.forEach((line) => newIngs.push(line));
      swaps.push({
        from: 'Base protein level',
        to: `+ ${additions.join(' & ')}`,
        why: `${chosenProt.label} (${chosenProt.tags})`,
      });
      chefTips.push(chosenProt.tip);
    }

    if (dairyFree && baking) {
      chefTips.push('Dairy-free baking tip: Chill cookie dough 15–20 minutes before baking since plant butter melts slightly faster than dairy butter.');
    }
    if (lowSodium) {
      chefTips.push('Low-sodium flavor tip: Finish with fresh citrus zest, cracked black pepper, or herbs to brighten flavor without extra salt.');
    }

    // Rewrite instruction text cleanly
    const newSteps = origSteps.map((st) => {
      let out = String(st || '');
      for (const [rx, rep] of stepRewrites) out = out.replace(rx, rep);
      return out;
    });
    if (addProtein && baking) {
      newSteps.push('Smart Modify Note: Whisk the protein powder with the dry ingredients and avoid overbaking — remove when centers look slightly soft.');
    }

    const goalLabels = GOALS.filter((g) => active.has(g.id)).map((g) => g.label);
    const modifiedRecipe = Object.assign({}, recipe, {
      id: `${recipe.id || 'mod'}-smart-${Date.now().toString(36)}`,
      title: goalLabels.length ? `${recipe.title} (${goalLabels.join(' + ')})` : recipe.title,
      ingredients: newIngs,
      instructions: newSteps,
    });

    return { modifiedRecipe, swaps, chefTips, goalLabels, chosenProt };
  }

  function openModifier(recipe, initialGoals = ['protein', 'dairyfree']) {
    let baseRecipe = recipe || (A() && A().state && (A().state.selectedRecipe || (A().state.recipes || [])[0])) || COOKIE_DEMO;
    const selectedGoals = new Set(initialGoals);
    let proteinSourceId = (function () { try { return localStorage.getItem(PROT_KEY) || 'pea'; } catch { return 'pea'; } })();

    const back = mk('div', 'fcc-backdrop');
    const win = mk('div', 'fcc-win');
    win.setAttribute('role', 'dialog');
    win.setAttribute('aria-modal', 'true');
    win.setAttribute('aria-label', 'Smart Recipe Modifier');
    back.append(win);

    const close = () => {
      document.removeEventListener('keydown', onKey);
      back.remove();
    };
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);
    back.addEventListener('mousedown', (e) => { if (e.target === back) close(); });

    function draw() {
      win.textContent = '';
      const { modifiedRecipe, swaps, chefTips, chosenProt } = modifyRecipe(baseRecipe, [...selectedGoals], proteinSourceId);
      proteinSourceId = chosenProt.id;
      const dairyFree = selectedGoals.has('dairyfree') || selectedGoals.has('vegan');
      const vegan = selectedGoals.has('vegan');
      const N = window.FoodCraftNutrition;
      const beforeNut = N ? N.analyzeRecipe(baseRecipe, 1).perServing : null;
      const afterNut = N ? N.analyzeRecipe(modifiedRecipe, 1).perServing : null;

      const head = mk('div', 'fcc-head');
      const titleBox = mk('div');
      titleBox.append(
        mk('h2', null, `🧬 Smart Modify: ${baseRecipe.title}`),
        mk('div', 'fcp-note', 'Toggle any combination of goals below — swaps automatically coordinate (e.g. Add Protein + Dairy-Free uses plant protein, never whey).'),
      );
      const headBtns = mk('div', 'fcc-scale-bar');
      if (baseRecipe.id !== COOKIE_DEMO.id) {
        headBtns.append(btn('🍪 Try on Cookies', 'fca-btn-sm', () => { baseRecipe = COOKIE_DEMO; draw(); }));
      }
      headBtns.append(btn('✕ Close', '', close));
      head.append(titleBox, headBtns);

      // Goal toggle pills
      const goalBar = mk('div', 'fcm-goals');
      GOALS.forEach((g) => {
        const pill = mk('button', 'fcm-goal' + (selectedGoals.has(g.id) ? ' active' : ''), `${g.icon} ${g.label}`);
        pill.type = 'button';
        pill.title = g.desc;
        pill.onclick = () => {
          if (selectedGoals.has(g.id)) selectedGoals.delete(g.id);
          else selectedGoals.add(g.id);
          draw();
        };
        goalBar.append(pill);
      });

      // Protein Source Picker (shown whenever Add Protein is active)
      let protBar = null;
      if (selectedGoals.has('protein')) {
        protBar = mk('div', 'fcm-prot-bar');
        protBar.append(mk('span', 'fcp-note', 'Protein type:'));
        PROTEIN_SOURCES.forEach((src) => {
          const allowed = isProteinAllowed(src, { dairyFree, vegan });
          const pBtn = mk('button', 'fcm-prot-pill' + (chosenProt.id === src.id ? ' active' : ''), src.label);
          pBtn.type = 'button';
          pBtn.disabled = !allowed;
          pBtn.title = allowed ? src.tags : `${src.label} — excluded by ${vegan ? 'Vegan' : 'Dairy-Free'}`;
          pBtn.onclick = () => {
            proteinSourceId = src.id;
            try { localStorage.setItem(PROT_KEY, src.id); } catch {}
            draw();
          };
          protBar.append(pBtn);
        });
      }

      // Live Before -> After FDA Macro Diff
      const diffBar = mk('div', 'fcm-diff-bar');
      if (beforeNut && afterNut) {
        const kpi = (lbl, bVal, aVal, unit, goodUp = false) => {
          const d = Math.round((aVal - bVal) * 10) / 10;
          const card = mk('div', 'fcm-kpi');
          card.append(
            mk('small', null, lbl),
            mk('strong', null, `${bVal}${unit} → ${aVal}${unit}`),
            mk('span', d === 0 ? 'fcp-note' : (goodUp ? d > 0 : d < 0) ? 'fcm-delta-up' : 'fcm-delta-dn', d === 0 ? 'No change' : `${d > 0 ? '+' : ''}${d}${unit} / serving`),
          );
          diffBar.append(card);
        };
        kpi('Calories', beforeNut.kcal, afterNut.kcal, ' kcal', false);
        kpi('Protein', beforeNut.protein, afterNut.protein, 'g', true);
        kpi('Carbs', beforeNut.carbs, afterNut.carbs, 'g', false);
        kpi('Fat', beforeNut.fat, afterNut.fat, 'g', false);
        kpi('Sodium', beforeNut.sodium, afterNut.sodium, 'mg', false);
      }

      // 2-column Swaps + Modified Ingredients & Steps
      const cols = mk('div', 'fcm-cols');

      const leftBox = mk('div', 'fcm-box');
      leftBox.append(mk('strong', null, `Intelligent Swaps Applied (${swaps.length})`));
      if (swaps.length) {
        const ul = mk('ul', 'fcm-swap-list');
        swaps.forEach((s) => {
          const li = mk('li', 'fcm-swap-item');
          li.append(mk('span', 'fcm-old', s.from), mk('span', 'fcm-new', '→ ' + s.to), mk('span', 'fcm-why', s.why));
          ul.append(li);
        });
        leftBox.append(ul);
      } else {
        leftBox.append(mk('p', 'fcp-note', 'Select one or more goals above (e.g. Add Protein + Dairy-Free) to see smart culinary swaps.'));
      }
      if (chefTips.length) {
        const tipsH = mk('strong', null, 'Chef Chemistry Notes');
        tipsH.style.display = 'block';
        tipsH.style.marginTop = '12px';
        const tUl = mk('ul', 'fcm-tips');
        chefTips.forEach((t) => tUl.append(mk('li', null, t)));
        leftBox.append(tipsH, tUl);
      }

      const rightBox = mk('div', 'fcm-box');
      rightBox.append(mk('strong', null, `Modified Recipe (${modifiedRecipe.ingredients.length} ingredients · ${modifiedRecipe.servings || 4} servings)`));
      const ingUl = mk('ul', 'fcc-ing-list');
      modifiedRecipe.ingredients.forEach((line) => ingUl.append(mk('li', null, '• ' + line)));
      rightBox.append(ingUl);

      cols.append(leftBox, rightBox);

      // Action footer
      const foot = mk('div', 'fcp-row');
      foot.style.marginTop = '4px';
      foot.append(
        btn('🍳 Cook Modified Recipe', 'fca-btn-primary', () => {
          close();
          if (window.FoodCraftCook) window.FoodCraftCook.openCookMode(modifiedRecipe);
        }),
        btn('🛒 Add to Shopping List', '', () => {
          try {
            const cur = JSON.parse(localStorage.getItem('foodcraft-shopping') || '[]');
            localStorage.setItem('foodcraft-shopping', JSON.stringify([...new Set([...cur, ...modifiedRecipe.ingredients])]));
            if (A() && A().showToast) A().showToast(`Added ${modifiedRecipe.ingredients.length} modified ingredient(s) to Shopping List.`);
          } catch {}
        }),
        btn('📋 Copy Recipe', '', () => {
          const text = [
            modifiedRecipe.title,
            '',
            'Ingredients:',
            ...modifiedRecipe.ingredients.map((x) => '- ' + x),
            '',
            'Directions:',
            ...modifiedRecipe.instructions.map((x, i) => `${i + 1}. ${x}`),
          ].join('\n');
          navigator.clipboard && navigator.clipboard.writeText(text).then(() => A() && A().showToast('Modified recipe copied to clipboard.'));
        }),
        mk('span', 'grow'),
        btn('Close', '', close),
      );

      win.append(head, goalBar, ...(protBar ? [protBar] : []), diffBar, cols, foot);
    }

    draw();
    document.body.append(back);
  }

  window.FoodCraftModifier = { openModifier, modifyRecipe, GOALS, COOKIE_DEMO, version: 1 };
})();
