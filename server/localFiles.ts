import fs from 'fs';
import path from 'path';
import { db, formatIngredientsText, storagePaths } from './db.ts';
import {
  finishDebugRun,
  recordDebugChunk,
  recordDebugEvent,
  startDebugRun,
} from './debugDiagnostics.ts';
import { beginTurboBulkSession, endTurboBulkSession } from './turboBulk.ts';
import { formatMysqlInsertRow } from './mysqlBridge.ts';
import type { DedupeMode, Visibility } from '../src/types.ts';
import { classifyRecipeLocally } from '../src/categoryEngine.ts';
import {
  computeBatchChecksum,
  computeRecipeFingerprint,
  generateRecipeUid,
} from './recipeFingerprint.ts';
import {
  cleanRecipeTitle,
  cleanTextField,
  detectCsvDelimiter,
  detectTextDatasetFormat,
  inferCookMinutesFromText,
  inferLifestyleTags,
  inferServingsFromText,
  massageListField,
  parseDurationMinutes,
  splitIngredientAmount,
  StreamingCsvParser,
  type ColumnMapping,
  type MassageOptions,
} from '../src/csvMassage.ts';

export type { ColumnMapping, MassageOptions };

export function resolveConfinedPath(baseDir: string, filename: string): string {
  const safeName = path.basename(filename).replace(/[^a-zA-Z0-9._-]/g, '_');
  if (!safeName || safeName === '.' || safeName === '..') {
    throw new Error('Invalid filename.');
  }
  const normalizedBase = path.resolve(baseDir);
  const resolved = path.resolve(normalizedBase, safeName);
  if (!resolved.startsWith(normalizedBase + path.sep)) {
    throw new Error('Path escapes local FoodCraft archive boundary.');
  }
  return resolved;
}

export function listLocalDirectoryFiles(dir: string, allowedExts?: string[]) {
  try {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    return entries
      .filter((e) => e.isFile())
      .map((e) => {
        const full = path.join(dir, e.name);
        const stat = fs.statSync(full);
        const ext = path.extname(e.name).toLowerCase();
        return {
          name: e.name,
          sizeBytes: stat.size,
          modifiedAt: stat.mtime.toISOString(),
          ext,
        };
      })
      .filter((f) => !allowedExts || allowedExts.includes(f.ext))
      .sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
  } catch {
    return [];
  }
}

export interface ParsedBulkRow {
  title: string;
  description: string;
  cuisine: string;
  category: string;
  subcategory: string;
  prepMinutes: number;
  cookMinutes: number;
  servings: number;
  ingredients: Array<{ amount: string; item: string; notes?: string }>;
  instructions: string[];
  lifestyleTags: string[];
  nutrition: Record<string, number>;
}

export function normalizeRawRecipeObject(
  raw: Record<string, unknown>,
  columnMap?: ColumnMapping,
  massage?: MassageOptions
): ParsedBulkRow | null {
  const opts: MassageOptions = {
    stripHtml: massage?.stripHtml !== false,
    parseArrays: massage?.parseArrays !== false,
    inferLifestyles: massage?.inferLifestyles !== false,
    skipDuplicates: Boolean(massage?.skipDuplicates),
  };

  const lowerMap: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) {
    lowerMap[k.toLowerCase().trim()] = v;
  }

  const pick = (mappedKey: string | undefined, fallbacks: string[]): unknown => {
    if (mappedKey && mappedKey.trim()) {
      const exact = raw[mappedKey] ?? lowerMap[mappedKey.toLowerCase().trim()];
      if (exact !== undefined) return exact;
    }
    for (const fb of fallbacks) {
      if (lowerMap[fb] !== undefined) return lowerMap[fb];
    }
    return undefined;
  };

  const title = cleanRecipeTitle(
    pick(columnMap?.title, ['title', 'name', 'recipe_name', 'recipename', 'dish']) ?? '',
    opts.stripHtml
  );
  if (!title) return null;

  const description = cleanTextField(
    pick(columnMap?.description, ['description', 'summary', 'notes', 'subtitle']) ?? '',
    opts.stripHtml
  );
  const cuisine =
    cleanTextField(
      pick(columnMap?.cuisine, ['cuisine', 'category', 'recipecategory', 'region']) ?? 'Global',
      opts.stripHtml
    ) || 'Global';

  const rawPrep = pick(columnMap?.prepTime, ['prep_minutes', 'prepminutes', 'preptime', 'prep_time']);
  const rawCook = pick(columnMap?.cookTime, ['cook_minutes', 'cookminutes', 'cooktime', 'cook_time', 'totaltime']);
  const rawServings = pick(columnMap?.servings, ['servings', 'yield', 'recipeyield', 'recipeservings']);

  const rawIngredients =
    pick(columnMap?.ingredients, [
      'ingredients',
      'recipeingredientparts',
      'ner',
      'ingredient_list',
    ]) ?? [];
  const rawQuantities = pick(undefined, ['recipeingredientquantities', 'quantities']);

  let ingredients: Array<{ amount: string; item: string; notes?: string }> = [];
  if (
    Array.isArray(rawIngredients) &&
    rawIngredients.length > 0 &&
    typeof rawIngredients[0] === 'object' &&
    rawIngredients[0] !== null
  ) {
    ingredients = (rawIngredients as Array<Record<string, unknown>>)
      .map((obj) => ({
        amount: cleanTextField(obj.amount ?? obj.quantity ?? '', opts.stripHtml),
        item: cleanTextField(obj.item ?? obj.name ?? '', opts.stripHtml),
        notes: obj.notes ? cleanTextField(obj.notes, opts.stripHtml) : undefined,
      }))
      .filter((x) => x.item.length > 0);
  } else {
    const parts = massageListField(rawIngredients, opts);
    const qtys = rawQuantities ? massageListField(rawQuantities, opts) : [];
    ingredients = parts.map((line, idx) => {
      if (qtys[idx] && qtys[idx].toUpperCase() !== 'NA') {
        return { amount: qtys[idx], item: line };
      }
      return splitIngredientAmount(line);
    });
  }

  const instructions = massageListField(
    pick(columnMap?.instructions, [
      'instructions',
      'directions',
      'recipeinstructions',
      'steps',
      'method',
    ]) ?? [],
    opts
  );

  const prepMinutes = parseDurationMinutes(rawPrep, 15);
  const inferredCook = rawCook === undefined ? inferCookMinutesFromText(instructions) : null;
  const cookMinutes =
    rawCook !== undefined ? parseDurationMinutes(rawCook, 20) : inferredCook ?? 20;

  const parsedServings = Number(String(rawServings ?? '').replace(/[^\d.]/g, ''));
  const inferredServings =
    rawServings === undefined ? inferServingsFromText(instructions) : null;
  const servings =
    Number.isFinite(parsedServings) && parsedServings >= 1
      ? Math.min(200, Math.round(parsedServings))
      : inferredServings ?? 4;

  let lifestyleTags = massageListField(
    pick(columnMap?.lifestyleTags, ['lifestyle_tags', 'lifestyletags', 'tags', 'keywords', 'diet']) ??
      [],
    opts
  );

  if (lifestyleTags.length === 0 && opts.inferLifestyles && ingredients.length > 0) {
    const fullText = [title, ...ingredients.map((i) => i.item), ...instructions].join(' ');
    lifestyleTags = inferLifestyleTags(fullText, prepMinutes + cookMinutes);
  }

  let nutrition: Record<string, number> = {};
  if (lowerMap.nutrition && typeof lowerMap.nutrition === 'object' && !Array.isArray(lowerMap.nutrition)) {
    nutrition = lowerMap.nutrition as Record<string, number>;
  } else {
    const cal = Number(lowerMap.calories);
    const prot = Number(lowerMap.proteincontent ?? lowerMap.protein);
    const carb = Number(lowerMap.carbohydratecontent ?? lowerMap.carbs);
    const fat = Number(lowerMap.fatcontent ?? lowerMap.fat);
    const fiber = Number(lowerMap.fibercontent ?? lowerMap.fiber);
    if (Number.isFinite(cal) && cal > 0) nutrition.calories = Math.round(cal);
    if (Number.isFinite(prot) && prot >= 0) nutrition.proteinG = Math.round(prot);
    if (Number.isFinite(carb) && carb >= 0) nutrition.carbsG = Math.round(carb);
    if (Number.isFinite(fat) && fat >= 0) nutrition.fatG = Math.round(fat);
    if (Number.isFinite(fiber) && fiber >= 0) nutrition.fiberG = Math.round(fiber);
  }

  const explicitCat = cleanTextField(
    pick(undefined, ['category', 'food_category', 'course', 'recipecategory']) ?? '',
    opts.stripHtml
  );
  const explicitSub = cleanTextField(
    pick(undefined, ['subcategory', 'sub_category']) ?? '',
    opts.stripHtml
  );
  const autoClassified = classifyRecipeLocally({
    title,
    cuisine,
    ingredientsText: ingredients.map((i) => i.item).join(' '),
    instructionsText: instructions.join(' '),
    lifestyleTags,
  });
  const category = (explicitCat || autoClassified.category || 'Uncategorized').slice(0, 80);
  const subcategory = (explicitSub || autoClassified.subcategory || '').slice(0, 80);

  return {
    title: title.slice(0, 220),
    description: description.slice(0, 1000),
    cuisine: cuisine.slice(0, 60),
    category,
    subcategory,
    prepMinutes,
    cookMinutes,
    servings,
    ingredients: ingredients.slice(0, 120),
    instructions: instructions.slice(0, 80),
    lifestyleTags: lifestyleTags.slice(0, 20),
    nutrition,
  };
}

export interface BatchNormalizationReport {
  rows: ParsedBulkRow[];
  invalidCount: number;
  emptyIngredientsCount: number;
  emptyInstructionsCount: number;
  problemSamples: Array<{
    indexInChunk: number;
    reason: string;
    title?: string;
    keysPreview?: string[];
  }>;
}

export function normalizeBatchWithDiagnostics(
  rawItems: unknown[],
  columnMap?: ColumnMapping,
  massage?: MassageOptions
): BatchNormalizationReport {
  const rows: ParsedBulkRow[] = [];
  let invalidCount = 0;
  let emptyIngredientsCount = 0;
  let emptyInstructionsCount = 0;
  const problemSamples: BatchNormalizationReport['problemSamples'] = [];

  for (let i = 0; i < rawItems.length; i++) {
    const item = rawItems[i];
    if (!item || typeof item !== 'object') {
      invalidCount++;
      if (problemSamples.length < 8) {
        problemSamples.push({ indexInChunk: i, reason: 'not_an_object' });
      }
      continue;
    }
    const obj = item as Record<string, unknown>;
    const normalized = normalizeRawRecipeObject(obj, columnMap, massage);
    if (!normalized) {
      invalidCount++;
      if (problemSamples.length < 8) {
        problemSamples.push({
          indexInChunk: i,
          reason: 'missing_title',
          keysPreview: Object.keys(obj).slice(0, 8),
        });
      }
      continue;
    }
    if (normalized.ingredients.length === 0) {
      emptyIngredientsCount++;
      if (problemSamples.length < 8) {
        problemSamples.push({
          indexInChunk: i,
          reason: 'empty_ingredients',
          title: normalized.title.slice(0, 80),
        });
      }
    }
    if (normalized.instructions.length === 0) {
      emptyInstructionsCount++;
      if (problemSamples.length < 8) {
        problemSamples.push({
          indexInChunk: i,
          reason: 'empty_instructions',
          title: normalized.title.slice(0, 80),
        });
      }
    }
    rows.push(normalized);
  }

  return {
    rows,
    invalidCount,
    emptyIngredientsCount,
    emptyInstructionsCount,
    problemSamples,
  };
}

export const SAMPLE_TEST_CSV = [
  'title,cuisine,prep_minutes,cook_minutes,servings,ingredients,directions,tags',
  '"Crispy Garlic Butter Chickpea Skillet",Mediterranean,8,14,3,"[""2 cans chickpeas, drained"",""3 tbsp olive oil"",""4 cloves garlic, sliced"",""1 tsp smoked paprika"",""2 cups baby spinach"",""1 lemon, zested""]","[""Pat chickpeas dry and crisp in hot olive oil for 8 minutes."",""Add sliced garlic and smoked paprika for 1 minute."",""Fold in spinach until wilted and finish with lemon zest.""]","Plant-Based / Vegan;Gluten-Free;Dairy-Free;Quick Weeknight (<30m)"',
  '"Lemon Dill Baked Trout with Fennel",Nordic,10,18,2,"[""2 wild trout fillets"",""1 bulb fennel, thinly shaved"",""2 tbsp olive oil"",""1/4 cup fresh dill"",""1 lemon, sliced""]","[""Toss shaved fennel with olive oil on a parchment sheet pan."",""Lay trout fillets over fennel with lemon slices and dill."",""Bake at 400F for 16 to 18 minutes until flaky.""]","Keto / Low-Carb;High-Protein / Athletic;Gluten-Free;Dairy-Free"',
  '"Smoky Chipotle Black Bean Sweet Potato Tacos",Mexican,12,22,4,"[""2 medium sweet potatoes, cubed"",""1 can black beans"",""2 tbsp chipotle in adobo"",""8 corn tortillas"",""1 avocado, sliced"",""1 lime""]","[""Roast cubed sweet potatoes with oil and cumin at 425F for 22 minutes."",""Simmer black beans with minced chipotle for 5 minutes."",""Fill warm corn tortillas and top with sliced avocado and lime.""]","Plant-Based / Vegan;Gluten-Free;Dairy-Free;Budget-Friendly"',
  '"Sesame Ginger Ground Beef & Broccoli Bowls",Korean,10,15,4,"[""1.5 lb lean ground beef"",""4 cups broccoli florets"",""3 tbsp tamari"",""1 tbsp grated fresh ginger"",""2 tsp toasted sesame oil"",""2 scallions""]","[""Brown ground beef over high heat until caramelized."",""Steam-saute broccoli florets right in the pan with 2 tbsp water."",""Toss with tamari, ginger, and sesame oil; serve with scallions.""]","Keto / Low-Carb;High-Protein / Athletic;Dairy-Free;Quick Weeknight (<30m)"',
  '"Roasted Cauliflower & Rosemary White Bean Soup",Italian,12,25,4,"[""1 head cauliflower florets"",""2 cans cannellini beans"",""4 cups vegetable broth"",""2 sprigs fresh rosemary"",""3 cloves garlic"",""2 tbsp extra-virgin olive oil""]","[""Roast cauliflower and garlic at 425F until golden."",""Simmer roasted florets, white beans, rosemary, and broth 12 minutes."",""Blend until velvety smooth and finish with olive oil.""]","Plant-Based / Vegan;Gluten-Free;Dairy-Free;Anti-Inflammatory;Budget-Friendly"',
  '"Matcha Chia Overnight Protein Pudding",Japanese,5,0,2,"[""6 tbsp chia seeds"",""2 cups unsweetened almond milk"",""2 tsp ceremonial matcha"",""1 scoop vanilla plant protein"",""1 tbsp maple syrup""]","[""Whisk matcha, protein powder, maple syrup, and almond milk until smooth."",""Stir in chia seeds thoroughly and chill at least 4 hours."",""Top with fresh berries before serving.""]","Plant-Based / Vegan;Gluten-Free;Dairy-Free;High-Protein / Athletic"',
].join('\n') + '\n';

export const SAMPLE_TEST_JSONL = [
  JSON.stringify({
    title: 'Charred Broccolini & Lemon Ricotta Penne',
    description: 'Bright weeknight pasta with seared broccolini, lemon zest, and creamy ricotta.',
    cuisine: 'Italian',
    prepMinutes: 10,
    cookMinutes: 15,
    servings: 4,
    ingredients: [
      { amount: '12 oz', item: 'bronze-die penne or chickpea penne' },
      { amount: '1 bunch', item: 'broccolini, chopped' },
      { amount: '1 cup', item: 'whole-milk ricotta' },
      { amount: '1', item: 'lemon, zested and juiced' },
      { amount: '1/2 tsp', item: 'crushed red pepper flakes' },
    ],
    instructions: [
      'Boil pasta in salted water, saving 1 cup pasta water.',
      'Char broccolini in olive oil with garlic and chili flakes.',
      'Toss hot pasta with ricotta, lemon zest, broccolini, and splashes of pasta water.',
    ],
    lifestyleTags: ['Vegetarian', 'Quick Weeknight (<30m)', 'Budget-Friendly'],
  }),
  JSON.stringify({
    title: 'Turmeric Ginger Poached Chicken Lettuce Bowls',
    description: 'Anti-inflammatory golden broth poached chicken over crisp greens and herbs.',
    cuisine: 'Thai',
    prepMinutes: 10,
    cookMinutes: 18,
    servings: 3,
    ingredients: [
      { amount: '1.25 lb', item: 'chicken breast tenders' },
      { amount: '3 cups', item: 'chicken bone broth' },
      { amount: '1 tbsp', item: 'fresh grated turmeric and ginger' },
      { amount: '4 cups', item: 'shredded romaine and cucumber' },
      { amount: '1/4 cup', item: 'fresh mint and cilantro' },
    ],
    instructions: [
      'Simmer broth with grated turmeric, ginger, and smashed garlic for 5 minutes.',
      'Poach chicken gently for 10 minutes until 165F, then shred.',
      'Serve warm chicken and spoonfuls of golden broth over crisp greens and herbs.',
    ],
    lifestyleTags: ['Keto / Low-Carb', 'High-Protein / Athletic', 'Gluten-Free', 'Dairy-Free', 'Anti-Inflammatory'],
  }),
  JSON.stringify({
    title: 'Miso Maple Glazed Roasted Eggplant',
    description: 'Caramelized Japanese nasu dengaku style eggplant halves with toasted sesame.',
    cuisine: 'Japanese',
    prepMinutes: 8,
    cookMinutes: 22,
    servings: 2,
    ingredients: [
      { amount: '2', item: 'Japanese eggplants, halved and scored' },
      { amount: '2 tbsp', item: 'white miso paste' },
      { amount: '1 tbsp', item: 'pure maple syrup' },
      { amount: '1 tbsp', item: 'mirin or rice vinegar' },
      { amount: '1 tbsp', item: 'toasted sesame seeds' },
    ],
    instructions: [
      'Brush scored eggplant halves with neutral oil and roast cut-side down at 425F for 15 minutes.',
      'Flip, brush generously with miso-maple-mirin glaze, and broil 4 minutes until bubbly.',
      'Finish with toasted sesame seeds and sliced scallions.',
    ],
    lifestyleTags: ['Plant-Based / Vegan', 'Dairy-Free', 'Nut-Free', 'Mediterranean'],
  }),
  JSON.stringify({
    title: 'Za’atar Spiced Lamb & Cucumber Herb Flatbreads',
    description: 'Savory skillet-seared spiced lamb tucked onto warm flatbreads with cooling yogurt.',
    cuisine: 'Middle Eastern',
    prepMinutes: 10,
    cookMinutes: 12,
    servings: 4,
    ingredients: [
      { amount: '1 lb', item: 'ground lamb or lean beef' },
      { amount: '2 tbsp', item: 'za’atar spice blend' },
      { amount: '1 cup', item: 'diced Persian cucumber and tomato' },
      { amount: '1/2 cup', item: 'plain Greek yogurt' },
      { amount: '4', item: 'warm flatbreads or lettuce wraps' },
    ],
    instructions: [
      'Sear lamb in a hot skillet with za’atar, cumin, and sea salt for 7 minutes.',
      'Spread Greek yogurt onto warm flatbreads.',
      'Pile spiced lamb, crisp cucumber-tomato salad, and fresh parsley on top.',
    ],
    lifestyleTags: ['High-Protein / Athletic', 'Mediterranean', 'Nut-Free', 'Quick Weeknight (<30m)'],
  }),
].join('\n') + '\n';

export function ensureSampleImportFiles(): void {
  try {
    const existing = listLocalDirectoryFiles(storagePaths.importsDir, ['.csv', '.json', '.jsonl', '.ndjson']);
    if (existing.length > 0) return;
    fs.writeFileSync(
      resolveConfinedPath(storagePaths.importsDir, 'sample_recipenlg_test.csv'),
      SAMPLE_TEST_CSV,
      'utf-8'
    );
    fs.writeFileSync(
      resolveConfinedPath(storagePaths.importsDir, 'sample_foodcraft_test.jsonl'),
      SAMPLE_TEST_JSONL,
      'utf-8'
    );
  } catch {
    // Non-fatal if filesystem is read-only
  }
}

export interface BulkInsertResult {
  inserted: number;
  duplicatesSkipped: number;
  exactDuplicates: number;
  ingredientDuplicates: number;
  titleDuplicates: number;
  batchChecksum: string;
  firstRecipeId?: number;
  lastRecipeId?: number;
  firstTitle?: string;
  lastTitle?: string;
  firstChecksum?: string;
  lastChecksum?: string;
  lastCategory?: string;
  lastSubcategory?: string;
  lastCuisine?: string;
  categoryCounts: Record<string, number>;
  subcategoryCounts: Record<string, number>;
  cuisineCounts: Record<string, number>;
  lifestyleCounts: Record<string, number>;
}

export function resolveDedupeMode(
  dedupeMode?: DedupeMode,
  skipDuplicates?: boolean
): DedupeMode {
  if (
    dedupeMode === 'exact_hash' ||
    dedupeMode === 'ingredients' ||
    dedupeMode === 'strict_title' ||
    dedupeMode === 'allow_all'
  ) {
    return dedupeMode;
  }
  return skipDuplicates === false ? 'allow_all' : 'exact_hash';
}

export function checkBatchDuplicates(params: {
  rows: ParsedBulkRow[];
  ownerId: number;
}): {
  totalChecked: number;
  uniqueCount: number;
  exactMatches: number;
  ingredientMatches: number;
  titleMatches: number;
  batchChecksum: string;
  samples: Array<{
    title: string;
    checksum: string;
    contentHashShort: string;
    status: 'new' | 'exact_duplicate' | 'ingredient_duplicate' | 'title_duplicate';
    matchedRecipeId?: number;
    matchedTitle?: string;
  }>;
} {
  const findExact = db.prepare(
    'SELECT id, title FROM recipes WHERE content_hash = ? AND checksum = ? LIMIT 1'
  );
  const findIng = db.prepare(
    'SELECT id, title FROM recipes WHERE ingredient_hash = ? LIMIT 1'
  );
  const findTitle = db.prepare(
    'SELECT id, title FROM recipes WHERE owner_id = ? AND title_hash = ? LIMIT 1'
  );

  const seenContent = new Set<string>();
  const seenIng = new Set<string>();
  const seenTitle = new Set<string>();
  const allHashes: string[] = [];

  let uniqueCount = 0;
  let exactMatches = 0;
  let ingredientMatches = 0;
  let titleMatches = 0;
  const samples: Array<{
    title: string;
    checksum: string;
    contentHashShort: string;
    status: 'new' | 'exact_duplicate' | 'ingredient_duplicate' | 'title_duplicate';
    matchedRecipeId?: number;
    matchedTitle?: string;
  }> = [];

  for (const r of params.rows) {
    const fp = computeRecipeFingerprint({
      title: r.title,
      ingredients: r.ingredients,
      instructions: r.instructions,
    });
    allHashes.push(fp.contentHash);

    let status: 'new' | 'exact_duplicate' | 'ingredient_duplicate' | 'title_duplicate' = 'new';
    let matchedRecipeId: number | undefined;
    let matchedTitle: string | undefined;

    const exactRow = seenContent.has(fp.contentHash)
      ? { id: 0, title: '(Earlier in this file)' }
      : (findExact.get(fp.contentHash, fp.checksum) as { id: number; title: string } | undefined);

    if (exactRow) {
      status = 'exact_duplicate';
      exactMatches++;
      matchedRecipeId = exactRow.id || undefined;
      matchedTitle = exactRow.title;
    } else {
      const ingRow = seenIng.has(fp.ingredientHash)
        ? { id: 0, title: '(Earlier in this file)' }
        : (findIng.get(fp.ingredientHash) as { id: number; title: string } | undefined);
      if (ingRow) {
        status = 'ingredient_duplicate';
        ingredientMatches++;
        matchedRecipeId = ingRow.id || undefined;
        matchedTitle = ingRow.title;
      } else {
        const titleRow = seenTitle.has(fp.titleHash)
          ? { id: 0, title: '(Earlier in this file)' }
          : (findTitle.get(params.ownerId, fp.titleHash) as { id: number; title: string } | undefined);
        if (titleRow) {
          status = 'title_duplicate';
          titleMatches++;
          matchedRecipeId = titleRow.id || undefined;
          matchedTitle = titleRow.title;
        } else {
          uniqueCount++;
        }
      }
    }

    seenContent.add(fp.contentHash);
    seenIng.add(fp.ingredientHash);
    seenTitle.add(fp.titleHash);

    if (samples.length < 15) {
      samples.push({
        title: r.title,
        checksum: fp.checksum,
        contentHashShort: fp.contentHash.slice(0, 12),
        status,
        matchedRecipeId,
        matchedTitle,
      });
    }
  }

  return {
    totalChecked: params.rows.length,
    uniqueCount,
    exactMatches,
    ingredientMatches,
    titleMatches,
    batchChecksum: computeBatchChecksum(allHashes),
    samples,
  };
}

export function insertBulkRecipeRows(params: {
  rows: ParsedBulkRow[];
  ownerId: number;
  visibility: Visibility;
  collectionId: number | null;
  sourceBatch: string;
  skipDuplicates?: boolean;
  dedupeMode?: DedupeMode;
}): BulkInsertResult {
  const mode = resolveDedupeMode(params.dedupeMode, params.skipDuplicates);

  // Covering-index lookup on content_hash avoids heap disk seeks on 500k+ row archives
  const existsExactStmt = db.prepare(
    'SELECT 1 FROM recipes WHERE content_hash = ? LIMIT 1'
  );
  const existsIngStmt = db.prepare(
    'SELECT 1 FROM recipes WHERE ingredient_hash = ? LIMIT 1'
  );
  const existsTitleStmt = db.prepare(
    'SELECT 1 FROM recipes WHERE owner_id = ? AND title_hash = ? LIMIT 1'
  );

  const insertStmt = db.prepare(`
    INSERT INTO recipes (
      owner_id, collection_id, title, description, cuisine, category, subcategory,
      prep_minutes, cook_minutes, servings,
      ingredients_json, ingredients_text, instructions_json,
      lifestyle_tags_json, lifestyle_tags_text, nutrition_json,
      visibility, source_type, source_batch,
      recipe_uid, content_hash, ingredient_hash, title_hash, checksum
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'imported', ?, ?, ?, ?, ?, ?)
  `);

  let inserted = 0;
  let exactDuplicates = 0;
  let ingredientDuplicates = 0;
  let titleDuplicates = 0;
  let firstRecipeId: number | undefined;
  let lastRecipeId: number | undefined;
  let firstTitle: string | undefined;
  let lastTitle: string | undefined;
  let firstChecksum: string | undefined;
  let lastChecksum: string | undefined;
  let lastCategory: string | undefined;
  let lastSubcategory: string | undefined;
  let lastCuisine: string | undefined;

  const categoryCounts: Record<string, number> = {};
  const subcategoryCounts: Record<string, number> = {};
  const cuisineCounts: Record<string, number> = {};
  const lifestyleCounts: Record<string, number> = {};

  const seenContent = new Set<string>();
  const seenIng = new Set<string>();
  const seenTitle = new Set<string>();
  const insertedHashes: string[] = [];

  const runBatch = db.transaction((items: ParsedBulkRow[]) => {
    for (const r of items) {
      const fp = computeRecipeFingerprint({
        title: r.title,
        ingredients: r.ingredients,
        instructions: r.instructions,
      });

      if (mode !== 'allow_all') {
        if (seenContent.has(fp.contentHash) || existsExactStmt.get(fp.contentHash)) {
          exactDuplicates++;
          continue;
        }
        if (
          (mode === 'ingredients' || mode === 'strict_title') &&
          (seenIng.has(fp.ingredientHash) || existsIngStmt.get(fp.ingredientHash))
        ) {
          ingredientDuplicates++;
          continue;
        }
        if (
          mode === 'strict_title' &&
          (seenTitle.has(fp.titleHash) || existsTitleStmt.get(params.ownerId, fp.titleHash))
        ) {
          titleDuplicates++;
          continue;
        }
      }

      seenContent.add(fp.contentHash);
      seenIng.add(fp.ingredientHash);
      seenTitle.add(fp.titleHash);
      insertedHashes.push(fp.contentHash);

      const info = insertStmt.run(
        params.ownerId,
        params.collectionId,
        r.title,
        r.description,
        r.cuisine,
        r.category,
        r.subcategory,
        r.prepMinutes,
        r.cookMinutes,
        r.servings,
        JSON.stringify(r.ingredients),
        formatIngredientsText(r.ingredients),
        JSON.stringify(r.instructions),
        JSON.stringify(r.lifestyleTags),
        r.lifestyleTags.join(', '),
        JSON.stringify(r.nutrition),
        params.visibility,
        params.sourceBatch,
        generateRecipeUid(),
        fp.contentHash,
        fp.ingredientHash,
        fp.titleHash,
        fp.checksum
      );
      const newId = Number(info.lastInsertRowid);
      if (firstRecipeId === undefined) {
        firstRecipeId = newId;
        firstTitle = r.title;
        firstChecksum = fp.checksum;
      }
      lastRecipeId = newId;
      lastTitle = r.title;
      lastChecksum = fp.checksum;
      lastCategory = r.category || 'Uncategorized';
      lastSubcategory = r.subcategory || '';
      lastCuisine = r.cuisine || 'Global';

      categoryCounts[lastCategory] = (categoryCounts[lastCategory] || 0) + 1;
      if (lastSubcategory) {
        const subKey = `${lastCategory} › ${lastSubcategory}`;
        subcategoryCounts[subKey] = (subcategoryCounts[subKey] || 0) + 1;
      }
      if (lastCuisine) {
        cuisineCounts[lastCuisine] = (cuisineCounts[lastCuisine] || 0) + 1;
      }
      for (const tag of r.lifestyleTags) {
        if (tag) lifestyleCounts[tag] = (lifestyleCounts[tag] || 0) + 1;
      }

      inserted++;
    }
  });

  runBatch(params.rows);
  return {
    inserted,
    duplicatesSkipped: exactDuplicates + ingredientDuplicates + titleDuplicates,
    exactDuplicates,
    ingredientDuplicates,
    titleDuplicates,
    batchChecksum: computeBatchChecksum(insertedHashes),
    firstRecipeId,
    lastRecipeId,
    firstTitle,
    lastTitle,
    firstChecksum,
    lastChecksum,
    lastCategory,
    lastSubcategory,
    lastCuisine,
    categoryCounts,
    subcategoryCounts,
    cuisineCounts,
    lifestyleCounts,
  };
}

// Stream a file directly from <FOODCRAFT_DATA_DIR>/imports/ in 2,000-row WAL transactions
// Uses stateful RFC-4180 multi-line CSV parsing so embedded newlines inside quoted fields never break rows.
export async function streamImportLocalFile(params: {
  filename: string;
  sourceBatch?: string;
  ownerId: number;
  visibility: Visibility;
  collectionId: number | null;
  maxRows?: number;
  massage?: MassageOptions;
}): Promise<{
  rowsImported: number;
  duplicatesSkipped: number;
  exactDuplicates: number;
  ingredientDuplicates: number;
  titleDuplicates: number;
  dedupeMode: DedupeMode;
  batchChecksum: string;
  sourceBatch: string;
  format: string;
}> {
  const fullPath = resolveConfinedPath(storagePaths.importsDir, params.filename);
  if (!fs.existsSync(fullPath)) {
    throw new Error(`File "${params.filename}" was not found in ${storagePaths.importsDir}`);
  }

  const rawExt = path.extname(fullPath).toLowerCase();
  const fileSizeBytes = fs.statSync(fullPath).size;
  const batchCap =
    params.maxRows === 0
      ? Number.MAX_SAFE_INTEGER
      : params.maxRows && params.maxRows > 0
      ? params.maxRows
      : 100000;
  const dedupeMode = resolveDedupeMode(params.massage?.dedupeMode, params.massage?.skipDuplicates);
  const runStartedAt = Date.now();
  let ext = rawExt;
  let detectedDelimiter = '';
  if (rawExt === '.csv' || rawExt === '.tsv' || rawExt === '.txt') {
    const fd = fs.openSync(fullPath, 'r');
    const peekBuf = Buffer.alloc(8192);
    const peekBytes = fs.readSync(fd, peekBuf, 0, 8192, 0);
    fs.closeSync(fd);
    const peekText = peekBuf.subarray(0, peekBytes).toString('utf-8');
    if (rawExt === '.txt') {
      ext = `.${detectTextDatasetFormat(peekText)}`;
    }
    if (ext === '.csv' || ext === '.tsv') {
      detectedDelimiter = ext === '.tsv' ? '\t' : detectCsvDelimiter(peekText);
    }
  }

  const resolvedSourceBatch = (params.sourceBatch || '').trim().slice(0, 120) || params.filename;

  const runUid = startDebugRun({
    ownerId: params.ownerId,
    sourceKind: 'local_disk',
    filename: resolvedSourceBatch,
    format: ext.replace('.', ''),
    fileSizeBytes,
    detectedDelimiter,
    massageOptions: (params.massage || {}) as Record<string, unknown>,
    dedupeMode,
    rowLimit: batchCap === Number.MAX_SAFE_INTEGER ? 0 : batchCap,
  });

  let totalImported = 0;
  let totalDupes = 0;
  let exactDupes = 0;
  let ingDupes = 0;
  let titleDupes = 0;
  let chunkIndex = 0;
  let rowOffset = 0;
  let pendingInvalid = 0;
  let pendingProblems = 0;
  const chunkChecksums: string[] = [];

  const flushItems = (items: ParsedBulkRow[]) => {
    if (items.length === 0 && pendingInvalid === 0) return;
    chunkIndex++;
    const t0 = Date.now();
    const res = insertBulkRecipeRows({
      rows: items,
      ownerId: params.ownerId,
      visibility: params.visibility,
      collectionId: params.collectionId,
      sourceBatch: resolvedSourceBatch,
      skipDuplicates: params.massage?.skipDuplicates,
      dedupeMode,
    });
    const chunkMs = Date.now() - t0;
    totalImported += res.inserted;
    totalDupes += res.duplicatesSkipped;
    exactDupes += res.exactDuplicates;
    ingDupes += res.ingredientDuplicates;
    titleDupes += res.titleDuplicates;
    if (res.inserted > 0) chunkChecksums.push(res.batchChecksum);

    recordDebugChunk({
      runUid,
      chunkIndex,
      rowOffset,
      rowsScanned: items.length + pendingInvalid,
      rowsInserted: res.inserted,
      duplicatesSkipped: res.duplicatesSkipped,
      exactDuplicates: res.exactDuplicates,
      ingredientDuplicates: res.ingredientDuplicates,
      titleDuplicates: res.titleDuplicates,
      rowsInvalid: pendingInvalid,
      problemCount: pendingProblems,
      chunkMs,
      firstRowTitle: res.firstTitle || items[0]?.title,
      lastRowTitle: res.lastTitle || items[items.length - 1]?.title,
      firstRecipeId: res.firstRecipeId,
      lastRecipeId: res.lastRecipeId,
      firstChecksum: res.firstChecksum,
      lastChecksum: res.lastChecksum,
      batchChecksum: res.batchChecksum,
    });

    rowOffset += items.length + pendingInvalid;
    pendingInvalid = 0;
    pendingProblems = 0;
  };

  const useTurbo = fileSizeBytes >= 5 * 1024 * 1024 || batchCap >= 5000;
  const LOCAL_BATCH_ROWS = useTurbo ? 4000 : 2000;
  if (useTurbo) {
    beginTurboBulkSession(`local:${params.filename}`);
  }

  try {
    if (ext === '.json') {
      const rawContent = fs.readFileSync(fullPath, 'utf-8');
      const parsed = JSON.parse(rawContent);
      const arr: Record<string, unknown>[] = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.recipes)
        ? parsed.recipes
        : [parsed];
      if (arr[0] && typeof arr[0] === 'object') {
        db.prepare('UPDATE import_debug_runs SET detected_columns_json = ? WHERE run_uid = ?').run(
          JSON.stringify(Object.keys(arr[0]).slice(0, 80)),
          runUid
        );
      }
      const buffer: ParsedBulkRow[] = [];
      for (const item of arr) {
        if (totalImported + buffer.length >= batchCap) break;
        if (item && typeof item === 'object') {
          const normalized = normalizeRawRecipeObject(item, undefined, params.massage);
          if (normalized) {
            if (normalized.ingredients.length === 0) pendingProblems++;
            buffer.push(normalized);
          } else {
            pendingInvalid++;
            pendingProblems++;
          }
        } else {
          pendingInvalid++;
          pendingProblems++;
        }
        if (buffer.length >= LOCAL_BATCH_ROWS) {
          flushItems(buffer.splice(0, buffer.length));
        }
      }
      flushItems(buffer);
    } else if (ext === '.csv' || ext === '.tsv') {
      const delimiter = (detectedDelimiter || ',') as ',' | '\t' | ';';
      const parser = new StreamingCsvParser(delimiter);
      let headers: string[] | null = null;
      const buffer: ParsedBulkRow[] = [];

      const stream = fs.createReadStream(fullPath, { encoding: 'utf-8', highWaterMark: 1024 * 1024 });
      for await (const chunk of stream) {
        if (totalImported + buffer.length >= batchCap) {
          stream.destroy();
          break;
        }
        const rows = parser.push(String(chunk));
        for (const cols of rows) {
          if (totalImported + buffer.length >= batchCap) break;
          if (!headers) {
            headers = cols.map((h) => h.trim());
            db.prepare('UPDATE import_debug_runs SET detected_columns_json = ? WHERE run_uid = ?').run(
              JSON.stringify(headers.filter(Boolean).slice(0, 80)),
              runUid
            );
            recordDebugEvent({
              runUid,
              level: 'info',
              category: 'schema',
              chunkIndex: 0,
              rowOffset: 0,
              message: `Detected ${headers.filter(Boolean).length} CSV headers using delimiter "${delimiter === '\t' ? 'TAB' : delimiter}".`,
              detail: { headers: headers.filter(Boolean).slice(0, 30) },
            });
            continue;
          }
          const obj: Record<string, unknown> = {};
          headers.forEach((h, idx) => {
            obj[h] = cols[idx] ?? '';
          });
          const normalized = normalizeRawRecipeObject(obj, undefined, params.massage);
          if (normalized) {
            if (normalized.ingredients.length === 0) pendingProblems++;
            buffer.push(normalized);
          } else {
            pendingInvalid++;
            pendingProblems++;
            if (pendingInvalid <= 5) {
              recordDebugEvent({
                runUid,
                level: 'warn',
                category: 'row_parse',
                chunkIndex: chunkIndex + 1,
                rowOffset: rowOffset + buffer.length + pendingInvalid,
                message: 'Skipped row with missing/empty title during CSV stream.',
                detail: { columnCount: cols.length, headerCount: headers.length },
              });
            }
          }
          if (buffer.length >= LOCAL_BATCH_ROWS) flushItems(buffer.splice(0, buffer.length));
        }
      }

      if (totalImported + buffer.length < batchCap) {
        for (const cols of parser.flush()) {
          if (totalImported + buffer.length >= batchCap) break;
          if (!headers) {
            headers = cols.map((h) => h.trim());
            continue;
          }
          const obj: Record<string, unknown> = {};
          headers.forEach((h, idx) => {
            obj[h] = cols[idx] ?? '';
          });
          const normalized = normalizeRawRecipeObject(obj, undefined, params.massage);
          if (normalized) {
            buffer.push(normalized);
          } else {
            pendingInvalid++;
            pendingProblems++;
          }
        }
      }
      flushItems(buffer);
    } else if (ext === '.jsonl' || ext === '.ndjson') {
      const buffer: ParsedBulkRow[] = [];
      let recordedCols = false;
      const stream = fs.createReadStream(fullPath, { encoding: 'utf-8', highWaterMark: 1024 * 1024 });
      let leftover = '';
      for await (const chunk of stream) {
        if (totalImported + buffer.length >= batchCap) {
          stream.destroy();
          break;
        }
        const lines = (leftover + String(chunk)).split(/\r?\n/);
        leftover = lines.pop() || '';
        for (const line of lines) {
          if (totalImported + buffer.length >= batchCap) break;
          const trimmed = line.trim();
          if (!trimmed) continue;
          try {
            const obj = JSON.parse(trimmed) as Record<string, unknown>;
            if (!recordedCols && obj && typeof obj === 'object') {
              recordedCols = true;
              db.prepare('UPDATE import_debug_runs SET detected_columns_json = ? WHERE run_uid = ?').run(
                JSON.stringify(Object.keys(obj).slice(0, 80)),
                runUid
              );
            }
            const normalized = normalizeRawRecipeObject(obj, undefined, params.massage);
            if (normalized) {
              if (normalized.ingredients.length === 0) pendingProblems++;
              buffer.push(normalized);
            } else {
              pendingInvalid++;
              pendingProblems++;
            }
          } catch {
            pendingInvalid++;
            pendingProblems++;
            recordDebugEvent({
              runUid,
              level: 'warn',
              category: 'row_parse',
              chunkIndex: chunkIndex + 1,
              rowOffset: rowOffset + buffer.length + pendingInvalid,
              message: 'Skipped malformed JSONL line during local disk stream.',
              detail: { snippet: trimmed.slice(0, 140) },
            });
          }
          if (buffer.length >= LOCAL_BATCH_ROWS) {
            flushItems(buffer.splice(0, buffer.length));
          }
        }
      }
      if (leftover.trim() && totalImported + buffer.length < batchCap) {
        try {
          const obj = JSON.parse(leftover.trim()) as Record<string, unknown>;
          const normalized = normalizeRawRecipeObject(obj, undefined, params.massage);
          if (normalized) buffer.push(normalized);
        } catch {
          pendingInvalid++;
          pendingProblems++;
        }
      }
      flushItems(buffer);
    } else {
      throw new Error('Unsupported file extension. Please use .csv, .tsv, .txt, .json, or .jsonl files.');
    }

    const batchChecksum = computeBatchChecksum(chunkChecksums);

    db.prepare(
      `INSERT INTO import_batches (owner_id, filename, format, rows_imported, duplicates_skipped, dedupe_mode, batch_checksum, visibility, collection_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      params.ownerId,
      resolvedSourceBatch,
      ext.replace('.', ''),
      totalImported,
      totalDupes,
      dedupeMode,
      batchChecksum,
      params.visibility,
      params.collectionId
    );

    finishDebugRun({
      runUid,
      status: 'completed',
      durationMs: Date.now() - runStartedAt,
      batchChecksum,
    });

    return {
      rowsImported: totalImported,
      duplicatesSkipped: totalDupes,
      exactDuplicates: exactDupes,
      ingredientDuplicates: ingDupes,
      titleDuplicates: titleDupes,
      dedupeMode,
      batchChecksum,
      sourceBatch: resolvedSourceBatch,
      format: ext.replace('.', ''),
    };
  } catch (err) {
    finishDebugRun({
      runUid,
      status: 'failed',
      durationMs: Date.now() - runStartedAt,
      lastError: err instanceof Error ? err.message : String(err),
    });
    throw err;
  } finally {
    if (useTurbo) {
      endTurboBulkSession();
    }
  }
}

function sqlLiteral(val: string | number | null): string {
  if (val === null || val === undefined) return 'NULL';
  if (typeof val === 'number') return String(val);
  return `'${val.replace(/'/g, "''")}'`;
}

export function formatSqlInsertRow(r: Record<string, unknown>): string {
  return `INSERT INTO recipes (owner_id, title, description, cuisine, category, subcategory, prep_minutes, cook_minutes, servings, ingredients_json, ingredients_text, instructions_json, lifestyle_tags_json, lifestyle_tags_text, nutrition_json, visibility, source_type, source_batch, recipe_uid, content_hash, ingredient_hash, title_hash, checksum) VALUES (${sqlLiteral(
    Number(r.owner_id)
  )}, ${sqlLiteral(String(r.title || ''))}, ${sqlLiteral(String(r.description || ''))}, ${sqlLiteral(
    String(r.cuisine || 'Global')
  )}, ${sqlLiteral(String(r.category || 'Uncategorized'))}, ${sqlLiteral(
    String(r.subcategory || '')
  )}, ${sqlLiteral(Number(r.prep_minutes || 15))}, ${sqlLiteral(Number(r.cook_minutes || 20))}, ${sqlLiteral(
    Number(r.servings || 4)
  )}, ${sqlLiteral(String(r.ingredients_json || '[]'))}, ${sqlLiteral(
    String(r.ingredients_text || '')
  )}, ${sqlLiteral(String(r.instructions_json || '[]'))}, ${sqlLiteral(
    String(r.lifestyle_tags_json || '[]')
  )}, ${sqlLiteral(String(r.lifestyle_tags_text || ''))}, ${sqlLiteral(
    String(r.nutrition_json || '{}')
  )}, ${sqlLiteral(String(r.visibility || 'private'))}, ${sqlLiteral(
    String(r.source_type || 'original')
  )}, ${sqlLiteral(String(r.source_batch || ''))}, ${sqlLiteral(
    String(r.recipe_uid || '')
  )}, ${sqlLiteral(String(r.content_hash || ''))}, ${sqlLiteral(
    String(r.ingredient_hash || '')
  )}, ${sqlLiteral(String(r.title_hash || ''))}, ${sqlLiteral(String(r.checksum || ''))});`;
}

export function formatJsonlRow(r: Record<string, unknown>): string {
  const safeParse = <T,>(raw: unknown, fallback: T): T => {
    try {
      return JSON.parse(String(raw || '')) as T;
    } catch {
      return fallback;
    }
  };
  return JSON.stringify({
    title: r.title,
    description: r.description,
    cuisine: r.cuisine,
    category: r.category,
    subcategory: r.subcategory,
    prepMinutes: r.prep_minutes,
    cookMinutes: r.cook_minutes,
    servings: r.servings,
    ingredients: safeParse(r.ingredients_json, []),
    instructions: safeParse(r.instructions_json, []),
    lifestyleTags: safeParse(r.lifestyle_tags_json, []),
    nutrition: safeParse(r.nutrition_json, {}),
    visibility: r.visibility,
    sourceBatch: r.source_batch,
    recipeUid: r.recipe_uid,
    contentHash: r.content_hash,
    checksum: r.checksum,
  });
}

export function generatePortableSqlExport(rows: Array<Record<string, unknown>>): string {
  const lines: string[] = [
    '-- FoodCraft Portable SQL Recipe Export',
    `-- Generated at ${new Date().toISOString()}`,
    `-- Records: ${rows.length}`,
    'BEGIN TRANSACTION;',
    '',
  ];

  for (const r of rows) {
    lines.push(formatSqlInsertRow(r));
  }

  lines.push('', 'COMMIT;', '');
  return lines.join('\n');
}

/**
 * Streams SQL or JSONL export row-by-row from a better-sqlite3 `.iterate()` cursor directly into any Node Writable
 * (HTTP response, gzip stream, or fs.WriteStream) with ~20 MB constant RAM for multi-million-row archives.
 */
export async function streamExportRecipesToWritable(params: {
  writable: NodeJS.WritableStream;
  format: 'sql' | 'mysql' | 'jsonl';
  rowsIterator: IterableIterator<Record<string, unknown>>;
  totalCount: number;
  isAborted?: () => boolean;
}): Promise<{ rowsWritten: number }> {
  const { writable, format, rowsIterator, totalCount, isAborted } = params;

  const writeChunk = async (chunk: string): Promise<void> => {
    if (!chunk) return;
    if (!writable.write(chunk, 'utf-8')) {
      await new Promise<void>((resolve, reject) => {
        const onDrain = () => {
          cleanup();
          resolve();
        };
        const onError = (err: Error) => {
          cleanup();
          reject(err);
        };
        const onClose = () => {
          cleanup();
          resolve();
        };
        const cleanup = () => {
          writable.off('drain', onDrain);
          writable.off('error', onError);
          writable.off('close', onClose);
        };
        writable.once('drain', onDrain);
        writable.once('error', onError);
        writable.once('close', onClose);
      });
    }
  };

  let buffer = '';
  let rowsWritten = 0;

  if (format === 'sql') {
    buffer += `-- FoodCraft Portable SQLite SQL Recipe Export (Streaming)\n`;
    buffer += `-- Generated at ${new Date().toISOString()}\n`;
    buffer += `-- Estimated Records: ${totalCount}\n`;
    buffer += `PRAGMA foreign_keys = OFF;\n`;
    buffer += `BEGIN TRANSACTION;\n\n`;
  } else if (format === 'mysql') {
    buffer += `-- FoodCraft MySQL 8 / MariaDB 10.6+ Recipe Export (Streaming)\n`;
    buffer += `-- Generated at ${new Date().toISOString()}\n`;
    buffer += `-- Estimated Records: ${totalCount}\n`;
    buffer += `SET NAMES utf8mb4;\n`;
    buffer += `SET FOREIGN_KEY_CHECKS = 0;\n`;
    buffer += `START TRANSACTION;\n\n`;
  }

  for (const row of rowsIterator) {
    if (isAborted?.()) break;
    rowsWritten++;

    if (format === 'sql') {
      buffer += formatSqlInsertRow(row) + '\n';
      if (rowsWritten % 5000 === 0) {
        buffer += 'COMMIT;\nBEGIN TRANSACTION;\n';
      }
    } else if (format === 'mysql') {
      buffer += formatMysqlInsertRow(row) + '\n';
      if (rowsWritten % 5000 === 0) {
        buffer += 'COMMIT;\nSTART TRANSACTION;\n';
      }
    } else {
      buffer += formatJsonlRow(row) + '\n';
    }

    if (buffer.length >= 65536) {
      await writeChunk(buffer);
      buffer = '';
    }

    // Yield briefly so Express can serve other requests & flush sockets cleanly
    if (rowsWritten % 2000 === 0) {
      await new Promise<void>((r) => setImmediate(r));
    }
  }

  if (format === 'sql') {
    buffer += '\nCOMMIT;\nPRAGMA foreign_keys = ON;\n';
  } else if (format === 'mysql') {
    buffer += '\nCOMMIT;\nSET FOREIGN_KEY_CHECKS = 1;\n';
  }

  if (buffer.length > 0 && !isAborted?.()) {
    await writeChunk(buffer);
  }

  return { rowsWritten };
}

