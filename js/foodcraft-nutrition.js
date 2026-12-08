/* FoodCraft USDA / FDA Nutrition Facts Engine & Custom USDA Importer.
   100% browser-local, zero cloud APIs. Uses public-domain USDA FoodData Central
   per-100g values and official FDA Daily Values (2,000 kcal reference diet). */
(function () {
  'use strict';

  const CUSTOM_KEY = 'foodcraft-usda-custom-v1';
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

  // Official FDA Daily Values (2020+ label standard, 2,000 kcal reference)
  const FDA_DV = {
    fat: 78,        // g
    satFat: 20,     // g
    chol: 300,      // mg
    sodium: 2300,   // mg
    carbs: 275,     // g
    fiber: 28,      // g
    protein: 50,    // g
  };

  // Curated public-domain USDA FoodData Central (SR Legacy / Foundation) per 100g:
  // [keywords, kcal, protein(g), carbs(g), fat(g), satFat(g), fiber(g), sugar(g), sodium(mg), chol(mg), defaultPieceGrams]
  const USDA_CORE = [
    // Poultry & Meat
    ['ground turkey|lean ground turkey|turkey', 148, 19.7, 0, 7.7, 2.1, 0, 0, 71, 74, 113],
    ['chicken breast|chicken', 165, 31.0, 0, 3.6, 1.0, 0, 0, 74, 85, 170],
    ['chicken thigh', 209, 26.0, 0, 10.9, 3.0, 0, 0, 84, 95, 115],
    ['ground beef|beef|steak|sirloin|chuck', 217, 26.1, 0, 11.8, 4.6, 0, 0, 66, 78, 170],
    ['pork chop|pork loin|pork|tenderloin', 195, 27.3, 0, 8.7, 3.0, 0, 0, 62, 80, 150],
    ['bacon', 541, 37.0, 1.4, 41.8, 13.7, 0, 0, 1717, 110, 12],
    ['sausage|italian sausage|chorizo', 301, 14.0, 2.0, 26.5, 9.2, 0, 0.5, 810, 68, 75],
    ['ham', 145, 20.9, 1.5, 5.5, 1.8, 0, 1.2, 1203, 53, 56],
    ['lamb', 258, 25.6, 0, 16.5, 6.9, 0, 0, 72, 97, 150],
    // Fish & Seafood
    ['wild salmon|salmon fillet|salmon', 182, 25.4, 0, 8.1, 1.3, 0, 0, 56, 63, 170],
    ['tuna', 132, 28.2, 0, 1.3, 0.3, 0, 0, 47, 45, 140],
    ['shrimp|prawn', 99, 24.0, 0.2, 0.3, 0.1, 0, 0, 111, 189, 15],
    ['cod|tilapia|halibut|white fish|fish', 105, 22.8, 0, 0.9, 0.2, 0, 0, 78, 55, 150],
    // Eggs, Tofu & Legumes
    ['egg|eggs', 143, 12.6, 0.7, 9.5, 3.1, 0, 0.4, 142, 372, 50],
    ['tofu|silken tofu|firm tofu', 76, 8.1, 1.9, 4.8, 0.7, 0.3, 0.6, 7, 0, 100],
    ['tempeh', 192, 20.3, 7.6, 10.8, 2.5, 0, 0, 9, 0, 100],
    ['red split lentils|red lentils|lentils|lentil', 352, 24.6, 63.4, 1.1, 0.2, 10.7, 2.0, 6, 0, 192],
    ['chickpea|chickpeas|garbanzo', 164, 8.9, 27.4, 2.6, 0.3, 7.6, 4.8, 24, 0, 164],
    ['black beans|kidney beans|pinto beans|white beans|beans', 132, 8.9, 23.7, 0.5, 0.1, 8.7, 0.3, 12, 0, 172],
    ['edamame', 121, 11.9, 8.9, 5.2, 0.6, 5.2, 2.2, 6, 0, 155],
    // Dairy & Plant Milks
    ['unsalted butter|butter', 717, 0.9, 0.1, 81.1, 51.4, 0, 0.1, 11, 215, 14],
    ['salted butter', 717, 0.9, 0.1, 81.1, 51.4, 0, 0.1, 643, 215, 14],
    ['light coconut milk|coconut milk', 154, 1.6, 2.8, 15.0, 13.2, 0, 1.5, 15, 0, 240],
    ['heavy cream|whipping cream|cream', 340, 2.8, 2.7, 36.1, 23.0, 0, 2.9, 27, 114, 15],
    ['whole milk|milk', 61, 3.2, 4.8, 3.3, 1.9, 0, 5.1, 43, 10, 244],
    ['greek yogurt|yogurt', 59, 10.2, 3.6, 0.4, 0.1, 0, 3.2, 36, 5, 170],
    ['parmesan|parmigiano', 431, 38.5, 4.1, 28.6, 17.3, 0, 0.9, 1529, 86, 28],
    ['cheddar|mozzarella|feta|cheese|gouda|swiss', 350, 24.0, 2.2, 27.0, 16.5, 0, 0.5, 650, 88, 28],
    ['cream cheese', 342, 5.9, 4.1, 34.2, 19.3, 0, 3.2, 321, 110, 28],
    ['sour cream', 198, 2.4, 4.6, 19.4, 10.1, 0, 3.4, 31, 59, 30],
    // Grains, Pasta & Baking
    ['ramen|ramen noodles|noodles|pasta|spaghetti|penne|macaroni', 371, 13.0, 74.7, 1.5, 0.3, 3.2, 2.7, 6, 0, 85],
    ['rice|jasmine rice|basmati rice|white rice|brown rice', 365, 7.1, 80.0, 0.7, 0.2, 1.3, 0.1, 5, 0, 185],
    ['quinoa', 368, 14.1, 64.2, 6.1, 0.7, 7.0, 0, 5, 0, 170],
    ['oats|oatmeal|rolled oats', 389, 16.9, 66.3, 6.9, 1.2, 10.6, 0, 2, 0, 81],
    ['flour|all-purpose flour|wheat flour', 364, 10.3, 76.3, 1.0, 0.2, 2.7, 0.3, 2, 0, 125],
    ['bread|sourdough|baguette|toast|bun|tortilla', 265, 9.0, 49.0, 3.2, 0.7, 2.7, 5.0, 491, 0, 35],
    ['breadcrumbs|panko', 395, 13.4, 72.0, 5.3, 1.2, 4.5, 6.2, 732, 0, 60],
    ['cornstarch', 381, 0.3, 91.3, 0.1, 0, 0.9, 0, 9, 0, 8],
    // Vegetables
    ['asparagus', 20, 2.2, 3.9, 0.1, 0, 2.1, 1.9, 2, 0, 225],
    ['baby spinach|spinach', 23, 2.9, 3.6, 0.4, 0.1, 2.2, 0.4, 79, 0, 30],
    ['butter lettuce|lettuce|romaine|greens', 13, 1.4, 2.2, 0.2, 0, 1.1, 0.9, 5, 0, 160],
    ['shredded cabbage|cabbage|coleslaw', 25, 1.3, 5.8, 0.1, 0, 2.5, 3.2, 18, 0, 90],
    ['zucchini|courgette', 17, 1.2, 3.1, 0.3, 0.1, 1.0, 2.5, 8, 0, 196],
    ['broccoli', 34, 2.8, 6.6, 0.4, 0, 2.6, 1.7, 33, 0, 91],
    ['cauliflower', 25, 1.9, 5.0, 0.3, 0.1, 2.0, 1.9, 30, 0, 107],
    ['garlic|cloves garlic', 149, 6.4, 33.1, 0.5, 0.1, 2.1, 1.0, 17, 0, 4],
    ['onion|red onion|yellow onion|shallot|scallion|green onion', 40, 1.1, 9.3, 0.1, 0, 1.7, 4.2, 4, 0, 110],
    ['tomato|tomatoes|cherry tomatoes|crushed tomatoes|tomato paste', 18, 0.9, 3.9, 0.2, 0, 1.2, 2.6, 5, 0, 123],
    ['potato|potatoes|sweet potato', 77, 2.0, 17.5, 0.1, 0, 2.2, 0.8, 6, 0, 173],
    ['carrot|carrots', 41, 0.9, 9.6, 0.2, 0, 2.8, 4.7, 69, 0, 61],
    ['celery', 14, 0.7, 3.0, 0.2, 0, 1.6, 1.3, 80, 0, 40],
    ['bell pepper|red pepper|green pepper|jalapeno|chili pepper', 31, 1.0, 6.0, 0.3, 0, 2.1, 4.2, 4, 0, 119],
    ['mushroom|mushrooms|shiitake|cremini', 22, 3.1, 3.3, 0.3, 0, 1.0, 2.0, 5, 0, 70],
    ['corn|sweet corn', 86, 3.3, 18.7, 1.4, 0.2, 2.0, 6.3, 15, 0, 154],
    ['peas|green peas', 81, 5.4, 14.5, 0.4, 0.1, 5.7, 5.7, 5, 0, 145],
    ['avocado', 160, 2.0, 8.5, 14.7, 2.1, 6.7, 0.7, 7, 0, 150],
    ['cucumber', 15, 0.7, 3.6, 0.1, 0, 0.5, 1.7, 2, 0, 200],
    ['kale', 49, 4.3, 8.8, 0.9, 0.1, 3.6, 2.3, 38, 0, 67],
    ['ginger|grated ginger', 80, 1.8, 17.8, 0.8, 0.2, 2.0, 1.7, 13, 0, 12],
    // Fruits
    ['lemon|lime', 29, 1.1, 9.3, 0.3, 0, 2.8, 2.5, 2, 0, 58],
    ['apple', 52, 0.3, 13.8, 0.2, 0, 2.4, 10.4, 1, 0, 182],
    ['banana', 89, 1.1, 22.8, 0.3, 0.1, 2.6, 12.2, 1, 0, 118],
    ['berries|blueberries|strawberries|raspberries', 45, 0.7, 11.0, 0.3, 0, 2.4, 7.0, 1, 0, 148],
    ['orange', 47, 0.9, 11.8, 0.1, 0, 2.4, 9.4, 0, 0, 131],
    // Oils, Nuts & Seeds
    ['olive oil|extra virgin olive oil|vegetable oil|canola oil|avocado oil|sesame oil|coconut oil|oil', 884, 0, 0, 100.0, 13.8, 0, 0, 2, 0, 14],
    ['almonds|walnuts|pecans|cashews|peanuts|pine nuts|nuts', 580, 20.0, 21.0, 50.0, 6.2, 9.0, 4.0, 4, 0, 28],
    ['peanut butter|almond butter|tahini', 588, 25.0, 20.0, 50.0, 10.0, 6.0, 9.0, 429, 0, 16],
    ['sesame seeds|chia|flax|mustard seeds|cumin seeds', 573, 17.7, 23.4, 49.7, 7.0, 11.8, 0.3, 11, 0, 9],
    // Broths, Sauces, Condiments & Seasonings
    ['vegetable broth|chicken broth|beef broth|broth|stock', 12, 0.6, 1.6, 0.3, 0, 0, 0.6, 360, 0, 240],
    ['low-sodium tamari|low-sodium soy sauce', 53, 8.1, 4.9, 0.1, 0, 0.8, 0.4, 3330, 0, 16],
    ['tamari|soy sauce', 53, 8.1, 4.9, 0.6, 0.1, 0.8, 0.4, 5493, 0, 16],
    ['white miso|miso paste|miso', 199, 11.7, 26.5, 6.0, 0.9, 5.4, 6.2, 3728, 0, 17],
    ['gochujang|chili paste|sriracha|hot sauce', 210, 4.5, 44.0, 1.5, 0.2, 4.0, 22.0, 2400, 0, 17],
    ['rice vinegar|balsamic vinegar|apple cider vinegar|vinegar', 18, 0, 0.5, 0, 0, 0, 0.4, 2, 0, 15],
    ['honey|maple syrup', 304, 0.3, 82.4, 0, 0, 0.2, 82.1, 4, 0, 21],
    ['sugar|brown sugar|granulated sugar', 387, 0, 100.0, 0, 0, 0, 99.8, 1, 0, 12],
    ['mayonnaise|mayo', 680, 1.0, 0.6, 74.9, 11.7, 0, 0.6, 635, 42, 14],
    ['mustard|dijon', 66, 4.4, 5.3, 4.0, 0.2, 3.3, 0.9, 1135, 0, 15],
    ['ketchup|bbq sauce', 112, 1.3, 27.4, 0.1, 0, 0.3, 22.8, 907, 0, 17],
    ['sea salt|kosher salt|salt', 0, 0, 0, 0, 0, 0, 0, 38758, 0, 6],
    ['black pepper|turmeric|cumin|paprika|cinnamon|oregano|basil|thyme|parsley|cilantro|rosemary|chili powder|curry', 280, 10.0, 58.0, 6.0, 1.5, 25.0, 2.0, 45, 0, 3],
    ['chocolate|cocoa|chocolate chips|dairy-free dark chocolate chips', 546, 4.9, 61.0, 31.3, 18.5, 7.0, 48.0, 24, 8, 170],
    // Protein Powders & Dairy-Free / Low-Carb Baking Swaps (USDA Foundation/Branded medians per 100g)
    ['plant protein powder|pea protein|whey protein powder|whey protein isolate|soy protein isolate|protein powder', 385, 78.0, 8.0, 4.5, 1.0, 3.0, 2.0, 650, 0, 110],
    ['collagen peptides|collagen', 360, 90.0, 0, 0, 0, 0, 0, 250, 0, 90],
    ['egg white protein|egg whites|liquid egg whites', 382, 81.1, 4.5, 0, 0, 0, 0, 1280, 0, 90],
    ['hemp protein|pumpkin seed|hemp hearts', 553, 31.6, 8.7, 48.8, 4.6, 4.0, 1.5, 5, 0, 100],
    ['vegan plant butter|vegan butter|plant butter', 710, 0, 0, 79.0, 24.0, 0, 0, 520, 0, 227],
    ['soy milk|unsweetened soy milk', 33, 3.3, 1.7, 1.6, 0.2, 0.4, 0.4, 38, 0, 240],
    ['almond milk|oat milk|plant milk', 17, 0.6, 1.2, 1.2, 0.1, 0.3, 0, 68, 0, 240],
    ['almond flour|blanched almond flour', 571, 21.4, 21.4, 50.0, 3.6, 10.7, 3.6, 0, 0, 96],
    ['monk fruit|erythritol', 0, 0, 0, 0, 0, 0, 0, 0, 0, 12],
    ['flax egg|ground flax|flaxseed', 534, 18.3, 28.9, 42.2, 3.7, 27.3, 1.6, 30, 0, 7],
    ['nutritional yeast', 325, 50.0, 35.0, 5.0, 0, 20.0, 0, 50, 0, 15],
    ['applesauce|unsweetened applesauce', 42, 0.2, 11.3, 0.1, 0, 1.1, 9.4, 2, 0, 244],
  ];

  function loadCustom() {
    try {
      const raw = JSON.parse(localStorage.getItem(CUSTOM_KEY) || '[]');
      return Array.isArray(raw) ? raw : [];
    } catch { return []; }
  }
  function saveCustom(list) {
    try { localStorage.setItem(CUSTOM_KEY, JSON.stringify(list)); } catch {}
  }

  function allFoods() {
    const custom = loadCustom().map((c) => ({
      name: c.name,
      patterns: String(c.name || '').toLowerCase().split('|').map((s) => s.trim()).filter(Boolean),
      kcal: Number(c.kcal) || 0,
      protein: Number(c.protein) || 0,
      carbs: Number(c.carbs) || 0,
      fat: Number(c.fat) || 0,
      satFat: Number(c.satFat) || 0,
      fiber: Number(c.fiber) || 0,
      sugar: Number(c.sugar) || 0,
      sodium: Number(c.sodium) || 0,
      chol: Number(c.chol) || 0,
      pieceG: Number(c.pieceG) || 100,
      custom: true,
    }));
    const core = USDA_CORE.map(([kw, kcal, protein, carbs, fat, satFat, fiber, sugar, sodium, chol, pieceG]) => {
      const pats = kw.split('|');
      return { name: pats[0], patterns: pats, kcal, protein, carbs, fat, satFat, fiber, sugar, sodium, chol, pieceG, custom: false };
    });
    return [...custom, ...core];
  }

  function ingToText(raw) {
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

  function parseQty(str) {
    const m = String(str).trim().match(/^(\d+\s+\d+\/\d+|\d+\/\d+|\d+(?:\.\d+)?)/);
    if (!m) return { qty: 1, rest: str };
    const s = m[1].trim();
    let qty = 1;
    if (/^\d+\s+\d+\/\d+$/.test(s)) {
      const [w, f] = s.split(/\s+/);
      const [n, d] = f.split('/');
      qty = Number(w) + Number(n) / Number(d);
    } else if (/^\d+\/\d+$/.test(s)) {
      const [n, d] = s.split('/');
      qty = Number(n) / Number(d);
    } else {
      qty = Number(s);
    }
    return { qty: Number.isFinite(qty) && qty > 0 ? qty : 1, rest: str.slice(m[0].length).trim() };
  }

  function estimateGrams(qty, rest, food) {
    const low = rest.toLowerCase();
    // Check explicit weight/volume units
    if (/^(kg|kilograms?)\b/.test(low)) return qty * 1000;
    if (/^(g|grams?)\b/.test(low)) return qty;
    if (/^(lbs?|pounds?)\b/.test(low)) return qty * 453.6;
    if (/^(oz|ounces?)\b/.test(low)) return qty * 28.35;
    if (/^(ml|milliliters?)\b/.test(low)) return qty;
    if (/^(l|liters?)\b/.test(low)) return qty * 1000;
    if (/^(cups?|c\.)\b/.test(low)) {
      // Density adjustment for leafy greens vs liquids/grains
      if (/spinach|lettuce|kale|cabbage|greens/.test(low)) return qty * 45;
      return qty * Math.min(240, Math.max(120, food.pieceG || 180));
    }
    if (/^(tbsp|tablespoons?)\b/.test(low)) return qty * 15;
    if (/^(tsp|teaspoons?)\b/.test(low)) return qty * 5;
    if (/^(cans?)\b/.test(low)) return qty * 400;
    if (/^(cloves?)\b/.test(low)) return qty * 4;
    if (/^(heads?)\b/.test(low)) return qty * 160;
    if (/^(bunch|bunches)\b/.test(low)) return qty * 225;
    if (/^(pinch|dash)\b/.test(low)) return qty * 0.5;
    if (/^(fillets?)\b/.test(low)) return qty * 170;
    if (/^(slices?)\b/.test(low)) return qty * 28;
    // Check parenthesized weight e.g. "(14 oz)" or "(6 oz)"
    const paren = low.match(/\((\d+(?:\.\d+)?)\s*(oz|g|lb)\)/);
    if (paren) {
      const v = Number(paren[1]);
      const u = paren[2];
      return qty * (u === 'oz' ? v * 28.35 : u === 'lb' ? v * 453.6 : v);
    }
    return qty * (food.pieceG || 100);
  }

  function matchFood(line, foods) {
    const low = line.toLowerCase();
    let best = null;
    let bestLen = 0;
    for (const f of foods) {
      for (const p of f.patterns) {
        if (low.includes(p) && p.length > bestLen) {
          best = f;
          bestLen = p.length;
        }
      }
    }
    return best;
  }

  const _analysisCache = new Map();

  function analyzeRecipe(recipe, scale = 1) {
    const cacheKey = recipe && (recipe.id || recipe.checksum || recipe.title)
      ? `${recipe.id || recipe.checksum || recipe.title}|${scale}|${loadCustom().length}`
      : null;
    if (cacheKey && _analysisCache.has(cacheKey)) return _analysisCache.get(cacheKey);

    const foods = allFoods();
    const ings = Array.isArray(recipe?.ingredients) ? recipe.ingredients : [];
    const servings = Math.max(1, Math.round((Number(recipe?.servings) || 2) * scale));
    const totals = { kcal: 0, protein: 0, carbs: 0, fat: 0, satFat: 0, fiber: 0, sugar: 0, sodium: 0, chol: 0 };
    const breakdown = [];
    let matched = 0;

    for (const raw of ings) {
      const line = ingToText(raw);
      if (!line) continue;
      const food = matchFood(line, foods);
      if (!food) {
        breakdown.push({ line, matched: false, food: null, grams: 0, kcal: 0, sodium: 0, protein: 0 });
        continue;
      }
      matched += 1;
      const { qty, rest } = parseQty(line);
      const grams = Math.round(estimateGrams(qty * scale, rest, food));
      const mult = grams / 100;
      const item = {
        line,
        matched: true,
        food: food.name,
        grams,
        kcal: food.kcal * mult,
        protein: food.protein * mult,
        carbs: food.carbs * mult,
        fat: food.fat * mult,
        satFat: food.satFat * mult,
        fiber: food.fiber * mult,
        sugar: food.sugar * mult,
        sodium: food.sodium * mult,
        chol: food.chol * mult,
      };
      for (const k of Object.keys(totals)) totals[k] += item[k];
      breakdown.push(item);
    }

    const perServing = {};
    for (const k of Object.keys(totals)) perServing[k] = Math.round((totals[k] / servings) * 10) / 10;
    perServing.kcal = Math.round(totals.kcal / servings);
    perServing.sodium = Math.round(totals.sodium / servings);
    perServing.chol = Math.round(totals.chol / servings);

    const result = { servings, matched, totalIngs: ings.length, totals, perServing, breakdown };
    if (cacheKey) _analysisCache.set(cacheKey, result);
    return result;
  }

  function cardSummary(recipe) {
    const a = analyzeRecipe(recipe, 1);
    const p = a.perServing;
    if (!a.matched) return null;
    const carbPct = dvPct(p.carbs, FDA_DV.carbs);
    const fatPct = dvPct(p.fat, FDA_DV.fat);
    const sodPct = dvPct(p.sodium, FDA_DV.sodium);
    const fibPct = dvPct(p.fiber, FDA_DV.fiber);
    const mealHint = [];
    if (p.protein >= 25) mealHint.push('High-Protein');
    else if (p.carbs <= 15 && p.kcal > 80) mealHint.push('Low-Carb');
    if (p.kcal > 0 && p.kcal <= 400) mealHint.push('Light');
    if (p.sodium >= 800) mealHint.push('High-Sodium');
    else if (p.sodium > 0 && p.sodium <= 300) mealHint.push('Low-Sodium');
    return {
      topTag: `${p.kcal} kcal · ${p.protein}g P`,
      mealHint: mealHint.slice(0, 2).join(' · '),
      factsLine: `Carbs ${p.carbs}g (${carbPct} DV) · Fat ${p.fat}g (${fatPct} DV) · Sodium ${p.sodium}mg (${sodPct} DV) · Fiber ${p.fiber}g (${fibPct} DV)`,
      analysis: a,
    };
  }

  /* ------------------------------------------------ Styles */
  if (document.head && !document.getElementById('fcn-css')) {
    const st = mk('style');
    st.id = 'fcn-css';
    st.textContent = `
      .fcn-pills{display:flex;flex-wrap:wrap;gap:6px;margin:8px 0}
      .fcn-pill{font-size:12px;font-weight:700;padding:3px 9px;border-radius:999px;background:var(--fc-subtle,#f0ece3);border:1px solid var(--fc-edge,#ddd);color:var(--fc-ink,#1c1917)}
      .fcn-pill.kcal{background:var(--fc-accent-soft,#dcfce7);border-color:var(--fc-accent,#1f6f54);color:var(--fc-accent-text,#14532d)}
      /* Authentic FDA Nutrition Facts Label */
      .fda-label{width:280px;max-width:100%;background:#ffffff;color:#111111;border:2px solid #111111;padding:8px 10px;font-family:"Helvetica Neue",Helvetica,Arial,sans-serif;line-height:1.25;border-radius:4px}
      .fda-title{font-size:24px;font-weight:900;letter-spacing:-.02em;margin:0;border-bottom:1px solid #111;padding-bottom:2px}
      .fda-serv{font-size:12px;margin:4px 0 2px;display:flex;justify-content:space-between;font-weight:700}
      .fda-bar-lg{height:10px;background:#111;margin:4px 0}
      .fda-bar-md{height:5px;background:#111;margin:4px 0}
      .fda-cal-row{display:flex;justify-content:space-between;align-items:baseline;font-weight:900}
      .fda-cal-row span{font-size:16px}.fda-cal-row strong{font-size:30px}
      .fda-dv-head{text-align:right;font-size:11px;font-weight:700;border-bottom:1px solid #111;padding:2px 0}
      .fda-row{display:flex;justify-content:space-between;font-size:12px;padding:3px 0;border-bottom:1px solid #bbb}
      .fda-row.indent{padding-left:14px}
      .fda-row b{font-weight:800}
      .fda-foot{font-size:10px;color:#444;margin-top:6px;line-height:1.3}
      .fcn-details{margin-top:10px}
      .fcn-details summary{cursor:pointer;font-size:13px;font-weight:700;color:var(--fc-accent,#1f6f54)}
      .fcn-panel{display:flex;flex-wrap:wrap;gap:14px;align-items:flex-start;margin-top:10px}
      .fcn-table{flex:1;min-width:240px;border-collapse:collapse;font-size:12px}
      .fcn-table th,.fcn-table td{padding:4px 6px;border-bottom:1px solid var(--fc-edge,#ddd);text-align:left}
      .fcn-table td.num,.fcn-table th.num{text-align:right}
      /* True 50/50 split table: Left half = original Diet letters, Right half = FDA Nutrition Facts */
      .fct-row:has(.fci-facts){display:grid !important;grid-template-columns:1fr 1fr;align-items:center;gap:0;padding:3px 0;border-top:1px solid rgba(0,0,0,.16);border-bottom:1px solid rgba(0,0,0,.16);margin:2px 0}
      .fct-row:has(.fci-facts) > .fct-cell.fct-diets{padding-right:8px;min-width:0;display:flex;align-items:center}
      .fci-diets-stack{display:flex;flex-direction:column;gap:2px;min-width:0}
      .fct-row:has(.fci-facts) > .fct-cell.fct-facts{padding-left:8px;border-left:1px solid rgba(0,0,0,.16);min-width:0;display:flex;align-items:center}
      .fci-facts{display:flex;flex-wrap:wrap;align-items:center;justify-content:flex-start;text-align:left;gap:2px 6px;font-family:"JetBrains Mono","Plus Jakarta Sans",sans-serif;font-size:9px;line-height:1.25;color:var(--p-ink,#2b2b2b);opacity:.92}
      .fci-facts-hint{font-family:"JetBrains Mono","Plus Jakarta Sans",sans-serif;font-size:9px;font-weight:700;color:#1f6f54;letter-spacing:.02em;line-height:1.2}
    `;
    document.head.append(st);
  }

  function dvPct(val, dv) {
    return dv > 0 ? Math.round((val / dv) * 100) + '%' : '';
  }

  function renderFdaLabel(analysis) {
    const p = analysis.perServing;
    const box = mk('div', 'fda-label');
    box.append(
      mk('div', 'fda-title', 'Nutrition Facts'),
      (() => {
        const s = mk('div', 'fda-serv');
        s.append(mk('span', null, `${analysis.servings} serving${analysis.servings === 1 ? '' : 's'} per recipe`), mk('span', null, 'Per serving'));
        return s;
      })(),
      mk('div', 'fda-bar-lg'),
      (() => {
        const c = mk('div', 'fda-cal-row');
        c.append(mk('span', null, 'Calories'), mk('strong', null, String(p.kcal)));
        return c;
      })(),
      mk('div', 'fda-bar-md'),
      mk('div', 'fda-dv-head', '% Daily Value*'),
    );

    const row = (label, valText, dv, bold = true, indent = false) => {
      const r = mk('div', 'fda-row' + (indent ? ' indent' : ''));
      const left = mk('span');
      if (bold) left.append(mk('b', null, label + ' '), document.createTextNode(valText));
      else left.textContent = label + ' ' + valText;
      r.append(left, mk('b', null, dv || ''));
      box.append(r);
    };

    row('Total Fat', `${p.fat}g`, dvPct(p.fat, FDA_DV.fat), true);
    row('Saturated Fat', `${p.satFat}g`, dvPct(p.satFat, FDA_DV.satFat), false, true);
    row('Cholesterol', `${p.chol}mg`, dvPct(p.chol, FDA_DV.chol), true);
    row('Sodium', `${p.sodium}mg`, dvPct(p.sodium, FDA_DV.sodium), true);
    row('Total Carbohydrate', `${p.carbs}g`, dvPct(p.carbs, FDA_DV.carbs), true);
    row('Dietary Fiber', `${p.fiber}g`, dvPct(p.fiber, FDA_DV.fiber), false, true);
    row('Total Sugars', `${p.sugar}g`, '', false, true);
    row('Protein', `${p.protein}g`, dvPct(p.protein, FDA_DV.protein), true);

    box.append(
      mk('div', 'fda-bar-lg'),
      mk('div', 'fda-foot', `* % Daily Values are based on a 2,000 calorie FDA reference diet. Computed locally from USDA FoodData Central (${analysis.matched}/${analysis.totalIngs} ingredients matched).`),
    );
    return box;
  }

  function renderNutritionWidget(recipe, scale = 1) {
    const analysis = analyzeRecipe(recipe, scale);
    const p = analysis.perServing;
    const wrap = mk('div', 'fcn-widget');

    const pills = mk('div', 'fcn-pills');
    pills.append(
      mk('span', 'fcn-pill kcal', `${p.kcal} kcal / serving`),
      mk('span', 'fcn-pill', `Protein ${p.protein}g`),
      mk('span', 'fcn-pill', `Carbs ${p.carbs}g`),
      mk('span', 'fcn-pill', `Fat ${p.fat}g`),
      mk('span', 'fcn-pill', `Sodium ${p.sodium}mg (${dvPct(p.sodium, FDA_DV.sodium)} DV)`),
    );
    wrap.append(pills);

    const det = mk('details', 'fcn-details');
    det.append(mk('summary', null, `📊 Show FDA Nutrition Facts Label (${analysis.matched}/${analysis.totalIngs} USDA matches)`));
    const panel = mk('div', 'fcn-panel');
    panel.append(renderFdaLabel(analysis));

    const tbl = mk('table', 'fcn-table');
    tbl.innerHTML = '<thead><tr><th>Ingredient</th><th class="num">Est. g</th><th class="num">kcal</th><th class="num">Prot</th><th class="num">Sodium</th></tr></thead>';
    const tb = mk('tbody');
    analysis.breakdown.forEach((b) => {
      const tr = mk('tr');
      tr.append(
        mk('td', null, b.line + (b.matched ? '' : ' (unmatched)')),
        mk('td', 'num', b.matched ? `${b.grams}g` : '—'),
        mk('td', 'num', b.matched ? String(Math.round(b.kcal)) : '—'),
        mk('td', 'num', b.matched ? `${Math.round(b.protein * 10) / 10}g` : '—'),
        mk('td', 'num', b.matched ? `${Math.round(b.sodium)}mg` : '—'),
      );
      tb.append(tr);
    });
    tbl.append(tb);
    panel.append(tbl);
    det.append(panel);
    wrap.append(det);
    return wrap;
  }

  /* ------------------------------------------------ USDA Database & Importer Modal */
  function openUsdaManager() {
    const back = mk('div', 'fcc-backdrop');
    const win = mk('div', 'fcc-win');
    win.setAttribute('role', 'dialog');
    win.setAttribute('aria-modal', 'true');
    win.setAttribute('aria-label', 'USDA & FDA Nutrition Database');
    back.append(win);

    const close = () => back.remove();
    back.addEventListener('mousedown', (e) => { if (e.target === back) close(); });

    let query = '';
    function draw() {
      win.textContent = '';
      const foods = allFoods();
      const shown = query
        ? foods.filter((f) => f.patterns.some((p) => p.includes(query.toLowerCase()))).slice(0, 40)
        : foods.slice(0, 30);

      const head = mk('div', 'fcc-head');
      head.append(
        mk('h2', null, `📊 USDA / FDA Nutrition Database (${foods.length} foods)`),
        btn('✕ Close', '', close),
      );

      const bar = mk('div', 'fcp-row');
      const search = mk('input', 'fca-input grow');
      search.placeholder = 'Search USDA foods (salmon, turkey, miso, lentils, sodium…)';
      search.value = query;
      search.oninput = (e) => { query = e.target.value; draw(); };

      const fileInput = mk('input');
      fileInput.type = 'file';
      fileInput.accept = '.json,.csv';
      fileInput.style.display = 'none';
      fileInput.onchange = async () => {
        const file = fileInput.files && fileInput.files[0];
        if (!file) return;
        const text = await file.text();
        let added = 0;
        const cur = loadCustom();
        try {
          if (file.name.endsWith('.json')) {
            const parsed = JSON.parse(text);
            const rows = Array.isArray(parsed) ? parsed : parsed.FoundationFoods || parsed.foods || [];
            for (const r of rows) {
              const name = r.name || r.description;
              if (!name) continue;
              const getN = (n) => {
                if (r[n] != null) return Number(r[n]) || 0;
                const fn = (r.foodNutrients || []).find((x) => String(x.nutrient?.name || x.nutrientName || '').toLowerCase().includes(n));
                return Number(fn?.amount ?? fn?.value) || 0;
              };
              cur.push({
                name: String(name).toLowerCase(),
                kcal: r.kcal ?? getN('energy'),
                protein: r.protein ?? getN('protein'),
                carbs: r.carbs ?? getN('carbohydrate'),
                fat: r.fat ?? getN('total lipid'),
                satFat: r.satFat ?? getN('saturated'),
                fiber: r.fiber ?? getN('fiber'),
                sugar: r.sugar ?? getN('sugars'),
                sodium: r.sodium ?? getN('sodium'),
                chol: r.chol ?? getN('cholesterol'),
                pieceG: Number(r.pieceG) || 100,
              });
              added += 1;
            }
          } else {
            // Simple CSV: name,kcal,protein,carbs,fat,satFat,fiber,sugar,sodium,chol
            const lines = text.split(/\r?\n/).filter(Boolean);
            for (let i = 1; i < lines.length; i += 1) {
              const cols = lines[i].split(',').map((s) => s.trim().replace(/^"|"$/g, ''));
              if (!cols[0]) continue;
              cur.push({
                name: cols[0].toLowerCase(),
                kcal: Number(cols[1]) || 0,
                protein: Number(cols[2]) || 0,
                carbs: Number(cols[3]) || 0,
                fat: Number(cols[4]) || 0,
                satFat: Number(cols[5]) || 0,
                fiber: Number(cols[6]) || 0,
                sugar: Number(cols[7]) || 0,
                sodium: Number(cols[8]) || 0,
                chol: Number(cols[9]) || 0,
                pieceG: 100,
              });
              added += 1;
            }
          }
          saveCustom(cur);
          if (A() && A().showToast) A().showToast(`Imported ${added} USDA/FDA food rows locally.`);
          draw();
        } catch (err) {
          if (A() && A().showToast) A().showToast('Import error: ' + err.message);
        }
      };

      bar.append(
        search,
        fileInput,
        btn('📥 Import USDA JSON / CSV', 'fca-btn-primary fca-btn-sm', () => fileInput.click()),
        btn('+ Add Custom Food', 'fca-btn-sm', () => {
          const name = prompt('Ingredient name (e.g. "almond milk"):');
          if (!name) return;
          const kcal = Number(prompt('Calories (kcal per 100g):', '15')) || 0;
          const protein = Number(prompt('Protein (g per 100g):', '0.6')) || 0;
          const carbs = Number(prompt('Carbs (g per 100g):', '0.3')) || 0;
          const fat = Number(prompt('Fat (g per 100g):', '1.2')) || 0;
          const sodium = Number(prompt('Sodium (mg per 100g):', '70')) || 0;
          const cur = loadCustom();
          cur.push({ name: name.trim().toLowerCase(), kcal, protein, carbs, fat, satFat: 0, fiber: 0, sugar: 0, sodium, chol: 0, pieceG: 100 });
          saveCustom(cur);
          draw();
        }),
      );

      const tbl = mk('table', 'fcn-table');
      tbl.innerHTML = '<thead><tr><th>Food (per 100g)</th><th class="num">kcal</th><th class="num">Protein</th><th class="num">Carbs</th><th class="num">Fat</th><th class="num">Fiber</th><th class="num">Sodium</th></tr></thead>';
      const tb = mk('tbody');
      shown.forEach((f) => {
        const tr = mk('tr');
        tr.append(
          mk('td', null, f.name + (f.custom ? ' ★' : '')),
          mk('td', 'num', String(f.kcal)),
          mk('td', 'num', `${f.protein}g`),
          mk('td', 'num', `${f.carbs}g`),
          mk('td', 'num', `${f.fat}g`),
          mk('td', 'num', `${f.fiber}g`),
          mk('td', 'num', `${f.sodium}mg`),
        );
        tb.append(tr);
      });
      tbl.append(tb);

      win.append(
        head,
        mk('div', 'fcp-note', 'Public-domain USDA FoodData Central values per 100g. Every recipe modal, Cook Mode, and Meal Plan calculates FDA Nutrition Facts locally with zero cloud calls.'),
        bar,
        tbl,
      );
    }

    draw();
    document.body.append(back);
  }

  /* ------------------------------------------------ Auto-inject into Open Recipe Modals */
  function injectIntoModal() {
    const modal = document.querySelector('.fca-modal');
    const sel = A() && A().state && A().state.selectedRecipe;
    if (!modal || !sel || modal.querySelector('.fcn-widget')) return;
    const anchor = modal.querySelector('.fcc-modal-bar') || modal.querySelector('h2, h1');
    const widget = renderNutritionWidget(sel, 1);
    if (anchor && anchor.parentElement) anchor.after(widget);
    else modal.prepend(widget);
  }

  window.addEventListener('foodcraft-render', () => requestAnimationFrame(injectIntoModal));
  window.addEventListener('foodcraft-ready', () => requestAnimationFrame(injectIntoModal));

  window.FoodCraftNutrition = { analyzeRecipe, cardSummary, renderFdaLabel, renderNutritionWidget, openUsdaManager, allFoods, version: 2 };
})();
