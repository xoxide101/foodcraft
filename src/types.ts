export type Visibility = 'private' | 'shared' | 'public';
export type SourceType = 'original' | 'imported' | 'remix';
export type UserRole = 'owner' | 'member';
export type SharePermission = 'view' | 'remix';

export interface UserSummary {
  id: number;
  username: string;
  displayName: string;
  email: string;
  role: UserRole;
  claimed: boolean;
  lifestylePreferences: string[];
  createdAt: string;
}

export interface IngredientItem {
  item: string;
  amount: string;
  notes?: string;
}

export interface NutritionSummary {
  calories?: number;
  proteinG?: number;
  carbsG?: number;
  fatG?: number;
  fiberG?: number;
}

export interface IngredientSwap {
  original: string;
  replacement: string;
  reason: string;
}

export interface ShareGrant {
  userId: number;
  username: string;
  displayName: string;
  email: string;
  permission: SharePermission;
  grantedAt: string;
}

export interface Recipe {
  id: number;
  ownerId: number;
  ownerUsername: string;
  ownerDisplayName: string;
  collectionId: number | null;
  collectionName: string | null;
  title: string;
  description: string;
  cuisine: string;
  category: string;
  subcategory: string;
  prepMinutes: number;
  cookMinutes: number;
  servings: number;
  ingredients: IngredientItem[];
  instructions: string[];
  lifestyleTags: string[];
  nutrition: NutritionSummary;
  visibility: Visibility;
  sourceType: SourceType;
  sourceBatch: string;
  parentRecipeId: number | null;
  remixNotes: string;
  swaps: IngredientSwap[];
  imageUrl: string;
  recipeUid: string;
  contentHash: string;
  ingredientHash: string;
  titleHash: string;
  checksum: string;
  sharedWith: ShareGrant[];
  canEdit: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface RecipeCollection {
  id: number;
  ownerId: number;
  ownerUsername: string;
  ownerDisplayName: string;
  name: string;
  description: string;
  visibility: Visibility;
  recipeCount: number;
  sharedWith: ShareGrant[];
  canEdit: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SourceListSummary {
  sourceBatch: string;
  ownerId: number;
  ownerUsername: string;
  ownerDisplayName: string;
  recipeCount: number;
  privateCount: number;
  sharedCount: number;
  publicCount: number;
  dominantVisibility: Visibility | 'mixed';
  primaryCollectionId: number | null;
  sharedWith: ShareGrant[];
  canManage: boolean;
  firstImportedAt: string;
  lastImportedAt: string;
}

export type LocalAiProvider = 'nogpu' | 'webgpu' | 'ollama' | 'llamacpp';

export interface AiEngineConfig {
  provider: LocalAiProvider;
  ollamaUrl: string;
  ollamaModel: string;
  llamaCppUrl: string;
  llamaCppModel: string;
  webGpuModel: string;
  temperature: number;
  fallbackToNoGpu: boolean;
}

export interface WorkspaceConfig {
  setupCompleted: boolean;
  siteTitle: string;
  householdName: string;
  defaultVisibility: Visibility;
  aiConfig: AiEngineConfig;
  updatedAt: string;
}

export interface RemixResult {
  engine: 'gemini' | 'offline-rules' | 'nogpu' | 'webgpu' | 'ollama' | 'llamacpp';
  engineLabel?: string;
  title: string;
  description: string;
  cuisine: string;
  prepMinutes: number;
  cookMinutes: number;
  servings: number;
  lifestyleTags: string[];
  culinaryRationale: string;
  swaps: IngredientSwap[];
  ingredients: IngredientItem[];
  instructions: string[];
  nutrition: NutritionSummary;
  chefTips: string[];
}

export interface LifestyleMealIdea {
  title: string;
  description: string;
  cuisine: string;
  prepMinutes: number;
  cookMinutes: number;
  servings: number;
  lifestyleFit: string;
  lifestyleTags: string[];
  keyIngredients: IngredientItem[];
  quickSteps: string[];
  nutrition: NutritionSummary;
}

export interface StorageStatus {
  dbEngine?: 'sqlite' | 'mysql';
  dbLabel?: string;
  dbHost?: string;
  dbPort?: number;
  dbDatabase?: string;
  runtimeBackend?: 'node' | 'php';
  configuredDataDir: string;
  activeDataDir: string;
  dbPath: string;
  dbSizeBytes: number;
  usingConfiguredDir: boolean;
  totalRecipes: number;
  accessibleRecipes: number;
  totalUsers: number;
  totalCollections: number;
  ftsEnabled: boolean;
  walMode: string;
  importFiles: Array<{
    name: string;
    sizeBytes: number;
    modifiedAt: string;
    ext: string;
  }>;
  exportFiles: Array<{
    name: string;
    sizeBytes: number;
    modifiedAt: string;
  }>;
  recentBatches: Array<{
    id: number;
    filename: string;
    format: string;
    rowsImported: number;
    duplicatesSkipped?: number;
    dedupeMode?: string;
    batchChecksum?: string;
    visibility: Visibility;
    createdAt: string;
    ownerUsername: string;
  }>;
}

export const LIFESTYLE_PROFILES = [
  'Keto / Low-Carb',
  'High-Protein / Athletic',
  'Plant-Based / Vegan',
  'Vegetarian',
  'Gluten-Free',
  'Dairy-Free',
  'Nut-Free',
  'Mediterranean',
  'Anti-Inflammatory',
  'Quick Weeknight (<30m)',
  'Budget-Friendly',
  'Whole-Food / Low-Sugar',
] as const;

export const CUISINE_OPTIONS = [
  'American',
  'Mediterranean',
  'Japanese',
  'Italian',
  'Mexican',
  'Thai',
  'Indian',
  'French',
  'Korean',
  'Middle Eastern',
  'Nordic',
  'Global',
] as const;

export type RecipeSortMode =
  | 'title_asc'
  | 'title_desc'
  | 'category_asc'
  | 'time_asc'
  | 'newest';

export interface CategorySummaryRow {
  category: string;
  subcategory: string;
  count: number;
}

export type DedupeMode = 'exact_hash' | 'ingredients' | 'strict_title' | 'allow_all';

export type DebugEventLevel = 'start' | 'section' | 'info' | 'warn' | 'error' | 'end';

export interface DebugRunEvent {
  id: number;
  level: DebugEventLevel;
  category: string;
  chunkIndex: number;
  rowOffset: number;
  message: string;
  detail: Record<string, unknown>;
  createdAt: string;
}

export interface DebugRunSummary {
  id: number;
  runUid: string;
  sourceKind: 'browser_upload' | 'google_drive' | 'local_disk';
  filename: string;
  format: string;
  fileSizeBytes: number;
  detectedDelimiter: string;
  detectedColumns: string[];
  columnMap: Record<string, string>;
  massageOptions: Record<string, unknown>;
  dedupeMode: DedupeMode;
  rowLimit: number;
  status: 'running' | 'completed' | 'aborted' | 'failed';
  startedAt: string;
  endedAt: string | null;
  durationMs: number;
  chunksProcessed: number;
  rowsScanned: number;
  rowsInserted: number;
  duplicatesSkipped: number;
  exactDuplicates: number;
  ingredientDuplicates: number;
  titleDuplicates: number;
  rowsInvalid: number;
  problemCount: number;
  firstRowTitle: string;
  lastRowTitle: string;
  firstRecipeId: number | null;
  lastRecipeId: number | null;
  firstChecksum: string;
  lastChecksum: string;
  batchChecksum: string;
  avgRowsPerSec: number;
  peakChunkMs: number;
  lastError: string;
  events: DebugRunEvent[];
}

export interface DebugOverviewResponse {
  generatedAt: string;
  database: {
    sqliteVersion: string;
    dbPath: string;
    activeDataDir: string;
    configuredDataDir: string;
    usingConfiguredDir: boolean;
    dbBytes: number;
    walBytes: number;
    shmBytes: number;
    totalFootprintBytes: number;
    journalMode: string;
    synchronous: number;
    pageSize: number;
    pageCount: number;
    freelistCount: number;
    fragmentationPct: number;
    cacheSize: number;
    tempStore: number;
    walAutocheckpoint: number;
    diskFreeBytes: number | null;
    diskTotalBytes: number | null;
  };
  runtime: {
    nodeVersion: string;
    platform: string;
    arch: string;
    cpuCount: number;
    uptimeSeconds: number;
    rssBytes: number;
    heapUsedBytes: number;
    heapTotalBytes: number;
    systemFreeMemBytes: number;
    systemTotalMemBytes: number;
  };
  tables: Array<{ name: string; rowCount: number }>;
  indexes: Array<{ name: string; tableName: string; unique: boolean }>;
  dataQuality: {
    totalRecipes: number;
    fullFingerprints: number;
    missingFingerprints: number;
    emptyIngredients: number;
    emptyInstructions: number;
    uncategorized: number;
    shortTitles: number;
    avgPayloadBytes: number;
  };
  segments: Array<{
    segment: string;
    rowCount: number;
    firstId: number;
    lastId: number;
    firstTitle: string;
    lastTitle: string;
    firstChecksum: string;
    lastChecksum: string;
    uncategorizedCount: number;
    firstImportedAt: string;
    lastImportedAt: string;
  }>;
  readinessChecks: Array<{
    id: string;
    label: string;
    status: 'ok' | 'warn' | 'critical';
    detail: string;
  }>;
  runs: DebugRunSummary[];
}

export interface TurboBulkStatus {
  active: boolean;
  sessionCount: number;
  ftsPaused: boolean;
  ftsDirty: boolean;
  droppedIndexCount: number;
  startedAt: string | null;
  reason: string;
}

export interface ImportCheckpoint {
  id: number;
  ownerId: number;
  fileKey: string;
  filename: string;
  sourceKind: 'google_drive' | 'browser_upload' | 'local_disk';
  sourceBatch: string;
  format: string;
  detectedDelimiter: string;
  headers: string[];
  fileSizeBytes: number;
  byteOffset: number;
  rowsScanned: number;
  rowsInserted: number;
  duplicatesSkipped: number;
  estimatedTotalRows: number;
  status: 'running' | 'paused' | 'completed';
  updatedAt: string;
}
