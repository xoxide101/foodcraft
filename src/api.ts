import type {
  AiEngineConfig,
  CategorySummaryRow,
  DebugEventLevel,
  DebugOverviewResponse,
  DedupeMode,
  ImportCheckpoint,
  IngredientItem,
  IngredientSwap,
  LifestyleMealIdea,
  LocalAiProvider,
  NutritionSummary,
  Recipe,
  RecipeCollection,
  RecipeSortMode,
  RemixResult,
  SharePermission,
  SourceListSummary,
  StorageStatus,
  TurboBulkStatus,
  UserSummary,
  Visibility,
  WorkspaceConfig,
} from './types.ts';

// Keep auth token strictly in JS memory (never localStorage or sessionStorage)
let authToken: string | null = null;

export function setAuthToken(token: string | null): void {
  authToken = token;
}

export function getAuthToken(): string | null {
  return authToken;
}

export class ApiHttpError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiHttpError';
    this.status = status;
  }
}

declare global {
  interface Window {
    __FOODCRAFT_MOUNTED__?: boolean;
    __FOODCRAFT_PHP_MODE__?: boolean;
  }
}

export function isPhpServerMode(): boolean {
  return typeof window !== 'undefined' && Boolean(window.__FOODCRAFT_PHP_MODE__);
}

export function resolveApiUrl(url: string): string {
  if (!isPhpServerMode()) return url;
  if (!url.startsWith('/api')) return url;
  const qIdx = url.indexOf('?');
  const route = qIdx >= 0 ? url.slice(0, qIdx) : url;
  const qs = qIdx >= 0 ? url.slice(qIdx + 1) : '';
  return `./api.php?route=${encodeURIComponent(route)}${qs ? `&${qs}` : ''}`;
}

async function apiFetch<T>(url: string, options: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string> | undefined),
  };
  if (authToken) {
    headers.Authorization = `Bearer ${authToken}`;
  }

  const res = await fetch(resolveApiUrl(url), { ...options, headers });
  const text = await res.text();
  let data: unknown = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    const trimmed = text.trim();
    const isHtml = /^<!doctype html|^<html/i.test(trimmed);
    if (isHtml) {
      const titleMatch = /<title>([^<]+)<\/title>/i.exec(trimmed);
      const cleanTitle = titleMatch?.[1]?.trim();
      data = {
        error: cleanTitle
          ? `Server returned ${cleanTitle} (HTTP ${res.status}).`
          : `Request failed with HTTP ${res.status}.`,
      };
    } else {
      data = { error: trimmed || `Request failed (${res.status})` };
    }
  }

  if (!res.ok) {
    const errMsg =
      typeof data === 'object' && data !== null && 'error' in data
        ? String((data as { error: unknown }).error)
        : `Request failed with status ${res.status}`;
    throw new ApiHttpError(errMsg, res.status);
  }

  return data as T;
}

export interface AuthBootstrapInfo {
  needsClaim: boolean;
  envPasscodeConfigured: boolean;
  ownerUsername: string;
}

export const api = {
  getAuthStatus: () =>
    apiFetch<{ user: UserSummary | null; bootstrap: AuthBootstrapInfo }>('/api/auth/status'),

  claimOwner: (password: string, displayName?: string, username?: string, email?: string) =>
    apiFetch<{ token: string; user: UserSummary }>('/api/auth/claim-owner', {
      method: 'POST',
      body: JSON.stringify({ password, displayName, username, email }),
    }),

  login: (identifier: string, password: string) =>
    apiFetch<{ token: string; user: UserSummary }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier, password }),
    }),

  refreshSession: async () => {
    const res = await apiFetch<{ token: string; user: UserSummary }>('/api/auth/refresh', {
      method: 'POST',
    });
    if (res.token) setAuthToken(res.token);
    return res;
  },

  register: (payload: { username: string; displayName: string; email: string; password: string }) =>
    apiFetch<{ token: string; user: UserSummary }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updatePreferences: (lifestylePreferences: string[]) =>
    apiFetch<{ user: UserSummary }>('/api/auth/preferences', {
      method: 'PUT',
      body: JSON.stringify({ lifestylePreferences }),
    }),

  getUsers: () =>
    apiFetch<{
      users: Array<{
        id: number;
        username: string;
        displayName: string;
        email: string;
        role: 'owner' | 'member';
        claimed: boolean;
        createdAt: string;
      }>;
    }>('/api/users'),

  createHouseholdMembers: (
    members: Array<{ username: string; displayName: string; email?: string; password?: string }>
  ) =>
    apiFetch<{
      created: number;
      users: Array<{
        id: number;
        username: string;
        displayName: string;
        email: string;
        role: 'owner' | 'member';
        claimed: boolean;
      }>;
    }>('/api/users/batch', {
      method: 'POST',
      body: JSON.stringify({ members }),
    }),

  getWorkspaceConfig: () =>
    apiFetch<{ config: WorkspaceConfig; dbEngine: 'sqlite' | 'mysql'; dbLabel: string }>(
      '/api/config/workspace'
    ),

  saveWorkspaceConfig: (payload: {
    setupCompleted?: boolean;
    siteTitle?: string;
    householdName?: string;
    defaultVisibility?: Visibility;
    aiConfig?: Partial<AiEngineConfig>;
  }) =>
    apiFetch<{ config: WorkspaceConfig; saved: boolean }>('/api/config/workspace', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  testAiProvider: (payload: { provider: 'ollama' | 'llamacpp'; url: string; model?: string }) =>
    apiFetch<{
      ok: boolean;
      provider: 'ollama' | 'llamacpp';
      url: string;
      models: string[];
      latencyMs: number;
      detail: string;
      error?: string;
    }>('/api/config/ai/test', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getRecipes: (params: {
    scope?: string;
    q?: string;
    include?: string;
    exclude?: string;
    lifestyle?: string;
    cuisine?: string;
    category?: string;
    subcategory?: string;
    startsWith?: string;
    sort?: RecipeSortMode;
    maxMinutes?: number;
    collectionId?: number;
    sourceBatch?: string;
    page?: number;
    pageSize?: number;
  }) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== null && String(v) !== '' && v !== 0) {
        qs.set(k, String(v));
      }
    });
    return apiFetch<{
      recipes: Recipe[];
      total: number;
      page: number;
      pageSize: number;
      totalPages: number;
      letterCounts?: Record<string, number>;
    }>(`/api/recipes?${qs.toString()}`);
  },

  getCategorySummary: () =>
    apiFetch<{ categories: CategorySummaryRow[] }>('/api/categories/summary'),

  batchCategorizeRecipes: (
    updates: Array<{ id: number; category: string; subcategory: string }>
  ) =>
    apiFetch<{ updated: number }>('/api/recipes/batch-categorize', {
      method: 'POST',
      body: JSON.stringify({ updates }),
    }),

  aiSuggestCategories: (payload: {
    sampleRecipes: Array<{ title: string; ingredientsSnippet: string }>;
    existingCategories: string[];
  }) =>
    apiFetch<{
      suggestions: Array<{
        category: string;
        subcategories: string[];
        reason: string;
        sampleTitles: string[];
      }>;
    }>('/api/categories/ai-suggest', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  aiSortRecipes: (payload: {
    recipes: Array<{ id: number; title: string; ingredientsSnippet: string }>;
    categoryTree: Array<{ name: string; subcategories: string[] }>;
  }) =>
    apiFetch<{
      assignments: Array<{ id: number; category: string; subcategory: string; reason: string }>;
    }>('/api/categories/ai-sort', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  createRecipe: (payload: {
    title: string;
    description: string;
    cuisine: string;
    category?: string;
    subcategory?: string;
    prepMinutes: number;
    cookMinutes: number;
    servings: number;
    ingredients: IngredientItem[];
    instructions: string[];
    lifestyleTags: string[];
    nutrition?: NutritionSummary;
    visibility: Visibility;
    collectionId?: number | null;
    sourceType?: 'original' | 'imported' | 'remix';
    parentRecipeId?: number | null;
    remixNotes?: string;
    swaps?: IngredientSwap[];
    shareWithUserIds?: number[];
  }) =>
    apiFetch<{ recipe: Recipe }>('/api/recipes', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateRecipe: (
    id: number,
    payload: {
      visibility?: Visibility;
      collectionId?: number | null;
      category?: string;
      subcategory?: string;
    }
  ) =>
    apiFetch<{ recipe: Recipe }>(`/api/recipes/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  updateRecipeShares: (
    id: number,
    payload: { visibility: Visibility; grants: Array<{ userId: number; permission: SharePermission }> }
  ) =>
    apiFetch<{ recipe: Recipe }>(`/api/recipes/${id}/shares`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  deleteRecipe: (id: number) =>
    apiFetch<{ deleted: boolean }>(`/api/recipes/${id}`, {
      method: 'DELETE',
    }),

  getCollections: () => apiFetch<{ collections: RecipeCollection[] }>('/api/collections'),

  createCollection: (payload: {
    name: string;
    description: string;
    visibility: Visibility;
    shareWithUserIds?: number[];
  }) =>
    apiFetch<{ id: number }>('/api/collections', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateCollectionShares: (
    id: number,
    payload: {
      visibility: Visibility;
      grants: Array<{ userId: number; permission: SharePermission }>;
      applyToRecipes: boolean;
    }
  ) =>
    apiFetch<{ updated: boolean }>(`/api/collections/${id}/shares`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  deleteCollection: (id: number) =>
    apiFetch<{ deleted: boolean }>(`/api/collections/${id}`, {
      method: 'DELETE',
    }),

  getSourceLists: () => apiFetch<{ lists: SourceListSummary[] }>('/api/source-lists'),

  updateSourceListAccess: (payload: {
    sourceBatch: string;
    visibility: Visibility;
    grants?: Array<{ userId: number; permission: SharePermission }>;
    collectionId?: number | null;
    renameTo?: string;
  }) =>
    apiFetch<{
      updatedRecipes: number;
      sourceBatch: string;
      visibility: Visibility;
      sharedWith: Array<{
        userId: number;
        username: string;
        displayName: string;
        email: string;
        permission: SharePermission;
        grantedAt: string;
      }>;
    }>('/api/source-lists/access', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  remixRecipe: (payload: {
    sourceRecipeId: number;
    fusionRecipeId?: number | null;
    engine: 'auto' | LocalAiProvider | 'gemini' | 'offline-rules';
    targetLifestyles: string[];
    customNotes: string;
  }) =>
    apiFetch<{ remix: RemixResult }>('/api/remix', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  generateLifestyleIdeas: (payload: {
    engine: 'auto' | LocalAiProvider | 'gemini' | 'offline-rules';
    lifestyles: string[];
    pantryItems: string[];
    maxMinutes: number;
    cravingNotes: string;
  }) =>
    apiFetch<{
      engine: 'gemini' | 'offline-rules' | 'nogpu' | 'webgpu' | 'ollama' | 'llamacpp';
      ideas: LifestyleMealIdea[];
    }>('/api/lifestyle-ideas', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getStorageStatus: () => apiFetch<StorageStatus>('/api/local/status'),

  getSimilarRecipes: (id: number) =>
    apiFetch<{
      matches: Array<{
        id: number;
        recipeUid: string;
        title: string;
        category: string;
        subcategory: string;
        checksum: string;
        sourceBatch: string;
        matchType: 'exact_hash' | 'ingredients' | 'title';
      }>;
    }>(`/api/recipes/${id}/similar`),

  checkDuplicates: (payload: {
    items: Array<Record<string, unknown>>;
    columnMap?: {
      title?: string;
      description?: string;
      cuisine?: string;
      ingredients?: string;
      instructions?: string;
      lifestyleTags?: string;
    };
    massage?: {
      stripHtml?: boolean;
      parseArrays?: boolean;
      inferLifestyles?: boolean;
      skipDuplicates?: boolean;
      dedupeMode?: DedupeMode;
    };
  }) =>
    apiFetch<{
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
    }>('/api/recipes/check-duplicates', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getDuplicateAudit: () =>
    apiFetch<{
      totalRecipes: number;
      exactDuplicateRows: number;
      ingredientDuplicateRows: number;
      titleDuplicateRows: number;
      exactGroups: Array<{
        hashShort: string;
        checksum: string;
        count: number;
        sampleTitle: string;
        ids: number[];
      }>;
      ingredientGroups: Array<{
        hashShort: string;
        count: number;
        sampleTitle: string;
        titles: string[];
        ids: number[];
      }>;
      titleGroups: Array<{
        hashShort: string;
        count: number;
        sampleTitle: string;
        ids: number[];
      }>;
    }>('/api/local/duplicate-audit'),

  pruneExactDuplicates: () =>
    apiFetch<{ removed: number }>('/api/local/prune-exact-duplicates', {
      method: 'POST',
    }),

  uploadBulkChunk: (payload: {
    items: Array<Record<string, unknown>>;
    visibility: Visibility;
    collectionId?: number | null;
    shareWithUserIds?: number[];
    sourceBatch: string;
    format: string;
    recordBatchLog?: boolean;
    totalRowsForBatch?: number;
    totalDuplicatesForBatch?: number;
    batchChecksum?: string;
    dedupeMode?: DedupeMode;
    runUid?: string;
    chunkIndex?: number;
    rowOffset?: number;
    columnMap?: {
      title?: string;
      description?: string;
      cuisine?: string;
      ingredients?: string;
      instructions?: string;
      lifestyleTags?: string;
    };
    massage?: {
      stripHtml?: boolean;
      parseArrays?: boolean;
      inferLifestyles?: boolean;
      skipDuplicates?: boolean;
      dedupeMode?: DedupeMode;
    };
  }) =>
    apiFetch<{
      inserted: number;
      duplicatesSkipped?: number;
      exactDuplicates?: number;
      ingredientDuplicates?: number;
      titleDuplicates?: number;
      dedupeMode?: DedupeMode;
      batchChecksum?: string;
      chunkMs?: number;
      invalidRows?: number;
      emptyIngredients?: number;
      emptyInstructions?: number;
      lastTitle?: string;
      lastCategory?: string;
      lastSubcategory?: string;
      lastCuisine?: string;
      categoryCounts?: Record<string, number>;
      subcategoryCounts?: Record<string, number>;
      cuisineCounts?: Record<string, number>;
      lifestyleCounts?: Record<string, number>;
      systemDbSizeBytes?: number;
      skipped: number;
    }>('/api/recipes/bulk', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getImportSystemSnapshot: () =>
    apiFetch<{
      totalRecipes: number;
      dbSizeBytes: number;
      totalSourceLists: number;
      categories: Record<string, number>;
      cuisines: Record<string, number>;
    }>('/api/import/system-snapshot'),

  getTurboBulkStatus: () => apiFetch<TurboBulkStatus>('/api/import/turbo/status'),

  beginTurboBulk: (reason?: string) =>
    apiFetch<{ alreadyActive: boolean; status: TurboBulkStatus; prepMs: number }>(
      '/api/import/turbo/begin',
      {
        method: 'POST',
        body: JSON.stringify({ reason: reason || 'bulk-import' }),
      }
    ),

  endTurboBulk: (options?: { force?: boolean; skipFtsRebuild?: boolean }) =>
    apiFetch<{
      finalized: boolean;
      rebuildIndexesMs: number;
      rebuildFtsMs: number;
      checkpointMs: number;
      totalFinalizeMs: number;
      status: TurboBulkStatus;
    }>('/api/import/turbo/end', {
      method: 'POST',
      body: JSON.stringify(options || {}),
    }),

  getImportCheckpoints: () =>
    apiFetch<{ checkpoints: ImportCheckpoint[] }>('/api/import/checkpoints'),

  getImportCheckpoint: (fileKey: string) =>
    apiFetch<{ checkpoint: ImportCheckpoint | null }>(
      `/api/import/checkpoints/${encodeURIComponent(fileKey)}`
    ),

  saveImportCheckpoint: (payload: {
    fileKey: string;
    filename: string;
    sourceKind: 'google_drive' | 'browser_upload' | 'local_disk';
    sourceBatch: string;
    format: string;
    detectedDelimiter?: string;
    headers?: string[];
    fileSizeBytes: number;
    byteOffset: number;
    rowsScanned: number;
    rowsInserted: number;
    duplicatesSkipped: number;
    estimatedTotalRows: number;
    status: 'running' | 'paused' | 'completed';
  }) =>
    apiFetch<{ checkpoint: ImportCheckpoint }>('/api/import/checkpoints', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  deleteImportCheckpoint: (fileKey: string) =>
    apiFetch<{ deleted: boolean }>(`/api/import/checkpoints/${encodeURIComponent(fileKey)}`, {
      method: 'DELETE',
    }),

  getDebugOverview: () => apiFetch<DebugOverviewResponse>('/api/debug/overview'),

  startDebugRun: (payload: {
    sourceKind: 'browser_upload' | 'google_drive' | 'local_disk';
    filename: string;
    format: string;
    fileSizeBytes?: number;
    detectedDelimiter?: string;
    detectedColumns?: string[];
    columnMap?: Record<string, string>;
    massageOptions?: Record<string, unknown>;
    dedupeMode?: DedupeMode;
    rowLimit?: number;
  }) =>
    apiFetch<{ runUid: string }>('/api/debug/runs/start', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  logDebugEvent: (
    runUid: string,
    payload: {
      level: DebugEventLevel;
      category: string;
      chunkIndex?: number;
      rowOffset?: number;
      message: string;
      detail?: Record<string, unknown>;
    }
  ) =>
    apiFetch<{ ok: boolean }>(`/api/debug/runs/${encodeURIComponent(runUid)}/event`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  finishDebugRun: (
    runUid: string,
    payload: {
      status: 'completed' | 'aborted' | 'failed';
      durationMs?: number;
      batchChecksum?: string;
      lastError?: string;
      extraNotes?: Record<string, unknown>;
    }
  ) =>
    apiFetch<{ ok: boolean }>(`/api/debug/runs/${encodeURIComponent(runUid)}/finish`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  runDebugMaintenance: (action: 'checkpoint_wal' | 'integrity_check' | 'clear_debug_logs') =>
    apiFetch<{ action: string; ok: boolean; summary: string; detail?: unknown }>(
      '/api/debug/maintenance',
      {
        method: 'POST',
        body: JSON.stringify({ action }),
      }
    ),

  importLocalFile: (payload: {
    filename: string;
    sourceBatch?: string;
    visibility: Visibility;
    collectionId?: number | null;
    shareWithUserIds?: number[];
    maxRows?: number;
    massage?: {
      stripHtml?: boolean;
      parseArrays?: boolean;
      inferLifestyles?: boolean;
      skipDuplicates?: boolean;
      dedupeMode?: DedupeMode;
    };
  }) =>
    apiFetch<{
      rowsImported: number;
      duplicatesSkipped?: number;
      exactDuplicates?: number;
      ingredientDuplicates?: number;
      titleDuplicates?: number;
      dedupeMode?: DedupeMode;
      batchChecksum?: string;
      sourceBatch?: string;
      format: string;
    }>('/api/local/import-file', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  createExportTicket: (payload: {
    format: 'sql' | 'sql.gz' | 'mysql' | 'jsonl' | 'db' | 'saved_file';
    scope?: 'mine' | 'accessible';
    savedFilename?: string;
  }) =>
    apiFetch<{
      ticket: string;
      filename: string;
      format: string;
      recordCount: number;
      downloadUrl: string;
    }>('/api/local/export/ticket', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  saveExportToLocalDisk: (format: 'sql' | 'sql.gz' | 'mysql' | 'jsonl', scope: 'mine' | 'accessible') =>
    apiFetch<{
      saved: boolean;
      filename: string;
      path: string;
      recordCount: number;
      sizeBytes?: number;
    }>(`/api/local/export?format=${encodeURIComponent(format)}&scope=${scope}&saveToDisk=1`),

  downloadExportBlob: async (format: 'sql' | 'mysql' | 'jsonl', scope: 'mine' | 'accessible') => {
    const headers: Record<string, string> = {};
    if (authToken) headers.Authorization = `Bearer ${authToken}`;
    const res = await fetch(resolveApiUrl(`/api/local/export?format=${format}&scope=${scope}`), {
      headers,
    });
    if (!res.ok) throw new Error('Failed to generate export file.');
    const blob = await res.blob();
    const disposition = res.headers.get('Content-Disposition') || '';
    const match = /filename="([^"]+)"/.exec(disposition);
    return { blob, filename: match?.[1] || `foodcraft_export.${format}` };
  },

  getDeployEnvironment: () =>
    apiFetch<{
      hostname: string;
      platform: string;
      arch: string;
      nodeVersion: string;
      nodeEnv: string;
      port: number;
      appDir: string;
      configuredDataDir: string;
      activeDataDir: string;
      usingConfiguredDir: boolean;
      dbPath: string;
      importsDir: string;
      exportsDir: string;
      runningInDocker: boolean;
      runningInCloudPreview: boolean;
      runtimeMode: 'cloud_preview' | 'docker' | 'local_direct';
      lanIps: string[];
      dbEngine: 'sqlite' | 'mysql';
      mysql: {
        host: string;
        port: number;
        database: string;
        user: string;
        passwordConfigured: boolean;
      };
      scripts: Array<{
        id: string;
        filename: string;
        relativePath: string;
        category: 'no-docker' | 'docker' | 'proxmox' | 'mysql';
        title: string;
        description: string;
        downloadUrl: string;
      }>;
    }>('/api/deploy/environment'),

  testMysqlConnection: (payload: {
    host: string;
    port: number;
    database: string;
    user: string;
    password: string;
  }) =>
    apiFetch<{
      ok: boolean;
      host: string;
      port: number;
      database: string;
      serverVersion?: string;
      isMariaDb?: boolean;
      databaseExists?: boolean;
      existingTables?: string[];
      recipeCount?: number;
      latencyMs: number;
      error?: string;
    }>('/api/deploy/mysql/test', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  initMysqlSchema: (payload: {
    host: string;
    port: number;
    database: string;
    user: string;
    password: string;
  }) =>
    apiFetch<{
      ok: boolean;
      database: string;
      tablesCreated: string[];
      latencyMs: number;
    }>('/api/deploy/mysql/init-schema', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  checkDeployPaths: (payload: { dataDir?: string; hostVolumeDir?: string }) =>
    apiFetch<{
      ok: boolean;
      platform: string;
      arch: string;
      appDir: string;
      items: Array<{
        label: string;
        path: string;
        status: 'ok' | 'auto_create' | 'warn' | 'missing';
        detail: string;
      }>;
    }>('/api/deploy/check-paths', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
};

