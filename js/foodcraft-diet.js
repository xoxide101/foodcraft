/* FoodCraft: Make it fit. Checks any recipe against one or more diets and rewrites it with swaps.
   Browser only: plain rules, no AI and no server. A converted recipe is saved as a new entry linked to its original
   (parentRecipeId + swaps), so you can always see what changed and go back.

   Rules: CLASSES are kinds of ingredient (words to find, words that look alike but are not, ordered swaps).
          DIETS are sets of classes they leave out. Diets stack: vegetarian + gluten-free + nut-free. */
(function () {
  'use strict';

  // A swap: [words it replaces (null = anything in the class), the replacement, a short name for the steps, why, amount]
  const CLASSES = {
    meat: { label: 'meat', words: ['beef', 'steak', 'ground beef', 'hamburger', 'pork', 'ham', 'bacon', 'sausage', 'chorizo', 'pepperoni', 'salami', 'prosciutto', 'pancetta', 'lamb', 'mutton', 'veal', 'venison', 'bison', 'goat', 'meatball', 'meat', 'hot dog', 'frankfurter', 'brisket', 'spare ribs', 'pork ribs', 'beef ribs', 'sirloin', 'chuck', 'tenderloin', 'lard', 'suet', 'beef broth', 'beef stock', 'beef bouillon'],
      not: ['eggplant', 'vegan', 'plant-based', 'meatless', 'mushroom', 'portobello', 'goat cheese', 'goat milk', 'impossible', 'beyond'],
      swaps: [
        [['broth', 'stock', 'bouillon'], 'vegetable broth', 'vegetable broth', 'same savoury base without meat', '1:1'],
        [['bacon', 'pancetta', 'prosciutto'], 'smoked tempeh strips', 'smoked tempeh', 'smoky and crisp', '1:1'],
        [['sausage', 'chorizo', 'pepperoni', 'salami', 'hot dog', 'frankfurter'], 'plant-based sausage', 'plant-based sausage', 'same spice and bite', '1:1'],
        [['ground beef', 'hamburger', 'ground pork', 'ground lamb', 'meatball'], 'cooked brown lentils or plant-based mince', 'lentils', 'same crumble and protein', '1:1 by weight'],
        [['lard', 'suet'], 'vegetable shortening', 'shortening', 'same fat for baking', '1:1'],
        [null, 'pressed extra-firm tofu, seitan or king oyster mushrooms', 'tofu', 'high-protein plant swap', '1:1 by weight'],
      ] },
    poultry: { label: 'poultry', words: ['chicken', 'turkey', 'duck', 'goose', 'quail', 'hen', 'chicken broth', 'chicken stock', 'chicken bouillon', 'drumstick', 'chicken wings'],
      not: ['vegan', 'plant-based', 'chickpea', 'chick pea', 'hen of the woods', 'chicken of the woods'],
      swaps: [
        [['broth', 'stock', 'bouillon'], 'vegetable broth', 'vegetable broth', 'same savoury base without meat', '1:1'],
        [['ground turkey', 'ground chicken'], 'crumbled extra-firm tofu or plant-based mince', 'crumbled tofu', 'same crumble and protein', '1:1 by weight'],
        [null, 'pressed extra-firm tofu or seitan', 'tofu', 'high-protein plant swap', '1:1 by weight'],
      ] },
    fish: { label: 'fish', words: ['fish', 'salmon', 'tuna', 'cod', 'tilapia', 'halibut', 'trout', 'sardine', 'anchovy', 'anchovies', 'mackerel', 'haddock', 'snapper', 'catfish', 'bass', 'fish sauce', 'worcestershire', 'caesar dressing'],
      not: ['vegan', 'plant-based'],
      swaps: [
        [['fish sauce'], 'soy sauce with a pinch of seaweed', 'soy sauce', 'salty, deep umami', '1:1'],
        [['worcestershire'], 'vegan Worcestershire sauce', 'vegan Worcestershire', 'the usual kind has anchovy', '1:1'],
        [['anchovy', 'anchovies'], 'capers and a little miso', 'capers and miso', 'salty umami', '1 tsp each per 2 fillets'],
        [['tuna'], 'mashed chickpeas', 'chickpeas', 'same flaky salad texture', '1:1'],
        [null, 'marinated firm tofu or hearts of palm', 'tofu', 'firm, mild, takes on flavour', '1:1 by weight'],
      ] },
    shellfish: { label: 'shellfish', words: ['shrimp', 'prawn', 'crab', 'lobster', 'scallop', 'clam', 'mussel', 'oyster', 'oyster sauce', 'squid', 'calamari', 'octopus', 'crawfish'],
      not: ['vegan', 'oyster mushroom', 'plant-based', 'vegetarian oyster'],
      swaps: [
        [['oyster sauce'], 'mushroom “oyster” sauce', 'mushroom sauce', 'same sweet-savoury gloss', '1:1'],
        [['scallop'], 'thick-cut king oyster mushroom stems', 'king oyster mushrooms', 'seared, same shape and bite', '1:1'],
        [null, 'king oyster mushrooms or hearts of palm', 'king oyster mushrooms', 'similar bite from the sea-free side', '1:1 by weight'],
      ] },
    dairy: { label: 'dairy', words: ['milk', 'butter', 'cream', 'heavy cream', 'sour cream', 'cream cheese', 'cheese', 'cheddar', 'mozzarella', 'parmesan', 'ricotta', 'feta', 'gouda', 'brie', 'swiss cheese', 'provolone', 'cottage cheese', 'yogurt', 'yoghurt', 'buttermilk', 'ghee', 'whey', 'half-and-half', 'half and half', 'evaporated milk', 'condensed milk', 'ice cream', 'mascarpone', 'custard'],
      not: ['peanut butter', 'almond butter', 'nut butter', 'cashew butter', 'sunflower butter', 'apple butter', 'cocoa butter', 'shea butter', 'butternut', 'butter bean', 'butter lettuce', 'coconut milk', 'coconut cream', 'almond milk', 'oat milk', 'soy milk', 'rice milk', 'cashew milk', 'cream of tartar', 'vegan', 'dairy-free', 'plant-based', 'non-dairy', 'nutritional yeast', 'cream of coconut'],
      swaps: [
        [['buttermilk'], 'plant milk with 1 tbsp lemon juice per cup', 'soured plant milk', 'same tang for baking', '1:1'],
        [['butter', 'ghee'], 'vegan butter (or olive oil for cooking)', 'vegan butter', 'same fat', '1:1 (oil: ¾ the amount)'],
        [['heavy cream', 'cream', 'half-and-half', 'half and half'], 'full-fat coconut milk or cashew cream', 'coconut cream', 'rich and creamy', '1:1'],
        [['sour cream', 'yogurt', 'yoghurt'], 'unsweetened plant yogurt', 'plant yogurt', 'same tang', '1:1'],
        [['cream cheese', 'mascarpone', 'ricotta', 'cottage cheese'], 'cashew or almond cream cheese', 'cashew cheese', 'spreadable and mild', '1:1'],
        [['parmesan'], 'nutritional yeast with toasted crushed cashews', 'nutritional yeast', 'savoury and cheesy', '¾ the amount'],
        [['evaporated milk', 'condensed milk'], 'coconut condensed milk', 'coconut condensed milk', 'same sweetness and body', '1:1'],
        [['milk'], 'unsweetened oat or soy milk', 'plant milk', 'neutral taste, cooks the same', '1:1'],
        [['ice cream'], 'dairy-free ice cream', 'dairy-free ice cream', '', '1:1'],
        [null, 'dairy-free cheese', 'dairy-free cheese', 'melts and stretches', '1:1'],
      ] },
    egg: { label: 'egg', words: ['egg', 'eggs', 'egg white', 'egg yolk', 'mayonnaise', 'mayo', 'meringue', 'aioli', 'egg noodles'],
      not: ['eggplant', 'vegan', 'egg-free', 'eggless'],
      swaps: [
        [['mayonnaise', 'mayo', 'aioli'], 'vegan mayonnaise', 'vegan mayo', '', '1:1'],
        [['egg white', 'meringue'], 'aquafaba (chickpea water), 3 tbsp per white', 'aquafaba', 'whips like egg white', '3 tbsp per white'],
        [['egg noodles'], 'eggless noodles', 'noodles', '', '1:1'],
        [null, 'flax egg (1 tbsp ground flaxseed + 3 tbsp water each)', 'flax egg', 'binds in baking and batters', '1 per egg'],
      ] },
    honey: { label: 'honey', words: ['honey'], not: ['honeydew', 'vegan honey', 'honeycrisp'],
      swaps: [[null, 'maple syrup or agave', 'maple syrup', 'same sweetness, runny', '1:1']] },
    gelatin: { label: 'gelatin', words: ['gelatin', 'gelatine', 'jello', 'marshmallow'], not: ['vegan', 'agar'],
      swaps: [[['marshmallow'], 'vegan marshmallows', 'vegan marshmallows', '', '1:1'], [null, 'agar-agar powder', 'agar', 'sets firm, plant-based', '1 tsp agar per 1 tbsp gelatin']] },
    gluten: { label: 'gluten', words: ['flour', 'all-purpose flour', 'wheat', 'bread', 'breadcrumbs', 'bread crumbs', 'panko', 'pasta', 'spaghetti', 'macaroni', 'noodles', 'couscous', 'barley', 'rye', 'bulgur', 'semolina', 'farro', 'seitan', 'soy sauce', 'tortilla', 'croutons', 'crackers', 'pie crust', 'puff pastry', 'beer', 'malt', 'cracker', 'biscuit', 'bun', 'roll', 'pita', 'naan', 'orzo', 'lasagna'],
      not: ['gluten-free', 'rice flour', 'almond flour', 'coconut flour', 'corn flour', 'cornflour', 'cornstarch', 'corn starch', 'rice noodles', 'buckwheat', 'oat flour', 'chickpea flour', 'tapioca', 'potato starch', 'corn tortilla', 'tamari', 'arrowroot', 'gf'],
      swaps: [
        [['soy sauce'], 'gluten-free tamari', 'tamari', 'soy sauce is brewed with wheat', '1:1'],
        [['flour', 'all-purpose flour'], 'gluten-free 1:1 baking flour', 'gluten-free flour', 'made to swap cup for cup', '1:1'],
        [['breadcrumbs', 'bread crumbs', 'panko', 'croutons'], 'gluten-free breadcrumbs or crushed rice crackers', 'gluten-free crumbs', '', '1:1'],
        [['pasta', 'spaghetti', 'macaroni', 'noodles', 'orzo', 'lasagna'], 'gluten-free pasta (rice or chickpea)', 'gluten-free pasta', 'cook 1–2 minutes less', '1:1'],
        [['couscous', 'bulgur', 'barley', 'farro'], 'quinoa', 'quinoa', 'same grain-like bite', '1:1'],
        [['tortilla'], 'corn tortillas', 'corn tortillas', '', '1:1'],
        [['beer', 'malt'], 'gluten-free beer', 'gluten-free beer', '', '1:1'],
        [['seitan'], 'extra-firm tofu', 'tofu', 'seitan is pure wheat gluten', '1:1 by weight'],
        [null, 'a gluten-free version', 'gluten-free', 'look for the GF label', '1:1'],
      ] },
    nuts: { label: 'tree nuts', words: ['almond', 'almonds', 'walnut', 'walnuts', 'pecan', 'pecans', 'cashew', 'cashews', 'pistachio', 'pistachios', 'hazelnut', 'hazelnuts', 'macadamia', 'pine nut', 'pine nuts', 'brazil nut', 'nuts', 'almond milk', 'almond flour', 'praline', 'marzipan', 'nutella'],
      not: ['nutmeg', 'coconut', 'butternut', 'doughnut', 'donut', 'water chestnut', 'nut-free'],
      swaps: [
        [['almond milk'], 'oat milk', 'oat milk', '', '1:1'],
        [['almond flour'], 'sunflower seed flour', 'sunflower seed flour', 'bakes the same, may turn green with baking soda', '1:1'],
        [null, 'toasted sunflower or pumpkin seeds', 'toasted seeds', 'same crunch, no tree nuts', '1:1'],
      ] },
    peanuts: { label: 'peanuts', words: ['peanut', 'peanuts', 'peanut butter', 'peanut oil', 'satay'], not: ['peanut-free'],
      swaps: [[['peanut butter'], 'sunflower seed butter', 'sunflower seed butter', 'same spread', '1:1'], [['peanut oil'], 'canola or sunflower oil', 'sunflower oil', '', '1:1'], [null, 'roasted sunflower seeds', 'sunflower seeds', '', '1:1']] },
    soy: { label: 'soy', words: ['soy', 'soy sauce', 'tofu', 'tempeh', 'edamame', 'miso', 'soybean', 'soy milk', 'tamari'], not: ['soy-free'],
      swaps: [[['soy sauce', 'tamari'], 'coconut aminos', 'coconut aminos', 'soy-free and a little sweeter', '1:1'], [['tofu', 'tempeh'], 'chickpeas or chickpea tofu', 'chickpeas', '', '1:1 by weight'], [['soy milk'], 'oat milk', 'oat milk', '', '1:1'], [null, null]] },
    pork: { label: 'pork', words: ['pork', 'ham', 'bacon', 'sausage', 'chorizo', 'pepperoni', 'salami', 'prosciutto', 'pancetta', 'lard', 'pork rind'], not: ['turkey bacon', 'beef sausage', 'chicken sausage', 'vegan'],
      swaps: [[['bacon', 'pancetta', 'prosciutto'], 'turkey bacon or beef bacon', 'turkey bacon', '', '1:1'], [['lard'], 'vegetable shortening', 'shortening', '', '1:1'], [null, 'chicken or beef', 'chicken', '', '1:1 by weight']] },
    alcohol: { label: 'alcohol', words: ['wine', 'beer', 'rum', 'vodka', 'brandy', 'bourbon', 'whiskey', 'whisky', 'sherry', 'liqueur', 'tequila', 'gin', 'sake', 'mirin', 'cognac', 'marsala', 'vermouth', 'kahlua', 'amaretto'],
      not: ['wine vinegar', 'non-alcoholic', 'alcohol-free', 'ginger'],
      swaps: [[['wine', 'sherry', 'marsala', 'vermouth'], 'broth with a splash of vinegar', 'broth', 'same acidity and depth', '1:1'], [['beer'], 'alcohol-free beer or broth', 'alcohol-free beer', '', '1:1'], [['mirin', 'sake'], 'rice vinegar with a little sugar', 'rice vinegar', '', '1:1'], [null, 'a little vanilla, juice or broth (to taste)', 'juice', '', 'to taste']] },
    sugar: { label: 'added sugar', words: ['sugar', 'brown sugar', 'powdered sugar', 'icing sugar', 'corn syrup', 'maple syrup', 'honey', 'molasses', 'agave', 'syrup'], not: ['sugar-free', 'sugar snap', 'sugar peas', 'no sugar'],
      swaps: [[null, 'monk fruit or allulose sweetener', 'sweetener', 'zero sugar, bakes like sugar', '1:1']] },
    starch: { label: 'high-carb', words: ['rice', 'pasta', 'spaghetti', 'noodles', 'potato', 'potatoes', 'bread', 'tortilla', 'flour', 'corn', 'oats', 'quinoa', 'couscous', 'crackers', 'beans', 'lentils', 'cornstarch'], not: ['cauliflower rice', 'riced cauliflower', 'rice vinegar', 'rice wine', 'shirataki', 'almond flour', 'coconut flour', 'sweet corn', 'green beans'],
      swaps: [
        [['rice'], 'riced cauliflower', 'cauliflower rice', 'cuts net carbs', '1:1'],
        [['pasta', 'spaghetti', 'noodles'], 'zucchini ribbons or shirataki noodles', 'zucchini noodles', 'low-carb base', '1:1'],
        [['potato', 'potatoes'], 'cauliflower or turnip', 'cauliflower', 'mashes and roasts the same', '1:1'],
        [['flour'], 'almond flour (add 1 egg per cup)', 'almond flour', 'low-carb baking', '1:1'],
        [['cornstarch'], 'xanthan gum', 'xanthan gum', 'thickens with no carbs', '⅛ the amount'],
        [['bread', 'tortilla'], 'low-carb wraps or lettuce leaves', 'lettuce wraps', '', '1:1'],
        [null, null],
      ] },
  };

  const DIETS = {
    vegan: { letter: 'V', label: 'Vegan', leaves: ['meat', 'poultry', 'fish', 'shellfish', 'dairy', 'egg', 'honey', 'gelatin'] },
    vegetarian: { letter: 'v', label: 'Vegetarian', leaves: ['meat', 'poultry', 'fish', 'shellfish', 'gelatin'] },
    pescatarian: { letter: 'P', label: 'Pescatarian', leaves: ['meat', 'poultry', 'gelatin'] },
    'dairy-free': { letter: 'D', label: 'Dairy-free', leaves: ['dairy'] },
    'egg-free': { letter: 'E', label: 'Egg-free', leaves: ['egg'] },
    'gluten-free': { letter: 'G', label: 'Gluten-free', leaves: ['gluten'] },
    'nut-free': { letter: 'N', label: 'Tree-nut-free', leaves: ['nuts'], allergy: true },
    'peanut-free': { letter: 'n', label: 'Peanut-free', leaves: ['peanuts'], allergy: true },
    'soy-free': { letter: 'S', label: 'Soy-free', leaves: ['soy'] },
    'no-pork': { letter: 'H', label: 'No pork (halal / kosher style)', leaves: ['pork', 'gelatin'] },
    'no-alcohol': { letter: 'A', label: 'No alcohol', leaves: ['alcohol'] },
    'low-sugar': { letter: 's', label: 'No added sugar', leaves: ['sugar'] },
    keto: { letter: 'K', label: 'Keto / low-carb', leaves: ['starch', 'sugar'] },
  };

  // ---------------------------------------------------------------- matching
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const rx = {};
  // A word or phrase, whole words only, with or without a plural s/es.
  const wordRx = (w) => rx[w] || (rx[w] = new RegExp('\\b' + esc(w).replace(/\\ /g, '[\\s-]+') + '(?:e?s)?\\b', 'i'));
  const has = (text, w) => wordRx(w).test(text);
  const ingText = (ing) => typeof ing === 'string' ? ing : [(ing && ing.amount) || '', (ing && ing.item) || ''].join(' ').trim();

  // The class hits in one ingredient line: [{cls, word}]; the longest word wins inside a class ("ground beef" over "beef").
  function classify(text, classIds) {
    const out = [];
    for (const id of classIds) {
      const c = CLASSES[id]; if (!c) continue;
      // "peanut butter and milk" still has milk: only the look-alike words themselves are ignored (for this class)
      let t = text;
      (c.not || []).forEach((n) => { if (has(t, n)) t = t.replace(new RegExp(wordRx(n).source, 'gi'), ' '); });
      const words = c.words.filter((w) => has(t, w)).sort((a, b) => b.length - a.length);
      if (words.length) out.push({ cls: id, word: words[0] });
    }
    return out;
  }
  function swapFor(clsId, word, text) {
    const c = CLASSES[clsId];
    for (const s of c.swaps || []) {
      if (!s || s[1] == null) { if (s && s[0] && s[0].some((w) => has(text, w))) return null; continue; }
      const key = s[0] ? s[0].filter((w) => has(text, w)).sort((a, b) => b.length - a.length)[0] : null;
      if (!s[0] || key || s[0].includes(word)) return { to: s[1], short: s[2], why: s[3] || '', amount: s[4] || '1:1', key };
    }
    return null;
  }

  function classesFor(dietIds, avoid) {
    const set = new Set();
    (dietIds || []).forEach((d) => (DIETS[d] ? DIETS[d].leaves : []).forEach((c) => set.add(c)));
    return { classes: [...set], avoid: (avoid || []).map((w) => String(w).trim().toLowerCase()).filter(Boolean) };
  }

  /** Check a recipe: every ingredient is fine, can be swapped, or can't be swapped. */
  function check(recipe, dietIds, avoid) {
    const { classes, avoid: av } = classesFor(dietIds, avoid);
    const lines = (recipe.ingredients || []).map((ing, i) => {
      const text = ingText(ing);
      const hits = classify(text, classes).map((h) => ({ ...h, label: CLASSES[h.cls].label, swap: swapFor(h.cls, h.word, text) }));
      av.forEach((w) => { if (has(text, w)) hits.push({ cls: 'avoid', word: w, label: 'you avoid it', swap: null, soft: true }); });
      return { i, text, ing, hits };
    });
    const flagged = lines.filter((l) => l.hits.length);
    const blocked = flagged.filter((l) => l.hits.some((h) => !h.swap && !h.soft));
    const soft = flagged.filter((l) => l.hits.every((h) => h.swap || h.soft) && l.hits.some((h) => h.soft));
    const verdict = !dietIds || !dietIds.length ? 'none' : blocked.length ? 'no' : flagged.length ? 'swaps' : 'fits';
    return { verdict, lines, flagged: flagged.length, blocked: blocked.length, soft: soft.length };
  }

  // Put the replacement in place of the matched word in one line, keeping the amount.
  function replaceIn(text, word, to) {
    const r = new RegExp(wordRx(word).source, 'i');
    return r.test(text) ? text.replace(r, to) : text + ' → ' + to;
  }

  /** A new recipe that fits: swapped ingredients and steps, the diets as tags, and a list of what changed. */
  function convert(recipe, dietIds, avoid) {
    const res = check(recipe, dietIds, avoid);
    const swaps = [], stepWords = [];
    const ingredients = res.lines.map((l) => {
      let ing = typeof l.ing === 'string' ? { amount: '', item: l.ing } : { ...l.ing };
      for (const h of l.hits) {
        if (!h.swap) continue;
        const before = ing.item || '';
        // With its own amount the whole line becomes the swap ("1.25 lb" + "crumbled tofu… (instead of ground turkey)");
        // a line with the amount inside the text ("1 c. milk") keeps it and only the word changes.
        ing.item = ing.amount ? h.swap.to + ' (instead of ' + before + ')' : replaceIn(before, [h.swap.key, h.word].filter(Boolean).sort((a, b) => b.length - a.length)[0], h.swap.to);
        if (ing.item === before + ' → ' + h.swap.to) ing.item = h.swap.to + ' (instead of ' + before + ')';
        swaps.push({ original: (ing.amount ? ing.amount + ' ' : '') + before, replacement: (ing.amount ? ing.amount + ' ' : '') + ing.item, reason: [h.label, h.swap.why, h.swap.amount !== '1:1' ? 'use ' + h.swap.amount : ''].filter(Boolean).join(' · ') });
        [h.swap.key, h.word].filter(Boolean).forEach((w) => {
          stepWords.push([w, h.swap.short]);
          const last = w.split(/\s+/).pop();             // "ground turkey" → also "turkey" in the title and steps
          if (last !== w && last.length > 3) stepWords.push([last, h.swap.short]);
        });
      }
      return ing;
    });
    // One pass with every word at once (longest first), so a replacement is never changed again ("plant plant milk").
    const seen = new Map(); stepWords.forEach(([w, to]) => { if (!seen.has(w.toLowerCase())) seen.set(w.toLowerCase(), to); });
    const words = [...seen.keys()].sort((a, b) => b.length - a.length);
    const all = words.length ? new RegExp(words.map((w) => '(?:' + wordRx(w).source + ')').join('|'), 'gi') : null;
    const swapText = (t, cap) => all ? String(t).replace(all, (m) => {
      const w = words.find((x) => new RegExp('^' + wordRx(x).source + '$', 'i').test(m)); const to = w ? seen.get(w) : m;
      return cap && m[0] === m[0].toUpperCase() ? to.replace(/\b\w/g, (c) => c.toUpperCase()) : to;
    }) : String(t);
    const instructions = (recipe.instructions || []).map((s) => swapText(s, false));
    // a diet another chosen diet already covers is left out of the name (Vegan covers Vegetarian)
    const covered = (d) => (dietIds || []).some((o) => o !== d && DIETS[o] && DIETS[d] && DIETS[d].leaves.every((c) => DIETS[o].leaves.includes(c)) && DIETS[o].leaves.length > DIETS[d].leaves.length);
    const labels = (dietIds || []).filter((d) => !covered(d)).map((d) => DIETS[d] ? DIETS[d].label : d);
    let title = swapText(recipe.title || 'Recipe', true);
    title = labels.join(' ') + ' ' + title;
    const tags = [...new Set([...(recipe.lifestyleTags || []), ...labels])];
    return {
      title, description: recipe.description || '', cuisine: recipe.cuisine || 'Global',
      prepMinutes: recipe.prepMinutes || 15, cookMinutes: recipe.cookMinutes || 20, servings: recipe.servings || 4,
      ingredients, instructions, lifestyleTags: tags, swaps,
      notes: 'Made to fit: ' + labels.join(', ') + ' (FoodCraft rules, ' + swaps.length + ' swap' + (swaps.length === 1 ? '' : 's') + '). From “' + (recipe.title || '') + '”.',
      check: res,
    };
  }

  // ---------------------------------------------------------------- your diet (this browser, and the Craft account)
  const PKEY = 'foodcraft-diet';
  let profile = (() => { try { return JSON.parse(localStorage.getItem(PKEY)) || { diets: [], avoid: [] }; } catch { return { diets: [], avoid: [] }; } })();
  const loggedIn = () => !!(window.CraftAccount && CraftAccount.user && CraftAccount.user());
  function setProfile(p) {
    profile = { diets: p.diets || [], avoid: p.avoid || [], changed: new Date().toISOString() };
    try { localStorage.setItem(PKEY, JSON.stringify(profile)); } catch {}
    if (loggedIn() && CraftAccount.put) CraftAccount.put('foodcraft', 'diet', profile).catch(() => {});
    if (window.FoodCraftApp) FoodCraftApp.render();
  }
  async function pullProfile() {
    if (!loggedIn() || !CraftAccount.get) return;
    try { const p = await CraftAccount.get('foodcraft', 'diet'); if (p && Array.isArray(p.diets)) { profile = p; localStorage.setItem(PKEY, JSON.stringify(p)); if (window.FoodCraftApp) FoodCraftApp.render(); } } catch {}
  }
  window.addEventListener('craft-account', pullProfile);
  setTimeout(pullProfile, 1500);

  // A small badge for recipe cards when you have a diet set.
  const cache = new Map();
  function badge(recipe) {
    if (!profile.diets.length && !profile.avoid.length) return null;
    const k = recipe.id + '|' + profile.diets.join(',') + '|' + profile.avoid.join(',') + '|' + (recipe.updatedAt || '');
    let r = cache.get(k); if (!r) { r = check(recipe, profile.diets, profile.avoid); cache.set(k, r); }
    const b = document.createElement('span');
    b.className = 'fcd-badge fcd-' + r.verdict;
    b.textContent = r.verdict === 'fits' ? '✓ Fits' : r.verdict === 'swaps' ? '⇄ ' + r.flagged + ' swap' + (r.flagged === 1 ? '' : 's') : '✕ Not a match';
    b.title = r.verdict === 'fits' ? 'Fits your diet as it is' : r.verdict === 'swaps' ? 'Fits your diet with swaps: open it and choose Make it fit' : r.blocked + ' ingredient(s) have no swap for your diet';
    return b;
  }

  // Diet letters for every recipe: V vegan, v vegetarian, K keto… A plain letter = fits as it is;
  // the line below, dimmed = not as it is (the tip says if swaps would make it fit).
  const LETTER_ORDER = ['vegan', 'vegetarian', 'pescatarian', 'keto', 'gluten-free', 'dairy-free', 'egg-free', 'soy-free', 'nut-free', 'peanut-free', 'no-pork', 'no-alcohol', 'low-sugar'];
  const lcache = new Map();
  function letterResults(recipe) {
    const k = recipe.id + '|' + (recipe.updatedAt || '') + '|' + (recipe.ingredients || []).length;
    let r = lcache.get(k);
    if (!r) {
      r = LETTER_ORDER.map((d) => { const c = check(recipe, [d], []); return { id: d, letter: DIETS[d].letter, label: DIETS[d].label, verdict: c.verdict, flagged: c.flagged, blocked: c.blocked }; });
      if (lcache.size > 3000) lcache.clear();
      lcache.set(k, r);
    }
    return r;
  }
  // Two lines, each letter in its own column on both: fits on the top line (bold), not as it is on the line below (dim).
  function letters(recipe) {
    const wrap = mk('span', 'fcd-letters');
    const yes = mk('span', 'fcd-lrow fcd-lrow-yes'), no = mk('span', 'fcd-lrow fcd-lrow-no');
    wrap.append(yes, no);
    for (const r of letterResults(recipe)) {
      const ok = r.verdict === 'fits';
      const e = mk('span', 'fcd-l' + (ok ? '' : ' fcd-l-no'), r.letter);
      const gap = mk('span', 'fcd-l fcd-l-gap', ' ');
      (ok ? yes : no).append(e); (ok ? no : yes).append(gap);
      const allergy = DIETS[r.id].allergy || ['gluten-free', 'soy-free', 'egg-free', 'dairy-free'].includes(r.id);
      e.title = r.letter + ' = ' + r.label + ': ' + (ok ? (allergy ? 'none listed in the ingredients (check labels of ready-made parts if it is an allergy)' : 'fits as it is')
        : r.blocked ? 'not a match (' + r.blocked + ' ingredient' + (r.blocked === 1 ? '' : 's') + ' with no swap)'
        : 'not as it is; ' + r.flagged + ' swap' + (r.flagged === 1 ? '' : 's') + ' would make it fit (Make it fit)');
    }
    return wrap;
  }

  // The key, always shown above the recipes: what each letter means, and how a card shows fits / not.
  function key() {
    const k = mk('div', 'fcd-key');
    k.title = 'Every recipe shows all the diet letters, each in its own column: top line = yes, this recipe is; line below (dim) = no, not as it is (hover a letter to see if swaps would make it fit)';
    for (const d of LETTER_ORDER) { const i = mk('span'); i.append(mk('b', null, DIETS[d].letter), DIETS[d].label.replace(/ \(.*\)/, '')); k.append(i); }
    const how = mk('span', 'fcd-key-how');
    const y = mk('span', 'fcd-l', 'V'), n = mk('span', 'fcd-l fcd-l-no', 'V');
    how.append('·', y, 'top line: yes, it is', n, 'line below, dim: no, not as it is');
    k.append(how);
    return k;
  }

  // ---------------------------------------------------------------- the Make it fit window
  const mk = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  if (document.head && !document.getElementById('fcd-css')) {
    const st = mk('style'); st.id = 'fcd-css';
    st.textContent = `
      .fcd-badge{font:600 11px/1 system-ui,"Segoe UI",sans-serif;padding:3px 7px;border-radius:999px;white-space:nowrap}
      .fcd-letters{display:inline-flex;flex-direction:column;gap:0;vertical-align:middle}
      .fcd-lrow{display:flex;gap:1px;flex-wrap:nowrap}
      .fcd-l{position:relative;display:inline-block;width:12px;height:13px;font:700 10.5px/13px system-ui,"Segoe UI",sans-serif;text-align:center;color:currentColor}
      .fcd-l:not(.fcd-l-no){color:#1d7a45;font-weight:800}
      html.dark .fca-card-diets .fcd-l:not(.fcd-l-no),html.dark .fca-table .fcd-l:not(.fcd-l-no),html.dark .fcd-key .fcd-l:not(.fcd-l-no){color:#4cc38a}
      .fcd-l-no{opacity:.38;font-weight:500}
      .fcd-key{display:flex;flex-wrap:wrap;gap:2px 12px;align-items:center;font:500 11.5px/1.4 system-ui,"Segoe UI",sans-serif;color:var(--fc-muted);margin:0 0 10px}
      .fcd-key b{font-weight:800;color:var(--fc-ink);margin-right:3px}
      .fcd-key .fcd-key-how{display:inline-flex;align-items:center;gap:4px}
      .fcd-fits{background:var(--fc-accent-soft);color:var(--fc-accent-text)}
      .fcd-swaps{background:var(--fc-warn-soft);color:var(--fc-warn)}
      .fcd-no{background:var(--fc-danger-soft);color:var(--fc-danger)}
      .fcd-win{width:min(980px,96vw);max-height:90vh;display:flex;flex-direction:column;gap:10px}
      .fcd-diets{display:flex;flex-wrap:wrap;gap:6px}
      .fcd-diets label{display:inline-flex;gap:5px;align-items:center;padding:4px 9px;border:1px solid var(--fc-edge);border-radius:999px;cursor:pointer;font-size:12.5px;background:var(--fc-surface)}
      .fcd-diets label.on{background:var(--fc-accent);border-color:var(--fc-accent);color:#fff}
      .fcd-diets input{display:none}
      .fcd-body{overflow:auto;display:grid;grid-template-columns:1fr 1fr;gap:14px;min-height:0}
      @media(max-width:760px){.fcd-body{grid-template-columns:1fr}}
      .fcd-body h4{margin:0 0 6px;font-size:13px}
      .fcd-ing{list-style:none;margin:0;padding:0;font-size:13px}
      .fcd-ing li{padding:5px 0;border-bottom:1px solid var(--fc-edge)}
      .fcd-ing .old{text-decoration:line-through;color:var(--fc-faint)}
      .fcd-ing .new{color:var(--fc-accent-text);font-weight:600}
      .fcd-ing .bad{color:var(--fc-danger);font-weight:600}
      .fcd-ing .why{display:block;font-size:11.5px;color:var(--fc-muted)}
      .fcd-steps{margin:0;padding-left:20px;font-size:13px}.fcd-steps li{margin:0 0 6px}
      .fcd-foot{display:flex;flex-wrap:wrap;gap:8px;align-items:center}.fcd-foot .grow{flex:1}`;
    document.head.append(st);
  }

  /** Open Make it fit for one recipe. */
  function open(recipe) {
    if (!recipe) { if (window.FoodCraftApp) FoodCraftApp.showToast('Open a recipe first, then choose Make it fit.'); return; }
    let diets = profile.diets.length ? [...profile.diets] : ['vegetarian'];
    let avoid = [...profile.avoid];
    const back = mk('div', 'fca-modal-backdrop'); back.style.zIndex = '4000';
    const win = mk('div', 'fca-modal fcd-win'); back.append(win);
    back.addEventListener('mousedown', (e) => { if (e.target === back) close(); });
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);
    function close() { back.remove(); document.removeEventListener('keydown', onKey); }

    const head = mk('div', 'fca-row'); head.style.cssText = 'justify-content:space-between;align-items:flex-start';
    const ht = mk('div'); const h2 = mk('h2', 'fc-editorial', recipe.title); h2.style.margin = '4px 0';
    ht.append(mk('div', 'fca-card-cat', 'Make it fit'), h2);
    const x = mk('button', 'fca-btn', 'Close'); x.type = 'button'; x.onclick = close;
    head.append(ht, x);

    const pick = mk('div', 'fcd-diets');
    Object.entries(DIETS).forEach(([id, d]) => {
      const l = mk('label'); const c = mk('input'); c.type = 'checkbox'; c.checked = diets.includes(id);
      l.classList.toggle('on', c.checked); l.title = 'Leaves out: ' + d.leaves.map((k) => CLASSES[k].label).join(', ');
      c.onchange = () => { diets = c.checked ? [...diets, id] : diets.filter((y) => y !== id); l.classList.toggle('on', c.checked); draw(); };
      l.append(c, document.createTextNode(d.label + (d.allergy ? ' ⚠' : ''))); pick.append(l);
    });
    const avRow = mk('div', 'fca-row'); avRow.style.gap = '8px';
    const av = mk('input', 'fca-input'); av.placeholder = 'Also avoid (comma between words): mushrooms, cilantro…'; av.value = avoid.join(', '); av.style.flex = '1';
    av.oninput = () => { avoid = av.value.split(',').map((w) => w.trim()).filter(Boolean); draw(); };
    const keep = mk('button', 'fca-btn fca-btn-sm', 'Save as my diet'); keep.type = 'button';
    keep.title = 'Use these diets everywhere in FoodCraft (kept in this browser, and in your Craft account when logged in)';
    keep.onclick = () => { setProfile({ diets, avoid }); if (window.FoodCraftApp) FoodCraftApp.showToast('Your diet is saved: recipe cards now show if they fit.'); };
    avRow.append(av, keep);

    const verdict = mk('div');
    const body = mk('div', 'fcd-body');
    const foot = mk('div', 'fcd-foot');
    win.append(head, pick, avRow, verdict, body, foot);
    let result = null;

    function draw() {
      result = convert(recipe, diets, avoid);
      const r = result.check;
      verdict.textContent = '';
      const n = result.swaps.length;
      verdict.append(mk('span', 'fcd-badge fcd-' + (r.verdict === 'none' ? 'swaps' : r.verdict),
        r.verdict === 'none' ? 'Choose one or more diets' : r.verdict === 'fits' ? '✓ Fits as it is' : r.verdict === 'swaps' ? '⇄ Fits with ' + n + ' swap' + (n === 1 ? '' : 's') : '✕ ' + r.blocked + ' ingredient' + (r.blocked === 1 ? ' has' : 's have') + ' no swap'));
      if (r.soft) verdict.append(document.createTextNode('  ' + r.soft + ' ingredient(s) you avoid: leave them out or pick your own swap.'));

      body.textContent = '';
      const left = mk('div'); left.append(mk('h4', null, 'Ingredients'));
      const ul = mk('ul', 'fcd-ing');
      r.lines.forEach((l, i) => {
        const li = mk('li');
        if (!l.hits.length) { li.textContent = l.text; ul.append(li); return; }
        const ni = result.ingredients[i];
        if (l.hits.some((h) => h.swap)) li.append(mk('span', 'old', l.text), document.createTextNode(' → '), mk('span', 'new', [(ni.amount || ''), ni.item].join(' ').trim()));
        else li.append(mk('span', 'bad', l.text));
        l.hits.forEach((h) => li.append(mk('span', 'why', h.swap
          ? h.label + ': ' + [h.swap.why, h.swap.amount !== '1:1' ? 'use ' + h.swap.amount : ''].filter(Boolean).join(' · ')
          : h.soft ? 'you avoid “' + h.word + '”' : 'no swap for ' + h.label + ' (“' + h.word + '”): leave it out or change it by hand')));
        ul.append(li);
      });
      left.append(ul);
      const right = mk('div'); right.append(mk('h4', null, 'Steps'));
      const ol = mk('ol', 'fcd-steps'); result.instructions.forEach((s) => ol.append(mk('li', null, s)));
      right.append(ol);
      body.append(left, right);

      foot.textContent = '';
      const name = mk('span', 'fc-mono', result.title); name.style.cssText = 'font-size:12px;color:var(--fc-muted)';
      const save = mk('button', 'fca-btn fca-btn-primary', 'Save as my recipe'); save.type = 'button';
      save.disabled = r.verdict === 'none' || !n;
      save.title = 'A new private recipe, linked to the original (you can always see what changed)';
      save.onclick = () => saveIt(save);
      const copy = mk('button', 'fca-btn', 'Copy as text'); copy.type = 'button';
      copy.onclick = () => { if (navigator.clipboard) navigator.clipboard.writeText(asText(result)).then(() => window.FoodCraftApp && FoodCraftApp.showToast('Copied.')); };
      foot.append(name, mk('span', 'grow'), copy, save);
    }

    async function saveIt(btn) {
      const A = window.FoodCraftApp;
      if (!A || !A.state.user) { if (A) { A.showToast('Log in to save your own recipes.', true); A.openAuthModal('login'); } return; }
      btn.disabled = true; btn.textContent = 'Saving…';
      try {
        await A.api('/api/recipes', { method: 'POST', body: {
          title: result.title, description: result.description, cuisine: result.cuisine,
          prepMinutes: result.prepMinutes, cookMinutes: result.cookMinutes, servings: result.servings,
          ingredients: result.ingredients, instructions: result.instructions, lifestyleTags: result.lifestyleTags,
          visibility: 'private', sourceType: 'remixed', parentRecipeId: Number(recipe.id) || null,
          remixNotes: result.notes, swaps: result.swaps,
        } });
        A.showToast('Saved “' + result.title + '” as your own recipe.');
        close(); A.refreshAll().then(() => A.render());
      } catch (e) { A.showToast(e.message, true); btn.disabled = false; btn.textContent = 'Save as my recipe'; }
    }
    draw();
    document.body.append(back);
  }
  function asText(r) {
    return [r.title, '', 'Ingredients:', ...r.ingredients.map((i) => '- ' + [(i.amount || ''), i.item].join(' ').trim()), '', 'Steps:', ...r.instructions.map((s, i) => (i + 1) + '. ' + s), '', r.notes].join('\n');
  }

  window.FoodCraftDiet = { CLASSES, DIETS, check, convert, classify, badge, letters, letterResults, key, open, profile: () => profile, setProfile, version: 1 };
})();
