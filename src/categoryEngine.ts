// Shared Zero-GPU / In-Browser & Server-Side Culinary Category Engine
// Classifies recipes into Categories + Subcategories and suggests new custom categories
// directly from recipe titles, ingredients, and instructions with zero GPU or network required.

export interface CategoryNode {
  name: string;
  subcategories: string[];
}

export interface CategorySuggestion {
  category: string;
  subcategories: string[];
  reason: string;
  matchCount: number;
  sampleTitles: string[];
}

export interface RecipeClassificationInput {
  id?: number;
  title: string;
  cuisine?: string;
  ingredientsText?: string;
  instructionsText?: string;
  lifestyleTags?: string[];
}

export interface ClassificationResult {
  category: string;
  subcategory: string;
  confidence: 'high' | 'medium' | 'fallback';
  reason: string;
}

export const DEFAULT_CATEGORY_TREE: CategoryNode[] = [
  {
    name: 'Main Dishes',
    subcategories: [
      'Poultry',
      'Beef & Pork',
      'Seafood',
      'Pasta & Noodles',
      'Casseroles & Bakes',
      'Vegetarian Mains',
    ],
  },
  {
    name: 'Soups, Stews & Chili',
    subcategories: ['Cream & Chowders', 'Broth & Noodle Soups', 'Chili & Stews'],
  },
  {
    name: 'Side Dishes',
    subcategories: ['Vegetables', 'Potatoes & Grains', 'Salads & Slaws'],
  },
  {
    name: 'Appetizers & Snacks',
    subcategories: ['Dips & Spreads', 'Finger Foods', 'Nuts & Party Mixes'],
  },
  {
    name: 'Desserts & Sweets',
    subcategories: [
      'Cookies & Bars',
      'Cakes & Cupcakes',
      'Pies & Tarts',
      'Candy & Fudge',
      'Puddings & Frozen',
    ],
  },
  {
    name: 'Breads & Baking',
    subcategories: ['Quick Breads & Muffins', 'Yeast Breads & Rolls', 'Biscuits & Scones'],
  },
  {
    name: 'Breakfast & Brunch',
    subcategories: ['Eggs & Frittatas', 'Pancakes & Waffles', 'Oats & Bowls'],
  },
  {
    name: 'Sauces, Marinades & Canning',
    subcategories: [
      'Pasta & Tomato Sauces',
      'Marinades & Rubs',
      'Dressings & Condiments',
      'Jams & Preserves',
    ],
  },
  {
    name: 'Beverages',
    subcategories: ['Smoothies & Shakes', 'Coffee & Tea', 'Punch & Cocktails'],
  },
];

interface BuiltInRule {
  category: string;
  subcategory: string;
  titlePatterns: RegExp[];
  bodyPatterns: RegExp[];
  priority?: number;
}

const BUILTIN_RULES: BuiltInRule[] = [
  // Sauces, Marinades & Canning
  {
    category: 'Sauces, Marinades & Canning',
    subcategory: 'Pasta & Tomato Sauces',
    titlePatterns: [/\b(spaghetti\s+sauce|marinara|tomato\s+sauce|pasta\s+sauce|bolognese|ragu|pesto|alfredo\s+sauce)\b/i],
    bodyPatterns: [/\b(tomato\s+paste|crushed\s+tomatoes|bushel\s+tomatoes|canning|food\s+mill)\b/i],
    priority: 12,
  },
  {
    category: 'Sauces, Marinades & Canning',
    subcategory: 'Marinades & Rubs',
    titlePatterns: [/\b(marinade|dry\s+rub|spice\s+rub|glaze|bbq\s+sauce|barbecue\s+sauce|gravy)\b/i],
    bodyPatterns: [/\b(pour\s+marinade|marinate|rub\s+over)\b/i],
    priority: 10,
  },
  {
    category: 'Sauces, Marinades & Canning',
    subcategory: 'Jams & Preserves',
    titlePatterns: [/\b(jam|jelly|marmalade|preserves|chutney|pickles?|relish|to\s+can|canned)\b/i],
    bodyPatterns: [/\b(pectin|canning\s+jars?|sterilized\s+jars?|water\s+bath)\b/i],
    priority: 11,
  },
  {
    category: 'Sauces, Marinades & Canning',
    subcategory: 'Dressings & Condiments',
    titlePatterns: [/\b(dressing|vinaigrette|salsa|aioli|mayonnaise|mustard|ketchup|sauce)\b/i],
    bodyPatterns: [/\b(whisk\s+oil\s+and\s+vinegar|emulsify)\b/i],
    priority: 8,
  },

  // Desserts & Sweets
  {
    category: 'Desserts & Sweets',
    subcategory: 'Candy & Fudge',
    titlePatterns: [/\b(candy|fudge|truffles?|bark|brittle|caramels?|toffee|pralines?|reeses|peanut\s+butter\s+cups?|buckeyes?)\b/i],
    bodyPatterns: [/\b(candy\s+thermometer|soft\s+ball\s+stage|melted\s+chocolate|wax\s+paper)\b/i],
    priority: 13,
  },
  {
    category: 'Desserts & Sweets',
    subcategory: 'Cookies & Bars',
    titlePatterns: [/\b(cookies?|brownies?|blondies?|bars?|squares?|macaroons?|biscotti|shortbread|snickerdoodles?)\b/i],
    bodyPatterns: [/\b(drop\s+by\s+teaspoon|cookie\s+sheet|graham\s+cracker\s+crumbs|no-bake)\b/i],
    priority: 12,
  },
  {
    category: 'Desserts & Sweets',
    subcategory: 'Cakes & Cupcakes',
    titlePatterns: [/\b(cake|cupcakes?|cheesecake|torte|coffee\s+cake|bundt|pound\s+cake|angel\s+food|cobbler|crisp|crumble)\b/i],
    bodyPatterns: [/\b(frosting|icing|cake\s+pan|toothpick\s+inserted|bundt\s+pan)\b/i],
    priority: 12,
  },
  {
    category: 'Desserts & Sweets',
    subcategory: 'Pies & Tarts',
    titlePatterns: [/\b(pie|tart|galette|strudel|turnover|pastry|crust)\b/i],
    bodyPatterns: [/\b(pie\s+crust|pie\s+shell|pie\s+plate|tart\s+pan)\b/i],
    priority: 11,
  },
  {
    category: 'Desserts & Sweets',
    subcategory: 'Puddings & Frozen',
    titlePatterns: [/\b(pudding|ice\s+cream|sorbet|gelato|mousse|custard|flan|parfait|trifle|jello|jell-o|sherbet|popsicles?)\b/i],
    bodyPatterns: [/\b(cool\s+whip|whipped\s+topping|instant\s+pudding|chia\s+seeds|freeze\s+until)\b/i],
    priority: 11,
  },

  // Soups, Stews & Chili
  {
    category: 'Soups, Stews & Chili',
    subcategory: 'Cream & Chowders',
    titlePatterns: [/\b(chowder|bisque|potato\s+soup|broccoli\s+soup|cream\s+of|cheeseburger\s+.*soup|creamy\s+.*soup)\b/i],
    bodyPatterns: [/\b(heavy\s+cream|half-and-half|cream\s+cheese|velveeta|puree|blend\s+until\s+smooth)\b/i],
    priority: 12,
  },
  {
    category: 'Soups, Stews & Chili',
    subcategory: 'Chili & Stews',
    titlePatterns: [/\b(chili|stew|goulash|gumbo|curry|dal|dahl|ragout|cassoulet)\b/i],
    bodyPatterns: [/\b(chili\s+powder|kidney\s+beans|simmer\s+covered|lentils)\b/i],
    priority: 11,
  },
  {
    category: 'Soups, Stews & Chili',
    subcategory: 'Broth & Noodle Soups',
    titlePatterns: [/\b(soup|ramen|pho|broth|consomme|minestrone|gazpacho|bouillabaisse)\b/i],
    bodyPatterns: [/\b(chicken\s+broth|vegetable\s+broth|beef\s+broth|dashi|miso\s+paste|noodles)\b/i],
    priority: 10,
  },

  // Breads & Baking
  {
    category: 'Breads & Baking',
    subcategory: 'Quick Breads & Muffins',
    titlePatterns: [/\b(muffins?|banana\s+bread|zucchini\s+bread|cornbread|quick\s+bread|pumpkin\s+bread|loaf\s+bread)\b/i],
    bodyPatterns: [/\b(muffin\s+tin|baking\s+powder|baking\s+soda|loaf\s+pan)\b/i],
    priority: 11,
  },
  {
    category: 'Breads & Baking',
    subcategory: 'Yeast Breads & Rolls',
    titlePatterns: [/\b(sourdough|bread|rolls?|baguette|focaccia|brioche|challah|ciabatta|flatbread|naan|bagels?|pretzels?|tartine)\b/i],
    bodyPatterns: [/\b(active\s+dry\s+yeast|knead|let\s+rise|proof|dough\s+hook)\b/i],
    priority: 10,
  },
  {
    category: 'Breads & Baking',
    subcategory: 'Biscuits & Scones',
    titlePatterns: [/\b(biscuits?|scones?|popovers?|crescents?)\b/i],
    bodyPatterns: [/\b(cut\s+in\s+butter|pastry\s+blender|biscuit\s+cutter)\b/i],
    priority: 10,
  },

  // Breakfast & Brunch
  {
    category: 'Breakfast & Brunch',
    subcategory: 'Pancakes & Waffles',
    titlePatterns: [/\b(pancakes?|waffles?|french\s+toast|crepes?|dutch\s+baby)\b/i],
    bodyPatterns: [/\b(griddle|waffle\s+iron|maple\s+syrup)\b/i],
    priority: 11,
  },
  {
    category: 'Breakfast & Brunch',
    subcategory: 'Eggs & Frittatas',
    titlePatterns: [/\b(omelet|omelette|frittata|quiche|scrambled|eggs\s+benedict|shakshuka|breakfast\s+casserole|strata|hash)\b/i],
    bodyPatterns: [/\b(beaten\s+eggs|whisk\s+eggs|poach\s+eggs)\b/i],
    priority: 10,
  },
  {
    category: 'Breakfast & Brunch',
    subcategory: 'Oats & Bowls',
    titlePatterns: [/\b(oatmeal|overnight\s+oats|granola|porridge|breakfast\s+bowl|acai)\b/i],
    bodyPatterns: [/\b(rolled\s+oats|steel-cut\s+oats|chia)\b/i],
    priority: 10,
  },

  // Appetizers & Snacks
  {
    category: 'Appetizers & Snacks',
    subcategory: 'Dips & Spreads',
    titlePatterns: [/\b(dip|spread|hummus|guacamole|tapenade|pate|cheese\s+ball|bruschetta|crostini)\b/i],
    bodyPatterns: [/\b(serve\s+with\s+chips|tortilla\s+chips|crackers|cream\s+cheese)\b/i],
    priority: 11,
  },
  {
    category: 'Appetizers & Snacks',
    subcategory: 'Nuts & Party Mixes',
    titlePatterns: [/\b(snack\s+mix|chex\s+mix|trail\s+mix|popcorn|spiced\s+nuts|party\s+mix|energy\s+bites)\b/i],
    bodyPatterns: [/\b(pretzels|peanuts|worcestershire|cereal)\b/i],
    priority: 10,
  },
  {
    category: 'Appetizers & Snacks',
    subcategory: 'Finger Foods',
    titlePatterns: [/\b(wings?|sliders?|deviled\s+eggs|pinwheels?|stuffed\s+mushrooms|appetizer|nachos?|jalapeno\s+poppers|meatballs?)\b/i],
    bodyPatterns: [/\b(toothpicks|bite-size|party\s+platter)\b/i],
    priority: 9,
  },

  // Side Dishes
  {
    category: 'Side Dishes',
    subcategory: 'Salads & Slaws',
    titlePatterns: [/\b(salad|slaw|coleslaw|tabbouleh|fattoush|caprese|waldorf)\b/i],
    bodyPatterns: [/\b(salad\s+dressing|greens|romaine|arugula|vinaigrette|toss\s+lightly)\b/i],
    priority: 11,
  },
  {
    category: 'Side Dishes',
    subcategory: 'Potatoes & Grains',
    titlePatterns: [/\b(mashed\s+potatoes|scalloped\s+potatoes|au\s+gratin|potato\s+bake|risotto|pilaf|couscous|quinoa|rice\s+side|stuffing|dressing)\b/i],
    bodyPatterns: [/\b(russet\s+potatoes|yukon\s+gold|arborio|jasmine\s+rice)\b/i],
    priority: 9,
  },
  {
    category: 'Side Dishes',
    subcategory: 'Vegetables',
    titlePatterns: [/\b(creamy\s+corn|roasted\s+.*|glazed\s+carrots|green\s+beans|asparagus|broccoli|brussels\s+sprouts|cauliflower|eggplant|squash|zucchini|spinach|corn)\b/i],
    bodyPatterns: [/\b(frozen\s+corn|green\s+beans|broccoli\s+florets|roast\s+until\s+tender)\b/i],
    priority: 7,
  },

  // Beverages
  {
    category: 'Beverages',
    subcategory: 'Smoothies & Shakes',
    titlePatterns: [/\b(smoothie|milkshake|shake|lassi|frappe)\b/i],
    bodyPatterns: [/\b(blend\s+until\s+frothy|ice\s+cubes)\b/i],
    priority: 12,
  },
  {
    category: 'Beverages',
    subcategory: 'Punch & Cocktails',
    titlePatterns: [/\b(punch|cocktail|margarita|sangria|mojito|lemonade|cider|eggnog|martini|spritzer)\b/i],
    bodyPatterns: [/\b(vodka|rum|gin|bourbon|wine|champagne|ginger\s+ale|punch\s+bowl)\b/i],
    priority: 12,
  },
  {
    category: 'Beverages',
    subcategory: 'Coffee & Tea',
    titlePatterns: [/\b(latte|chai|matcha\s+tea|iced\s+tea|hot\s+chocolate|cocoa|coffee|espresso)\b/i],
    bodyPatterns: [/\b(steep|brewed\s+coffee|tea\s+bags)\b/i],
    priority: 11,
  },

  // Main Dishes
  {
    category: 'Main Dishes',
    subcategory: 'Seafood',
    titlePatterns: [/\b(salmon|shrimp|trout|cod|tuna|fish|crab|lobster|scallops?|halibut|tilapia|clam|mussels?|seafood|calamari)\b/i],
    bodyPatterns: [/\b(salmon\s+fillets?|shrimp|trout|cod|tuna|flaky)\b/i],
    priority: 10,
  },
  {
    category: 'Main Dishes',
    subcategory: 'Poultry',
    titlePatterns: [/\b(chicken|turkey|duck|hen|poultry|wings?|drumsticks?|thighs?)\b/i],
    bodyPatterns: [/\b(chicken\s+breast|chicken\s+thigh|whole\s+chicken|ground\s+turkey|turkey\s+breast)\b/i],
    priority: 9,
  },
  {
    category: 'Main Dishes',
    subcategory: 'Beef & Pork',
    titlePatterns: [/\b(beef|steak|meat\s*loaf|meatloaf|pork|ham|bacon|sausage|lamb|ribs?|roast|brisket|burger|cheeseburger|tacos?|enchiladas?|bolognese|chops?)\b/i],
    bodyPatterns: [/\b(ground\s+beef|chuck\s+roast|pork\s+tenderloin|ground\s+pork|ground\s+lamb|sirloin)\b/i],
    priority: 9,
  },
  {
    category: 'Main Dishes',
    subcategory: 'Pasta & Noodles',
    titlePatterns: [/\b(pasta|spaghetti|lasagna|penne|macaroni|mac\s+and\s+cheese|fettuccine|linguine|ravioli|gnocchi|ziti|lo\s+mein|pad\s+thai|noodles?)\b/i],
    bodyPatterns: [/\b(al\s+dente|boil\s+pasta|egg\s+noodles|spaghetti|penne)\b/i],
    priority: 10,
  },
  {
    category: 'Main Dishes',
    subcategory: 'Casseroles & Bakes',
    titlePatterns: [/\b(casserole|bake|hotdish|pot\s+pie|shepherd'?s\s+pie|gratin|stuffed\s+peppers|bake)\b/i],
    bodyPatterns: [/\b(9x13|casserole\s+dish|baking\s+dish|cream\s+of\s+mushroom)\b/i],
    priority: 8,
  },
  {
    category: 'Main Dishes',
    subcategory: 'Vegetarian Mains',
    titlePatterns: [/\b(tofu|tempeh|chickpea|lentil|falafel|veggie\s+burger|bean\s+tacos?|grain\s+bowl|mediterranean\s+bowl|buddha\s+bowl|stir-fry|skillet)\b/i],
    bodyPatterns: [/\b(chickpeas|black\s+beans|tofu|lentils|quinoa)\b/i],
    priority: 7,
  },
];

function tokenizeLabel(label: string): string[] {
  return label
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !['and', 'the', 'for', 'with', 'all', 'food', 'foods', 'dishes'].includes(w));
}

/**
 * Classifies a recipe into the closest Category + Subcategory from the provided
 * category tree (supporting both built-in culinary rules and any custom user categories).
 */
export function classifyRecipeLocally(
  recipe: RecipeClassificationInput,
  categoryTree: CategoryNode[] = DEFAULT_CATEGORY_TREE
): ClassificationResult {
  const titleLower = (recipe.title || '').toLowerCase();
  const bodyLower = [
    recipe.cuisine || '',
    recipe.ingredientsText || '',
    recipe.instructionsText || '',
    (recipe.lifestyleTags || []).join(' '),
  ]
    .join(' ')
    .toLowerCase();

  const treeMap = new Map<string, CategoryNode>();
  for (const node of categoryTree) {
    treeMap.set(node.name.toLowerCase(), node);
  }

  let bestScore = 0;
  let bestResult: ClassificationResult | null = null;

  // 1. Score built-in rules whose Category exists in the active tree
  for (const rule of BUILTIN_RULES) {
    const activeCat = treeMap.get(rule.category.toLowerCase());
    if (!activeCat) continue;

    let score = 0;
    const reasons: string[] = [];

    for (const rx of rule.titlePatterns) {
      const m = rx.exec(titleLower);
      if (m) {
        score += 40 + (rule.priority || 8);
        reasons.push(`title "${m[0]}"`);
        break;
      }
    }
    for (const rx of rule.bodyPatterns) {
      const m = rx.exec(bodyLower);
      if (m) {
        score += 14;
        reasons.push(`ingredient/method "${m[0]}"`);
        break;
      }
    }

    if (score > bestScore) {
      // Match subcategory inside activeCat (or fallback to first subcategory / General)
      const matchedSub =
        activeCat.subcategories.find(
          (s) => s.toLowerCase() === rule.subcategory.toLowerCase()
        ) ||
        activeCat.subcategories[0] ||
        'General';

      bestScore = score;
      bestResult = {
        category: activeCat.name,
        subcategory: matchedSub,
        confidence: score >= 45 ? 'high' : 'medium',
        reason: reasons.join(' + ') || 'culinary rule match',
      };
    }
  }

  // 2. Score custom user-defined categories & subcategories via lexical affinity
  for (const node of categoryTree) {
    const catTokens = tokenizeLabel(node.name);
    const subList = node.subcategories.length > 0 ? node.subcategories : ['General'];

    for (const sub of subList) {
      const subTokens = tokenizeLabel(sub);
      let score = 0;
      const hits: string[] = [];

      for (const tok of subTokens) {
        const rx = new RegExp(`\\b${tok.replace(/s$/, '')}s?\\b`, 'i');
        if (rx.test(titleLower)) {
          score += 55;
          hits.push(`title matches "${tok}"`);
        } else if (rx.test(bodyLower)) {
          score += 18;
          hits.push(`recipe mentions "${tok}"`);
        }
      }

      for (const tok of catTokens) {
        const rx = new RegExp(`\\b${tok.replace(/s$/, '')}s?\\b`, 'i');
        if (rx.test(titleLower)) {
          score += 36;
          hits.push(`title matches "${tok}"`);
        } else if (rx.test(bodyLower)) {
          score += 10;
        }
      }

      if (score > bestScore) {
        bestScore = score;
        bestResult = {
          category: node.name,
          subcategory: sub,
          confidence: score >= 50 ? 'high' : 'medium',
          reason: hits.slice(0, 2).join(', ') || 'custom category match',
        };
      }
    }
  }

  if (bestResult) return bestResult;

  // Fallback to first category in tree or Uncategorized
  const fallbackCat = categoryTree[0]?.name || 'Uncategorized';
  const fallbackSub = categoryTree[0]?.subcategories[0] || 'General';
  return {
    category: fallbackCat,
    subcategory: fallbackSub,
    confidence: 'fallback',
    reason: 'default archive fallback',
  };
}

interface DiscoveryPattern {
  category: string;
  subcategories: string[];
  reason: string;
  rx: RegExp;
}

const DISCOVERY_PATTERNS: DiscoveryPattern[] = [
  {
    category: 'Slow Cooker & Crockpot',
    subcategories: ['Slow-Cooked Meats', 'Crockpot Sides & Soups', 'Dump-and-Go Dinners'],
    reason: 'Detected slow-cooker / multi-hour low-heat recipes in your archive.',
    rx: /\b(crock\s*pot|slow\s*cooker|cook\s+on\s+low|3\s+to\s+4\s+hours|4\s+hours|6\s+hours|8\s+hours)\b/i,
  },
  {
    category: 'Canning & Pantry Preserves',
    subcategories: ['Canned Sauces', 'Pickles & Relishes', 'Jams & Jellies'],
    reason: 'Detected home-canning, bulk tomato/bushel, or jar preservation recipes.',
    rx: /\b(to\s+can|canning|food\s+mill|bushel|sterilized\s+jars?|preserves|marmalade|relish)\b/i,
  },
  {
    category: 'No-Bake & Candy Kitchen',
    subcategories: ['No-Bake Cookies', 'Homemade Candy', 'Refrigerator Bars'],
    reason: 'Detected no-bake sweets, candy, or refrigerator treats.',
    rx: /\b(no-bake|candy|reeses|fudge|peanut\s+butter\s+cups?|wax\s+paper|truffles?|bark)\b/i,
  },
  {
    category: 'Quick 30-Minute Meals',
    subcategories: ['Skillet Dinners', 'Lettuce Wraps & Bowls', 'Sheet-Pan Meals'],
    reason: 'Detected fast weeknight dishes, wraps, bowls, and sheet-pan meals.',
    rx: /\b(15-minute|20-minute|sheet-pan|sheet\s+pan|lettuce\s+wraps?|skillet|weeknight|stir-fry)\b/i,
  },
  {
    category: 'Vintage & Potluck Classics',
    subcategories: ['Cream-Soup Casseroles', 'Holiday Sides', 'Church-Cookbook Mains'],
    reason: 'Detected classic community-cookbook casseroles and comfort bakes.',
    rx: /\b(cream\s+of\s+mushroom|cream\s+of\s+chicken|chipped\s+beef|meat\s*loaf|velveeta|potluck|casserole)\b/i,
  },
  {
    category: 'Grilling & Marinades',
    subcategories: ['Poultry Marinades', 'BBQ & Steaks', 'Dry Rubs'],
    reason: 'Detected marinated proteins and grill-ready dishes.',
    rx: /\b(marinat(?:e|ed|ing)|marinade|grill(?:ed|ing)?|barbecue|bbq|smoked)\b/i,
  },
  {
    category: 'Plant-Forward & Bowls',
    subcategories: ['Legume & Dal Bowls', 'Roasted Veg Mains', 'High-Fiber Salads'],
    reason: 'Detected wholesome plant-based bowls, dals, and roasted vegetable mains.',
    rx: /\b(lentil|dal|chickpea|tahini|quinoa|cauliflower|tofu|miso|kale|harvest\s+bowl)\b/i,
  },
];

/**
 * Inspects a batch of recipes locally (0 GPU, 0 network) and proposes tailored
 * custom categories/subcategories not yet in existingTree.
 */
export function suggestCustomCategoriesLocally(
  recipes: RecipeClassificationInput[],
  existingTree: CategoryNode[]
): CategorySuggestion[] {
  const existingNames = new Set(existingTree.map((c) => c.name.toLowerCase()));
  const suggestions: CategorySuggestion[] = [];

  for (const pat of DISCOVERY_PATTERNS) {
    if (existingNames.has(pat.category.toLowerCase())) continue;
    const matches: string[] = [];
    for (const r of recipes) {
      const hay = `${r.title} ${r.ingredientsText || ''} ${r.instructionsText || ''}`;
      if (pat.rx.test(hay)) {
        matches.push(r.title);
      }
    }
    if (matches.length > 0) {
      suggestions.push({
        category: pat.category,
        subcategories: pat.subcategories,
        reason: pat.reason,
        matchCount: matches.length,
        sampleTitles: matches.slice(0, 3),
      });
    }
  }

  return suggestions.sort((a, b) => b.matchCount - a.matchCount);
}
