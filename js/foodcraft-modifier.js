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
    { id: 'vegetarian', icon: '🥗', label: 'Vegetarian', desc: 'Meatless swaps for poultry, beef, pork, fish & meat broths (keeps dairy & eggs)' },
    { id: 'pescatarian', icon: '🐟', label: 'Pescatarian', desc: 'No beef, pork, or poultry — keeps fish, seafood (haddock, tilapia, salmon, imitation crab), dairy & eggs' },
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
      vegetarian: false,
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
      vegetarian: false,
      bakingAdd: ['⅓ cup unflavored egg white protein (poultry skipped for baking)'],
      savoryAdd: ['6 oz extra lean chicken breast, ground turkey, or wild salmon'],
      tip: 'Increasing lean meat/fish by ~35% adds ~35g complete protein to the batch.',
    },
  ];
  const PROT_KEY = 'foodcraft-modifier-protein-v1';
  const ALLOW_KEY = 'foodcraft-modifier-allow-v1';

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
      .fcm-ing-row{display:flex;align-items:center;gap:6px;padding:4px 6px;border-radius:7px;margin-bottom:3px;font-size:12.5px;background:var(--fc-surface,#fff);border:1px solid var(--fc-edge,#e5e0d5)}
      .fcm-ing-row.is-omitted{opacity:.55}
      .fcm-ing-row.is-omitted .fcm-ing-txt{text-decoration:line-through}
      .fcm-ing-row.is-swapped{border-color:var(--fc-accent,#1f6f54)}
      .fcm-ing-txt{flex:1;min-width:0;line-height:1.3}
      .fcm-mini{padding:2px 7px;border-radius:6px;border:1px solid var(--fc-edge,#ccc);background:var(--fc-subtle,#f3f0e8);color:var(--fc-ink,#1c1917);font:700 11px/1.2 inherit;cursor:pointer;white-space:nowrap}
      .fcm-mini:hover{border-color:var(--fc-accent,#1f6f54)}
      .fcm-mini.ok{background:#15803d;border-color:#15803d;color:#fff}
      .fcm-mini.no{background:#b91c1c;border-color:#b91c1c;color:#fff}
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
  function isProteinAllowed(src, { dairyFree, vegan, vegetarian }) {
    if (dairyFree && src.dairy) return false;
    if (vegan && !src.vegan) return false;
    if (vegetarian && src.vegetarian === false) return false;
    if (window.FoodCraftPro && window.FoodCraftPro.loadAllergies) {
      const alg = window.FoodCraftPro.loadAllergies().allergens || [];
      if (alg.includes('dairy') && src.dairy) return false;
      if ((alg.includes('peanuts') || alg.includes('treenuts')) && src.id === 'nutbutter') return false;
      if (alg.includes('soy') && src.id === 'soy') return false;
      if (alg.includes('eggs') && src.id === 'eggwhite') return false;
    }
    return true;
  }

  function modifyRecipe(recipe, goalIds = [], proteinSourceId = 'pea', allowListText = '', overrides = null) {
    const keepSet = (overrides && overrides.keep) || new Set();
    const omitSet = (overrides && overrides.omit) || new Set();
    const customMap = (overrides && overrides.custom) || new Map();
    const active = new Set(goalIds);
    const dairyFree = active.has('dairyfree') || active.has('vegan');
    const vegan = active.has('vegan');
    const pescatarian = active.has('pescatarian') && !vegan;
    const vegetarian = active.has('vegetarian') || vegan;
    const noLandMeat = vegetarian || pescatarian;
    const allowTerms = String(allowListText || '')
      .split(/[,;\n]+/)
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    const isAllowedException = (lineLow) => allowTerms.some((term) => lineLow.includes(term));
    const glutenFree = active.has('glutenfree');
    const lowCarb = active.has('lowcarb');
    const lowSodium = active.has('lowsodium');
    const addProtein = active.has('protein');
    const lighter = active.has('lighter');
    const baking = isBakingRecipe(recipe);

    let chosenProt = PROTEIN_SOURCES.find((p) => p.id === proteinSourceId) || PROTEIN_SOURCES[0];
    if (!isProteinAllowed(chosenProt, { dairyFree, vegan, vegetarian: vegetarian && !pescatarian })) {
      chosenProt = PROTEIN_SOURCES.find((p) => isProteinAllowed(p, { dairyFree, vegan, vegetarian: vegetarian && !pescatarian })) || PROTEIN_SOURCES[0];
    }

    const origIngs = (Array.isArray(recipe.ingredients) ? recipe.ingredients : []).map(ingText).filter(Boolean);
    const origSteps = Array.isArray(recipe.instructions) ? [...recipe.instructions] : [];

    const newIngs = [];
    const swaps = [];
    const stepRewrites = [];
    const chefTips = [];
    const ingRows = [];

    const recordSwap = (from, to, why, stepFrom, stepTo, idx) => {
      swaps.push({ from, to, why, idx });
      if (stepFrom && stepTo) stepRewrites.push([stepFrom, stepTo]);
    };

    for (let idx = 0; idx < origIngs.length; idx++) {
      const line = origIngs[idx];
      let cur = line;
      const low = cur.toLowerCase();

      if (omitSet.has(idx)) {
        swaps.push({ from: line, to: '(Omitted)', why: 'Marked NO by you', idx });
        ingRows.push({ idx, orig: line, final: line, status: 'omitted', why: 'Marked NO' });
        continue;
      }
      if (customMap.has(idx)) {
        const rep = customMap.get(idx);
        swaps.push({ from: line, to: rep, why: 'Custom swap by you', idx });
        newIngs.push(rep);
        ingRows.push({ idx, orig: line, final: rep, status: 'custom', why: 'Custom swap' });
        continue;
      }
      if (keepSet.has(idx) || isAllowedException(low)) {
        newIngs.push(cur);
        ingRows.push({ idx, orig: line, final: cur, status: keepSet.has(idx) ? 'kept' : 'ok', why: keepSet.has(idx) ? 'Kept OK by you' : '' });
        continue;
      }
      const swapsBefore = swaps.length;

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

      // 2. Vegetarian / Pescatarian / Vegan meat, broth & seafood swaps
      if (noLandMeat) {
        const curLow = cur.toLowerCase();
        const brothRx = pescatarian && !vegetarian
          ? /\b(chicken|beef|bone|pork|turkey)\s+(broth|stock|bouillon)\b/i
          : /\b(chicken|beef|bone|pork|turkey|seafood|fish)\s+(broth|stock|bouillon)\b/i;
        if (brothRx.test(curLow)) {
          const next = cur.replace(brothRx, 'vegetable $2');
          recordSwap(cur, next, 'Rich meatless vegetable broth swap', /\b(chicken|beef|bone|pork|turkey)\s+(broth|stock)\b/gi, 'vegetable $2');
          cur = next;
        } else if (/\b((diced\s+|shredded\s+|cooked\s+|rotisserie\s+|boneless\s+|skinless\s+)*(chicken(\s+breast|\s+thighs?)?|turkey(\s+breast)?|ground\s+turkey))\b/.test(curLow) && !/broth|stock|bouillon/.test(curLow)) {
          const next = cur.replace(/\b((diced\s+|shredded\s+|cooked\s+|rotisserie\s+|boneless\s+|skinless\s+)*(chicken(\s+breast|\s+thighs?)?|turkey(\s+breast)?|ground\s+turkey))\b/i, pescatarian ? 'fresh white fish (haddock/tilapia) or cubed tofu' : 'cubed extra-firm tofu or chickpeas');
          recordSwap(cur, next, pescatarian ? 'Pescatarian poultry swap' : 'Hearty meatless protein swap', /\b(rotisserie\s+)?(chicken|turkey)\b/gi, pescatarian ? 'white fish/tofu' : 'tofu/chickpeas');
          cur = next;
        } else if (/\b(bacon|pancetta|prosciutto)\b/.test(curLow)) {
          const next = cur.replace(/\b(bacon|pancetta|prosciutto)\b/i, 'smoked tempeh or crispy shiitake bacon');
          recordSwap(cur, next, 'Smoky meatless crunch', /\b(bacon|pancetta|prosciutto)\b/gi, 'smoked tempeh');
          cur = next;
        } else if (/\b((ground\s+)?beef|steak|roast\s+beef|pork(\s+chops?|\s+loin|\s+shoulder)?|sausage|ham|lamb|veal)\b/.test(curLow) && !/broth|stock|bouillon/.test(curLow)) {
          const next = cur.replace(/\b((ground\s+)?beef|steak|roast\s+beef|pork(\s+chops?|\s+loin|\s+shoulder)?|sausage|ham|lamb|veal)\b/i, 'cooked brown lentils, mushrooms, or plant-based ground');
          recordSwap(cur, next, 'Savory meatless swap with rich umami', /\b(ground\s+)?(beef|pork|sausage|ham|lamb|steak)\b/gi, 'lentils/mushrooms');
          cur = next;
        } else if (vegetarian && !pescatarian && /\b(salmon|haddock|tilapia|pollock|imitation\s+crab|shrimp|prawns?|tuna|cod|halibut|crab|lobster|scallops?|anchov(y|ies)|fish)\b/.test(curLow) && !/fish sauce/.test(curLow)) {
          const next = cur.replace(/\b(salmon|haddock|tilapia|pollock|imitation\s+crab|shrimp|prawns?|tuna|cod|halibut|crab|lobster|scallops?|anchov(y|ies)|fish)\b/i, 'marinated tofu, chickpeas, or hearts of palm');
          recordSwap(cur, next, 'Vegetarian seafood alternative', /\b(salmon|haddock|tilapia|shrimp|tuna|fish)\b/gi, 'marinated tofu');
          cur = next;
        } else if (vegetarian && !pescatarian && /\b(worcestershire\s+sauce|fish\s+sauce)\b/.test(curLow)) {
          const next = cur.replace(/\b(worcestershire\s+sauce|fish\s+sauce)\b/i, 'vegetarian Worcestershire or tamari');
          recordSwap(cur, next, 'Umami seasoning without anchovies/fish', /\b(worcestershire\s+sauce|fish\s+sauce)\b/gi, 'vegetarian Worcestershire');
          cur = next;
        } else if (/\bgelatin\b/.test(curLow)) {
          const next = cur.replace(/\bgelatin\b/i, 'agar-agar powder');
          recordSwap(cur, next, 'Plant-based gelling agent', /\bgelatin\b/gi, 'agar-agar');
          cur = next;
        } else if (/\blard\b/.test(curLow)) {
          const lardSwap = dairyFree ? 'vegan shortening or coconut oil' : 'unsalted butter or neutral oil';
          const next = cur.replace(/\blard\b/i, lardSwap);
          recordSwap(cur, next, 'Meatless fat swap', /\blard\b/gi, dairyFree ? 'vegan shortening' : 'butter');
          cur = next;
        }
      }

      // 2b. Vegan-only non-dairy swaps (eggs & honey)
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
      const changed = swaps.length > swapsBefore;
      if (changed) swaps[swaps.length - 1].idx = idx;
      ingRows.push({ idx, orig: line, final: cur, status: changed ? 'swapped' : 'ok', why: changed ? swaps[swaps.length - 1].why : '' });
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

    return { modifiedRecipe, swaps, chefTips, goalLabels, chosenProt, ingRows };
  }

  function openModifier(recipe, initialGoals = ['protein', 'dairyfree']) {
    let baseRecipe = recipe || (A() && A().state && (A().state.selectedRecipe || (A().state.recipes || [])[0])) || COOKIE_DEMO;
    const selectedGoals = new Set(initialGoals);
    let proteinSourceId = (function () { try { return localStorage.getItem(PROT_KEY) || 'pea'; } catch { return 'pea'; } })();
    let allowListText = (function () { try { return localStorage.getItem(ALLOW_KEY) || ''; } catch { return ''; } })();
    const overrides = { keep: new Set(), omit: new Set(), custom: new Map() };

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
      const { modifiedRecipe, swaps, chefTips, chosenProt, ingRows } = modifyRecipe(baseRecipe, [...selectedGoals], proteinSourceId, allowListText, overrides);
      proteinSourceId = chosenProt.id;
      const dairyFree = selectedGoals.has('dairyfree') || selectedGoals.has('vegan');
      const vegan = selectedGoals.has('vegan');
      const pescatarian = selectedGoals.has('pescatarian') && !vegan;
      const vegetarian = (selectedGoals.has('vegetarian') || vegan) && !pescatarian;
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
        headBtns.append(btn('🍪 Try on Cookies', 'fca-btn-sm', () => {
          baseRecipe = COOKIE_DEMO;
          overrides.keep.clear();
          overrides.omit.clear();
          overrides.custom.clear();
          draw();
        }));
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
          const allowed = isProteinAllowed(src, { dairyFree, vegan, vegetarian });
          const pBtn = mk('button', 'fcm-prot-pill' + (chosenProt.id === src.id ? ' active' : ''), src.label);
          pBtn.type = 'button';
          pBtn.disabled = !allowed;
          pBtn.title = allowed ? src.tags : `${src.label} — excluded by ${vegan ? 'Vegan' : vegetarian && src.vegetarian === false ? 'Vegetarian' : 'Dairy-Free'}`;
          pBtn.onclick = () => {
            proteinSourceId = src.id;
            try { localStorage.setItem(PROT_KEY, src.id); } catch {}
            draw();
          };
          protBar.append(pBtn);
        });
      }

      // Personal exceptions bar (e.g., "haddock, tilapia, salmon, imitation crab")
      const allowBar = mk('div', 'fcm-prot-bar');
      allowBar.append(mk('span', 'fcp-note', 'Allow exceptions (keep as-is):'));
      const allowInput = mk('input');
      allowInput.type = 'text';
      allowInput.value = allowListText;
      allowInput.placeholder = 'e.g. haddock, tilapia, salmon, imitation crab';
      allowInput.style.cssText = 'flex:1;min-width:220px;padding:4px 9px;border-radius:7px;border:1px solid var(--fc-edge,#ccc);background:var(--fc-surface,#fff);color:var(--fc-ink,#1c1917);font:12px inherit';
      allowInput.onchange = () => {
        allowListText = allowInput.value.trim();
        try { localStorage.setItem(ALLOW_KEY, allowListText); } catch {}
        draw();
      };
      const applyAllow = btn('Apply', 'fca-btn-sm', () => {
        allowListText = allowInput.value.trim();
        try { localStorage.setItem(ALLOW_KEY, allowListText); } catch {}
        draw();
      });
      allowBar.append(allowInput, applyAllow);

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
      rightBox.append(
        mk('strong', null, `Ingredients Checklist (${modifiedRecipe.ingredients.length} active · ${modifiedRecipe.servings || 4} servings)`),
        mk('div', 'fcp-note', 'Click ✓ OK to keep an ingredient, ✕ NO to omit it, or ✎ to type a custom swap.'),
      );
      const ingUl = mk('ul', 'fcc-ing-list');
      ingUl.style.marginTop = '8px';
      ingRows.forEach((row) => {
        const li = mk('li', 'fcm-ing-row' + (row.status === 'omitted' ? ' is-omitted' : row.status === 'swapped' || row.status === 'custom' ? ' is-swapped' : ''));
        const txt = mk('span', 'fcm-ing-txt');
        if (row.status === 'swapped' || row.status === 'custom') {
          txt.append(mk('span', 'fcm-old', row.orig), mk('span', 'fcm-new', '→ ' + row.final));
        } else {
          txt.textContent = row.final;
        }
        const okBtn = mk('button', 'fcm-mini' + (row.status === 'ok' || row.status === 'kept' ? ' ok' : ''), row.status === 'swapped' ? '✓ Keep' : '✓ OK');
        okBtn.type = 'button';
        okBtn.title = row.status === 'swapped' ? 'Override goal and keep original ingredient' : 'Keep this ingredient';
        okBtn.onclick = () => {
          overrides.omit.delete(row.idx);
          overrides.custom.delete(row.idx);
          if (row.status === 'swapped') overrides.keep.add(row.idx);
          else if (row.status === 'kept') overrides.keep.delete(row.idx);
          draw();
        };
        const noBtn = mk('button', 'fcm-mini' + (row.status === 'omitted' ? ' no' : ''), '✕ NO');
        noBtn.type = 'button';
        noBtn.title = row.status === 'omitted' ? 'Restore ingredient' : 'Remove / omit this ingredient';
        noBtn.onclick = () => {
          if (overrides.omit.has(row.idx)) {
            overrides.omit.delete(row.idx);
          } else {
            overrides.keep.delete(row.idx);
            overrides.custom.delete(row.idx);
            overrides.omit.add(row.idx);
          }
          draw();
        };
        const swapBtn = mk('button', 'fcm-mini', '✎');
        swapBtn.type = 'button';
        swapBtn.title = 'Enter a custom swap for this ingredient';
        swapBtn.onclick = () => {
          const val = window.prompt(`Swap "${row.orig}" with (leave blank to reset):`, row.status === 'custom' ? row.final : row.final);
          if (val == null) return;
          overrides.omit.delete(row.idx);
          overrides.keep.delete(row.idx);
          if (val.trim()) overrides.custom.set(row.idx, val.trim());
          else overrides.custom.delete(row.idx);
          draw();
        };
        li.append(txt, okBtn, noBtn, swapBtn);
        ingUl.append(li);
      });
      // Also show any added protein lines at the bottom
      const addedCount = modifiedRecipe.ingredients.length - ingRows.filter((r) => r.status !== 'omitted').length;
      if (addedCount > 0) {
        modifiedRecipe.ingredients.slice(modifiedRecipe.ingredients.length - addedCount).forEach((extra) => {
          const li = mk('li', 'fcm-ing-row is-swapped');
          li.append(mk('span', 'fcm-ing-txt fcm-new', '+ ' + extra));
          ingUl.append(li);
        });
      }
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

      win.append(head, goalBar, ...(protBar ? [protBar] : []), allowBar, diffBar, cols, foot);
    }

    draw();
    document.body.append(back);
  }

  window.FoodCraftModifier = { openModifier, modifyRecipe, GOALS, COOKIE_DEMO, version: 1 };
})();
