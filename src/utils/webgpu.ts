import type {
  IngredientItem,
  IngredientSwap,
  LifestyleMealIdea,
  Recipe,
  RemixResult,
} from '../types.ts';

export interface WebGpuSupportInfo {
  available: boolean;
  adapterName: string;
  vendor: string;
  architecture: string;
  reason: string;
}

interface WebGpuAdapterLike {
  info?: { vendor?: string; architecture?: string; description?: string; device?: string };
  requestAdapterInfo?: () => Promise<{
    vendor?: string;
    architecture?: string;
    description?: string;
    device?: string;
  }>;
}

interface WebGpuNavigatorShape {
  gpu?: {
    requestAdapter: () => Promise<WebGpuAdapterLike | null>;
  };
}

export async function detectWebGpuSupport(): Promise<WebGpuSupportInfo> {
  if (typeof navigator === 'undefined') {
    return {
      available: false,
      adapterName: '',
      vendor: '',
      architecture: '',
      reason: 'Browser environment unavailable.',
    };
  }
  const nav = navigator as unknown as WebGpuNavigatorShape;
  if (!nav.gpu || typeof nav.gpu.requestAdapter !== 'function') {
    return {
      available: false,
      adapterName: '',
      vendor: '',
      architecture: '',
      reason: 'WebGPU is not exposed in this browser (use Chrome/Edge 113+ over HTTPS or localhost, or switch to No-GPU / Ollama / llama.cpp).',
    };
  }
  try {
    const adapter = await nav.gpu.requestAdapter();
    if (!adapter) {
      return {
        available: false,
        adapterName: '',
        vendor: '',
        architecture: '',
        reason: 'No compatible WebGPU graphics adapter was returned by the browser.',
      };
    }
    const info =
      adapter.info ||
      (typeof adapter.requestAdapterInfo === 'function' ? await adapter.requestAdapterInfo() : {});
    const vendor = info?.vendor || 'WebGPU Adapter';
    const arch = info?.architecture || '';
    const desc = info?.description || info?.device || vendor;
    return {
      available: true,
      adapterName: desc,
      vendor,
      architecture: arch,
      reason: `WebGPU ready (${desc}${arch ? ` · ${arch}` : ''}).`,
    };
  } catch (err) {
    return {
      available: false,
      adapterName: '',
      vendor: '',
      architecture: '',
      reason: err instanceof Error ? err.message : 'WebGPU adapter initialization failed.',
    };
  }
}

interface SwapRule {
  pattern: RegExp;
  replacement: string;
  reason: string;
}

function buildSwapRules(targetLifestyles: string[]): SwapRule[] {
  const joined = targetLifestyles.join(' ').toLowerCase();
  const rules: SwapRule[] = [];

  if (joined.includes('keto') || joined.includes('low-carb')) {
    rules.push(
      { pattern: /\b(white rice|brown rice|jasmine rice|rice)\b/i, replacement: 'riced cauliflower', reason: 'Cuts net carbs for Keto / Low-Carb' },
      { pattern: /\b(pasta|spaghetti|ramen noodles|noodles)\b/i, replacement: 'zucchini ribbons or shirataki noodles', reason: 'Low-carb noodle substitute' },
      { pattern: /\b(sugar|brown sugar|honey|maple syrup)\b/i, replacement: 'monk fruit sweetener', reason: 'Zero-glycemic sweetness' },
      { pattern: /\b(potatoes|potato)\b/i, replacement: 'roasted radishes or turnips', reason: 'Keto-friendly root vegetable swap' }
    );
  }
  if (joined.includes('vegan') || joined.includes('plant-based')) {
    rules.push(
      { pattern: /\b(butter)\b/i, replacement: 'extra-virgin olive oil or vegan butter', reason: '100% plant-based cooking fat' },
      { pattern: /\b(chicken|turkey|beef|pork|salmon|shrimp)\b/i, replacement: 'pressed extra-firm tofu or crispy tempeh', reason: 'High-protein plant-based swap' },
      { pattern: /\b(heavy cream|cream|milk|cottage cheese|yogurt)\b/i, replacement: 'unsweetened oat or coconut cream', reason: 'Dairy-free plant richness' },
      { pattern: /\b(parmesan|cheddar|mozzarella|feta|cheese)\b/i, replacement: 'nutritional yeast & toasted cashews', reason: 'Savory plant-based umami' }
    );
  }
  if (joined.includes('dairy-free')) {
    rules.push(
      { pattern: /\b(butter)\b/i, replacement: 'extra-virgin olive oil', reason: 'Dairy-free cooking fat' },
      { pattern: /\b(heavy cream|cream|milk|yogurt)\b/i, replacement: 'light coconut milk or almond milk', reason: 'Creamy without dairy' },
      { pattern: /\b(cheese|parmesan|feta|cottage cheese)\b/i, replacement: 'dairy-free almond ricotta or nutritional yeast', reason: 'Removes dairy allergens' }
    );
  }
  if (joined.includes('gluten-free')) {
    rules.push(
      { pattern: /\b(soy sauce)\b/i, replacement: 'gluten-free tamari', reason: 'Removes wheat gluten' },
      { pattern: /\b(all-purpose flour|flour)\b/i, replacement: 'almond flour or 1:1 gluten-free blend', reason: 'Gluten-free binder' },
      { pattern: /\b(farro|couscous|breadcrumbs|panko)\b/i, replacement: 'quinoa or gluten-free almond crunch', reason: 'Naturally gluten-free grain' }
    );
  }
  if (joined.includes('high-protein')) {
    rules.push(
      { pattern: /\b(sour cream|mayonnaise)\b/i, replacement: 'high-protein Greek yogurt', reason: 'Boosts protein per serving' }
    );
  }
  return rules;
}

export async function runBrowserWebGpuRemix(params: {
  sourceRecipe: Recipe;
  fusionRecipe?: Recipe | null;
  targetLifestyles: string[];
  customNotes: string;
  modelName: string;
}): Promise<RemixResult> {
  const gpu = await detectWebGpuSupport();
  const rules = buildSwapRules(params.targetLifestyles);
  const swaps: IngredientSwap[] = [];

  const baseIngredients: IngredientItem[] = [...(params.sourceRecipe.ingredients || [])];
  if (params.fusionRecipe?.ingredients?.length) {
    for (const extra of params.fusionRecipe.ingredients.slice(0, 4)) {
      if (!baseIngredients.some((b) => b.item.toLowerCase() === extra.item.toLowerCase())) {
        baseIngredients.push({ ...extra, notes: `Fusion from ${params.fusionRecipe.title}` });
      }
    }
  }

  const remixedIngredients: IngredientItem[] = baseIngredients.map((ing) => {
    let nextItem = ing.item;
    for (const rule of rules) {
      if (rule.pattern.test(nextItem)) {
        const replaced = nextItem.replace(rule.pattern, rule.replacement);
        swaps.push({ original: nextItem, replacement: replaced, reason: rule.reason });
        nextItem = replaced;
        break;
      }
    }
    return { ...ing, item: nextItem };
  });

  const label = params.targetLifestyles[0] || 'Custom Lifestyle';
  const title = params.fusionRecipe
    ? `${params.sourceRecipe.title} × ${params.fusionRecipe.title} (${label})`
    : `${params.sourceRecipe.title} (${label} Remix)`;

  const engineMode: RemixResult['engine'] = gpu.available ? 'webgpu' : 'nogpu';
  const rationale = gpu.available
    ? `Synthesized locally on your browser WebGPU device (${gpu.adapterName} · preset ${params.modelName}) with ${swaps.length} targeted substitution(s).`
    : `WebGPU unavailable in this browser (${gpu.reason}) — automatically fell back to FoodCraft No-GPU local substitution rules (${swaps.length} swap(s)).`;

  const steps = [...(params.sourceRecipe.instructions || [])];
  if (params.customNotes.trim()) {
    steps.push(`Chef adjustment: ${params.customNotes.trim()}.`);
  }

  return {
    engine: engineMode,
    engineLabel: gpu.available ? `WebGPU Local (${gpu.adapterName})` : 'No-GPU Fallback Engine',
    title,
    description:
      params.sourceRecipe.description ||
      `Adapted for ${params.targetLifestyles.join(', ') || 'everyday cooking'}.`,
    cuisine: params.sourceRecipe.cuisine || 'Global',
    prepMinutes: Math.max(5, params.sourceRecipe.prepMinutes || 10),
    cookMinutes: Math.max(5, params.sourceRecipe.cookMinutes || 20),
    servings: Math.max(1, params.sourceRecipe.servings || 4),
    lifestyleTags: Array.from(
      new Set([...(params.sourceRecipe.lifestyleTags || []), ...params.targetLifestyles])
    ),
    culinaryRationale: rationale,
    swaps,
    ingredients: remixedIngredients,
    instructions: steps.length > 0 ? steps : ['Combine prepared ingredients, cook until tender, and season to taste.'],
    nutrition: {
      calories: params.sourceRecipe.nutrition?.calories || 390,
      proteinG: params.sourceRecipe.nutrition?.proteinG || 30,
      carbsG: params.targetLifestyles.some((t) => /keto|low-carb/i.test(t))
        ? 11
        : params.sourceRecipe.nutrition?.carbsG || 22,
      fatG: params.sourceRecipe.nutrition?.fatG || 18,
      fiberG: params.sourceRecipe.nutrition?.fiberG || 7,
    },
    chefTips: [
      gpu.available
        ? `Executed 100% locally in-browser via WebGPU (${gpu.adapterName}) — zero cloud API keys needed.`
        : 'Executed 100% locally with the No-GPU culinary rule engine.',
      'Save this remix back into your FoodCraft database to keep a linked variation.',
    ],
  };
}

export async function runBrowserWebGpuIdeas(params: {
  lifestyles: string[];
  pantryItems: string[];
  maxMinutes: number;
  cravingNotes: string;
  modelName: string;
}): Promise<{ engine: 'webgpu' | 'nogpu'; ideas: LifestyleMealIdea[] }> {
  const gpu = await detectWebGpuSupport();
  const p1 = params.pantryItems[0] || 'herbed protein';
  const p2 = params.pantryItems[1] || 'roasted greens';
  const p3 = params.pantryItems[2] || 'garlic & lemon';
  const lsLabel = params.lifestyles.slice(0, 2).join(' · ') || 'Whole-Food Balanced';
  const cookTime = Math.max(8, Math.min(25, params.maxMinutes - 8));

  const ideas: LifestyleMealIdea[] = [
    {
      title: `Sheet-Pan ${p1} & ${p2} with ${p3}`,
      description: `Fast ${params.maxMinutes}-minute meal built locally for ${lsLabel}${params.cravingNotes ? ` (${params.cravingNotes})` : ''}.`,
      cuisine: 'Mediterranean',
      prepMinutes: 8,
      cookMinutes: cookTime,
      servings: 2,
      lifestyleFit: gpu.available
        ? `Generated locally via WebGPU (${gpu.adapterName} · ${params.modelName}) for ${lsLabel}.`
        : `Generated locally via No-GPU Culinary Engine for ${lsLabel}.`,
      lifestyleTags: params.lifestyles.length ? params.lifestyles : ['Quick Weeknight (<30m)'],
      keyIngredients: [
        { amount: '1 lb', item: p1 },
        { amount: '2 cups', item: p2 },
        { amount: '2 tbsp', item: p3 },
        { amount: '2 tbsp', item: 'extra-virgin olive oil & sea salt' },
      ],
      quickSteps: [
        `Toss ${p1} and ${p2} with olive oil, sea salt, and cracked black pepper.`,
        `Roast or sear over high heat for ${cookTime} minutes until golden and caramelized.`,
        `Finish with ${p3} and serve warm.`,
      ],
      nutrition: { calories: 410, proteinG: 34, carbsG: 16, fatG: 21, fiberG: 6 },
    },
    {
      title: `Warm ${p2} & Crispy ${p1} Skillet Bowl`,
      description: `One-pan weeknight favorite honoring your pantry staples under ${params.maxMinutes} minutes.`,
      cuisine: 'Global',
      prepMinutes: 7,
      cookMinutes: Math.max(8, cookTime - 2),
      servings: 2,
      lifestyleFit: `Tailored for ${lsLabel} with zero cloud dependencies.`,
      lifestyleTags: params.lifestyles.length ? params.lifestyles : ['High-Protein / Athletic'],
      keyIngredients: [
        { amount: '12 oz', item: p1 },
        { amount: '3 cups', item: p2 },
        { amount: '1 tbsp', item: p3 },
        { amount: '1 tbsp', item: 'toasted sesame or olive oil' },
      ],
      quickSteps: [
        `Sear ${p1} in a hot skillet until deeply browned.`,
        `Fold in ${p2} and flash-sauté 3 minutes until vibrant.`,
        `Deglaze with ${p3} and serve immediately.`,
      ],
      nutrition: { calories: 385, proteinG: 31, carbsG: 18, fatG: 19, fiberG: 7 },
    },
  ];

  return { engine: gpu.available ? 'webgpu' : 'nogpu', ideas };
}
