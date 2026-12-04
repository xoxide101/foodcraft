import { GoogleGenAI, Type } from '@google/genai';
import type {
  IngredientItem,
  IngredientSwap,
  LifestyleMealIdea,
  Recipe,
  RemixResult,
} from '../src/types.ts';

function createGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error(
      'GEMINI_API_KEY is not configured on this server. Add your key in Secrets/environment, or switch the Remix Engine to "Offline Local Rules" to remix locally with zero external API calls.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export async function remixRecipeWithGemini(params: {
  sourceRecipe: Recipe;
  fusionRecipe?: Recipe | null;
  targetLifestyles: string[];
  customNotes: string;
}): Promise<RemixResult> {
  const ai = createGeminiClient();
  const { sourceRecipe, fusionRecipe, targetLifestyles, customNotes } = params;

  const promptParts = [
    `Transform the following recipe into a practical, restaurant-quality culinary remix tailored for these lifestyle goals: ${
      targetLifestyles.length > 0 ? targetLifestyles.join(', ') : 'Balanced whole-food upgrade'
    }.`,
    customNotes.trim() ? `Additional user instructions / pantry constraints: ${customNotes.trim()}` : '',
    `\nPRIMARY RECIPE:\nTitle: ${sourceRecipe.title}\nCuisine: ${sourceRecipe.cuisine}\nServings: ${sourceRecipe.servings}\nIngredients:\n${sourceRecipe.ingredients
      .map((i) => `- ${i.amount} ${i.item}${i.notes ? ` (${i.notes})` : ''}`)
      .join('\n')}\nInstructions:\n${sourceRecipe.instructions.map((s, idx) => `${idx + 1}. ${s}`).join('\n')}`,
  ];

  if (fusionRecipe) {
    promptParts.push(
      `\nFUSION SECOND RECIPE (blend core flavor profiles and techniques harmoniously with the Primary Recipe):\nTitle: ${fusionRecipe.title}\nCuisine: ${fusionRecipe.cuisine}\nIngredients:\n${fusionRecipe.ingredients
        .map((i) => `- ${i.amount} ${i.item}${i.notes ? ` (${i.notes})` : ''}`)
        .join('\n')}`
    );
  }

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: promptParts.filter(Boolean).join('\n'),
    config: {
      systemInstruction:
        'You are an executive test-kitchen chef and culinary nutritionist. Produce concrete, delicious, technically sound recipe remixes with exact quantities, honest ingredient swap explanations, and realistic macro estimates per serving.',
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING },
          description: { type: Type.STRING },
          cuisine: { type: Type.STRING },
          prepMinutes: { type: Type.INTEGER },
          cookMinutes: { type: Type.INTEGER },
          servings: { type: Type.INTEGER },
          lifestyleTags: { type: Type.ARRAY, items: { type: Type.STRING } },
          culinaryRationale: { type: Type.STRING },
          swaps: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                original: { type: Type.STRING },
                replacement: { type: Type.STRING },
                reason: { type: Type.STRING },
              },
              required: ['original', 'replacement', 'reason'],
            },
          },
          ingredients: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                amount: { type: Type.STRING },
                item: { type: Type.STRING },
                notes: { type: Type.STRING },
              },
              required: ['amount', 'item'],
            },
          },
          instructions: { type: Type.ARRAY, items: { type: Type.STRING } },
          nutrition: {
            type: Type.OBJECT,
            properties: {
              calories: { type: Type.INTEGER },
              proteinG: { type: Type.INTEGER },
              carbsG: { type: Type.INTEGER },
              fatG: { type: Type.INTEGER },
              fiberG: { type: Type.INTEGER },
            },
          },
          chefTips: { type: Type.ARRAY, items: { type: Type.STRING } },
        },
        required: [
          'title',
          'description',
          'cuisine',
          'prepMinutes',
          'cookMinutes',
          'servings',
          'lifestyleTags',
          'culinaryRationale',
          'swaps',
          'ingredients',
          'instructions',
          'nutrition',
          'chefTips',
        ],
      },
    },
  });

  const rawText = (response.text ?? '').trim();
  if (!rawText) {
    throw new Error('The AI chef returned an empty response. Please try again.');
  }

  const parsed = JSON.parse(rawText) as Omit<RemixResult, 'engine'>;
  return {
    ...parsed,
    engine: 'gemini',
  };
}

export async function generateLifestyleIdeasWithGemini(params: {
  lifestyles: string[];
  pantryItems: string[];
  maxMinutes: number;
  cravingNotes: string;
  sampleArchiveTitles: string[];
}): Promise<LifestyleMealIdea[]> {
  const ai = createGeminiClient();
  const { lifestyles, pantryItems, maxMinutes, cravingNotes, sampleArchiveTitles } = params;

  const prompt = [
    `Generate 4 distinct, inspiring meal ideas tailored to these lifestyle choices: ${
      lifestyles.length > 0 ? lifestyles.join(', ') : 'Balanced everyday cooking'
    }.`,
    `Maximum total time budget: ${maxMinutes} minutes.`,
    pantryItems.length > 0 ? `Ingredients the user already has on hand: ${pantryItems.join(', ')}.` : '',
    cravingNotes.trim() ? `Flavor / mood notes: ${cravingNotes.trim()}` : '',
    sampleArchiveTitles.length > 0
      ? `For inspiration, here are a few dishes already in their archive: ${sampleArchiveTitles.slice(0, 6).join('; ')}.`
      : '',
  ]
    .filter(Boolean)
    .join('\n');

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: prompt,
    config: {
      systemInstruction:
        'You are a creative culinary strategist helping home cooks turn lifestyle goals and pantry items into delicious, practical meals. Keep ingredients specific and steps clear.',
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            title: { type: Type.STRING },
            description: { type: Type.STRING },
            cuisine: { type: Type.STRING },
            prepMinutes: { type: Type.INTEGER },
            cookMinutes: { type: Type.INTEGER },
            servings: { type: Type.INTEGER },
            lifestyleFit: { type: Type.STRING },
            lifestyleTags: { type: Type.ARRAY, items: { type: Type.STRING } },
            keyIngredients: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  amount: { type: Type.STRING },
                  item: { type: Type.STRING },
                  notes: { type: Type.STRING },
                },
                required: ['amount', 'item'],
              },
            },
            quickSteps: { type: Type.ARRAY, items: { type: Type.STRING } },
            nutrition: {
              type: Type.OBJECT,
              properties: {
                calories: { type: Type.INTEGER },
                proteinG: { type: Type.INTEGER },
                carbsG: { type: Type.INTEGER },
                fatG: { type: Type.INTEGER },
                fiberG: { type: Type.INTEGER },
              },
            },
          },
          required: [
            'title',
            'description',
            'cuisine',
            'prepMinutes',
            'cookMinutes',
            'servings',
            'lifestyleFit',
            'lifestyleTags',
            'keyIngredients',
            'quickSteps',
            'nutrition',
          ],
        },
      },
    },
  });

  const rawText = (response.text ?? '').trim();
  if (!rawText) {
    throw new Error('The AI culinary strategist returned an empty response. Please try again.');
  }

  return JSON.parse(rawText) as LifestyleMealIdea[];
}

// ============================================================================
// 100% OFFLINE LOCAL RULE ENGINE (Zero external API calls for local self-host)
// ============================================================================

interface SubstitutionRule {
  lifestyle: string;
  match: RegExp;
  replacement: string;
  reason: string;
  carbDelta?: number;
  proteinDelta?: number;
  calDelta?: number;
}

const OFFLINE_RULES: SubstitutionRule[] = [
  // Keto / Low-Carb
  {
    lifestyle: 'Keto / Low-Carb',
    match: /\b(ramen noodles|pasta|spaghetti|linguine|noodles)\b/i,
    replacement: 'shirataki konjac noodles or spiralized zucchini',
    reason: 'Cuts net carbohydrates by ~40g per serving while keeping noodle texture.',
    carbDelta: -36,
    calDelta: -140,
  },
  {
    lifestyle: 'Keto / Low-Carb',
    match: /\b(sourdough bread|bread|tortilla|bun|farro|rice|quinoa)\b/i,
    replacement: 'cauliflower rice or crisp toasted almond-flax flatbread',
    reason: 'Eliminates high-glycemic grains to keep the dish ketogenic.',
    carbDelta: -32,
    calDelta: -110,
  },
  {
    lifestyle: 'Keto / Low-Carb',
    match: /\b(honey|sugar|maple syrup|brown sugar)\b/i,
    replacement: 'allulose or monk fruit sweetener',
    reason: 'Preserves balanced sweetness with zero glycemic impact.',
    carbDelta: -14,
    calDelta: -55,
  },
  {
    lifestyle: 'Keto / Low-Carb',
    match: /\b(chickpeas|lentils|black beans|beans)\b/i,
    replacement: 'roasted lupini beans or toasted pepitas & hemp hearts',
    reason: 'Delivers plant protein and crunch with minimal net carbs.',
    carbDelta: -22,
    proteinDelta: 4,
  },
  // Plant-Based / Vegan
  {
    lifestyle: 'Plant-Based / Vegan',
    match: /\b(salmon|cod|fish|tuna)\b/i,
    replacement: 'marinated king oyster mushroom medallions or nori-glazed tofu steaks',
    reason: 'Recreates flaky umami richness using whole plant ingredients.',
    calDelta: -60,
  },
  {
    lifestyle: 'Plant-Based / Vegan',
    match: /\b(chicken|turkey|beef|brisket|pork)\b/i,
    replacement: 'pressed extra-firm tempeh or shredded jackfruit & seared seitan',
    reason: 'Provides hearty savory bite and protein completely plant-based.',
    calDelta: -50,
  },
  {
    lifestyle: 'Plant-Based / Vegan',
    match: /\b(butter)\b/i,
    replacement: 'cold-pressed olive oil or cultured vegan oat butter',
    reason: 'Replaces dairy fat while keeping glossy pan-sauce emulsion.',
  },
  {
    lifestyle: 'Plant-Based / Vegan',
    match: /\b(ricotta|greek yogurt|cottage cheese|cheddar|mozzarella|cheese)\b/i,
    replacement: 'whipped lemon-cashew ricotta or unsweetened soy skyr',
    reason: 'Delivers tangy creaminess with zero animal dairy.',
  },
  {
    lifestyle: 'Plant-Based / Vegan',
    match: /\b(eggs?|egg)\b/i,
    replacement: 'black-salt (kala namak) silken tofu scramble or chickpea-flour frittata base',
    reason: 'Replaces egg structure and sulfurous richness for vegan diets.',
  },
  {
    lifestyle: 'Plant-Based / Vegan',
    match: /\b(honey)\b/i,
    replacement: 'pure maple syrup or date nectar',
    reason: 'Plant-derived floral sweetness replacing bee honey.',
  },
  // Dairy-Free
  {
    lifestyle: 'Dairy-Free',
    match: /\b(butter)\b/i,
    replacement: 'extra-virgin olive oil or refined avocado oil',
    reason: 'Removes dairy proteins and lactose while supporting high-heat searing.',
  },
  {
    lifestyle: 'Dairy-Free',
    match: /\b(ricotta|greek yogurt|cottage cheese|cheese|cream|milk)\b/i,
    replacement: 'unsweetened coconut yogurt or blended silken tofu cream',
    reason: 'Maintains rich mouthfeel without lactose or casein.',
  },
  // Gluten-Free
  {
    lifestyle: 'Gluten-Free',
    match: /\b(ramen noodles|wheat noodles|pasta)\b/i,
    replacement: 'brown rice ramen noodles or buckwheat soba (100% buckwheat)',
    reason: '100% gluten-free noodles with springy chew.',
  },
  {
    lifestyle: 'Gluten-Free',
    match: /\b(sourdough bread|bread flour|flour|farro)\b/i,
    replacement: 'certified gluten-free oat-buckwheat sourdough or tri-color quinoa',
    reason: 'Eliminates wheat gluten while adding whole-grain fiber.',
  },
  {
    lifestyle: 'Gluten-Free',
    match: /\b(soy sauce)\b/i,
    replacement: 'certified gluten-free tamari',
    reason: 'Identical savory umami depth with zero wheat.',
  },
  // Nut-Free
  {
    lifestyle: 'Nut-Free',
    match: /\b(pistachios|almonds|walnuts|cashews|peanuts|pine nuts)\b/i,
    replacement: 'toasted pumpkin seeds (pepitas) and sunflower seeds',
    reason: 'Preserves nutty crunch safely for tree-nut and peanut allergies.',
  },
];

export function remixRecipeOffline(params: {
  sourceRecipe: Recipe;
  fusionRecipe?: Recipe | null;
  targetLifestyles: string[];
  customNotes: string;
}): RemixResult {
  const { sourceRecipe, fusionRecipe, targetLifestyles, customNotes } = params;
  const activeLifestyles = targetLifestyles.length > 0 ? targetLifestyles : ['Whole-Food / Low-Sugar'];

  const swaps: IngredientSwap[] = [];
  let carbDelta = 0;
  let proteinDelta = 0;
  let calDelta = 0;

  const baseIngredients: IngredientItem[] = [...sourceRecipe.ingredients];
  if (fusionRecipe) {
    // Bring in up to 3 signature aromatic ingredients from the fusion dish
    const extras = fusionRecipe.ingredients.slice(0, 3).map((ing) => ({
      ...ing,
      notes: ing.notes ? `${ing.notes} (fusion accent)` : 'fusion accent',
    }));
    baseIngredients.push(...extras);
  }

  const transformedIngredients: IngredientItem[] = baseIngredients.map((ing) => {
    for (const style of activeLifestyles) {
      const rule = OFFLINE_RULES.find((r) => r.lifestyle === style && r.match.test(ing.item));
      if (rule) {
        swaps.push({
          original: `${ing.amount} ${ing.item}`,
          replacement: `${ing.amount} ${rule.replacement}`,
          reason: rule.reason,
        });
        carbDelta += rule.carbDelta ?? 0;
        proteinDelta += rule.proteinDelta ?? 0;
        calDelta += rule.calDelta ?? 0;
        return {
          amount: ing.amount,
          item: rule.replacement,
          notes: ing.notes,
        };
      }
    }
    return ing;
  });

  if (activeLifestyles.includes('High-Protein / Athletic')) {
    transformedIngredients.push({
      amount: '3 tbsp',
      item: 'hemp hearts or unflavored collagen / pea protein booster',
      notes: 'high-protein finish',
    });
    swaps.push({
      original: 'Standard protein baseline',
      replacement: '+3 tbsp hemp hearts / protein booster',
      reason: 'Raises per-serving protein by ~12g to meet athletic recovery targets.',
    });
    proteinDelta += 12;
    calDelta += 110;
  }

  const prefix = fusionRecipe
    ? `${sourceRecipe.title.split(' with ')[0]} × ${fusionRecipe.cuisine} Fusion`
    : `${activeLifestyles[0].split(' / ')[0]} ${sourceRecipe.title}`;

  const prepMinutes = activeLifestyles.includes('Quick Weeknight (<30m)')
    ? Math.min(sourceRecipe.prepMinutes, 10)
    : sourceRecipe.prepMinutes;
  const cookMinutes = activeLifestyles.includes('Quick Weeknight (<30m)')
    ? Math.min(sourceRecipe.cookMinutes, 18)
    : sourceRecipe.cookMinutes;

  const instructions = [...sourceRecipe.instructions];
  if (swaps.length > 0) {
    instructions.unshift(
      `Prep lifestyle swaps first: measure out ${swaps
        .slice(0, 3)
        .map((s) => s.replacement)
        .join(', ')} before heating the pan.`
    );
  }
  if (fusionRecipe) {
    instructions.push(
      `Finish with the ${fusionRecipe.cuisine} fusion accents right before plating so their aromatics stay bright.`
    );
  }
  if (customNotes.trim()) {
    instructions.push(`Custom kitchen adjustment applied: ${customNotes.trim()}.`);
  }

  const baseNut = sourceRecipe.nutrition || {};
  const nutrition = {
    calories: Math.max(120, (baseNut.calories ?? 420) + calDelta),
    proteinG: Math.max(6, (baseNut.proteinG ?? 22) + proteinDelta),
    carbsG: Math.max(2, (baseNut.carbsG ?? 32) + carbDelta),
    fatG: baseNut.fatG ?? 18,
    fiberG: (baseNut.fiberG ?? 5) + (activeLifestyles.includes('Plant-Based / Vegan') ? 3 : 0),
  };

  return {
    engine: 'offline-rules',
    title: prefix,
    description: fusionRecipe
      ? `Offline rule-engine fusion combining ${sourceRecipe.title} with ${fusionRecipe.cuisine} notes from ${fusionRecipe.title}, adapted for ${activeLifestyles.join(', ')}.`
      : `Locally remixed for ${activeLifestyles.join(', ')} using deterministic culinary substitution rules with zero external network calls.`,
    cuisine: fusionRecipe ? `${sourceRecipe.cuisine} / ${fusionRecipe.cuisine}` : sourceRecipe.cuisine,
    prepMinutes,
    cookMinutes,
    servings: sourceRecipe.servings,
    lifestyleTags: Array.from(new Set([...activeLifestyles, ...sourceRecipe.lifestyleTags.slice(0, 2)])),
    culinaryRationale:
      swaps.length > 0
        ? `Applied ${swaps.length} targeted ingredient swap(s) using FoodCraft's local substitution engine to meet ${activeLifestyles.join(' + ')} guidelines while preserving core texture and seasoning balance.`
        : `This dish already aligns closely with ${activeLifestyles.join(', ')}; pacing and seasoning were tuned for clean preparation.`,
    swaps,
    ingredients: transformedIngredients,
    instructions,
    nutrition,
    chefTips: [
      'Taste acid and salt balance right before serving, as plant-based and low-carb substitutes absorb seasoning differently.',
      'Save this remix into your local SQLite vault to index it for instant FTS5 search later.',
    ],
  };
}

export function generateLifestyleIdeasOffline(params: {
  lifestyles: string[];
  pantryItems: string[];
  maxMinutes: number;
}): LifestyleMealIdea[] {
  const { lifestyles, pantryItems, maxMinutes } = params;
  const active = lifestyles.length > 0 ? lifestyles : ['Mediterranean'];
  const pantryHighlight = pantryItems.length > 0 ? pantryItems.slice(0, 3).join(', ') : 'seasonal greens, garlic, olive oil';
  const isVegan = active.some((l) => /vegan|plant/i.test(l));
  const isKeto = active.some((l) => /keto|low-carb/i.test(l));

  const proteinA = isVegan ? 'seared herb-marinated tofu & hemp hearts' : 'lemon-oregano seared chicken breast';
  const baseA = isKeto ? 'charred cauliflower rice' : 'warm herbed quinoa';

  return [
    {
      title: `Skillet ${isVegan ? 'Crispy Tofu' : 'Herb Chicken'} & ${pantryItems[0] || 'Charred Greens'} Bowl`,
      description: `A fast local-pantry bowl built around ${pantryHighlight}, calibrated for ${active.join(' + ')}.`,
      cuisine: 'Mediterranean',
      prepMinutes: 8,
      cookMinutes: Math.min(18, Math.max(10, maxMinutes - 8)),
      servings: 2,
      lifestyleFit: `Honors ${active.join(', ')} while putting your pantry ingredients (${pantryHighlight}) to work.`,
      lifestyleTags: active,
      keyIngredients: [
        { amount: '12 oz', item: proteinA },
        { amount: '2 cups', item: baseA },
        { amount: '2 cups', item: pantryHighlight },
        { amount: '2 tbsp', item: 'extra-virgin olive oil & lemon zest' },
      ],
      quickSteps: [
        `Sear ${proteinA} in olive oil over medium-high heat until deeply golden.`,
        `Toss in ${pantryHighlight} with garlic and sauté 4 minutes until crisp-tender.`,
        `Serve over ${baseA} with fresh lemon juice and flaky sea salt.`,
      ],
      nutrition: { calories: 440, proteinG: isVegan ? 24 : 38, carbsG: isKeto ? 9 : 34, fatG: 22, fiberG: 7 },
    },
    {
      title: `Roasted Garlic ${isVegan ? 'White Bean & Kale' : 'Salmon & Asparagus'} One-Pan Supper`,
      description: `Single-pan low-cleanup dinner ready in under ${maxMinutes} minutes with bright citrus aromatics.`,
      cuisine: 'Global',
      prepMinutes: 7,
      cookMinutes: Math.min(18, Math.max(12, maxMinutes - 7)),
      servings: 2,
      lifestyleFit: `Designed for ${active.join(', ')} with minimal prep and balanced macros.`,
      lifestyleTags: active,
      keyIngredients: [
        { amount: '1 lb', item: isVegan ? 'cannellini beans or lupini beans & lacinato kale' : 'wild salmon fillets' },
        { amount: '1 bunch', item: 'trimmed asparagus or broccoli florets' },
        { amount: '3 cloves', item: 'smashed garlic' },
        { amount: '1', item: 'lemon, thinly sliced' },
      ],
      quickSteps: [
        'Preheat oven to 425°F and coat sheet pan lightly with olive oil.',
        'Roast vegetables and garlic 10 minutes, add main protein and lemon slices, and roast 8–10 minutes more.',
        'Finish with cracked pepper and fresh herbs straight from the pan.',
      ],
      nutrition: { calories: 415, proteinG: isVegan ? 19 : 36, carbsG: isKeto ? 8 : 28, fatG: 23, fiberG: 6 },
    },
    {
      title: `Ginger-Sesame ${isKeto ? 'Cabbage Ribbon' : 'Buckwheat Soba'} Stir-Fry`,
      description: 'High-heat wok-style stir-fry featuring toasted sesame, grated ginger, and crisp aromatics.',
      cuisine: 'Japanese',
      prepMinutes: 10,
      cookMinutes: 10,
      servings: 2,
      lifestyleFit: `Fast ${active.join(' + ')} supper under 20 minutes with zero refined sugars.`,
      lifestyleTags: Array.from(new Set([...active, 'Quick Weeknight (<30m)'])),
      keyIngredients: [
        { amount: '4 cups', item: isKeto ? 'finely shredded napa cabbage ribbons' : '100% buckwheat soba noodles' },
        { amount: '10 oz', item: isVegan ? 'edamame and shiitake mushrooms' : 'sliced lean turkey or shrimp' },
        { amount: '2 tbsp', item: 'gluten-free tamari & rice vinegar' },
        { amount: '1 tbsp', item: 'fresh grated ginger & toasted sesame oil' },
      ],
      quickSteps: [
        'Sear mushrooms or protein in a scorching skillet for 4 minutes.',
        'Add ginger, garlic, and base ribbons/noodles with tamari and rice vinegar.',
        'Toss briskly for 2 minutes, kill heat, and drizzle toasted sesame oil.',
      ],
      nutrition: { calories: 385, proteinG: 28, carbsG: isKeto ? 11 : 42, fatG: 14, fiberG: 6 },
    },
  ];
}

export async function suggestCategoriesWithGemini(params: {
  sampleRecipes: Array<{ title: string; ingredientsSnippet: string }>;
  existingCategories: string[];
}): Promise<
  Array<{
    category: string;
    subcategories: string[];
    reason: string;
    sampleTitles: string[];
  }>
> {
  const ai = createGeminiClient();
  const listText = params.sampleRecipes
    .slice(0, 60)
    .map((r, i) => `${i + 1}. ${r.title} (${r.ingredientsSnippet.slice(0, 90)})`)
    .join('\n');

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: `Analyze these recipe archive entries and suggest 3 to 6 helpful NEW top-level food categories (each with 2–4 clean subcategories) that are NOT already in this existing list: [${params.existingCategories.join(', ')}].

RECIPES:
${listText}`,
    config: {
      systemInstruction:
        'You are a culinary archivist organizing a personal recipe index card catalog. Suggest practical, crisp food categories & subcategories grounded in the actual recipes provided.',
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          suggestions: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                category: { type: Type.STRING },
                subcategories: { type: Type.ARRAY, items: { type: Type.STRING } },
                reason: { type: Type.STRING },
                sampleTitles: { type: Type.ARRAY, items: { type: Type.STRING } },
              },
              required: ['category', 'subcategories', 'reason', 'sampleTitles'],
            },
          },
        },
        required: ['suggestions'],
      },
    },
  });

  const parsed = JSON.parse(response.text || '{"suggestions":[]}') as {
    suggestions?: Array<{
      category: string;
      subcategories: string[];
      reason: string;
      sampleTitles: string[];
    }>;
  };
  return parsed.suggestions || [];
}

export async function categorizeRecipesWithGemini(params: {
  recipes: Array<{ id: number; title: string; ingredientsSnippet: string }>;
  categoryTree: Array<{ name: string; subcategories: string[] }>;
}): Promise<Array<{ id: number; category: string; subcategory: string; reason: string }>> {
  const ai = createGeminiClient();
  const taxonomyText = params.categoryTree
    .map((c) => `- ${c.name}: [${c.subcategories.join(', ')}]`)
    .join('\n');
  const itemsText = params.recipes
    .slice(0, 60)
    .map((r) => `ID ${r.id}: ${r.title} | ${r.ingredientsSnippet.slice(0, 100)}`)
    .join('\n');

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: `Assign EVERY recipe below to the best-fitting Category and Subcategory strictly from this approved taxonomy:
${taxonomyText}

RECIPES TO SORT:
${itemsText}`,
    config: {
      systemInstruction:
        'You are a precise culinary librarian. Return one assignment per recipe ID using exact Category and Subcategory names from the provided taxonomy.',
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          assignments: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                id: { type: Type.INTEGER },
                category: { type: Type.STRING },
                subcategory: { type: Type.STRING },
                reason: { type: Type.STRING },
              },
              required: ['id', 'category', 'subcategory', 'reason'],
            },
          },
        },
        required: ['assignments'],
      },
    },
  });

  const parsed = JSON.parse(response.text || '{"assignments":[]}') as {
    assignments?: Array<{ id: number; category: string; subcategory: string; reason: string }>;
  };
  return parsed.assignments || [];
}
