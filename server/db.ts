import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import { classifyRecipeLocally } from '../src/categoryEngine.ts';
import { computeRecipeFingerprint, generateRecipeUid } from './recipeFingerprint.ts';

export interface ResolvedStoragePaths {
  configuredDataDir: string;
  activeDataDir: string;
  dbPath: string;
  importsDir: string;
  exportsDir: string;
  usingConfiguredDir: boolean;
}

function isWindowsDrivePath(p: string): boolean {
  return /^[a-zA-Z]:[\\/]/.test(p);
}

export function resolveStoragePaths(): ResolvedStoragePaths {
  const rawEnvDir = process.env.FOODCRAFT_DATA_DIR;
  const fallbackDir = path.resolve(process.cwd(), 'data');
  // If FOODCRAFT_DATA_DIR is explicitly set (including "./data"), honor it.
  // If unset on Windows, default to D:\foodcraft; on Linux/macOS, default to ./data right inside the app directory.
  const configuredDataDir =
    rawEnvDir !== undefined
      ? rawEnvDir.trim() || './data'
      : process.platform === 'win32'
      ? 'D:\\foodcraft'
      : './data';

  let activeDataDir = fallbackDir;
  let usingConfiguredDir = false;

  // On Windows (or matching OS paths), use the configured directory directly (e.g. D:\foodcraft or .\data).
  // On Linux containers where a Windows drive path like D:\foodcraft is not mounted, fall back cleanly to ./data.
  const canUseConfigured =
    configuredDataDir.length > 0 &&
    !(process.platform !== 'win32' && isWindowsDrivePath(configuredDataDir));

  if (canUseConfigured) {
    try {
      const candidate = path.resolve(configuredDataDir);
      fs.mkdirSync(candidate, { recursive: true });
      activeDataDir = candidate;
      usingConfiguredDir = true;
    } catch {
      fs.mkdirSync(fallbackDir, { recursive: true });
      activeDataDir = fallbackDir;
      usingConfiguredDir = false;
    }
  } else {
    fs.mkdirSync(fallbackDir, { recursive: true });
  }

  const importsDir = path.join(activeDataDir, 'imports');
  const exportsDir = path.join(activeDataDir, 'exports');
  fs.mkdirSync(importsDir, { recursive: true });
  fs.mkdirSync(exportsDir, { recursive: true });

  const envDbPath = (process.env.FOODCRAFT_DB_PATH || '').trim();
  let dbPath = path.join(activeDataDir, 'foodcraft.db');
  if (envDbPath && !(process.platform !== 'win32' && isWindowsDrivePath(envDbPath))) {
    try {
      const resolvedDb = path.resolve(envDbPath);
      fs.mkdirSync(path.dirname(resolvedDb), { recursive: true });
      dbPath = resolvedDb;
    } catch {
      dbPath = path.join(activeDataDir, 'foodcraft.db');
    }
  }

  return {
    configuredDataDir,
    activeDataDir,
    dbPath,
    importsDir,
    exportsDir,
    usingConfiguredDir,
  };
}

export const storagePaths = resolveStoragePaths();
export const db = new Database(storagePaths.dbPath);

// Idempotent column migrations for existing SQLite databases created before newer columns existed
const recipesTableExists = db
  .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='recipes'")
  .get();
if (recipesTableExists) {
  const cols = db.prepare('PRAGMA table_info(recipes)').all() as Array<{ name: string }>;
  const colNames = new Set(cols.map((c) => c.name));
  if (!colNames.has('category')) {
    db.exec("ALTER TABLE recipes ADD COLUMN category TEXT NOT NULL DEFAULT 'Uncategorized'");
  }
  if (!colNames.has('subcategory')) {
    db.exec("ALTER TABLE recipes ADD COLUMN subcategory TEXT NOT NULL DEFAULT ''");
  }
  if (!colNames.has('recipe_uid')) {
    db.exec("ALTER TABLE recipes ADD COLUMN recipe_uid TEXT NOT NULL DEFAULT ''");
  }
  if (!colNames.has('content_hash')) {
    db.exec("ALTER TABLE recipes ADD COLUMN content_hash TEXT NOT NULL DEFAULT ''");
  }
  if (!colNames.has('ingredient_hash')) {
    db.exec("ALTER TABLE recipes ADD COLUMN ingredient_hash TEXT NOT NULL DEFAULT ''");
  }
  if (!colNames.has('title_hash')) {
    db.exec("ALTER TABLE recipes ADD COLUMN title_hash TEXT NOT NULL DEFAULT ''");
  }
  if (!colNames.has('checksum')) {
    db.exec("ALTER TABLE recipes ADD COLUMN checksum TEXT NOT NULL DEFAULT ''");
  }
}

const batchesTableExists = db
  .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='import_batches'")
  .get();
if (batchesTableExists) {
  const bCols = db.prepare('PRAGMA table_info(import_batches)').all() as Array<{ name: string }>;
  const bNames = new Set(bCols.map((c) => c.name));
  if (!bNames.has('duplicates_skipped')) {
    db.exec('ALTER TABLE import_batches ADD COLUMN duplicates_skipped INTEGER NOT NULL DEFAULT 0');
  }
  if (!bNames.has('dedupe_mode')) {
    db.exec("ALTER TABLE import_batches ADD COLUMN dedupe_mode TEXT NOT NULL DEFAULT 'exact_hash'");
  }
  if (!bNames.has('batch_checksum')) {
    db.exec("ALTER TABLE import_batches ADD COLUMN batch_checksum TEXT NOT NULL DEFAULT ''");
  }
}

// Upgrade legacy broad recipes_au trigger so bulk visibility/source_batch updates skip unnecessary FTS5 re-indexing
const existingAuTrigger = db
  .prepare("SELECT sql FROM sqlite_master WHERE type='trigger' AND name='recipes_au'")
  .get() as { sql?: string } | undefined;
if (existingAuTrigger?.sql && !/AFTER\s+UPDATE\s+OF\s+/i.test(existingAuTrigger.sql)) {
  db.exec('DROP TRIGGER IF EXISTS recipes_au');
}

// Execute portable git-tracked schema.sql
const schemaPath = path.resolve(process.cwd(), 'db', 'schema.sql');
const schemaSql = fs.readFileSync(schemaPath, 'utf-8');
db.exec(schemaSql);

export function formatIngredientsText(ingredients: Array<{ item: string; amount: string; notes?: string }>): string {
  return ingredients
    .map((ing) => [ing.amount, ing.item, ing.notes].filter(Boolean).join(' '))
    .join(', ');
}

interface SeedRecipeInput {
  ownerUsername: string;
  collectionName?: string;
  title: string;
  description: string;
  cuisine: string;
  prepMinutes: number;
  cookMinutes: number;
  servings: number;
  ingredients: Array<{ item: string; amount: string; notes?: string }>;
  instructions: string[];
  lifestyleTags: string[];
  nutrition: { calories: number; proteinG: number; carbsG: number; fatG: number; fiberG: number };
  visibility: 'private' | 'shared' | 'public';
  sourceType?: 'original' | 'imported' | 'remix';
  imageUrl?: string;
  shareWithUsernames?: string[];
  remixNotes?: string;
  swaps?: Array<{ original: string; replacement: string; reason: string }>;
}

function seedInitialCatalog(): void {
  const userCount = (db.prepare('SELECT COUNT(*) as count FROM users').get() as { count: number }).count;
  if (userCount > 0) return;

  const insertUser = db.prepare(`
    INSERT INTO users (username, display_name, email, role, claimed, lifestyle_preferences_json)
    VALUES (?, ?, ?, ?, 0, ?)
  `);

  const ownerInfo = insertUser.run(
    'xoxide101',
    'Archive Owner (xoxide101)',
    'xoxide101@foodcraft.local',
    'owner',
    JSON.stringify(['High-Protein / Athletic', 'Mediterranean', 'Quick Weeknight (<30m)'])
  );
  const mayaInfo = insertUser.run(
    'maya',
    'Maya Lin',
    'maya@kitchen.local',
    'member',
    JSON.stringify(['Plant-Based / Vegan', 'Gluten-Free', 'Anti-Inflammatory'])
  );
  const liamInfo = insertUser.run(
    'liam',
    'Liam O’Connor',
    'liam@kitchen.local',
    'member',
    JSON.stringify(['Keto / Low-Carb', 'High-Protein / Athletic'])
  );

  const userIds: Record<string, number> = {
    xoxide101: Number(ownerInfo.lastInsertRowid),
    maya: Number(mayaInfo.lastInsertRowid),
    liam: Number(liamInfo.lastInsertRowid),
  };

  const insertCollection = db.prepare(`
    INSERT INTO collections (owner_id, name, description, visibility)
    VALUES (?, ?, ?, ?)
  `);

  const colPublic = Number(
    insertCollection.run(
      userIds.xoxide101,
      'Open Culinary Index',
      'Curated flagship dishes open to all FoodCraft users and guests.',
      'public'
    ).lastInsertRowid
  );

  const colShared = Number(
    insertCollection.run(
      userIds.xoxide101,
      'Inner Circle Test Kitchen',
      'Selected archive recipes shared privately with invited collaborators.',
      'shared'
    ).lastInsertRowid
  );

  const colPrivate = Number(
    insertCollection.run(
      userIds.xoxide101,
      'Private Master Vault (D:\\foodcraft)',
      'Personal heirloom formulas and unreleased experiments visible only to the archive owner.',
      'private'
    ).lastInsertRowid
  );

  const colMaya = Number(
    insertCollection.run(
      userIds.maya,
      'Botanical Weeknight Bowls',
      'Plant-forward gluten-free bowls uploaded by Maya.',
      'public'
    ).lastInsertRowid
  );

  // Share Inner Circle Test Kitchen with Maya and Liam
  const insertColShare = db.prepare(`
    INSERT OR IGNORE INTO collection_shares (collection_id, shared_with_user_id, permission, granted_by)
    VALUES (?, ?, ?, ?)
  `);
  insertColShare.run(colShared, userIds.maya, 'remix', userIds.xoxide101);
  insertColShare.run(colShared, userIds.liam, 'view', userIds.xoxide101);

  const colMap: Record<string, number> = {
    'Open Culinary Index': colPublic,
    'Inner Circle Test Kitchen': colShared,
    'Private Master Vault (D:\\foodcraft)': colPrivate,
    'Botanical Weeknight Bowls': colMaya,
  };

  const seedRecipes: SeedRecipeInput[] = [
    {
      ownerUsername: 'xoxide101',
      collectionName: 'Open Culinary Index',
      title: 'Pan-Seared Wild Salmon with Lemon Herb Butter & Blistered Tomatoes',
      description: 'Crisp-skinned wild salmon finished with bright Meyer lemon, parsley, thyme, and tender charred asparagus.',
      cuisine: 'Mediterranean',
      prepMinutes: 10,
      cookMinutes: 16,
      servings: 2,
      ingredients: [
        { amount: '2 fillets (6 oz each)', item: 'wild-caught salmon', notes: 'skin-on, patted dry' },
        { amount: '1 bunch', item: 'thin asparagus spears', notes: 'woody ends trimmed' },
        { amount: '1 cup', item: 'cherry tomatoes on the vine' },
        { amount: '2 tbsp', item: 'unsalted grass-fed butter' },
        { amount: '1 tbsp', item: 'extra-virgin olive oil' },
        { amount: '2 cloves', item: 'garlic', notes: 'thinly sliced' },
        { amount: '1', item: 'lemon', notes: 'zested and halved' },
        { amount: '2 tbsp', item: 'fresh flat-leaf parsley and thyme', notes: 'finely chopped' },
      ],
      instructions: [
        'Pat salmon completely dry and season generously with flaky sea salt and cracked black pepper.',
        'Heat olive oil in a stainless or cast-iron skillet over medium-high heat until shimmering. Sear salmon skin-side down for 5 minutes without moving.',
        'Add asparagus and cherry tomatoes alongside the salmon. Flip fillets carefully and cook 2 minutes.',
        'Reduce heat to medium-low, add butter, sliced garlic, and herbs. Baste salmon continuously for 90 seconds until internal temp reaches 125°F.',
        'Finish with fresh lemon zest and juice right off the heat. Serve immediately on warm plates.',
      ],
      lifestyleTags: ['Keto / Low-Carb', 'High-Protein / Athletic', 'Gluten-Free', 'Mediterranean', 'Quick Weeknight (<30m)'],
      nutrition: { calories: 485, proteinG: 42, carbsG: 8, fatG: 31, fiberG: 3 },
      visibility: 'public',
      sourceType: 'original',
      imageUrl: '/src/assets/images/recipe_herb_salmon_1796061951969.jpg',
    },
    {
      ownerUsername: 'xoxide101',
      collectionName: 'Open Culinary Index',
      title: 'Creamy Roasted Garlic White Miso Ramen with Charred Bok Choy',
      description: 'Velvety oat-sesame miso tare whisked into aromatic kombu broth, crowned with crisp tofu and jammy 6-minute eggs.',
      cuisine: 'Japanese',
      prepMinutes: 15,
      cookMinutes: 25,
      servings: 2,
      ingredients: [
        { amount: '2 portions', item: 'fresh ramen noodles' },
        { amount: '3 tbsp', item: 'white shiro miso paste' },
        { amount: '2 tbsp', item: 'toasted sesame tahini' },
        { amount: '4 cups', item: 'shiitake kombu dashi broth' },
        { amount: '4 cloves', item: 'garlic', notes: 'roasted until sweet' },
        { amount: '2 heads', item: 'baby bok choy', notes: 'halved lengthwise' },
        { amount: '8 oz', item: 'extra-firm tofu', notes: 'cubed and pan-crisped' },
        { amount: '2', item: 'pasture-raised eggs', notes: 'soft-boiled 6.5 minutes' },
        { amount: '2 stalks', item: 'scallions', notes: 'thinly sliced' },
      ],
      instructions: [
        'Whisk white miso, tahini, mashed roasted garlic, and 1 tsp chili crisp directly in the bottom of two warm ramen bowls.',
        'Sear halved bok choy cut-side down in a hot cast-iron pan with neutral oil until deeply charred at the edges; reserve warm.',
        'Bring shiitake kombu broth to a bare simmer. Ladle 1/2 cup into each bowl and whisk until creamy, then pour in remaining broth.',
        'Boil fresh ramen noodles for 90 seconds, drain thoroughly, and fold neatly into the broth.',
        'Arrange crispy tofu, charred bok choy, halved jammy egg, nori sheet, and sliced scallions over the surface.',
      ],
      lifestyleTags: ['Vegetarian', 'Dairy-Free', 'Anti-Inflammatory'],
      nutrition: { calories: 560, proteinG: 26, carbsG: 58, fatG: 24, fiberG: 7 },
      visibility: 'public',
      sourceType: 'original',
      imageUrl: '/src/assets/images/recipe_miso_ramen_1796061952327.jpg',
    },
    {
      ownerUsername: 'maya',
      collectionName: 'Botanical Weeknight Bowls',
      title: 'Charred Zucchini & Spiced Chickpea Mediterranean Grain Bowl',
      description: 'Smoky grilled zucchini ribbons, crispy cumin chickpeas, herbed farro, briny olives, and lemon-whipped tahini.',
      cuisine: 'Mediterranean',
      prepMinutes: 15,
      cookMinutes: 20,
      servings: 4,
      ingredients: [
        { amount: '1.5 cups', item: 'cooked farro or quinoa', notes: 'use quinoa for gluten-free' },
        { amount: '2 cans (15 oz)', item: 'chickpeas', notes: 'rinsed and patted dry' },
        { amount: '2 medium', item: 'zucchini', notes: 'sliced into thick coins' },
        { amount: '1.5 cups', item: 'heirloom cherry tomatoes', notes: 'halved' },
        { amount: '1/2 cup', item: 'Castelvetrano and Kalamata olives' },
        { amount: '1/3 cup', item: 'raw tahini' },
        { amount: '1 tsp', item: 'smoked paprika and ground cumin' },
        { amount: '1/2 cup', item: 'fresh mint and dill', notes: 'roughly torn' },
      ],
      instructions: [
        'Toss dry chickpeas with olive oil, smoked paprika, cumin, and sea salt; roast at 425°F for 22 minutes until crisp.',
        'Brush zucchini coins with olive oil and char in a hot grill pan for 3 minutes per side.',
        'Whisk tahini with lemon juice, cold water, minced garlic, and salt until silky and pourable.',
        'Fold chopped fresh herbs into warm grains and divide across four shallow ceramic bowls.',
        'Top with crispy chickpeas, charred zucchini, heirloom tomatoes, olives, and generous ribbons of whipped tahini.',
      ],
      lifestyleTags: ['Plant-Based / Vegan', 'Dairy-Free', 'Nut-Free', 'Mediterranean', 'Anti-Inflammatory', 'Budget-Friendly'],
      nutrition: { calories: 470, proteinG: 17, carbsG: 52, fatG: 22, fiberG: 12 },
      visibility: 'public',
      sourceType: 'original',
      imageUrl: '/src/assets/images/recipe_mediterranean_bowl_1796061952390.jpg',
    },
    {
      ownerUsername: 'xoxide101',
      collectionName: 'Open Culinary Index',
      title: 'Toasted Country Sourdough Tartine with Whipped Ricotta & Honeyed Figs',
      description: 'Thick-cut naturally leavened sourdough layered with lemon-zested whole milk ricotta, roasted black mission figs, and crushed pistachios.',
      cuisine: 'French',
      prepMinutes: 8,
      cookMinutes: 10,
      servings: 2,
      ingredients: [
        { amount: '2 thick slices', item: 'country sourdough bread' },
        { amount: '3/4 cup', item: 'whole-milk ricotta', notes: 'whipped smooth' },
        { amount: '6', item: 'fresh black mission figs', notes: 'halved' },
        { amount: '2 tbsp', item: 'roasted pistachios', notes: 'coarsely crushed' },
        { amount: '1 tbsp', item: 'raw wildflower honey' },
        { amount: '4 sprigs', item: 'fresh thyme' },
        { amount: '1/2 tsp', item: 'flaky sea salt' },
      ],
      instructions: [
        'Place halved figs cut-side up on a small baking sheet, drizzle with half the honey and thyme, and roast at 400°F for 8 minutes.',
        'Whip ricotta with a pinch of salt and lemon zest until airy.',
        'Toast sourdough slices in a dry skillet or toaster until deeply golden with crisp edges.',
        'Spread whipped ricotta generously onto warm toast, nestle roasted figs on top, and scatter crushed pistachios, thyme leaves, and flaky salt.',
      ],
      lifestyleTags: ['Vegetarian', 'Mediterranean', 'Quick Weeknight (<30m)', 'Whole-Food / Low-Sugar'],
      nutrition: { calories: 390, proteinG: 15, carbsG: 46, fatG: 16, fiberG: 5 },
      visibility: 'public',
      sourceType: 'original',
      imageUrl: '/src/assets/images/recipe_sourdough_tartine_1796061954177.jpg',
    },
    {
      ownerUsername: 'xoxide101',
      collectionName: 'Open Culinary Index',
      title: 'Sheet-Pan Harissa Chicken Thighs with Crispy Cauliflower & Preserved Lemon',
      description: 'High-protein weeknight sheet-pan supper featuring smoky Tunisian harissa glaze and caramelized golden cauliflower.',
      cuisine: 'Middle Eastern',
      prepMinutes: 12,
      cookMinutes: 28,
      servings: 4,
      ingredients: [
        { amount: '2 lb', item: 'boneless skinless chicken thighs' },
        { amount: '1 large head', item: 'cauliflower', notes: 'cut into bite-size florets' },
        { amount: '3 tbsp', item: 'rose harissa paste' },
        { amount: '3 tbsp', item: 'extra-virgin olive oil' },
        { amount: '1 tbsp', item: 'preserved lemon rind', notes: 'finely minced' },
        { amount: '1/2 cup', item: 'Greek yogurt', notes: 'for cooling drizzle' },
        { amount: '1/4 cup', item: 'fresh cilantro' },
      ],
      instructions: [
        'Preheat oven to 425°F. Whisk harissa, olive oil, minced preserved lemon, and salt in a large bowl.',
        'Coat chicken thighs and cauliflower florets evenly and arrange in a single layer on a rimmed sheet pan.',
        'Roast 25 to 28 minutes until cauliflower edges are deeply browned and chicken reaches 175°F.',
        'Serve hot with chilled Greek yogurt and torn cilantro.',
      ],
      lifestyleTags: ['Keto / Low-Carb', 'High-Protein / Athletic', 'Gluten-Free', 'Nut-Free', 'Anti-Inflammatory'],
      nutrition: { calories: 430, proteinG: 39, carbsG: 11, fatG: 25, fiberG: 4 },
      visibility: 'public',
      sourceType: 'imported',
    },
    {
      ownerUsername: 'xoxide101',
      collectionName: 'Open Culinary Index',
      title: '15-Minute Gochujang Turkey & Crisp Cabbage Lettuce Wraps',
      description: 'Savory-spicy Korean-inspired lean ground turkey tossed with ginger, garlic, and toasted sesame in crisp butter lettuce cups.',
      cuisine: 'Korean',
      prepMinutes: 7,
      cookMinutes: 10,
      servings: 3,
      ingredients: [
        { amount: '1.25 lb', item: '93% lean ground turkey' },
        { amount: '2 tbsp', item: 'gochujang chili paste' },
        { amount: '2 tbsp', item: 'low-sodium tamari' },
        { amount: '1 tbsp', item: 'rice vinegar' },
        { amount: '1 tbsp', item: 'fresh grated ginger' },
        { amount: '1 head', item: 'butter lettuce', notes: 'separated into cups' },
        { amount: '2 cups', item: 'shredded napa cabbage' },
      ],
      instructions: [
        'Brown ground turkey over high heat in a dry cast-iron skillet until crisp bits form.',
        'Stir in grated ginger, minced garlic, gochujang, tamari, and rice vinegar; simmer 2 minutes to glaze.',
        'Fold in shredded cabbage just until barely wilted for crunch.',
        'Spoon into crisp butter lettuce leaves and top with toasted sesame seeds.',
      ],
      lifestyleTags: ['High-Protein / Athletic', 'Dairy-Free', 'Nut-Free', 'Quick Weeknight (<30m)', 'Budget-Friendly'],
      nutrition: { calories: 340, proteinG: 36, carbsG: 14, fatG: 15, fiberG: 3 },
      visibility: 'public',
      sourceType: 'imported',
    },
    {
      ownerUsername: 'xoxide101',
      collectionName: 'Inner Circle Test Kitchen',
      title: '72-Hour Cold-Ferment Cast-Iron Detroit Pizza Dough (Archive Formula #418)',
      description: 'High-hydration lacy-edged pan dough engineered for home ovens—shared exclusively with invited Inner Circle members.',
      cuisine: 'Italian',
      prepMinutes: 20,
      cookMinutes: 16,
      servings: 4,
      ingredients: [
        { amount: '350 g', item: 'high-protein bread flour' },
        { amount: '255 g', item: 'filtered water (73% hydration)' },
        { amount: '9 g', item: 'fine sea salt' },
        { amount: '2 g', item: 'instant dry yeast' },
        { amount: '18 g', item: 'extra-virgin olive oil' },
        { amount: '6 oz', item: 'cubed brick cheese or low-moisture mozzarella' },
        { amount: '1 cup', item: 'crushed San Marzano tomatoes' },
      ],
      instructions: [
        'Whisk flour, yeast, and salt. Mix in water and olive oil until no dry flour remains; rest 20 minutes.',
        'Perform three sets of coil folds spaced 30 minutes apart, then cold-ferment covered in the refrigerator for 48 to 72 hours.',
        'Press gently into an oiled 10x14 steel pan and proof at room temperature 3 hours until billowy.',
        'Line edges with cubed cheese for a caramelized frico crust, spoon stripes of crushed tomato on top, and bake at 500°F for 15 minutes.',
      ],
      lifestyleTags: ['Vegetarian', 'Budget-Friendly'],
      nutrition: { calories: 520, proteinG: 22, carbsG: 66, fatG: 18, fiberG: 3 },
      visibility: 'shared',
      sourceType: 'original',
      shareWithUsernames: ['maya', 'liam'],
    },
    {
      ownerUsername: 'xoxide101',
      collectionName: 'Inner Circle Test Kitchen',
      title: 'Smoked Black Garlic Beef Bone Broth Concentrate (24-Hour Reduction)',
      description: 'Collagen-rich roasted marrow broth infused with fermented black garlic and charred ginger, ideal for keto fasting or ramen bases.',
      cuisine: 'Global',
      prepMinutes: 20,
      cookMinutes: 180,
      servings: 8,
      ingredients: [
        { amount: '4 lb', item: 'grass-fed beef marrow and knuckle bones' },
        { amount: '1 head', item: 'fermented black garlic' },
        { amount: '2 inches', item: 'fresh ginger', notes: 'charred' },
        { amount: '2 tbsp', item: 'raw apple cider vinegar' },
        { amount: '1 tbsp', item: 'black peppercorns and star anise' },
      ],
      instructions: [
        'Roast beef bones at 450°F for 40 minutes until deeply mahogany.',
        'Transfer bones and drippings to a heavy stockpot or pressure cooker with 4 quarts cold water and apple cider vinegar.',
        'Simmer gently for 18–24 hours (or pressure cook 3 hours), adding charred ginger and black garlic in the final hour.',
        'Strain through fine mesh, chill to skim excess tallow, and portion into glass jars.',
      ],
      lifestyleTags: ['Keto / Low-Carb', 'High-Protein / Athletic', 'Gluten-Free', 'Dairy-Free', 'Nut-Free', 'Anti-Inflammatory'],
      nutrition: { calories: 95, proteinG: 16, carbsG: 2, fatG: 2, fiberG: 0 },
      visibility: 'shared',
      sourceType: 'original',
      shareWithUsernames: ['liam'],
    },
    {
      ownerUsername: 'xoxide101',
      collectionName: 'Private Master Vault (D:\\foodcraft)',
      title: 'Secret Competition Espresso-Cocoa Brisket Dry Rub (Vault #001)',
      description: 'Strictly private spice ratio calibrated for 14-hour post-oak smoked brisket bark. Not visible to other users unless explicitly shared.',
      cuisine: 'American',
      prepMinutes: 10,
      cookMinutes: 0,
      servings: 12,
      ingredients: [
        { amount: '1/2 cup', item: '16-mesh coarse black pepper' },
        { amount: '1/3 cup', item: 'Diamond Crystal kosher salt' },
        { amount: '3 tbsp', item: 'finely ground dark-roast espresso' },
        { amount: '2 tbsp', item: 'Dutch-process unsweetened cocoa' },
        { amount: '2 tbsp', item: 'granulated garlic' },
        { amount: '1 tbsp', item: 'ancho chili powder' },
      ],
      instructions: [
        'Combine all dry spices in a wide stainless bowl and whisk until uniform without crushing the 16-mesh pepper.',
        'Store airtight away from light inside cool dry pantry.',
        'Apply evenly over yellow-mustard-bound brisket 2 hours before smoking at 250°F.',
      ],
      lifestyleTags: ['Keto / Low-Carb', 'Gluten-Free', 'Dairy-Free', 'Nut-Free', 'Whole-Food / Low-Sugar'],
      nutrition: { calories: 25, proteinG: 1, carbsG: 4, fatG: 1, fiberG: 1 },
      visibility: 'private',
      sourceType: 'original',
    },
    {
      ownerUsername: 'xoxide101',
      collectionName: 'Open Culinary Index',
      title: 'Red Lentil & Golden Turmeric Coconut Dal',
      description: 'Silky spiced split red lentils bloomed with mustard seed, curry leaves, fresh turmeric, and light coconut milk.',
      cuisine: 'Indian',
      prepMinutes: 10,
      cookMinutes: 22,
      servings: 4,
      ingredients: [
        { amount: '1.5 cups', item: 'red split lentils (masoor dal)', notes: 'rinsed well' },
        { amount: '1 can (14 oz)', item: 'light coconut milk' },
        { amount: '3 cups', item: 'vegetable broth' },
        { amount: '1 tbsp', item: 'fresh grated turmeric and ginger' },
        { amount: '1 tsp', item: 'black mustard seeds and cumin seeds' },
        { amount: '2 cups', item: 'baby spinach' },
        { amount: '1', item: 'lime', notes: 'juiced' },
      ],
      instructions: [
        'Simmer rinsed red lentils with broth, grated ginger, and turmeric for 18 minutes until creamy.',
        'Stir in coconut milk and fold in baby spinach until bright green and wilted.',
        'Bloom mustard seeds, cumin seeds, and sliced garlic in 1 tbsp coconut oil for 45 seconds until fragrant, then pour sizzling tadka over the dal.',
        'Finish with fresh lime juice and serve hot.',
      ],
      lifestyleTags: ['Plant-Based / Vegan', 'Gluten-Free', 'Dairy-Free', 'Nut-Free', 'Anti-Inflammatory', 'Budget-Friendly'],
      nutrition: { calories: 380, proteinG: 18, carbsG: 48, fatG: 12, fiberG: 11 },
      visibility: 'public',
      sourceType: 'imported',
    },
    {
      ownerUsername: 'liam',
      collectionName: undefined,
      title: 'Crisp Zucchini & Cottage Cheese High-Protein Egg Bake',
      description: 'Meal-prep savory frittata squares engineered for 32g protein per slice and under 6g net carbs.',
      cuisine: 'American',
      prepMinutes: 10,
      cookMinutes: 30,
      servings: 6,
      ingredients: [
        { amount: '10 large', item: 'eggs' },
        { amount: '1.5 cups', item: '2% cottage cheese', notes: 'blended smooth' },
        { amount: '2 cups', item: 'grated zucchini', notes: 'squeezed dry' },
        { amount: '1 cup', item: 'diced roasted turkey breast' },
        { amount: '1/2 cup', item: 'aged cheddar', notes: 'grated' },
        { amount: '3 tbsp', item: 'chopped chives' },
      ],
      instructions: [
        'Blend eggs and cottage cheese for 20 seconds until velvety.',
        'Fold in squeezed zucchini, diced turkey, cheddar, chives, salt, and cracked pepper.',
        'Pour into a parchment-lined 9x13 dish and bake at 375°F for 28–30 minutes until puffed and set.',
        'Slice into 6 meal-prep squares; keeps refrigerated up to 5 days.',
      ],
      lifestyleTags: ['Keto / Low-Carb', 'High-Protein / Athletic', 'Gluten-Free', 'Nut-Free', 'Budget-Friendly'],
      nutrition: { calories: 295, proteinG: 32, carbsG: 5, fatG: 16, fiberG: 1 },
      visibility: 'public',
      sourceType: 'original',
    },
    {
      ownerUsername: 'maya',
      collectionName: 'Botanical Weeknight Bowls',
      title: 'Thai Green Curry Poached Cod with Snap Peas & Thai Basil',
      description: 'Delicate flaky white fish gently poached in fragrant lemongrass-lime coconut broth in under 20 minutes.',
      cuisine: 'Thai',
      prepMinutes: 8,
      cookMinutes: 12,
      servings: 3,
      ingredients: [
        { amount: '1.25 lb', item: 'wild cod loin', notes: 'cut into 2-inch chunks' },
        { amount: '3 tbsp', item: 'authentic green curry paste' },
        { amount: '1 can (14 oz)', item: 'full-fat coconut milk' },
        { amount: '1 cup', item: 'chicken or vegetable stock' },
        { amount: '2 cups', item: 'sugar snap peas' },
        { amount: '1/2 cup', item: 'fresh Thai basil leaves' },
        { amount: '1 tbsp', item: 'fish sauce or tamari' },
      ],
      instructions: [
        'Sauté green curry paste in 2 tbsp thick coconut cream from the top of the can for 2 minutes until aromatic.',
        'Whisk in remaining coconut milk, stock, and tamari; bring to a gentle simmer.',
        'Slide cod pieces into the broth and poach covered for 6 minutes until opaque and flaky.',
        'Drop in snap peas for the final 2 minutes, remove from heat, and scatter with fresh Thai basil and lime.',
      ],
      lifestyleTags: ['Keto / Low-Carb', 'High-Protein / Athletic', 'Gluten-Free', 'Dairy-Free', 'Nut-Free', 'Quick Weeknight (<30m)'],
      nutrition: { calories: 410, proteinG: 35, carbsG: 9, fatG: 26, fiberG: 2 },
      visibility: 'public',
      sourceType: 'original',
    },
  ];

  const insertRecipe = db.prepare(`
    INSERT INTO recipes (
      owner_id, collection_id, title, description, cuisine,
      prep_minutes, cook_minutes, servings,
      ingredients_json, ingredients_text, instructions_json,
      lifestyle_tags_json, lifestyle_tags_text, nutrition_json,
      visibility, source_type, source_batch, remix_notes, swaps_json, image_url
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertRecipeShare = db.prepare(`
    INSERT OR IGNORE INTO recipe_shares (recipe_id, shared_with_user_id, permission, granted_by)
    VALUES (?, ?, 'remix', ?)
  `);

  const runSeed = db.transaction(() => {
    for (const r of seedRecipes) {
      const ownerId = userIds[r.ownerUsername];
      const collectionId = r.collectionName ? colMap[r.collectionName] ?? null : null;
      const result = insertRecipe.run(
        ownerId,
        collectionId,
        r.title,
        r.description,
        r.cuisine,
        r.prepMinutes,
        r.cookMinutes,
        r.servings,
        JSON.stringify(r.ingredients),
        formatIngredientsText(r.ingredients),
        JSON.stringify(r.instructions),
        JSON.stringify(r.lifestyleTags),
        r.lifestyleTags.join(', '),
        JSON.stringify(r.nutrition),
        r.visibility,
        r.sourceType || 'original',
        r.sourceType === 'imported' ? 'starter-archive-seed' : '',
        r.remixNotes || '',
        JSON.stringify(r.swaps || []),
        r.imageUrl || ''
      );
      const recipeId = Number(result.lastInsertRowid);
      if (r.shareWithUsernames && r.shareWithUsernames.length > 0) {
        for (const targetUsername of r.shareWithUsernames) {
          const targetId = userIds[targetUsername];
          if (targetId && targetId !== ownerId) {
            insertRecipeShare.run(recipeId, targetId, ownerId);
          }
        }
      }
    }
  });

  runSeed();
}

seedInitialCatalog();

function backfillUncategorizedRecipes(): void {
  const rows = db
    .prepare(
      `SELECT id, title, cuisine, ingredients_text, instructions_json, lifestyle_tags_text
       FROM recipes
       WHERE category = '' OR category = 'Uncategorized'
       LIMIT 2000`
    )
    .all() as Array<{
    id: number;
    title: string;
    cuisine: string;
    ingredients_text: string;
    instructions_json: string;
    lifestyle_tags_text: string;
  }>;

  if (rows.length === 0) return;

  const updateStmt = db.prepare(
    'UPDATE recipes SET category = ?, subcategory = ? WHERE id = ?'
  );
  const runTx = db.transaction(() => {
    for (const r of rows) {
      let stepsText = '';
      try {
        const parsed = JSON.parse(r.instructions_json);
        if (Array.isArray(parsed)) stepsText = parsed.join(' ');
      } catch {
        stepsText = '';
      }
      const res = classifyRecipeLocally({
        id: r.id,
        title: r.title,
        cuisine: r.cuisine,
        ingredientsText: r.ingredients_text,
        instructionsText: stepsText,
        lifestyleTags: r.lifestyle_tags_text ? r.lifestyle_tags_text.split(',') : [],
      });
      updateStmt.run(res.category, res.subcategory, r.id);
    }
  });
  runTx();
}

backfillUncategorizedRecipes();

function backfillRecipeFingerprints(): void {
  const rows = db
    .prepare(
      `SELECT id, title, ingredients_json, instructions_json, recipe_uid
       FROM recipes
       WHERE recipe_uid = '' OR content_hash = '' OR checksum = ''
       LIMIT 10000`
    )
    .all() as Array<{
    id: number;
    title: string;
    ingredients_json: string;
    instructions_json: string;
    recipe_uid: string;
  }>;

  if (rows.length === 0) return;

  const updateStmt = db.prepare(
    `UPDATE recipes
     SET recipe_uid = ?, content_hash = ?, ingredient_hash = ?, title_hash = ?, checksum = ?
     WHERE id = ?`
  );

  const runTx = db.transaction(() => {
    for (const r of rows) {
      let ingredients: Array<{ amount?: string; item: string; notes?: string }> = [];
      let instructions: string[] = [];
      try {
        const parsedIng = JSON.parse(r.ingredients_json);
        if (Array.isArray(parsedIng)) ingredients = parsedIng;
      } catch {
        ingredients = [];
      }
      try {
        const parsedSteps = JSON.parse(r.instructions_json);
        if (Array.isArray(parsedSteps)) instructions = parsedSteps;
      } catch {
        instructions = [];
      }
      const fp = computeRecipeFingerprint({
        title: r.title,
        ingredients,
        instructions,
      });
      const uid = r.recipe_uid || generateRecipeUid();
      updateStmt.run(uid, fp.contentHash, fp.ingredientHash, fp.titleHash, fp.checksum, r.id);
    }
  });
  runTx();
}

backfillRecipeFingerprints();
