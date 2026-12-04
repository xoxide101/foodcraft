import 'dotenv/config';
import crypto from 'crypto';
import express from 'express';
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import Database from 'better-sqlite3';
import { db, formatIngredientsText, storagePaths } from './server/db.ts';
import {
  checkConfigurationPaths,
  detectRuntimeEnvironment,
  getDeployScriptById,
  initMysqlSchema,
  testMysqlConnection,
} from './server/mysqlBridge.ts';
import {
  attachUser,
  getOwnerBootstrapStatus,
  getUserById,
  getUserByIdentifier,
  hashPassword,
  mapUserRow,
  requireAuth,
  signToken,
  verifyPassword,
} from './server/auth.ts';
import {
  categorizeRecipesWithGemini,
  generateLifestyleIdeasOffline,
  generateLifestyleIdeasWithGemini,
  remixRecipeOffline,
  remixRecipeWithGemini,
  suggestCategoriesWithGemini,
} from './server/remixEngine.ts';
import { classifyRecipeLocally } from './src/categoryEngine.ts';
import {
  checkBatchDuplicates,
  ensureSampleImportFiles,
  generatePortableSqlExport,
  insertBulkRecipeRows,
  listLocalDirectoryFiles,
  normalizeBatchWithDiagnostics,
  normalizeRawRecipeObject,
  resolveConfinedPath,
  resolveDedupeMode,
  SAMPLE_TEST_CSV,
  SAMPLE_TEST_JSONL,
  streamExportRecipesToWritable,
  streamImportLocalFile,
  type ColumnMapping,
  type MassageOptions,
} from './server/localFiles.ts';
import {
  finishDebugRun,
  getDebugOverview,
  recordDebugChunk,
  recordDebugEvent,
  runDebugMaintenance,
  startDebugRun,
} from './server/debugDiagnostics.ts';
import {
  beginTurboBulkSession,
  deleteImportCheckpoint,
  endTurboBulkSession,
  getImportCheckpoint,
  getTurboBulkStatus,
  listImportCheckpoints,
  upsertImportCheckpoint,
} from './server/turboBulk.ts';
import { computeRecipeFingerprint, generateRecipeUid } from './server/recipeFingerprint.ts';
import type {
  IngredientItem,
  IngredientSwap,
  NutritionSummary,
  Recipe,
  RecipeCollection,
  ShareGrant,
  Visibility,
} from './src/types.ts';

const PORT = Number(process.env.PORT || 3000);

function sanitizeImageUrl(url: unknown): string {
  if (typeof url !== 'string') return '';
  const trimmed = url.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('/src/assets/')) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:') return trimmed;
  } catch {
    return '';
  }
  return '';
}

function buildFtsQuery(raw: string): string {
  const tokens = raw
    .trim()
    .split(/\s+/)
    .map((t) => t.replace(/[^a-zA-Z0-9_-]/g, ''))
    .filter((t) => t.length >= 2)
    .slice(0, 8);
  if (tokens.length === 0) return '';
  return tokens.map((t) => `"${t}"*`).join(' AND ');
}

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function getRecipeShares(recipeId: number): ShareGrant[] {
  const rows = db
    .prepare(
      `SELECT rs.shared_with_user_id as userId, u.username, u.display_name as displayName,
              u.email, rs.permission, rs.created_at as grantedAt
       FROM recipe_shares rs
       JOIN users u ON u.id = rs.shared_with_user_id
       WHERE rs.recipe_id = ?
       ORDER BY u.display_name ASC`
    )
    .all(recipeId) as ShareGrant[];
  return rows;
}

function getCollectionShares(collectionId: number): ShareGrant[] {
  const rows = db
    .prepare(
      `SELECT cs.shared_with_user_id as userId, u.username, u.display_name as displayName,
              u.email, cs.permission, cs.created_at as grantedAt
       FROM collection_shares cs
       JOIN users u ON u.id = cs.shared_with_user_id
       WHERE cs.collection_id = ?
       ORDER BY u.display_name ASC`
    )
    .all(collectionId) as ShareGrant[];
  return rows;
}

function getSourceListShares(ownerId: number, sourceBatch: string): ShareGrant[] {
  if (!sourceBatch) return [];
  const rows = db
    .prepare(
      `SELECT sls.shared_with_user_id as userId, u.username, u.display_name as displayName,
              u.email, sls.permission, sls.created_at as grantedAt
       FROM source_list_shares sls
       JOIN users u ON u.id = sls.shared_with_user_id
       WHERE sls.owner_id = ? AND sls.source_batch = ?
       ORDER BY u.display_name ASC`
    )
    .all(ownerId, sourceBatch) as ShareGrant[];
  return rows;
}

function upsertSourceListShares(
  ownerId: number,
  sourceBatch: string,
  grants: Array<{ userId: number; permission?: 'view' | 'remix' }>,
  replaceExisting: boolean
): void {
  const cleanBatch = sourceBatch.trim().slice(0, 120);
  if (!cleanBatch) return;
  if (replaceExisting) {
    db.prepare('DELETE FROM source_list_shares WHERE owner_id = ? AND source_batch = ?').run(
      ownerId,
      cleanBatch
    );
  }
  if (grants.length === 0) return;
  const userExistsStmt = db.prepare('SELECT 1 FROM users WHERE id = ? LIMIT 1');
  const ins = db.prepare(
    `INSERT INTO source_list_shares (owner_id, source_batch, shared_with_user_id, permission, granted_by)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(owner_id, source_batch, shared_with_user_id)
     DO UPDATE SET permission = excluded.permission, granted_by = excluded.granted_by`
  );
  for (const g of grants) {
    const targetId = Number(g.userId);
    const perm = g.permission === 'view' ? 'view' : 'remix';
    if (Number.isInteger(targetId) && targetId > 0 && targetId !== ownerId && userExistsStmt.get(targetId)) {
      ins.run(ownerId, cleanBatch, targetId, perm, ownerId);
    }
  }
}

interface RawRecipeDbRow {
  id: number;
  owner_id: number;
  owner_username: string;
  owner_display_name: string;
  collection_id: number | null;
  collection_name: string | null;
  title: string;
  description: string;
  cuisine: string;
  category: string;
  subcategory: string;
  prep_minutes: number;
  cook_minutes: number;
  servings: number;
  ingredients_json: string;
  instructions_json: string;
  lifestyle_tags_json: string;
  nutrition_json: string;
  visibility: Visibility;
  source_type: 'original' | 'imported' | 'remix';
  source_batch: string;
  parent_recipe_id: number | null;
  remix_notes: string;
  swaps_json: string;
  image_url: string;
  recipe_uid: string;
  content_hash: string;
  ingredient_hash: string;
  title_hash: string;
  checksum: string;
  created_at: string;
  updated_at: string;
}

function hydrateRecipe(row: RawRecipeDbRow, currentUserId?: number): Recipe {
  const isOwner = Boolean(currentUserId && row.owner_id === currentUserId);
  return {
    id: row.id,
    ownerId: row.owner_id,
    ownerUsername: row.owner_username,
    ownerDisplayName: row.owner_display_name,
    collectionId: row.collection_id,
    collectionName: row.collection_name,
    title: row.title,
    description: row.description,
    cuisine: row.cuisine,
    category: row.category || 'Uncategorized',
    subcategory: row.subcategory || '',
    prepMinutes: row.prep_minutes,
    cookMinutes: row.cook_minutes,
    servings: row.servings,
    ingredients: safeJsonParse<IngredientItem[]>(row.ingredients_json, []),
    instructions: safeJsonParse<string[]>(row.instructions_json, []),
    lifestyleTags: safeJsonParse<string[]>(row.lifestyle_tags_json, []),
    nutrition: safeJsonParse<NutritionSummary>(row.nutrition_json, {}),
    visibility: row.visibility,
    sourceType: row.source_type,
    sourceBatch: row.source_batch,
    parentRecipeId: row.parent_recipe_id,
    remixNotes: row.remix_notes,
    swaps: safeJsonParse<IngredientSwap[]>(row.swaps_json, []),
    imageUrl: sanitizeImageUrl(row.image_url),
    recipeUid: row.recipe_uid || '',
    contentHash: row.content_hash || '',
    ingredientHash: row.ingredient_hash || '',
    titleHash: row.title_hash || '',
    checksum: row.checksum || '',
    // Only expose the full list of who else has access to the recipe's owner (prevents leaking collaborator lists)
    sharedWith: isOwner ? getRecipeShares(row.id) : [],
    canEdit: isOwner,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function getAccessibleRecipeById(recipeId: number, currentUserId?: number): Recipe | null {
  const accessClause = currentUserId
    ? `(r.visibility = 'public'
        OR r.owner_id = ?
        OR (r.visibility = 'shared' AND EXISTS (
          SELECT 1 FROM recipe_shares rs WHERE rs.recipe_id = r.id AND rs.shared_with_user_id = ?
        ))
        OR (r.visibility = 'shared' AND r.collection_id IS NOT NULL AND EXISTS (
          SELECT 1 FROM collection_shares cs WHERE cs.collection_id = r.collection_id AND cs.shared_with_user_id = ?
        ))
        OR (r.visibility = 'shared' AND r.source_batch != '' AND EXISTS (
          SELECT 1 FROM source_list_shares sls WHERE sls.owner_id = r.owner_id AND sls.source_batch = r.source_batch AND sls.shared_with_user_id = ?
        )))`
    : `r.visibility = 'public'`;

  const sql = `
    SELECT r.*, u.username as owner_username, u.display_name as owner_display_name,
           c.name as collection_name
    FROM recipes r
    JOIN users u ON u.id = r.owner_id
    LEFT JOIN collections c ON c.id = r.collection_id
    WHERE r.id = ? AND ${accessClause}
  `;

  const row = currentUserId
    ? (db.prepare(sql).get(recipeId, currentUserId, currentUserId, currentUserId, currentUserId) as RawRecipeDbRow | undefined)
    : (db.prepare(sql).get(recipeId) as RawRecipeDbRow | undefined);

  return row ? hydrateRecipe(row, currentUserId) : null;
}

async function startServer() {
  ensureSampleImportFiles();
  const app = express();
  app.use(express.json({ limit: '40mb' }));
  app.use(attachUser);

  // =========================================================================
  // AUTH & USER ROUTES (Self-hosted local SQLite authentication)
  // =========================================================================

  app.get('/api/auth/status', (req, res) => {
    const bootstrap = getOwnerBootstrapStatus();
    res.json({
      user: req.user || null,
      bootstrap,
    });
  });

  app.post('/api/auth/refresh', requireAuth, (req, res) => {
    const freshToken = signToken(req.user!.id);
    res.json({
      token: freshToken,
      user: req.user!,
    });
  });

  app.post('/api/auth/claim-owner', (req, res) => {
    const bootstrap = getOwnerBootstrapStatus();
    if (!bootstrap.needsClaim) {
      res.status(409).json({
        error: 'Owner account is already secured. Please sign in with your password.',
      });
      return;
    }

    const password = String(req.body?.password || '');
    const displayName = String(req.body?.displayName || '').trim();
    const rawUsername = String(req.body?.username || '').trim().toLowerCase();
    const rawEmail = String(req.body?.email || '').trim().toLowerCase();
    if (password.length < 6 || password.length > 128) {
      res.status(400).json({ error: 'Password must be between 6 and 128 characters.' });
      return;
    }
    if (rawUsername && !/^[a-z0-9_.-]{3,32}$/.test(rawUsername)) {
      res.status(400).json({ error: 'Owner username must be 3–32 characters (letters, numbers, _, ., -).' });
      return;
    }
    if (rawEmail && (!rawEmail.includes('@') || rawEmail.length > 200)) {
      res.status(400).json({ error: 'Please enter a valid email address.' });
      return;
    }

    const { hash, salt } = hashPassword(password);
    const updateRes = db
      .prepare(
        `UPDATE users
         SET password_hash = ?, password_salt = ?, claimed = 1,
             display_name = CASE WHEN ? != '' THEN ? ELSE display_name END,
             username = CASE WHEN ? != '' THEN ? ELSE username END,
             email = CASE WHEN ? != '' THEN ? ELSE email END
         WHERE role = 'owner' AND claimed = 0 AND password_hash IS NULL`
      )
      .run(hash, salt, displayName, displayName, rawUsername, rawUsername, rawEmail, rawEmail);

    if (updateRes.changes === 0) {
      res.status(409).json({ error: 'Owner account was already claimed.' });
      return;
    }

    const owner = db
      .prepare("SELECT id FROM users WHERE role = 'owner' ORDER BY id ASC LIMIT 1")
      .get() as { id: number };
    const user = getUserById(owner.id)!;
    const token = signToken(user.id);
    res.json({ token, user });
  });

  app.post('/api/auth/login', (req, res) => {
    const identifier = String(req.body?.identifier || '').trim();
    const password = String(req.body?.password || '');
    if (!identifier || !password) {
      res.status(400).json({ error: 'Username/email and password are required.' });
      return;
    }

    const row = getUserByIdentifier(identifier);
    if (!row) {
      res.status(401).json({ error: 'Invalid credentials.' });
      return;
    }

    // If FOODCRAFT_ADMIN_PASSWORD is configured in process.env, it overrides owner login
    const envAdminPass = process.env.FOODCRAFT_ADMIN_PASSWORD?.trim();
    if (row.role === 'owner' && envAdminPass) {
      const a = Buffer.from(password);
      const b = Buffer.from(envAdminPass);
      if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
        const token = signToken(row.id);
        res.json({ token, user: mapUserRow(row) });
        return;
      }
      res.status(401).json({ error: 'Invalid credentials.' });
      return;
    }

    if (!row.password_hash || !row.password_salt) {
      res.status(409).json({
        code: row.role === 'owner' ? 'OWNER_NEEDS_CLAIM' : 'ACCOUNT_UNCLAIMED',
        error:
          row.role === 'owner'
            ? 'Owner account has not been claimed yet. Use the "Claim Owner" tab to set your initial password.'
            : 'This seeded directory profile has no password yet. Register a new member account or ask the archive owner.',
      });
      return;
    }

    if (!verifyPassword(password, row.password_hash, row.password_salt)) {
      res.status(401).json({ error: 'Invalid credentials.' });
      return;
    }

    const token = signToken(row.id);
    res.json({ token, user: mapUserRow(row) });
  });

  app.post('/api/auth/register', (req, res) => {
    const username = String(req.body?.username || '')
      .trim()
      .toLowerCase();
    const displayName = String(req.body?.displayName || '').trim();
    const email = String(req.body?.email || '')
      .trim()
      .toLowerCase();
    const password = String(req.body?.password || '');

    if (!/^[a-z0-9_.-]{3,32}$/.test(username)) {
      res.status(400).json({
        error: 'Username must be 3–32 characters using letters, numbers, dots, hyphens, or underscores.',
      });
      return;
    }
    if (!displayName || displayName.length > 80) {
      res.status(400).json({ error: 'Display name is required (max 80 characters).' });
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ error: 'Please provide a valid email address.' });
      return;
    }
    if (password.length < 6 || password.length > 128) {
      res.status(400).json({ error: 'Password must be between 6 and 128 characters.' });
      return;
    }

    const existing = db
      .prepare('SELECT id FROM users WHERE lower(username) = ? OR lower(email) = ?')
      .get(username, email);
    if (existing) {
      res.status(409).json({ error: 'A user with that username or email already exists.' });
      return;
    }

    const { hash, salt } = hashPassword(password);
    const result = db
      .prepare(
        `INSERT INTO users (username, display_name, email, role, password_hash, password_salt, claimed)
         VALUES (?, ?, ?, 'member', ?, ?, 1)`
      )
      .run(username, displayName, email, hash, salt);

    const user = getUserById(Number(result.lastInsertRowid))!;
    const token = signToken(user.id);
    res.status(201).json({ token, user });
  });

  app.put('/api/auth/preferences', requireAuth, (req, res) => {
    const prefs = Array.isArray(req.body?.lifestylePreferences)
      ? req.body.lifestylePreferences.filter((x: unknown): x is string => typeof x === 'string').slice(0, 12)
      : [];
    db.prepare('UPDATE users SET lifestyle_preferences_json = ? WHERE id = ?').run(
      JSON.stringify(prefs),
      req.user!.id
    );
    res.json({ user: getUserById(req.user!.id) });
  });

  // Member directory (for selecting specific users to grant/revoke sharing access)
  app.get('/api/users', requireAuth, (req, res) => {
    const rows = db
      .prepare(
        `SELECT id, username, display_name, email, role, claimed, lifestyle_preferences_json, created_at
         FROM users
         ORDER BY role DESC, display_name ASC`
      )
      .all() as Array<{
      id: number;
      username: string;
      display_name: string;
      email: string;
      role: 'owner' | 'member';
      claimed: number;
      lifestyle_preferences_json: string;
      created_at: string;
    }>;
    res.json({
      users: rows.map((r) => ({
        id: r.id,
        username: r.username,
        displayName: r.display_name,
        email: r.email,
        role: r.role,
        claimed: r.claimed === 1,
        createdAt: r.created_at,
      })),
    });
  });

  // =========================================================================
  // WORKSPACE SETUP, HOUSEHOLD MEMBERS & LOCAL AI CONFIG (No-GPU / WebGPU / Ollama / llama.cpp)
  // =========================================================================

  interface ServerAiConfig {
    provider: 'nogpu' | 'webgpu' | 'ollama' | 'llamacpp';
    ollamaUrl: string;
    ollamaModel: string;
    llamaCppUrl: string;
    llamaCppModel: string;
    webGpuModel: string;
    temperature: number;
    fallbackToNoGpu: boolean;
  }

  interface ServerWorkspaceConfig {
    setupCompleted: boolean;
    siteTitle: string;
    householdName: string;
    defaultVisibility: 'private' | 'shared' | 'public';
    aiConfig: ServerAiConfig;
    updatedAt: string;
  }

  const DEFAULT_WORKSPACE_CONFIG: ServerWorkspaceConfig = {
    setupCompleted: false,
    siteTitle: 'FoodCraft',
    householdName: 'My Kitchen',
    defaultVisibility: 'private',
    aiConfig: {
      provider: 'nogpu',
      ollamaUrl: 'http://127.0.0.1:11434',
      ollamaModel: 'llama3.2:3b',
      llamaCppUrl: 'http://127.0.0.1:8080',
      llamaCppModel: 'local-gguf',
      webGpuModel: 'Llama-3.2-1B-Instruct-q4f16_1',
      temperature: 0.4,
      fallbackToNoGpu: true,
    },
    updatedAt: '',
  };

  function validateLocalAiBaseUrl(rawUrl: string): { ok: true; origin: string } | { ok: false; error: string } {
    const trimmed = String(rawUrl || '').trim();
    if (!trimmed) return { ok: false, error: 'Server URL is required.' };
    let parsed: URL;
    try {
      parsed = new URL(trimmed);
    } catch {
      return { ok: false, error: 'Enter a valid http:// or https:// URL (e.g. http://192.168.43.8:11434).' };
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { ok: false, error: 'Only http:// and https:// URLs are allowed.' };
    }
    if (parsed.username || parsed.password) {
      return { ok: false, error: 'Embedded credentials in URLs are not allowed.' };
    }
    const host = parsed.hostname.toLowerCase();
    if (
      !host ||
      host === '0.0.0.0' ||
      host === '::' ||
      host === '169.254.169.254' ||
      host === '169.254.170.2' ||
      host === 'metadata.google.internal' ||
      host.startsWith('169.254.') ||
      host.startsWith('fe80:') ||
      host.startsWith('fd00:ec2:')
    ) {
      return { ok: false, error: 'Link-local and cloud metadata addresses are blocked for security.' };
    }
    return { ok: true, origin: parsed.origin };
  }

  function readWorkspaceConfig(): ServerWorkspaceConfig {
    const row = db
      .prepare("SELECT value FROM app_meta WHERE key = 'workspace_config_json'")
      .get() as { value: string } | undefined;
    if (!row?.value) {
      return { ...DEFAULT_WORKSPACE_CONFIG, aiConfig: { ...DEFAULT_WORKSPACE_CONFIG.aiConfig } };
    }
    try {
      const parsed = JSON.parse(row.value) as Partial<ServerWorkspaceConfig>;
      const ai = parsed.aiConfig || ({} as Partial<ServerAiConfig>);
      const provider =
        ai.provider === 'webgpu' || ai.provider === 'ollama' || ai.provider === 'llamacpp'
          ? ai.provider
          : 'nogpu';
      const vis =
        parsed.defaultVisibility === 'public' || parsed.defaultVisibility === 'shared'
          ? parsed.defaultVisibility
          : 'private';
      return {
        setupCompleted: Boolean(parsed.setupCompleted),
        siteTitle: String(parsed.siteTitle || 'FoodCraft').slice(0, 60),
        householdName: String(parsed.householdName || 'My Kitchen').slice(0, 80),
        defaultVisibility: vis,
        aiConfig: {
          provider,
          ollamaUrl: String(ai.ollamaUrl || DEFAULT_WORKSPACE_CONFIG.aiConfig.ollamaUrl).slice(0, 200),
          ollamaModel: String(ai.ollamaModel || DEFAULT_WORKSPACE_CONFIG.aiConfig.ollamaModel).slice(0, 120),
          llamaCppUrl: String(ai.llamaCppUrl || DEFAULT_WORKSPACE_CONFIG.aiConfig.llamaCppUrl).slice(0, 200),
          llamaCppModel: String(ai.llamaCppModel || DEFAULT_WORKSPACE_CONFIG.aiConfig.llamaCppModel).slice(0, 120),
          webGpuModel: String(ai.webGpuModel || DEFAULT_WORKSPACE_CONFIG.aiConfig.webGpuModel).slice(0, 120),
          temperature: Math.max(0, Math.min(1.5, Number(ai.temperature ?? 0.4) || 0.4)),
          fallbackToNoGpu: ai.fallbackToNoGpu !== false,
        },
        updatedAt: String(parsed.updatedAt || ''),
      };
    } catch {
      return { ...DEFAULT_WORKSPACE_CONFIG, aiConfig: { ...DEFAULT_WORKSPACE_CONFIG.aiConfig } };
    }
  }

  function writeWorkspaceConfig(next: ServerWorkspaceConfig): ServerWorkspaceConfig {
    const saved: ServerWorkspaceConfig = {
      ...next,
      updatedAt: new Date().toISOString(),
    };
    db.prepare(
      `INSERT INTO app_meta (key, value) VALUES ('workspace_config_json', ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`
    ).run(JSON.stringify(saved));
    return saved;
  }

  function extractJsonBlock(rawText: string): Record<string, unknown> | null {
    const cleaned = rawText.trim().replace(/^```(?:json)?/i, '').replace(/```$/i, '').trim();
    try {
      const parsed = JSON.parse(cleaned);
      if (parsed && typeof parsed === 'object') return parsed as Record<string, unknown>;
    } catch {
      const start = cleaned.indexOf('{');
      const end = cleaned.lastIndexOf('}');
      if (start >= 0 && end > start) {
        try {
          const parsed = JSON.parse(cleaned.slice(start, end + 1));
          if (parsed && typeof parsed === 'object') return parsed as Record<string, unknown>;
        } catch {
          return null;
        }
      }
    }
    return null;
  }

  async function callLocalLlmJson(
    provider: 'ollama' | 'llamacpp',
    aiCfg: ServerAiConfig,
    systemPrompt: string,
    userPrompt: string
  ): Promise<Record<string, unknown>> {
    const rawUrl = provider === 'ollama' ? aiCfg.ollamaUrl : aiCfg.llamaCppUrl;
    const valid = validateLocalAiBaseUrl(rawUrl);
    if (!valid.ok) throw new Error(valid.error);

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 16000);
    try {
      if (provider === 'ollama') {
        const resp = await fetch(`${valid.origin}/api/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            model: aiCfg.ollamaModel || 'llama3.2:3b',
            stream: false,
            format: 'json',
            options: { temperature: aiCfg.temperature },
            messages: [
              { role: 'system', content: systemPrompt },
              { role: 'user', content: userPrompt },
            ],
          }),
        });
        if (!resp.ok) throw new Error(`Ollama returned HTTP ${resp.status}`);
        const data = (await resp.json()) as { message?: { content?: string } };
        const parsed = extractJsonBlock(String(data?.message?.content || ''));
        if (!parsed) throw new Error('Ollama did not return valid JSON.');
        return parsed;
      }

      const resp = await fetch(`${valid.origin}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          model: aiCfg.llamaCppModel || 'local-gguf',
          temperature: aiCfg.temperature,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
        }),
      });
      if (!resp.ok) throw new Error(`llama.cpp returned HTTP ${resp.status}`);
      const data = (await resp.json()) as { choices?: Array<{ message?: { content?: string } }> };
      const parsed = extractJsonBlock(String(data?.choices?.[0]?.message?.content || ''));
      if (!parsed) throw new Error('llama.cpp did not return valid JSON.');
      return parsed;
    } finally {
      clearTimeout(timeout);
    }
  }

  app.get('/api/config/workspace', (_req, res) => {
    const config = readWorkspaceConfig();
    res.json({
      config,
      dbEngine: 'sqlite',
      dbLabel: `SQLite 3 · ${storagePaths.dbPath}`,
    });
  });

  app.put('/api/config/workspace', (req, res) => {
    const bootstrap = getOwnerBootstrapStatus();
    if (!bootstrap.needsClaim) {
      if (!req.user || req.user.role !== 'owner') {
        res.status(403).json({ error: 'Only the archive owner can update workspace configuration.' });
        return;
      }
    }
    const current = readWorkspaceConfig();
    const body = (req.body || {}) as {
      setupCompleted?: boolean;
      siteTitle?: string;
      householdName?: string;
      defaultVisibility?: 'private' | 'shared' | 'public';
      aiConfig?: Partial<ServerAiConfig>;
    };
    const nextAi: ServerAiConfig = {
      ...current.aiConfig,
      ...(body.aiConfig || {}),
    };
    if (nextAi.provider === 'ollama') {
      const check = validateLocalAiBaseUrl(nextAi.ollamaUrl);
      if (!check.ok) {
        res.status(400).json({ error: `Ollama URL: ${check.error}` });
        return;
      }
      nextAi.ollamaUrl = check.origin;
    }
    if (nextAi.provider === 'llamacpp') {
      const check = validateLocalAiBaseUrl(nextAi.llamaCppUrl);
      if (!check.ok) {
        res.status(400).json({ error: `llama.cpp URL: ${check.error}` });
        return;
      }
      nextAi.llamaCppUrl = check.origin;
    }
    const saved = writeWorkspaceConfig({
      setupCompleted:
        typeof body.setupCompleted === 'boolean' ? body.setupCompleted : current.setupCompleted,
      siteTitle: String(body.siteTitle ?? current.siteTitle).trim().slice(0, 60) || 'FoodCraft',
      householdName:
        String(body.householdName ?? current.householdName).trim().slice(0, 80) || 'My Kitchen',
      defaultVisibility:
        body.defaultVisibility === 'public' || body.defaultVisibility === 'shared'
          ? body.defaultVisibility
          : body.defaultVisibility === 'private'
            ? 'private'
            : current.defaultVisibility,
      aiConfig: {
        provider:
          nextAi.provider === 'webgpu' ||
          nextAi.provider === 'ollama' ||
          nextAi.provider === 'llamacpp'
            ? nextAi.provider
            : 'nogpu',
        ollamaUrl: String(nextAi.ollamaUrl || 'http://127.0.0.1:11434').slice(0, 200),
        ollamaModel: String(nextAi.ollamaModel || 'llama3.2:3b').trim().slice(0, 120),
        llamaCppUrl: String(nextAi.llamaCppUrl || 'http://127.0.0.1:8080').slice(0, 200),
        llamaCppModel: String(nextAi.llamaCppModel || 'local-gguf').trim().slice(0, 120),
        webGpuModel: String(nextAi.webGpuModel || 'Llama-3.2-1B-Instruct-q4f16_1').trim().slice(0, 120),
        temperature: Math.max(0, Math.min(1.5, Number(nextAi.temperature ?? 0.4) || 0.4)),
        fallbackToNoGpu: nextAi.fallbackToNoGpu !== false,
      },
      updatedAt: '',
    });
    res.json({ config: saved, saved: true });
  });

  app.post('/api/config/ai/test', async (req, res) => {
    const bootstrap = getOwnerBootstrapStatus();
    if (!bootstrap.needsClaim && !req.user) {
      res.status(401).json({ error: 'Sign in first to test local AI servers.' });
      return;
    }
    const provider = req.body?.provider === 'llamacpp' ? 'llamacpp' : 'ollama';
    const valid = validateLocalAiBaseUrl(String(req.body?.url || ''));
    if (!valid.ok) {
      res.status(400).json({ ok: false, provider, url: String(req.body?.url || ''), models: [], latencyMs: 0, detail: '', error: valid.error });
      return;
    }
    const started = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    try {
      if (provider === 'ollama') {
        const resp = await fetch(`${valid.origin}/api/tags`, { signal: controller.signal });
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const data = (await resp.json()) as { models?: Array<{ name?: string }> };
        const models = Array.isArray(data.models)
          ? data.models.map((m) => String(m.name || '')).filter(Boolean).slice(0, 40)
          : [];
        res.json({
          ok: true,
          provider,
          url: valid.origin,
          models,
          latencyMs: Date.now() - started,
          detail:
            models.length > 0
              ? `Connected to Ollama (${models.length} model${models.length === 1 ? '' : 's'} installed).`
              : 'Connected to Ollama (no models pulled yet — run `ollama pull llama3.2:3b`).',
        });
      } else {
        const models: string[] = [];
        let ok = false;
        try {
          const mResp = await fetch(`${valid.origin}/v1/models`, { signal: controller.signal });
          if (mResp.ok) {
            ok = true;
            const mData = (await mResp.json()) as { data?: Array<{ id?: string }> };
            if (Array.isArray(mData.data)) {
              for (const item of mData.data) {
                if (item?.id) models.push(String(item.id));
              }
            }
          }
        } catch {
          // try /health next
        }
        if (!ok) {
          const hResp = await fetch(`${valid.origin}/health`, { signal: controller.signal });
          if (!hResp.ok) throw new Error(`HTTP ${hResp.status}`);
          ok = true;
        }
        res.json({
          ok: true,
          provider,
          url: valid.origin,
          models,
          latencyMs: Date.now() - started,
          detail:
            models.length > 0
              ? `Connected to llama.cpp server (active model: ${models[0]}).`
              : 'Connected to llama.cpp server (/health OK).',
        });
      }
    } catch (err) {
      res.status(200).json({
        ok: false,
        provider,
        url: valid.origin,
        models: [],
        latencyMs: Date.now() - started,
        detail: '',
        error:
          err instanceof Error
            ? `Could not reach ${provider} at ${valid.origin}: ${err.message}`
            : `Could not reach ${provider} at ${valid.origin}.`,
      });
    } finally {
      clearTimeout(timer);
    }
  });

  app.post('/api/users/batch', requireAuth, (req, res) => {
    if (req.user!.role !== 'owner') {
      res.status(403).json({ error: 'Only the archive owner can add household members.' });
      return;
    }
    const members = Array.isArray(req.body?.members) ? req.body.members.slice(0, 20) : [];
    let created = 0;
    const insertStmt = db.prepare(
      `INSERT OR IGNORE INTO users (username, display_name, email, role, password_hash, password_salt, claimed, lifestyle_preferences_json)
       VALUES (?, ?, ?, 'member', ?, ?, ?, '[]')`
    );
    for (const raw of members) {
      if (!raw || typeof raw !== 'object') continue;
      const m = raw as Record<string, unknown>;
      const displayName = String(m.displayName || '').trim().slice(0, 80);
      const rawUser = String(m.username || displayName)
        .toLowerCase()
        .replace(/[^a-z0-9_.-]+/g, '')
        .slice(0, 32);
      if (!displayName || rawUser.length < 2) continue;
      const email =
        String(m.email || '').trim().toLowerCase().includes('@')
          ? String(m.email).trim().toLowerCase().slice(0, 160)
          : `${rawUser}@foodcraft.local`;
      const pwd = String(m.password || '');
      let hash: string | null = null;
      let salt: string | null = null;
      let claimed = 0;
      if (pwd.length >= 6 && pwd.length <= 128) {
        const hashed = hashPassword(pwd);
        hash = hashed.hash;
        salt = hashed.salt;
        claimed = 1;
      }
      const info = insertStmt.run(rawUser, displayName, email, hash, salt, claimed);
      if (info.changes > 0) created++;
    }
    const rows = db
      .prepare('SELECT id, username, display_name, email, role, claimed FROM users ORDER BY role DESC, display_name ASC')
      .all() as Array<{
      id: number;
      username: string;
      display_name: string;
      email: string;
      role: 'owner' | 'member';
      claimed: number;
    }>;
    res.json({
      created,
      users: rows.map((r) => ({
        id: r.id,
        username: r.username,
        displayName: r.display_name,
        email: r.email,
        role: r.role,
        claimed: r.claimed === 1,
      })),
    });
  });

  // =========================================================================
  // RECIPES CRUD + FTS5 SEARCH + GRANULAR PER-USER ACCESS CONTROL
  // =========================================================================

  app.get('/api/recipes', (req, res) => {
    const uid = req.user?.id;
    const scope = String(req.query.scope || 'all'); // all | mine | shared | public | remixes
    const q = String(req.query.q || '').trim();
    const includeIng = String(req.query.include || '').trim().toLowerCase();
    const excludeIng = String(req.query.exclude || '').trim().toLowerCase();
    const lifestyle = String(req.query.lifestyle || '').trim();
    const cuisine = String(req.query.cuisine || '').trim();
    const category = String(req.query.category || '').trim();
    const subcategory = String(req.query.subcategory || '').trim();
    const sort = String(req.query.sort || 'title_asc').trim();
    const maxMinutes = Number(req.query.maxMinutes || 0);
    const collectionId = Number(req.query.collectionId || 0);
    const sourceBatch = String(req.query.sourceBatch || '').trim();
    const page = Math.max(1, Number(req.query.page || 1));
    const pageSize = Math.min(120, Math.max(6, Number(req.query.pageSize || 24)));
    const offset = (page - 1) * pageSize;

    const whereClauses: string[] = [];
    const params: unknown[] = [];

    // Enforce server-side relational visibility gate
    if (!uid) {
      whereClauses.push("r.visibility = 'public'");
    } else if (scope === 'mine') {
      whereClauses.push('r.owner_id = ?');
      params.push(uid);
    } else if (scope === 'shared') {
      whereClauses.push(
        `r.owner_id != ? AND r.visibility = 'shared' AND (
          EXISTS (SELECT 1 FROM recipe_shares rs WHERE rs.recipe_id = r.id AND rs.shared_with_user_id = ?)
          OR (r.collection_id IS NOT NULL AND EXISTS (
            SELECT 1 FROM collection_shares cs WHERE cs.collection_id = r.collection_id AND cs.shared_with_user_id = ?
          ))
          OR (r.source_batch != '' AND EXISTS (
            SELECT 1 FROM source_list_shares sls WHERE sls.owner_id = r.owner_id AND sls.source_batch = r.source_batch AND sls.shared_with_user_id = ?
          ))
        )`
      );
      params.push(uid, uid, uid, uid);
    } else if (scope === 'public') {
      whereClauses.push("r.visibility = 'public'");
    } else {
      whereClauses.push(
        `(r.visibility = 'public'
          OR r.owner_id = ?
          OR (r.visibility = 'shared' AND EXISTS (
            SELECT 1 FROM recipe_shares rs WHERE rs.recipe_id = r.id AND rs.shared_with_user_id = ?
          ))
          OR (r.visibility = 'shared' AND r.collection_id IS NOT NULL AND EXISTS (
            SELECT 1 FROM collection_shares cs WHERE cs.collection_id = r.collection_id AND cs.shared_with_user_id = ?
          ))
          OR (r.visibility = 'shared' AND r.source_batch != '' AND EXISTS (
            SELECT 1 FROM source_list_shares sls WHERE sls.owner_id = r.owner_id AND sls.source_batch = r.source_batch AND sls.shared_with_user_id = ?
          )))`
      );
      params.push(uid, uid, uid, uid);
    }

    if (scope === 'remixes') {
      whereClauses.push("r.source_type = 'remix'");
    }

    let joinFts = '';
    const directIdMatch = /^#?(\d+)$/.exec(q);
    const directUidMatch = /^FC-[A-F0-9-]{4,}$/i.test(q);
    const directHexMatch = /^[A-Fa-f0-9]{8,64}$/.test(q);

    if (directIdMatch) {
      whereClauses.push('r.id = ?');
      params.push(Number(directIdMatch[1]));
    } else if (directUidMatch) {
      whereClauses.push('upper(r.recipe_uid) LIKE ?');
      params.push(`${q.toUpperCase()}%`);
    } else if (directHexMatch) {
      whereClauses.push(
        '(upper(r.checksum) = ? OR lower(r.content_hash) LIKE ? OR lower(r.ingredient_hash) LIKE ? OR lower(r.title_hash) LIKE ?)'
      );
      const hexLower = `${q.toLowerCase()}%`;
      params.push(q.toUpperCase(), hexLower, hexLower, hexLower);
    } else {
      const ftsQuery = buildFtsQuery(q);
      if (ftsQuery) {
        joinFts = 'JOIN recipes_fts fts ON fts.rowid = r.id';
        whereClauses.push('recipes_fts MATCH ?');
        params.push(ftsQuery);
      } else if (q) {
        whereClauses.push('(lower(r.title) LIKE ? OR lower(r.ingredients_text) LIKE ?)');
        const like = `%${q.toLowerCase()}%`;
        params.push(like, like);
      }
    }

    if (includeIng) {
      const incTerms = includeIng
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean)
        .slice(0, 6);
      for (const term of incTerms) {
        whereClauses.push('lower(r.ingredients_text) LIKE ?');
        params.push(`%${term}%`);
      }
    }

    if (excludeIng) {
      const excTerms = excludeIng
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean)
        .slice(0, 6);
      for (const term of excTerms) {
        whereClauses.push('lower(r.ingredients_text) NOT LIKE ?');
        params.push(`%${term}%`);
      }
    }

    if (lifestyle) {
      whereClauses.push('lower(r.lifestyle_tags_text) LIKE ?');
      params.push(`%${lifestyle.toLowerCase()}%`);
    }

    if (cuisine && cuisine !== 'All') {
      whereClauses.push('lower(r.cuisine) = ?');
      params.push(cuisine.toLowerCase());
    }

    if (category && category !== 'All') {
      whereClauses.push('lower(r.category) = ?');
      params.push(category.toLowerCase());
    }

    if (subcategory && subcategory !== 'All') {
      whereClauses.push('lower(r.subcategory) = ?');
      params.push(subcategory.toLowerCase());
    }

    if (maxMinutes > 0) {
      whereClauses.push('(r.prep_minutes + r.cook_minutes) <= ?');
      params.push(maxMinutes);
    }

    if (collectionId > 0) {
      whereClauses.push('r.collection_id = ?');
      params.push(collectionId);
    }

    if (sourceBatch && sourceBatch !== 'All') {
      whereClauses.push('r.source_batch = ?');
      params.push(sourceBatch);
    }

    const startsWithRaw = String(req.query.startsWith || '').trim().toUpperCase();
    const startsWith =
      startsWithRaw === '0-9' || /^[A-Z]$/.test(startsWithRaw) ? startsWithRaw : '';

    // Compute A-Z and 0-9 index counts across the current filtered view (before startsWith narrowing)
    const baseWhereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : '';
    const letterRows = db
      .prepare(
        `SELECT upper(substr(ltrim(r.title), 1, 1)) as ch, COUNT(*) as cnt
         FROM recipes r
         ${joinFts}
         ${baseWhereSql}
         GROUP BY ch`
      )
      .all(...params) as Array<{ ch: string; cnt: number }>;

    const letterCounts: Record<string, number> = {};
    for (const row of letterRows) {
      const ch = row.ch || '';
      if (/^[A-Z]$/.test(ch)) {
        letterCounts[ch] = (letterCounts[ch] || 0) + row.cnt;
      } else if (ch) {
        letterCounts['0-9'] = (letterCounts['0-9'] || 0) + row.cnt;
      }
    }

    if (startsWith === '0-9') {
      whereClauses.push("(upper(substr(ltrim(r.title), 1, 1)) NOT BETWEEN 'A' AND 'Z')");
    } else if (startsWith) {
      whereClauses.push('upper(substr(ltrim(r.title), 1, 1)) = ?');
      params.push(startsWith);
    }

    let orderBySql = 'r.title COLLATE NOCASE ASC, r.id ASC';
    switch (sort) {
      case 'title_desc':
        orderBySql = 'r.title COLLATE NOCASE DESC, r.id DESC';
        break;
      case 'category_asc':
        orderBySql = 'r.category COLLATE NOCASE ASC, r.subcategory COLLATE NOCASE ASC, r.title COLLATE NOCASE ASC';
        break;
      case 'time_asc':
        orderBySql = '(r.prep_minutes + r.cook_minutes) ASC, r.title COLLATE NOCASE ASC';
        break;
      case 'newest':
        orderBySql = 'r.created_at DESC, r.id DESC';
        break;
      case 'title_asc':
      default:
        orderBySql = 'r.title COLLATE NOCASE ASC, r.id ASC';
        break;
    }

    const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : '';
    const totalRow = db
      .prepare(`SELECT COUNT(*) as total FROM recipes r ${joinFts} ${whereSql}`)
      .get(...params) as { total: number };

    const rows = db
      .prepare(
        `SELECT r.*, u.username as owner_username, u.display_name as owner_display_name,
                c.name as collection_name
         FROM recipes r
         ${joinFts}
         JOIN users u ON u.id = r.owner_id
         LEFT JOIN collections c ON c.id = r.collection_id
         ${whereSql}
         ORDER BY ${orderBySql}
         LIMIT ? OFFSET ?`
      )
      .all(...params, pageSize, offset) as RawRecipeDbRow[];

    res.json({
      recipes: rows.map((row) => hydrateRecipe(row, uid)),
      total: totalRow.total,
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil(totalRow.total / pageSize)),
      letterCounts,
    });
  });

  app.get('/api/categories/summary', (req, res) => {
    const uid = req.user?.id;
    const accessSql = uid
      ? `(r.visibility = 'public'
          OR r.owner_id = ?
          OR (r.visibility = 'shared' AND EXISTS (
            SELECT 1 FROM recipe_shares rs WHERE rs.recipe_id = r.id AND rs.shared_with_user_id = ?
          ))
          OR (r.visibility = 'shared' AND r.collection_id IS NOT NULL AND EXISTS (
            SELECT 1 FROM collection_shares cs WHERE cs.collection_id = r.collection_id AND cs.shared_with_user_id = ?
          ))
          OR (r.visibility = 'shared' AND r.source_batch != '' AND EXISTS (
            SELECT 1 FROM source_list_shares sls WHERE sls.owner_id = r.owner_id AND sls.source_batch = r.source_batch AND sls.shared_with_user_id = ?
          )))`
      : `r.visibility = 'public'`;

    const sql = `
      SELECT r.category, r.subcategory, COUNT(*) as count
      FROM recipes r
      WHERE ${accessSql}
      GROUP BY r.category, r.subcategory
      ORDER BY r.category COLLATE NOCASE ASC, r.subcategory COLLATE NOCASE ASC
    `;

    const rows = uid
      ? (db.prepare(sql).all(uid, uid, uid, uid) as Array<{ category: string; subcategory: string; count: number }>)
      : (db.prepare(sql).all() as Array<{ category: string; subcategory: string; count: number }>);

    res.json({ categories: rows });
  });

  app.post('/api/recipes/batch-categorize', requireAuth, (req, res) => {
    const uid = req.user!.id;
    const updates = Array.isArray(req.body?.updates) ? req.body.updates : [];
    if (updates.length === 0 || updates.length > 1000) {
      res.status(400).json({ error: 'Provide between 1 and 1,000 recipe category updates.' });
      return;
    }

    const stmt = db.prepare(
      `UPDATE recipes
       SET category = ?, subcategory = ?, updated_at = datetime('now')
       WHERE id = ? AND owner_id = ?`
    );

    let updated = 0;
    const runTx = db.transaction(() => {
      for (const item of updates) {
        const id = Number(item?.id);
        const category = String(item?.category || '').trim().slice(0, 80);
        const subcategory = String(item?.subcategory || '').trim().slice(0, 80);
        if (!Number.isInteger(id) || id <= 0 || !category) continue;
        const info = stmt.run(category, subcategory, id, uid);
        updated += info.changes;
      }
    });
    runTx();
    res.json({ updated });
  });

  app.post('/api/categories/ai-suggest', requireAuth, async (req, res) => {
    try {
      const sampleRecipes = Array.isArray(req.body?.sampleRecipes)
        ? req.body.sampleRecipes
            .slice(0, 60)
            .map((r: Record<string, unknown>) => ({
              title: String(r?.title || '').slice(0, 140),
              ingredientsSnippet: String(r?.ingredientsSnippet || '').slice(0, 140),
            }))
            .filter((r: { title: string }) => r.title.length > 0)
        : [];
      const existingCategories = Array.isArray(req.body?.existingCategories)
        ? req.body.existingCategories.map((c: unknown) => String(c || '').trim()).filter(Boolean)
        : [];
      if (sampleRecipes.length === 0) {
        res.status(400).json({ error: 'No sample recipes supplied for category suggestion.' });
        return;
      }
      const suggestions = await suggestCategoriesWithGemini({
        sampleRecipes,
        existingCategories,
      });
      res.json({ suggestions });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'AI category suggestion failed.',
      });
    }
  });

  app.post('/api/categories/ai-sort', requireAuth, async (req, res) => {
    try {
      const recipes = Array.isArray(req.body?.recipes)
        ? req.body.recipes
            .slice(0, 60)
            .map((r: Record<string, unknown>) => ({
              id: Number(r?.id),
              title: String(r?.title || '').slice(0, 140),
              ingredientsSnippet: String(r?.ingredientsSnippet || '').slice(0, 140),
            }))
            .filter((r: { id: number; title: string }) => Number.isInteger(r.id) && r.title.length > 0)
        : [];
      const categoryTree = Array.isArray(req.body?.categoryTree)
        ? req.body.categoryTree
            .map((c: Record<string, unknown>) => ({
              name: String(c?.name || '').trim().slice(0, 80),
              subcategories: Array.isArray(c?.subcategories)
                ? c.subcategories.map((s: unknown) => String(s || '').trim().slice(0, 80)).filter(Boolean)
                : [],
            }))
            .filter((c: { name: string }) => c.name.length > 0)
        : [];
      if (recipes.length === 0 || categoryTree.length === 0) {
        res.status(400).json({ error: 'Recipes and category tree are required.' });
        return;
      }
      const assignments = await categorizeRecipesWithGemini({ recipes, categoryTree });
      res.json({ assignments });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'AI recipe sorting failed.',
      });
    }
  });

  app.get('/api/recipes/:id', (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid recipe ID.' });
      return;
    }
    const recipe = getAccessibleRecipeById(id, req.user?.id);
    if (!recipe) {
      res.status(404).json({ error: 'Recipe not found or you do not have permission to view it.' });
      return;
    }
    res.json({ recipe });
  });

  app.get('/api/recipes/:id/similar', (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid recipe ID.' });
      return;
    }
    const uid = req.user?.id;
    const base = getAccessibleRecipeById(id, uid);
    if (!base) {
      res.status(404).json({ error: 'Recipe not found or access denied.' });
      return;
    }

    const accessClause = uid
      ? `(r.visibility = 'public'
          OR r.owner_id = ?
          OR (r.visibility = 'shared' AND EXISTS (
            SELECT 1 FROM recipe_shares rs WHERE rs.recipe_id = r.id AND rs.shared_with_user_id = ?
          ))
          OR (r.visibility = 'shared' AND r.collection_id IS NOT NULL AND EXISTS (
            SELECT 1 FROM collection_shares cs WHERE cs.collection_id = r.collection_id AND cs.shared_with_user_id = ?
          ))
          OR (r.visibility = 'shared' AND r.source_batch != '' AND EXISTS (
            SELECT 1 FROM source_list_shares sls WHERE sls.owner_id = r.owner_id AND sls.source_batch = r.source_batch AND sls.shared_with_user_id = ?
          )))`
      : `r.visibility = 'public'`;

    const sql = `
      SELECT r.id, r.recipe_uid, r.title, r.category, r.subcategory, r.checksum,
             r.content_hash, r.ingredient_hash, r.title_hash, r.source_batch
      FROM recipes r
      WHERE r.id != ?
        AND ${accessClause}
        AND (
          (r.content_hash != '' AND r.content_hash = ?)
          OR (r.ingredient_hash != '' AND r.ingredient_hash = ?)
          OR (r.title_hash != '' AND r.title_hash = ?)
        )
      LIMIT 25
    `;

    const params = uid
      ? [id, uid, uid, uid, uid, base.contentHash, base.ingredientHash, base.titleHash]
      : [id, base.contentHash, base.ingredientHash, base.titleHash];

    const matches = (
      db.prepare(sql).all(...params) as Array<{
        id: number;
        recipe_uid: string;
        title: string;
        category: string;
        subcategory: string;
        checksum: string;
        content_hash: string;
        ingredient_hash: string;
        title_hash: string;
        source_batch: string;
      }>
    ).map((m) => ({
      id: m.id,
      recipeUid: m.recipe_uid,
      title: m.title,
      category: m.category,
      subcategory: m.subcategory,
      checksum: m.checksum,
      sourceBatch: m.source_batch,
      matchType:
        m.content_hash === base.contentHash
          ? 'exact_hash'
          : m.ingredient_hash === base.ingredientHash
            ? 'ingredients'
            : 'title',
    }));

    res.json({ matches });
  });

  app.post('/api/recipes', requireAuth, (req, res) => {
    const uid = req.user!.id;
    const title = String(req.body?.title || '').trim();
    if (!title || title.length > 220) {
      res.status(400).json({ error: 'Recipe title is required (max 220 characters).' });
      return;
    }

    const description = String(req.body?.description || '').trim().slice(0, 1000);
    const cuisine = String(req.body?.cuisine || 'Global').trim().slice(0, 60) || 'Global';
    const prepMinutes = Math.max(0, Math.min(1440, Number(req.body?.prepMinutes) || 15));
    const cookMinutes = Math.max(0, Math.min(2880, Number(req.body?.cookMinutes) || 20));
    const servings = Math.max(1, Math.min(200, Number(req.body?.servings) || 4));
    const visibility: Visibility = ['private', 'shared', 'public'].includes(req.body?.visibility)
      ? req.body.visibility
      : 'private';
    const sourceType = ['original', 'imported', 'remix'].includes(req.body?.sourceType)
      ? req.body.sourceType
      : 'original';

    const ingredients: IngredientItem[] = Array.isArray(req.body?.ingredients)
      ? req.body.ingredients
          .map((i: Record<string, unknown>) => ({
            amount: String(i?.amount || '').trim().slice(0, 60),
            item: String(i?.item || '').trim().slice(0, 180),
            notes: i?.notes ? String(i.notes).trim().slice(0, 120) : undefined,
          }))
          .filter((i: IngredientItem) => i.item.length > 0)
          .slice(0, 120)
      : [];

    const instructions: string[] = Array.isArray(req.body?.instructions)
      ? req.body.instructions
          .map((s: unknown) => String(s || '').trim().slice(0, 800))
          .filter(Boolean)
          .slice(0, 80)
      : [];

    const lifestyleTags: string[] = Array.isArray(req.body?.lifestyleTags)
      ? req.body.lifestyleTags
          .map((t: unknown) => String(t || '').trim().slice(0, 50))
          .filter(Boolean)
          .slice(0, 20)
      : [];

    const nutrition: NutritionSummary =
      req.body?.nutrition && typeof req.body.nutrition === 'object' ? req.body.nutrition : {};

    let collectionId: number | null = null;
    if (req.body?.collectionId) {
      const cid = Number(req.body.collectionId);
      const col = db.prepare('SELECT id FROM collections WHERE id = ? AND owner_id = ?').get(cid, uid);
      if (col) collectionId = cid;
    }

    const parentRecipeId =
      req.body?.parentRecipeId && Number.isInteger(Number(req.body.parentRecipeId))
        ? Number(req.body.parentRecipeId)
        : null;
    const remixNotes = String(req.body?.remixNotes || '').trim().slice(0, 1200);
    const swaps: IngredientSwap[] = Array.isArray(req.body?.swaps) ? req.body.swaps.slice(0, 40) : [];
    const imageUrl = sanitizeImageUrl(req.body?.imageUrl);
    const shareWithUserIds: number[] = Array.isArray(req.body?.shareWithUserIds)
      ? req.body.shareWithUserIds.map(Number).filter((n: number) => Number.isInteger(n) && n > 0 && n !== uid)
      : [];

    const autoCat = classifyRecipeLocally({
      title,
      cuisine,
      ingredientsText: formatIngredientsText(ingredients),
      instructionsText: instructions.join(' '),
      lifestyleTags,
    });
    const category =
      String(req.body?.category || '').trim().slice(0, 80) || autoCat.category || 'Uncategorized';
    const subcategory =
      String(req.body?.subcategory || '').trim().slice(0, 80) || autoCat.subcategory || '';

    const fp = computeRecipeFingerprint({ title, ingredients, instructions });
    const recipeUid = generateRecipeUid();

    const createTx = db.transaction(() => {
      const info = db
        .prepare(
          `INSERT INTO recipes (
            owner_id, collection_id, title, description, cuisine, category, subcategory,
            prep_minutes, cook_minutes, servings,
            ingredients_json, ingredients_text, instructions_json,
            lifestyle_tags_json, lifestyle_tags_text, nutrition_json,
            visibility, source_type, parent_recipe_id, remix_notes, swaps_json, image_url,
            recipe_uid, content_hash, ingredient_hash, title_hash, checksum
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          uid,
          collectionId,
          title,
          description,
          cuisine,
          category,
          subcategory,
          prepMinutes,
          cookMinutes,
          servings,
          JSON.stringify(ingredients),
          formatIngredientsText(ingredients),
          JSON.stringify(instructions),
          JSON.stringify(lifestyleTags),
          lifestyleTags.join(', '),
          JSON.stringify(nutrition),
          visibility,
          sourceType,
          parentRecipeId,
          remixNotes,
          JSON.stringify(swaps),
          imageUrl,
          recipeUid,
          fp.contentHash,
          fp.ingredientHash,
          fp.titleHash,
          fp.checksum
        );
      const newId = Number(info.lastInsertRowid);
      if (visibility === 'shared' && shareWithUserIds.length > 0) {
        const shareStmt = db.prepare(
          `INSERT OR IGNORE INTO recipe_shares (recipe_id, shared_with_user_id, permission, granted_by)
           VALUES (?, ?, 'remix', ?)`
        );
        for (const targetUid of shareWithUserIds) {
          shareStmt.run(newId, targetUid, uid);
        }
      }
      return newId;
    });

    const newRecipeId = createTx();
    res.status(201).json({ recipe: getAccessibleRecipeById(newRecipeId, uid) });
  });

  app.put('/api/recipes/:id', requireAuth, (req, res) => {
    const uid = req.user!.id;
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM recipes WHERE id = ?').get(id) as
      | {
          id: number;
          owner_id: number;
          visibility: Visibility;
          collection_id: number | null;
          category: string;
          subcategory: string;
        }
      | undefined;

    if (!existing) {
      res.status(404).json({ error: 'Recipe not found.' });
      return;
    }
    if (existing.owner_id !== uid) {
      res.status(403).json({ error: 'Only the recipe owner can modify this recipe.' });
      return;
    }

    const visibility: Visibility = ['private', 'shared', 'public'].includes(req.body?.visibility)
      ? req.body.visibility
      : existing.visibility;

    let collectionId = existing.collection_id;
    if (req.body?.collectionId === null) {
      collectionId = null;
    } else if (req.body?.collectionId !== undefined) {
      const cid = Number(req.body.collectionId);
      const col = db.prepare('SELECT id FROM collections WHERE id = ? AND owner_id = ?').get(cid, uid);
      if (col) collectionId = cid;
    }

    const category =
      typeof req.body?.category === 'string' && req.body.category.trim()
        ? req.body.category.trim().slice(0, 80)
        : existing.category || 'Uncategorized';
    const subcategory =
      typeof req.body?.subcategory === 'string'
        ? req.body.subcategory.trim().slice(0, 80)
        : existing.subcategory || '';

    db.prepare(
      `UPDATE recipes
       SET visibility = ?, collection_id = ?, category = ?, subcategory = ?, updated_at = datetime('now')
       WHERE id = ? AND owner_id = ?`
    ).run(visibility, collectionId, category, subcategory, id, uid);

    res.json({ recipe: getAccessibleRecipeById(id, uid) });
  });

  app.delete('/api/recipes/:id', requireAuth, (req, res) => {
    const uid = req.user!.id;
    const id = Number(req.params.id);
    const info = db.prepare('DELETE FROM recipes WHERE id = ? AND owner_id = ?').run(id, uid);
    if (info.changes === 0) {
      res.status(404).json({ error: 'Recipe not found or you do not own it.' });
      return;
    }
    res.json({ deleted: true });
  });

  // Update per-person sharing access for a specific recipe
  app.put('/api/recipes/:id/shares', requireAuth, (req, res) => {
    const uid = req.user!.id;
    const recipeId = Number(req.params.id);
    const owned = db.prepare('SELECT id FROM recipes WHERE id = ? AND owner_id = ?').get(recipeId, uid);
    if (!owned) {
      res.status(403).json({ error: 'Only the recipe owner can manage sharing access.' });
      return;
    }

    const visibility: Visibility = ['private', 'shared', 'public'].includes(req.body?.visibility)
      ? req.body.visibility
      : 'private';
    const grants: Array<{ userId: number; permission?: 'view' | 'remix' }> = Array.isArray(req.body?.grants)
      ? req.body.grants
      : [];

    const updateTx = db.transaction(() => {
      db.prepare("UPDATE recipes SET visibility = ?, updated_at = datetime('now') WHERE id = ?").run(
        visibility,
        recipeId
      );
      db.prepare('DELETE FROM recipe_shares WHERE recipe_id = ?').run(recipeId);
      if (visibility === 'shared') {
        const ins = db.prepare(
          `INSERT OR IGNORE INTO recipe_shares (recipe_id, shared_with_user_id, permission, granted_by)
           VALUES (?, ?, ?, ?)`
        );
        for (const g of grants) {
          const targetId = Number(g.userId);
          const perm = g.permission === 'view' ? 'view' : 'remix';
          if (Number.isInteger(targetId) && targetId > 0 && targetId !== uid) {
            ins.run(recipeId, targetId, perm, uid);
          }
        }
      }
    });

    updateTx();
    res.json({ recipe: getAccessibleRecipeById(recipeId, uid) });
  });

  // =========================================================================
  // COLLECTIONS & COLLECTION-WIDE ACCESS CONTROL
  // =========================================================================

  app.get('/api/collections', (req, res) => {
    const uid = req.user?.id;
    const whereClause = uid
      ? `(c.visibility = 'public'
          OR c.owner_id = ?
          OR (c.visibility = 'shared' AND EXISTS (
            SELECT 1 FROM collection_shares cs WHERE cs.collection_id = c.id AND cs.shared_with_user_id = ?
          )))`
      : `c.visibility = 'public'`;

    const sql = `
      SELECT c.*, u.username as owner_username, u.display_name as owner_display_name,
             (SELECT COUNT(*) FROM recipes r WHERE r.collection_id = c.id) as recipe_count
      FROM collections c
      JOIN users u ON u.id = c.owner_id
      WHERE ${whereClause}
      ORDER BY c.owner_id = ? DESC, c.created_at DESC
    `;

    const rows = uid
      ? (db.prepare(sql).all(uid, uid, uid) as Array<Record<string, unknown>>)
      : (db.prepare(sql).all(-1) as Array<Record<string, unknown>>);

    const collections: RecipeCollection[] = rows.map((row) => {
      const id = Number(row.id);
      const ownerId = Number(row.owner_id);
      const canEdit = Boolean(uid && ownerId === uid);
      return {
        id,
        ownerId,
        ownerUsername: String(row.owner_username),
        ownerDisplayName: String(row.owner_display_name),
        name: String(row.name),
        description: String(row.description || ''),
        visibility: row.visibility as Visibility,
        recipeCount: Number(row.recipe_count || 0),
        sharedWith: canEdit ? getCollectionShares(id) : [],
        canEdit,
        createdAt: String(row.created_at),
        updatedAt: String(row.updated_at),
      };
    });

    res.json({ collections });
  });

  app.post('/api/collections', requireAuth, (req, res) => {
    const uid = req.user!.id;
    const name = String(req.body?.name || '').trim();
    if (!name || name.length > 120) {
      res.status(400).json({ error: 'Collection name is required (max 120 characters).' });
      return;
    }
    const description = String(req.body?.description || '').trim().slice(0, 500);
    const visibility: Visibility = ['private', 'shared', 'public'].includes(req.body?.visibility)
      ? req.body.visibility
      : 'private';
    const userIds: number[] = Array.isArray(req.body?.shareWithUserIds)
      ? req.body.shareWithUserIds.map(Number).filter((n: number) => Number.isInteger(n) && n > 0 && n !== uid)
      : [];

    const tx = db.transaction(() => {
      const info = db
        .prepare('INSERT INTO collections (owner_id, name, description, visibility) VALUES (?, ?, ?, ?)')
        .run(uid, name, description, visibility);
      const colId = Number(info.lastInsertRowid);
      if (visibility === 'shared' && userIds.length > 0) {
        const ins = db.prepare(
          `INSERT OR IGNORE INTO collection_shares (collection_id, shared_with_user_id, permission, granted_by)
           VALUES (?, ?, 'remix', ?)`
        );
        for (const targetUid of userIds) {
          ins.run(colId, targetUid, uid);
        }
      }
      return colId;
    });

    const id = tx();
    res.status(201).json({ id });
  });

  app.put('/api/collections/:id/shares', requireAuth, (req, res) => {
    const uid = req.user!.id;
    const collectionId = Number(req.params.id);
    const owned = db
      .prepare('SELECT id FROM collections WHERE id = ? AND owner_id = ?')
      .get(collectionId, uid);
    if (!owned) {
      res.status(403).json({ error: 'Only the collection owner can change collection access.' });
      return;
    }

    const visibility: Visibility = ['private', 'shared', 'public'].includes(req.body?.visibility)
      ? req.body.visibility
      : 'private';
    const applyToRecipes = Boolean(req.body?.applyToRecipes);
    const grants: Array<{ userId: number; permission?: 'view' | 'remix' }> = Array.isArray(req.body?.grants)
      ? req.body.grants
      : [];

    const tx = db.transaction(() => {
      db.prepare("UPDATE collections SET visibility = ?, updated_at = datetime('now') WHERE id = ?").run(
        visibility,
        collectionId
      );
      db.prepare('DELETE FROM collection_shares WHERE collection_id = ?').run(collectionId);
      if (visibility === 'shared') {
        const ins = db.prepare(
          `INSERT OR IGNORE INTO collection_shares (collection_id, shared_with_user_id, permission, granted_by)
           VALUES (?, ?, ?, ?)`
        );
        for (const g of grants) {
          const targetId = Number(g.userId);
          const perm = g.permission === 'view' ? 'view' : 'remix';
          if (Number.isInteger(targetId) && targetId > 0 && targetId !== uid) {
            ins.run(collectionId, targetId, perm, uid);
          }
        }
      }
      if (applyToRecipes) {
        db.prepare(
          "UPDATE recipes SET visibility = ?, updated_at = datetime('now') WHERE collection_id = ? AND owner_id = ?"
        ).run(visibility, collectionId, uid);
      }
    });

    tx();
    res.json({ updated: true });
  });

  app.delete('/api/collections/:id', requireAuth, (req, res) => {
    const uid = req.user!.id;
    const id = Number(req.params.id);
    const info = db.prepare('DELETE FROM collections WHERE id = ? AND owner_id = ?').run(id, uid);
    if (info.changes === 0) {
      res.status(404).json({ error: 'Collection not found or you do not own it.' });
      return;
    }
    res.json({ deleted: true });
  });

  // =========================================================================
  // SOURCE LISTS (IMPORT IDENTIFIERS) & BULK PERMISSION SETS
  // =========================================================================

  app.get('/api/source-lists', (req, res) => {
    const uid = req.user?.id;
    const accessSql = uid
      ? `(r.visibility = 'public'
          OR r.owner_id = ?
          OR (r.visibility = 'shared' AND EXISTS (
            SELECT 1 FROM recipe_shares rs WHERE rs.recipe_id = r.id AND rs.shared_with_user_id = ?
          ))
          OR (r.visibility = 'shared' AND r.collection_id IS NOT NULL AND EXISTS (
            SELECT 1 FROM collection_shares cs WHERE cs.collection_id = r.collection_id AND cs.shared_with_user_id = ?
          ))
          OR (r.visibility = 'shared' AND r.source_batch != '' AND EXISTS (
            SELECT 1 FROM source_list_shares sls WHERE sls.owner_id = r.owner_id AND sls.source_batch = r.source_batch AND sls.shared_with_user_id = ?
          )))`
      : `r.visibility = 'public'`;

    const sql = `
      SELECT
        r.source_batch as sourceBatch,
        r.owner_id as ownerId,
        u.username as ownerUsername,
        u.display_name as ownerDisplayName,
        COUNT(*) as recipeCount,
        SUM(CASE WHEN r.visibility = 'private' THEN 1 ELSE 0 END) as privateCount,
        SUM(CASE WHEN r.visibility = 'shared' THEN 1 ELSE 0 END) as sharedCount,
        SUM(CASE WHEN r.visibility = 'public' THEN 1 ELSE 0 END) as publicCount,
        COUNT(DISTINCT r.collection_id) as distinctCollections,
        MIN(r.collection_id) as primaryCollectionId,
        MIN(r.created_at) as firstImportedAt,
        MAX(r.created_at) as lastImportedAt
      FROM recipes r
      JOIN users u ON u.id = r.owner_id
      WHERE r.source_batch != '' AND ${accessSql}
      GROUP BY r.owner_id, r.source_batch
      ORDER BY (r.owner_id = ?) DESC, MAX(r.id) DESC
      LIMIT 150
    `;

    const rows = uid
      ? (db.prepare(sql).all(uid, uid, uid, uid, uid) as Array<Record<string, unknown>>)
      : (db.prepare(sql).all(-1) as Array<Record<string, unknown>>);

    const lists = rows.map((row) => {
      const ownerId = Number(row.ownerId);
      const sourceBatch = String(row.sourceBatch);
      const canManage = Boolean(uid && ownerId === uid);
      const recipeCount = Number(row.recipeCount || 0);
      const privateCount = Number(row.privateCount || 0);
      const sharedCount = Number(row.sharedCount || 0);
      const publicCount = Number(row.publicCount || 0);

      let dominantVisibility: Visibility | 'mixed' = 'private';
      if (publicCount === recipeCount) dominantVisibility = 'public';
      else if (sharedCount === recipeCount) dominantVisibility = 'shared';
      else if (privateCount === recipeCount) dominantVisibility = 'private';
      else dominantVisibility = 'mixed';

      const primaryCollectionId =
        Number(row.distinctCollections) === 1 && row.primaryCollectionId !== null
          ? Number(row.primaryCollectionId)
          : null;

      return {
        sourceBatch,
        ownerId,
        ownerUsername: String(row.ownerUsername),
        ownerDisplayName: String(row.ownerDisplayName),
        recipeCount,
        privateCount,
        sharedCount,
        publicCount,
        dominantVisibility,
        primaryCollectionId,
        sharedWith: canManage ? getSourceListShares(ownerId, sourceBatch) : [],
        canManage,
        firstImportedAt: String(row.firstImportedAt || ''),
        lastImportedAt: String(row.lastImportedAt || ''),
      };
    });

    res.json({ lists });
  });

  app.put('/api/source-lists/access', requireAuth, (req, res) => {
    const uid = req.user!.id;
    const sourceBatch = String(req.body?.sourceBatch || '').trim().slice(0, 120);
    if (!sourceBatch) {
      res.status(400).json({ error: 'sourceBatch list identifier is required.' });
      return;
    }

    const ownedCountRow = db
      .prepare('SELECT COUNT(*) as c FROM recipes WHERE owner_id = ? AND source_batch = ?')
      .get(uid, sourceBatch) as { c: number };
    if (ownedCountRow.c === 0) {
      res.status(404).json({ error: 'No recipes owned by you were found under that source list identifier.' });
      return;
    }

    const visibility: Visibility = ['private', 'shared', 'public'].includes(req.body?.visibility)
      ? req.body.visibility
      : 'private';

    const renameToRaw = typeof req.body?.renameTo === 'string' ? req.body.renameTo.trim().slice(0, 120) : '';
    const targetBatch = renameToRaw || sourceBatch;

    const grants: Array<{ userId: number; permission?: 'view' | 'remix' }> = Array.isArray(req.body?.grants)
      ? req.body.grants
      : [];

    // collectionId: 'keep' (undefined) | null (clear collection) | number (assign owned collection)
    let updateCollection = false;
    let resolvedCollectionId: number | null = null;
    if (req.body?.collectionId === null) {
      updateCollection = true;
      resolvedCollectionId = null;
    } else if (typeof req.body?.collectionId === 'number' && Number.isInteger(req.body.collectionId) && req.body.collectionId > 0) {
      const ownedCol = db
        .prepare('SELECT id FROM collections WHERE id = ? AND owner_id = ?')
        .get(req.body.collectionId, uid);
      if (!ownedCol) {
        res.status(403).json({ error: 'Target collection not found or not owned by you.' });
        return;
      }
      updateCollection = true;
      resolvedCollectionId = req.body.collectionId;
    }

    const tx = db.transaction(() => {
      let info: { changes: number };
      if (updateCollection) {
        info = db
          .prepare(
            `UPDATE recipes
             SET visibility = ?, collection_id = ?, source_batch = ?, updated_at = datetime('now')
             WHERE owner_id = ? AND source_batch = ?`
          )
          .run(visibility, resolvedCollectionId, targetBatch, uid, sourceBatch);
      } else {
        info = db
          .prepare(
            `UPDATE recipes
             SET visibility = ?, source_batch = ?, updated_at = datetime('now')
             WHERE owner_id = ? AND source_batch = ?`
          )
          .run(visibility, targetBatch, uid, sourceBatch);
      }

      // Clean old shares if renamed
      if (targetBatch !== sourceBatch) {
        db.prepare('DELETE FROM source_list_shares WHERE owner_id = ? AND source_batch = ?').run(
          uid,
          sourceBatch
        );
        db.prepare('UPDATE import_batches SET filename = ? WHERE owner_id = ? AND filename = ?').run(
          targetBatch,
          uid,
          sourceBatch
        );
      }

      if (visibility === 'shared') {
        upsertSourceListShares(uid, targetBatch, grants, true);
      } else {
        db.prepare('DELETE FROM source_list_shares WHERE owner_id = ? AND source_batch = ?').run(
          uid,
          targetBatch
        );
        if (visibility === 'private') {
          db.prepare(
            `DELETE FROM recipe_shares
             WHERE recipe_id IN (SELECT id FROM recipes WHERE owner_id = ? AND source_batch = ?)`
          ).run(uid, targetBatch);
        }
      }

      return info.changes;
    });

    const updatedRecipes = tx();
    res.json({
      updatedRecipes,
      sourceBatch: targetBatch,
      visibility,
      sharedWith: getSourceListShares(uid, targetBatch),
    });
  });

  // =========================================================================
  // RECIPE REMIX STUDIO & LIFESTYLE FOOD IDEAS (Gemini + Offline Rule Engine)
  // =========================================================================

  app.post('/api/remix', async (req, res) => {
    const uid = req.user?.id;
    const sourceRecipeId = Number(req.body?.sourceRecipeId);
    const fusionRecipeId = req.body?.fusionRecipeId ? Number(req.body.fusionRecipeId) : null;
    const wsCfg = readWorkspaceConfig();
    const rawEngine = String(req.body?.engine || 'auto');
    const resolvedEngine =
      rawEngine === 'auto'
        ? wsCfg.aiConfig.provider
        : rawEngine === 'offline-rules' || rawEngine === 'nogpu'
          ? 'nogpu'
          : rawEngine === 'ollama' || rawEngine === 'llamacpp' || rawEngine === 'gemini'
            ? rawEngine
            : 'nogpu';

    const targetLifestyles: string[] = Array.isArray(req.body?.targetLifestyles)
      ? req.body.targetLifestyles.filter((x: unknown): x is string => typeof x === 'string').slice(0, 8)
      : [];
    const customNotes = String(req.body?.customNotes || '').slice(0, 600);

    const sourceRecipe = getAccessibleRecipeById(sourceRecipeId, uid);
    if (!sourceRecipe) {
      res.status(404).json({ error: 'Source recipe not found or access denied.' });
      return;
    }

    let fusionRecipe: Recipe | null = null;
    if (fusionRecipeId && fusionRecipeId !== sourceRecipeId) {
      fusionRecipe = getAccessibleRecipeById(fusionRecipeId, uid);
      if (!fusionRecipe) {
        res.status(404).json({ error: 'Fusion recipe not found or access denied.' });
        return;
      }
    }

    if (resolvedEngine === 'nogpu') {
      const result = remixRecipeOffline({
        sourceRecipe,
        fusionRecipe,
        targetLifestyles,
        customNotes,
      });
      res.json({
        remix: {
          ...result,
          engine: 'nogpu',
          engineLabel: 'No-GPU Offline Culinary Engine',
        },
      });
      return;
    }

    if (resolvedEngine === 'ollama' || resolvedEngine === 'llamacpp') {
      try {
        const systemPrompt =
          'You are a culinary recipe adapter. Return ONLY a valid JSON object with keys: title (string), description (string), cuisine (string), prepMinutes (number), cookMinutes (number), servings (number), lifestyleTags (string[]), culinaryRationale (string), swaps (array of {original, replacement, reason}), ingredients (array of {amount, item}), instructions (string[]), nutrition ({calories, proteinG, carbsG, fatG, fiberG}), chefTips (string[]).';
        const userPrompt = JSON.stringify({
          sourceRecipe: {
            title: sourceRecipe.title,
            cuisine: sourceRecipe.cuisine,
            ingredients: sourceRecipe.ingredients,
            instructions: sourceRecipe.instructions,
          },
          fusionRecipe: fusionRecipe
            ? { title: fusionRecipe.title, ingredients: fusionRecipe.ingredients.slice(0, 6) }
            : null,
          targetLifestyles,
          customNotes,
        });
        const aiJson = await callLocalLlmJson(resolvedEngine, wsCfg.aiConfig, systemPrompt, userPrompt);
        const fallback = remixRecipeOffline({ sourceRecipe, fusionRecipe, targetLifestyles, customNotes });
        res.json({
          remix: {
            ...fallback,
            engine: resolvedEngine,
            engineLabel:
              resolvedEngine === 'ollama'
                ? `Ollama (${wsCfg.aiConfig.ollamaModel})`
                : `llama.cpp (${wsCfg.aiConfig.llamaCppModel})`,
            title: String(aiJson.title || fallback.title),
            description: String(aiJson.description || fallback.description),
            cuisine: String(aiJson.cuisine || fallback.cuisine),
            prepMinutes: Number(aiJson.prepMinutes) || fallback.prepMinutes,
            cookMinutes: Number(aiJson.cookMinutes) || fallback.cookMinutes,
            servings: Number(aiJson.servings) || fallback.servings,
            lifestyleTags: Array.isArray(aiJson.lifestyleTags)
              ? aiJson.lifestyleTags.map(String)
              : fallback.lifestyleTags,
            culinaryRationale: String(aiJson.culinaryRationale || fallback.culinaryRationale),
            swaps: Array.isArray(aiJson.swaps) ? (aiJson.swaps as typeof fallback.swaps) : fallback.swaps,
            ingredients: Array.isArray(aiJson.ingredients)
              ? (aiJson.ingredients as typeof fallback.ingredients)
              : fallback.ingredients,
            instructions: Array.isArray(aiJson.instructions)
              ? aiJson.instructions.map(String)
              : fallback.instructions,
            chefTips: Array.isArray(aiJson.chefTips) ? aiJson.chefTips.map(String) : fallback.chefTips,
          },
        });
        return;
      } catch (err) {
        if (wsCfg.aiConfig.fallbackToNoGpu) {
          const fallback = remixRecipeOffline({ sourceRecipe, fusionRecipe, targetLifestyles, customNotes });
          res.json({
            remix: {
              ...fallback,
              engine: 'nogpu',
              engineLabel: `No-GPU Fallback (${resolvedEngine} offline)`,
              culinaryRationale: `${resolvedEngine} was unreachable (${err instanceof Error ? err.message : 'offline'}), so FoodCraft completed this remix using the No-GPU Culinary Engine. ${fallback.culinaryRationale}`,
            },
          });
          return;
        }
        res.status(502).json({
          error: err instanceof Error ? err.message : `Failed to reach ${resolvedEngine}.`,
        });
        return;
      }
    }

    try {
      const result = await remixRecipeWithGemini({
        sourceRecipe,
        fusionRecipe,
        targetLifestyles,
        customNotes,
      });
      res.json({ remix: result });
    } catch (err) {
      if (wsCfg.aiConfig.fallbackToNoGpu) {
        const fallback = remixRecipeOffline({ sourceRecipe, fusionRecipe, targetLifestyles, customNotes });
        res.json({
          remix: {
            ...fallback,
            engine: 'nogpu',
            engineLabel: 'No-GPU Offline Culinary Engine',
          },
        });
        return;
      }
      const message = err instanceof Error ? err.message : 'Failed to generate AI recipe remix.';
      res.status(502).json({ error: message });
    }
  });

  app.post('/api/lifestyle-ideas', async (req, res) => {
    const uid = req.user?.id;
    const wsCfg = readWorkspaceConfig();
    const rawEngine = String(req.body?.engine || 'auto');
    const resolvedEngine =
      rawEngine === 'auto'
        ? wsCfg.aiConfig.provider
        : rawEngine === 'offline-rules' || rawEngine === 'nogpu'
          ? 'nogpu'
          : rawEngine === 'ollama' || rawEngine === 'llamacpp' || rawEngine === 'gemini'
            ? rawEngine
            : 'nogpu';

    const lifestyles: string[] = Array.isArray(req.body?.lifestyles)
      ? req.body.lifestyles.filter((x: unknown): x is string => typeof x === 'string').slice(0, 8)
      : [];
    const pantryItems: string[] = Array.isArray(req.body?.pantryItems)
      ? req.body.pantryItems
          .map((x: unknown) => String(x || '').trim())
          .filter(Boolean)
          .slice(0, 20)
      : [];
    const maxMinutes = Math.max(10, Math.min(240, Number(req.body?.maxMinutes) || 35));
    const cravingNotes = String(req.body?.cravingNotes || '').slice(0, 400);

    if (resolvedEngine === 'nogpu') {
      const ideas = generateLifestyleIdeasOffline({ lifestyles, pantryItems, maxMinutes });
      res.json({ engine: 'nogpu', ideas });
      return;
    }

    if (resolvedEngine === 'ollama' || resolvedEngine === 'llamacpp') {
      try {
        const systemPrompt =
          'You are a creative meal planner. Return ONLY a JSON object: {"ideas": [{title, description, cuisine, prepMinutes, cookMinutes, servings, lifestyleFit, lifestyleTags, keyIngredients: [{amount, item}], quickSteps: string[], nutrition: {calories, proteinG, carbsG, fatG, fiberG}}]} with 2-3 practical ideas.';
        const userPrompt = JSON.stringify({ lifestyles, pantryItems, maxMinutes, cravingNotes });
        const aiJson = await callLocalLlmJson(resolvedEngine, wsCfg.aiConfig, systemPrompt, userPrompt);
        if (Array.isArray(aiJson.ideas) && aiJson.ideas.length > 0) {
          res.json({ engine: resolvedEngine, ideas: aiJson.ideas });
          return;
        }
        throw new Error('Model returned empty ideas array.');
      } catch (err) {
        if (wsCfg.aiConfig.fallbackToNoGpu) {
          const ideas = generateLifestyleIdeasOffline({ lifestyles, pantryItems, maxMinutes });
          res.json({ engine: 'nogpu', ideas });
          return;
        }
        res.status(502).json({
          error: err instanceof Error ? err.message : `Failed to reach ${resolvedEngine}.`,
        });
        return;
      }
    }

    try {
      const sampleRows = uid
        ? (db
            .prepare("SELECT title FROM recipes WHERE visibility = 'public' OR owner_id = ? LIMIT 8")
            .all(uid) as Array<{ title: string }>)
        : (db.prepare("SELECT title FROM recipes WHERE visibility = 'public' LIMIT 8").all() as Array<{
            title: string;
          }>);

      const ideas = await generateLifestyleIdeasWithGemini({
        lifestyles,
        pantryItems,
        maxMinutes,
        cravingNotes,
        sampleArchiveTitles: sampleRows.map((r) => r.title),
      });
      res.json({ engine: 'gemini', ideas });
    } catch (err) {
      if (wsCfg.aiConfig.fallbackToNoGpu) {
        const ideas = generateLifestyleIdeasOffline({ lifestyles, pantryItems, maxMinutes });
        res.json({ engine: 'nogpu', ideas });
        return;
      }
      const message = err instanceof Error ? err.message : 'Failed to generate lifestyle meal ideas.';
      res.status(502).json({ error: message });
    }
  });

  // =========================================================================
  // LOCAL SQLITE STORAGE (D:\foodcraft) + BULK CHUNKED IMPORT + PORTABLE EXPORT
  // =========================================================================

  app.get('/api/local/status', (req, res) => {
    const uid = req.user?.id;
    const totalRecipes = (db.prepare('SELECT COUNT(*) as c FROM recipes').get() as { c: number }).c;
    const accessibleRecipes = uid
      ? (
          db
            .prepare(
              `SELECT COUNT(*) as c FROM recipes r WHERE
               r.visibility = 'public' OR r.owner_id = ?
               OR (r.visibility = 'shared' AND EXISTS (SELECT 1 FROM recipe_shares rs WHERE rs.recipe_id = r.id AND rs.shared_with_user_id = ?))
               OR (r.visibility = 'shared' AND r.collection_id IS NOT NULL AND EXISTS (SELECT 1 FROM collection_shares cs WHERE cs.collection_id = r.collection_id AND cs.shared_with_user_id = ?))
               OR (r.visibility = 'shared' AND r.source_batch != '' AND EXISTS (SELECT 1 FROM source_list_shares sls WHERE sls.owner_id = r.owner_id AND sls.source_batch = r.source_batch AND sls.shared_with_user_id = ?))`
            )
            .get(uid, uid, uid, uid) as { c: number }
        ).c
      : (db.prepare("SELECT COUNT(*) as c FROM recipes WHERE visibility = 'public'").get() as { c: number }).c;

    const totalUsers = (db.prepare('SELECT COUNT(*) as c FROM users').get() as { c: number }).c;
    const totalCollections = (db.prepare('SELECT COUNT(*) as c FROM collections').get() as { c: number }).c;
    const walRow = db.pragma('journal_mode', { simple: true }) as string;

    let dbSizeBytes = 0;
    try {
      dbSizeBytes = fs.statSync(storagePaths.dbPath).size;
    } catch {
      dbSizeBytes = 0;
    }

    const recentBatches = db
      .prepare(
        `SELECT b.id, b.filename, b.format, b.rows_imported as rowsImported,
                b.duplicates_skipped as duplicatesSkipped, b.dedupe_mode as dedupeMode,
                b.batch_checksum as batchChecksum, b.visibility,
                b.created_at as createdAt, u.username as ownerUsername
         FROM import_batches b
         JOIN users u ON u.id = b.owner_id
         ORDER BY b.created_at DESC LIMIT 12`
      )
      .all();

    res.json({
      dbEngine: 'sqlite',
      dbLabel: `SQLite (${String(walRow || 'wal').toUpperCase()} + FTS5) · ${storagePaths.dbPath}`,
      runtimeBackend: 'node',
      configuredDataDir: storagePaths.configuredDataDir,
      activeDataDir: storagePaths.activeDataDir,
      dbPath: storagePaths.dbPath,
      dbSizeBytes,
      usingConfiguredDir: storagePaths.usingConfiguredDir,
      totalRecipes,
      accessibleRecipes,
      totalUsers,
      totalCollections,
      ftsEnabled: true,
      walMode: String(walRow || 'wal'),
      importFiles: listLocalDirectoryFiles(storagePaths.importsDir, ['.csv', '.tsv', '.txt', '.json', '.jsonl', '.ndjson']),
      exportFiles: listLocalDirectoryFiles(storagePaths.exportsDir, [
        '.sql',
        '.gz',
        '.jsonl',
        '.csv',
        '.db',
      ]),
      recentBatches,
    });
  });

  // Chunked bulk browser upload into SQLite WAL transaction (handles 4M+ datasets in slices)
  app.post('/api/recipes/bulk', requireAuth, (req, res) => {
    const uid = req.user!.id;
    const rawItems = Array.isArray(req.body?.items) ? req.body.items : [];
    if (rawItems.length === 0) {
      res.status(400).json({ error: 'No recipe rows supplied in chunk.' });
      return;
    }
    if (rawItems.length > 10000) {
      res.status(400).json({ error: 'Maximum 10,000 rows per upload chunk.' });
      return;
    }

    const visibility: Visibility = ['private', 'shared', 'public'].includes(req.body?.visibility)
      ? req.body.visibility
      : 'private';
    const sourceBatch = String(req.body?.sourceBatch || 'browser-upload').trim().slice(0, 120) || 'browser-upload';
    const format = String(req.body?.format || 'json').slice(0, 20);
    const recordBatchLog = Boolean(req.body?.recordBatchLog);

    let collectionId: number | null = null;
    if (req.body?.collectionId) {
      const cid = Number(req.body.collectionId);
      const owned = db.prepare('SELECT id FROM collections WHERE id = ? AND owner_id = ?').get(cid, uid);
      if (owned) collectionId = cid;
    }

    const shareWithUserIds: number[] = Array.isArray(req.body?.shareWithUserIds)
      ? req.body.shareWithUserIds.map(Number).filter((n: number) => Number.isInteger(n) && n > 0 && n !== uid)
      : [];

    const columnMap =
      req.body?.columnMap && typeof req.body.columnMap === 'object'
        ? (req.body.columnMap as ColumnMapping)
        : undefined;
    const massage =
      req.body?.massage && typeof req.body.massage === 'object'
        ? (req.body.massage as MassageOptions)
        : undefined;

    const tStart = Date.now();
    const runUid = typeof req.body?.runUid === 'string' && req.body.runUid.trim() ? req.body.runUid.trim() : '';
    const chunkIndex = Math.max(1, Number(req.body?.chunkIndex || 1));
    const rowOffset = Math.max(0, Number(req.body?.rowOffset || 0));

    const normReport = normalizeBatchWithDiagnostics(rawItems as unknown[], columnMap, massage);
    const normalized = normReport.rows;

    const dedupeMode = resolveDedupeMode(
      req.body?.dedupeMode || massage?.dedupeMode,
      massage?.skipDuplicates
    );

    const bulkRes = insertBulkRecipeRows({
      rows: normalized,
      ownerId: uid,
      visibility,
      collectionId,
      sourceBatch,
      skipDuplicates: massage?.skipDuplicates,
      dedupeMode,
    });
    if (visibility === 'shared' && shareWithUserIds.length > 0 && (chunkIndex === 1 || recordBatchLog)) {
      upsertSourceListShares(
        uid,
        sourceBatch,
        shareWithUserIds.map((userId) => ({ userId, permission: 'remix' })),
        false
      );
    }
    const chunkMs = Date.now() - tStart;

    if (runUid) {
      const problemCount =
        normReport.invalidCount + normReport.emptyIngredientsCount + normReport.emptyInstructionsCount;
      recordDebugChunk({
        runUid,
        chunkIndex,
        rowOffset,
        rowsScanned: rawItems.length,
        rowsInserted: bulkRes.inserted,
        duplicatesSkipped: bulkRes.duplicatesSkipped,
        exactDuplicates: bulkRes.exactDuplicates,
        ingredientDuplicates: bulkRes.ingredientDuplicates,
        titleDuplicates: bulkRes.titleDuplicates,
        rowsInvalid: normReport.invalidCount,
        problemCount,
        chunkMs,
        firstRowTitle: bulkRes.firstTitle || normalized[0]?.title,
        lastRowTitle: bulkRes.lastTitle || normalized[normalized.length - 1]?.title,
        firstRecipeId: bulkRes.firstRecipeId,
        lastRecipeId: bulkRes.lastRecipeId,
        firstChecksum: bulkRes.firstChecksum,
        lastChecksum: bulkRes.lastChecksum,
        batchChecksum: bulkRes.batchChecksum,
      });

      if (normReport.problemSamples.length > 0) {
        recordDebugEvent({
          runUid,
          level: 'warn',
          category: 'row_parse',
          chunkIndex,
          rowOffset,
          message: `Section #${chunkIndex} row quality issues: ${normReport.invalidCount} invalid, ${normReport.emptyIngredientsCount} empty ingredients, ${normReport.emptyInstructionsCount} empty steps.`,
          detail: { samples: normReport.problemSamples.slice(0, 6) },
        });
      }
    }

    if (recordBatchLog && (bulkRes.inserted > 0 || bulkRes.duplicatesSkipped > 0)) {
      db.prepare(
        `INSERT INTO import_batches (owner_id, filename, format, rows_imported, duplicates_skipped, dedupe_mode, batch_checksum, visibility, collection_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        uid,
        sourceBatch,
        format,
        Number(req.body?.totalRowsForBatch ?? bulkRes.inserted),
        Number(req.body?.totalDuplicatesForBatch ?? bulkRes.duplicatesSkipped),
        dedupeMode,
        String(req.body?.batchChecksum || bulkRes.batchChecksum || ''),
        visibility,
        collectionId
      );
    }

    let systemDbSizeBytes = 0;
    try {
      systemDbSizeBytes = fs.statSync(storagePaths.dbPath).size;
      const walPath = `${storagePaths.dbPath}-wal`;
      if (fs.existsSync(walPath)) {
        systemDbSizeBytes += fs.statSync(walPath).size;
      }
    } catch {
      systemDbSizeBytes = 0;
    }

    res.json({
      inserted: bulkRes.inserted,
      duplicatesSkipped: bulkRes.duplicatesSkipped,
      exactDuplicates: bulkRes.exactDuplicates,
      ingredientDuplicates: bulkRes.ingredientDuplicates,
      titleDuplicates: bulkRes.titleDuplicates,
      dedupeMode,
      batchChecksum: bulkRes.batchChecksum,
      chunkMs,
      invalidRows: normReport.invalidCount,
      emptyIngredients: normReport.emptyIngredientsCount,
      emptyInstructions: normReport.emptyInstructionsCount,
      lastTitle: bulkRes.lastTitle || normalized[normalized.length - 1]?.title || '',
      lastCategory: bulkRes.lastCategory || normalized[normalized.length - 1]?.category || '',
      lastSubcategory: bulkRes.lastSubcategory || normalized[normalized.length - 1]?.subcategory || '',
      lastCuisine: bulkRes.lastCuisine || normalized[normalized.length - 1]?.cuisine || '',
      categoryCounts: bulkRes.categoryCounts,
      subcategoryCounts: bulkRes.subcategoryCounts,
      cuisineCounts: bulkRes.cuisineCounts,
      lifestyleCounts: bulkRes.lifestyleCounts,
      systemDbSizeBytes,
      skipped: rawItems.length - bulkRes.inserted,
    });
  });

  app.get('/api/import/system-snapshot', requireAuth, (_req, res) => {
    try {
      const totalRecipes = (
        db.prepare('SELECT COUNT(*) as c FROM recipes').get() as { c: number }
      ).c;
      const totalSourceLists = (
        db
          .prepare("SELECT COUNT(DISTINCT source_batch) as c FROM recipes WHERE source_batch != ''")
          .get() as { c: number }
      ).c;

      const catRows = db
        .prepare('SELECT category, COUNT(*) as c FROM recipes GROUP BY category ORDER BY c DESC')
        .all() as Array<{ category: string; c: number }>;
      const categories: Record<string, number> = {};
      for (const r of catRows) {
        categories[r.category || 'Uncategorized'] = r.c;
      }

      const cuisineRows = db
        .prepare('SELECT cuisine, COUNT(*) as c FROM recipes GROUP BY cuisine ORDER BY c DESC LIMIT 20')
        .all() as Array<{ cuisine: string; c: number }>;
      const cuisines: Record<string, number> = {};
      for (const r of cuisineRows) {
        if (r.cuisine) cuisines[r.cuisine] = r.c;
      }

      let dbSizeBytes = 0;
      try {
        dbSizeBytes = fs.statSync(storagePaths.dbPath).size;
        const walPath = `${storagePaths.dbPath}-wal`;
        if (fs.existsSync(walPath)) {
          dbSizeBytes += fs.statSync(walPath).size;
        }
      } catch {
        dbSizeBytes = 0;
      }

      res.json({
        totalRecipes,
        dbSizeBytes,
        totalSourceLists,
        categories,
        cuisines,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to load system archive snapshot.',
      });
    }
  });

  // =========================================================================
  // TURBO BULK MODE & RESUMABLE BYTE-OFFSET CHECKPOINTS
  // =========================================================================

  app.get('/api/import/turbo/status', (_req, res) => {
    try {
      res.json(getTurboBulkStatus());
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to inspect turbo status.' });
    }
  });

  app.post('/api/import/turbo/begin', requireAuth, (req, res) => {
    try {
      const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 120) : 'bulk-import';
      const result = beginTurboBulkSession(reason);
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to activate Turbo Bulk Mode.' });
    }
  });

  app.post('/api/import/turbo/end', requireAuth, (req, res) => {
    try {
      const force = Boolean(req.body?.force);
      const skipFtsRebuild = Boolean(req.body?.skipFtsRebuild);
      const result = endTurboBulkSession({ force, skipFtsRebuild });
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to finalize Turbo Bulk Mode.' });
    }
  });

  app.get('/api/import/checkpoints', requireAuth, (req, res) => {
    try {
      res.json({ checkpoints: listImportCheckpoints(req.user!.id) });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to list checkpoints.' });
    }
  });

  app.get('/api/import/checkpoints/:fileKey', requireAuth, (req, res) => {
    const fileKey = String(req.params.fileKey || '').trim().slice(0, 200);
    if (!fileKey) {
      res.status(400).json({ error: 'fileKey is required.' });
      return;
    }
    try {
      res.json({ checkpoint: getImportCheckpoint(req.user!.id, fileKey) });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load checkpoint.' });
    }
  });

  app.put('/api/import/checkpoints', requireAuth, (req, res) => {
    const fileKey = String(req.body?.fileKey || '').trim().slice(0, 200);
    const filename = String(req.body?.filename || '').trim().slice(0, 240);
    if (!fileKey || !filename) {
      res.status(400).json({ error: 'fileKey and filename are required.' });
      return;
    }
    const sourceKind =
      req.body?.sourceKind === 'browser_upload' || req.body?.sourceKind === 'local_disk'
        ? req.body.sourceKind
        : 'google_drive';
    const status =
      req.body?.status === 'running' || req.body?.status === 'completed'
        ? req.body.status
        : 'paused';
    try {
      const checkpoint = upsertImportCheckpoint({
        ownerId: req.user!.id,
        fileKey,
        filename,
        sourceKind,
        sourceBatch: String(req.body?.sourceBatch || '').trim().slice(0, 140),
        format: String(req.body?.format || 'csv').trim().slice(0, 20),
        detectedDelimiter: String(req.body?.detectedDelimiter || ',').slice(0, 4),
        headers: Array.isArray(req.body?.headers) ? req.body.headers.map(String) : [],
        fileSizeBytes: Number(req.body?.fileSizeBytes || 0),
        byteOffset: Number(req.body?.byteOffset || 0),
        rowsScanned: Number(req.body?.rowsScanned || 0),
        rowsInserted: Number(req.body?.rowsInserted || 0),
        duplicatesSkipped: Number(req.body?.duplicatesSkipped || 0),
        estimatedTotalRows: Number(req.body?.estimatedTotalRows || 0),
        status,
      });
      res.json({ checkpoint });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to save checkpoint.' });
    }
  });

  app.delete('/api/import/checkpoints/:fileKey', requireAuth, (req, res) => {
    const fileKey = String(req.params.fileKey || '').trim().slice(0, 200);
    if (!fileKey) {
      res.status(400).json({ error: 'fileKey is required.' });
      return;
    }
    try {
      const deleted = deleteImportCheckpoint(req.user!.id, fileKey);
      res.json({ deleted });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to clear checkpoint.' });
    }
  });

  // =========================================================================
  // SQLITE & 2.5 GB IMPORT DEBUG DIAGNOSTICS
  // =========================================================================

  app.get('/api/debug/overview', (_req, res) => {
    try {
      res.json(getDebugOverview());
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to collect diagnostics.' });
    }
  });

  app.post('/api/debug/runs/start', requireAuth, (req, res) => {
    const uid = req.user!.id;
    const sourceKind =
      req.body?.sourceKind === 'google_drive' || req.body?.sourceKind === 'local_disk'
        ? req.body.sourceKind
        : 'browser_upload';
    const filename = String(req.body?.filename || 'unnamed-import').trim();
    const format = String(req.body?.format || '').trim();
    const runUid = startDebugRun({
      ownerId: uid,
      sourceKind,
      filename,
      format,
      fileSizeBytes: Number(req.body?.fileSizeBytes || 0),
      detectedDelimiter: String(req.body?.detectedDelimiter || ''),
      detectedColumns: Array.isArray(req.body?.detectedColumns)
        ? req.body.detectedColumns.map(String)
        : [],
      columnMap:
        req.body?.columnMap && typeof req.body.columnMap === 'object' ? req.body.columnMap : {},
      massageOptions:
        req.body?.massageOptions && typeof req.body.massageOptions === 'object'
          ? req.body.massageOptions
          : {},
      dedupeMode: resolveDedupeMode(req.body?.dedupeMode, undefined),
      rowLimit: Number(req.body?.rowLimit || 0),
    });
    res.status(201).json({ runUid });
  });

  app.post('/api/debug/runs/:runUid/event', requireAuth, (req, res) => {
    const runUid = String(req.params.runUid || '').trim();
    if (!runUid) {
      res.status(400).json({ error: 'runUid is required.' });
      return;
    }
    const level = ['start', 'section', 'info', 'warn', 'error', 'end'].includes(req.body?.level)
      ? req.body.level
      : 'warn';
    recordDebugEvent({
      runUid,
      level,
      category: String(req.body?.category || 'client'),
      chunkIndex: Number(req.body?.chunkIndex || 0),
      rowOffset: Number(req.body?.rowOffset || 0),
      message: String(req.body?.message || 'Client diagnostic event'),
      detail: req.body?.detail && typeof req.body.detail === 'object' ? req.body.detail : {},
    });
    res.json({ ok: true });
  });

  app.post('/api/debug/runs/:runUid/finish', requireAuth, (req, res) => {
    const runUid = String(req.params.runUid || '').trim();
    if (!runUid) {
      res.status(400).json({ error: 'runUid is required.' });
      return;
    }
    const status =
      req.body?.status === 'aborted' || req.body?.status === 'failed' ? req.body.status : 'completed';
    finishDebugRun({
      runUid,
      status,
      durationMs: Number(req.body?.durationMs || 0),
      batchChecksum: String(req.body?.batchChecksum || ''),
      lastError: String(req.body?.lastError || ''),
      extraNotes:
        req.body?.extraNotes && typeof req.body.extraNotes === 'object' ? req.body.extraNotes : undefined,
    });
    res.json({ ok: true });
  });

  app.post('/api/debug/maintenance', requireAuth, (req, res) => {
    const action = req.body?.action;
    if (action !== 'checkpoint_wal' && action !== 'integrity_check' && action !== 'clear_debug_logs') {
      res.status(400).json({ error: 'Unsupported maintenance action.' });
      return;
    }
    try {
      res.json(runDebugMaintenance(action));
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Maintenance action failed.' });
    }
  });

  // Pre-import dry-run hash & checksum duplicate check against installed SQLite DB
  app.post('/api/recipes/check-duplicates', requireAuth, (req, res) => {
    const uid = req.user!.id;
    const rawItems = Array.isArray(req.body?.items) ? req.body.items.slice(0, 500) : [];
    if (rawItems.length === 0) {
      res.status(400).json({ error: 'No sample rows provided for checksum verification.' });
      return;
    }
    const columnMap =
      req.body?.columnMap && typeof req.body.columnMap === 'object'
        ? (req.body.columnMap as ColumnMapping)
        : undefined;
    const massage =
      req.body?.massage && typeof req.body.massage === 'object'
        ? (req.body.massage as MassageOptions)
        : undefined;

    const normalized = (rawItems as unknown[])
      .map((item) =>
        item && typeof item === 'object'
          ? normalizeRawRecipeObject(item as Record<string, unknown>, columnMap, massage)
          : null
      )
      .filter((x): x is NonNullable<ReturnType<typeof normalizeRawRecipeObject>> => x !== null);

    const report = checkBatchDuplicates({ rows: normalized, ownerId: uid });
    res.json(report);
  });

  // Installed SQLite duplicate & checksum audit across user's archive
  app.get('/api/local/duplicate-audit', requireAuth, (req, res) => {
    const uid = req.user!.id;

    const totalRecipes = (
      db.prepare('SELECT COUNT(*) as c FROM recipes WHERE owner_id = ?').get(uid) as { c: number }
    ).c;

    const exactGroups = db
      .prepare(
        `SELECT content_hash as hash, checksum, COUNT(*) as count, MIN(title) as sampleTitle,
                GROUP_CONCAT(id) as ids
         FROM recipes
         WHERE owner_id = ? AND content_hash != ''
         GROUP BY content_hash
         HAVING COUNT(*) > 1
         ORDER BY count DESC
         LIMIT 50`
      )
      .all(uid) as Array<{
      hash: string;
      checksum: string;
      count: number;
      sampleTitle: string;
      ids: string;
    }>;

    const ingredientGroups = db
      .prepare(
        `SELECT ingredient_hash as hash, COUNT(*) as count, MIN(title) as sampleTitle,
                GROUP_CONCAT(title, ' | ') as titles, GROUP_CONCAT(id) as ids
         FROM recipes
         WHERE owner_id = ? AND ingredient_hash != ''
         GROUP BY ingredient_hash
         HAVING COUNT(*) > 1
         ORDER BY count DESC
         LIMIT 50`
      )
      .all(uid) as Array<{
      hash: string;
      count: number;
      sampleTitle: string;
      titles: string;
      ids: string;
    }>;

    const titleGroups = db
      .prepare(
        `SELECT title_hash as hash, COUNT(*) as count, MIN(title) as sampleTitle,
                GROUP_CONCAT(id) as ids
         FROM recipes
         WHERE owner_id = ? AND title_hash != ''
         GROUP BY title_hash
         HAVING COUNT(*) > 1
         ORDER BY count DESC
         LIMIT 50`
      )
      .all(uid) as Array<{
      hash: string;
      count: number;
      sampleTitle: string;
      ids: string;
    }>;

    const extraExactRows = exactGroups.reduce((acc, g) => acc + (g.count - 1), 0);
    const extraIngRows = ingredientGroups.reduce((acc, g) => acc + (g.count - 1), 0);
    const extraTitleRows = titleGroups.reduce((acc, g) => acc + (g.count - 1), 0);

    res.json({
      totalRecipes,
      exactDuplicateRows: extraExactRows,
      ingredientDuplicateRows: extraIngRows,
      titleDuplicateRows: extraTitleRows,
      exactGroups: exactGroups.map((g) => ({
        hashShort: g.hash.slice(0, 12),
        checksum: g.checksum,
        count: g.count,
        sampleTitle: g.sampleTitle,
        ids: g.ids.split(',').map(Number),
      })),
      ingredientGroups: ingredientGroups.map((g) => ({
        hashShort: g.hash.slice(0, 12),
        count: g.count,
        sampleTitle: g.sampleTitle,
        titles: g.titles.split(' | ').slice(0, 4),
        ids: g.ids.split(',').map(Number),
      })),
      titleGroups: titleGroups.map((g) => ({
        hashShort: g.hash.slice(0, 12),
        count: g.count,
        sampleTitle: g.sampleTitle,
        ids: g.ids.split(',').map(Number),
      })),
    });
  });

  // Safely prune exact-hash duplicates owned by the current user (keeps oldest ID per content_hash)
  app.post('/api/local/prune-exact-duplicates', requireAuth, (req, res) => {
    const uid = req.user!.id;
    const info = db
      .prepare(
        `DELETE FROM recipes
         WHERE owner_id = ?
           AND content_hash != ''
           AND id NOT IN (
             SELECT MIN(id) FROM recipes WHERE owner_id = ? AND content_hash != '' GROUP BY content_hash
           )`
      )
      .run(uid, uid);
    res.json({ removed: info.changes });
  });

  // Stream-ingest a file sitting inside <FOODCRAFT_DATA_DIR>/imports/
  app.post('/api/local/import-file', requireAuth, async (req, res) => {
    const uid = req.user!.id;
    const filename = String(req.body?.filename || '').trim();
    if (!filename) {
      res.status(400).json({ error: 'Filename is required.' });
      return;
    }
    const visibility: Visibility = ['private', 'shared', 'public'].includes(req.body?.visibility)
      ? req.body.visibility
      : 'private';
    const rawMaxRows = Number(req.body?.maxRows);
    const maxRows =
      req.body?.maxRows === 0 || req.body?.maxRows === '0' || req.body?.maxRows === 'all'
        ? 0
        : Math.max(1, Math.min(5000000, Number.isFinite(rawMaxRows) && rawMaxRows > 0 ? rawMaxRows : 50000));
    const massage =
      req.body?.massage && typeof req.body.massage === 'object'
        ? (req.body.massage as MassageOptions)
        : undefined;

    const sourceBatch = typeof req.body?.sourceBatch === 'string' ? req.body.sourceBatch.trim().slice(0, 120) : '';
    const shareWithUserIds: number[] = Array.isArray(req.body?.shareWithUserIds)
      ? req.body.shareWithUserIds.map(Number).filter((n: number) => Number.isInteger(n) && n > 0 && n !== uid)
      : [];

    let collectionId: number | null = null;
    if (req.body?.collectionId) {
      const cid = Number(req.body.collectionId);
      const owned = db.prepare('SELECT id FROM collections WHERE id = ? AND owner_id = ?').get(cid, uid);
      if (owned) collectionId = cid;
    }

    try {
      const result = await streamImportLocalFile({
        filename,
        sourceBatch: sourceBatch || undefined,
        ownerId: uid,
        visibility,
        collectionId,
        maxRows,
        massage,
      });
      if (visibility === 'shared' && shareWithUserIds.length > 0) {
        upsertSourceListShares(
          uid,
          result.sourceBatch,
          shareWithUserIds.map((userId) => ({ userId, permission: 'remix' })),
          false
        );
      }
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Local import failed.' });
    }
  });

  const EXPORT_ACCESSIBLE_WHERE = `
    r.visibility = 'public' OR r.owner_id = ?
    OR (r.visibility = 'shared' AND EXISTS (SELECT 1 FROM recipe_shares rs WHERE rs.recipe_id = r.id AND rs.shared_with_user_id = ?))
    OR (r.visibility = 'shared' AND r.collection_id IS NOT NULL AND EXISTS (SELECT 1 FROM collection_shares cs WHERE cs.collection_id = r.collection_id AND cs.shared_with_user_id = ?))
    OR (r.visibility = 'shared' AND r.source_batch != '' AND EXISTS (SELECT 1 FROM source_list_shares sls WHERE sls.owner_id = r.owner_id AND sls.source_batch = r.source_batch AND sls.shared_with_user_id = ?))
  `;

  function countExportableRecipes(uid: number | undefined, scope: 'mine' | 'accessible'): number {
    if (scope === 'mine' && uid) {
      return (db.prepare('SELECT COUNT(*) as c FROM recipes WHERE owner_id = ?').get(uid) as { c: number }).c;
    }
    if (uid) {
      return (
        db.prepare(`SELECT COUNT(*) as c FROM recipes r WHERE ${EXPORT_ACCESSIBLE_WHERE}`).get(uid, uid, uid, uid) as {
          c: number;
        }
      ).c;
    }
    return (db.prepare("SELECT COUNT(*) as c FROM recipes WHERE visibility = 'public'").get() as { c: number }).c;
  }

  // Dedicated read-only SQLite WAL reader per streaming export so the primary db handle
  // is NEVER blocked by an open .iterate() cursor while streaming 668k–4M+ rows.
  function openExportReadCursor(uid: number | undefined, scope: 'mine' | 'accessible') {
    const readDb = new Database(storagePaths.dbPath, { readonly: true, fileMustExist: true });
    readDb.pragma('busy_timeout = 10000');
    let closed = false;
    let iterator: IterableIterator<Record<string, unknown>> | null = null;

    const close = () => {
      if (closed) return;
      closed = true;
      try {
        iterator?.return?.();
      } catch {
        // ignore iterator cleanup errors
      }
      try {
        readDb.close();
      } catch {
        // ignore close errors
      }
    };

    try {
      let totalCount = 0;
      if (scope === 'mine' && uid) {
        totalCount = (
          readDb.prepare('SELECT COUNT(*) as c FROM recipes WHERE owner_id = ?').get(uid) as { c: number }
        ).c;
        iterator = readDb
          .prepare('SELECT * FROM recipes WHERE owner_id = ? ORDER BY id ASC')
          .iterate(uid) as IterableIterator<Record<string, unknown>>;
      } else if (uid) {
        totalCount = (
          readDb
            .prepare(`SELECT COUNT(*) as c FROM recipes r WHERE ${EXPORT_ACCESSIBLE_WHERE}`)
            .get(uid, uid, uid, uid) as { c: number }
        ).c;
        iterator = readDb
          .prepare(`SELECT r.* FROM recipes r WHERE ${EXPORT_ACCESSIBLE_WHERE} ORDER BY r.id ASC`)
          .iterate(uid, uid, uid, uid) as IterableIterator<Record<string, unknown>>;
      } else {
        totalCount = (
          readDb.prepare("SELECT COUNT(*) as c FROM recipes WHERE visibility = 'public'").get() as { c: number }
        ).c;
        iterator = readDb
          .prepare("SELECT * FROM recipes WHERE visibility = 'public' ORDER BY id ASC")
          .iterate() as IterableIterator<Record<string, unknown>>;
      }

      return { totalCount, iterator, close };
    } catch (err) {
      close();
      throw err;
    }
  }

  // Single-use 90-second download tickets so browsers can stream multi-GB .sql/.sql.gz/.jsonl/.db
  // straight to the user's PC Downloads folder without buffering in JS memory or putting JWTs in URLs.
  type ExportFormat = 'sql' | 'sql.gz' | 'mysql' | 'jsonl' | 'db' | 'saved_file';
  interface ExportTicket {
    userId?: number;
    format: ExportFormat;
    scope: 'mine' | 'accessible';
    filename: string;
    savedFilename?: string;
    expiresAt: number;
  }
  const exportTickets = new Map<string, ExportTicket>();

  function pruneExpiredExportTickets() {
    const now = Date.now();
    for (const [k, v] of exportTickets.entries()) {
      if (v.expiresAt < now) exportTickets.delete(k);
    }
  }

  app.post('/api/local/export/ticket', (req, res) => {
    pruneExpiredExportTickets();
    const uid = req.user?.id;
    const rawFmt = String(req.body?.format || 'sql');
    const format: ExportFormat =
      rawFmt === 'sql.gz' ||
      rawFmt === 'mysql' ||
      rawFmt === 'jsonl' ||
      rawFmt === 'db' ||
      rawFmt === 'saved_file'
        ? rawFmt
        : 'sql';
    const scope: 'mine' | 'accessible' = req.body?.scope === 'mine' && uid ? 'mine' : 'accessible';

    if ((format === 'db' || format === 'saved_file') && !uid) {
      res.status(401).json({ error: 'Sign in required to download full SQLite or saved export files.' });
      return;
    }

    let filename = '';
    let savedFilename: string | undefined;
    let recordCount = 0;

    if (format === 'saved_file') {
      const requested = String(req.body?.savedFilename || '').trim();
      if (!requested) {
        res.status(400).json({ error: 'savedFilename is required.' });
        return;
      }
      try {
        const resolved = resolveConfinedPath(storagePaths.exportsDir, requested);
        if (!fs.existsSync(resolved)) {
          res.status(404).json({ error: 'Saved export file not found.' });
          return;
        }
        savedFilename = path.basename(resolved);
        filename = savedFilename;
      } catch {
        res.status(400).json({ error: 'Invalid export filename.' });
        return;
      }
    } else {
      const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      if (format === 'db') {
        filename = `foodcraft_sqlite_${timestamp}.db`;
        recordCount = (db.prepare('SELECT COUNT(*) as c FROM recipes').get() as { c: number }).c;
      } else if (format === 'mysql') {
        filename = `foodcraft_mysql_${scope}_${timestamp}.sql`;
        recordCount = countExportableRecipes(uid, scope);
      } else {
        const ext = format === 'sql.gz' ? 'sql.gz' : format;
        filename = `foodcraft_${scope}_${timestamp}.${ext}`;
        recordCount = countExportableRecipes(uid, scope);
      }
    }

    const ticket = crypto.randomBytes(24).toString('hex');
    exportTickets.set(ticket, {
      userId: uid,
      format,
      scope,
      filename,
      savedFilename,
      expiresAt: Date.now() + 90_000,
    });

    res.json({
      ticket,
      filename,
      format,
      recordCount,
      downloadUrl: `/api/local/export/stream?ticket=${encodeURIComponent(ticket)}`,
    });
  });

  app.get('/api/local/export/stream', async (req, res) => {
    pruneExpiredExportTickets();
    const ticketId = String(req.query.ticket || '').trim();
    const ticket = ticketId ? exportTickets.get(ticketId) : undefined;
    if (!ticket || ticket.expiresAt < Date.now()) {
      res.status(403).json({ error: 'Download ticket expired or invalid. Please click Download again.' });
      return;
    }
    exportTickets.delete(ticketId);

    const safeName = ticket.filename.replace(/["\r\n]/g, '_');

    try {
      if (ticket.format === 'saved_file' && ticket.savedFilename) {
        const fullPath = resolveConfinedPath(storagePaths.exportsDir, ticket.savedFilename);
        const stat = fs.statSync(fullPath);
        res.setHeader('Content-Type', 'application/octet-stream');
        res.setHeader('Content-Length', String(stat.size));
        res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
        res.setHeader('Cache-Control', 'no-store');
        const readStream = fs.createReadStream(fullPath, { highWaterMark: 1024 * 1024 });
        readStream.on('error', () => {
          if (!res.headersSent) res.status(500).end();
          else res.end();
        });
        readStream.pipe(res);
        return;
      }

      if (ticket.format === 'db') {
        // Produce a clean hot SQLite snapshot file so WAL changes are fully included
        const tempSnap = resolveConfinedPath(
          storagePaths.exportsDir,
          `.tmp_snapshot_${Date.now()}_${crypto.randomBytes(4).toString('hex')}.db`
        );
        try {
          await db.backup(tempSnap);
          const stat = fs.statSync(tempSnap);
          res.setHeader('Content-Type', 'application/x-sqlite3');
          res.setHeader('Content-Length', String(stat.size));
          res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
          res.setHeader('Cache-Control', 'no-store');
          const readStream = fs.createReadStream(tempSnap, { highWaterMark: 1024 * 1024 });
          const cleanupSnap = () => {
            fs.unlink(tempSnap, () => {});
          };
          res.on('close', cleanupSnap);
          res.on('finish', cleanupSnap);
          readStream.on('error', () => {
            cleanupSnap();
            if (!res.headersSent) res.status(500).end();
            else res.end();
          });
          readStream.pipe(res);
        } catch (err) {
          fs.unlink(tempSnap, () => {});
          throw err;
        }
        return;
      }

      const cursor = openExportReadCursor(ticket.userId, ticket.scope);
      let aborted = false;
      req.on('close', () => {
        aborted = true;
      });

      const isGzip = ticket.format === 'sql.gz';
      const innerFmt: 'sql' | 'mysql' | 'jsonl' =
        ticket.format === 'jsonl' ? 'jsonl' : ticket.format === 'mysql' ? 'mysql' : 'sql';

      res.setHeader(
        'Content-Type',
        isGzip
          ? 'application/gzip'
          : innerFmt === 'jsonl'
          ? 'application/x-ndjson; charset=utf-8'
          : 'application/sql; charset=utf-8'
      );
      res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Export-Total-Rows', String(cursor.totalCount));

      try {
        if (isGzip) {
          const gzip = zlib.createGzip({ level: 6 });
          gzip.pipe(res);
          await streamExportRecipesToWritable({
            writable: gzip,
            format: 'sql',
            rowsIterator: cursor.iterator,
            totalCount: cursor.totalCount,
            isAborted: () => aborted,
          });
          gzip.end();
        } else {
          await streamExportRecipesToWritable({
            writable: res,
            format: innerFmt,
            rowsIterator: cursor.iterator,
            totalCount: cursor.totalCount,
            isAborted: () => aborted,
          });
          res.end();
        }
      } finally {
        cursor.close();
      }
    } catch (err) {
      if (!res.headersSent) {
        res.status(500).json({ error: err instanceof Error ? err.message : 'Streaming export failed.' });
      } else {
        res.end();
      }
    }
  });

  // Streaming portable .sql / .sql.gz / .jsonl export (supports direct stream OR writing to <FOODCRAFT_DATA_DIR>/exports/)
  app.get('/api/local/export', async (req, res) => {
    const uid = req.user?.id;
    const rawFmt = String(req.query.format || 'sql');
    const isGzip = rawFmt === 'sql.gz';
    const format: 'sql' | 'mysql' | 'jsonl' =
      rawFmt === 'jsonl' ? 'jsonl' : rawFmt === 'mysql' ? 'mysql' : 'sql';
    const scope: 'mine' | 'accessible' = req.query.scope === 'mine' && uid ? 'mine' : 'accessible';
    const saveToDisk = req.query.saveToDisk === '1';

    if (saveToDisk && !uid) {
      res.status(401).json({ error: 'Sign in required to write export files to local disk.' });
      return;
    }

    const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const filename =
      format === 'mysql'
        ? `foodcraft_mysql_${scope}_${timestamp}.sql`
        : `foodcraft_${scope}_${timestamp}.${isGzip ? 'sql.gz' : format}`;

    const cursor = openExportReadCursor(uid, scope);
    try {
      if (saveToDisk) {
        const target = resolveConfinedPath(storagePaths.exportsDir, filename);
        const fileStream = fs.createWriteStream(target, { highWaterMark: 1024 * 1024 });

        if (isGzip) {
          const gzip = zlib.createGzip({ level: 6 });
          gzip.pipe(fileStream);
          const { rowsWritten } = await streamExportRecipesToWritable({
            writable: gzip,
            format: 'sql',
            rowsIterator: cursor.iterator,
            totalCount: cursor.totalCount,
          });
          await new Promise<void>((resolve, reject) => {
            fileStream.once('finish', resolve);
            fileStream.once('error', reject);
            gzip.end();
          });
          const sizeBytes = fs.statSync(target).size;
          res.json({ saved: true, filename, path: target, recordCount: rowsWritten, sizeBytes });
          return;
        }

        const { rowsWritten } = await streamExportRecipesToWritable({
          writable: fileStream,
          format,
          rowsIterator: cursor.iterator,
          totalCount: cursor.totalCount,
        });
        await new Promise<void>((resolve, reject) => {
          fileStream.once('finish', resolve);
          fileStream.once('error', reject);
          fileStream.end();
        });
        const sizeBytes = fs.statSync(target).size;
        res.json({ saved: true, filename, path: target, recordCount: rowsWritten, sizeBytes });
        return;
      }

      let aborted = false;
      req.on('close', () => {
        aborted = true;
      });
      res.setHeader(
        'Content-Type',
        isGzip
          ? 'application/gzip'
          : format === 'jsonl'
          ? 'application/x-ndjson; charset=utf-8'
          : 'application/sql; charset=utf-8'
      );
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.setHeader('Cache-Control', 'no-store');

      if (isGzip) {
        const gzip = zlib.createGzip({ level: 6 });
        gzip.pipe(res);
        await streamExportRecipesToWritable({
          writable: gzip,
          format: 'sql',
          rowsIterator: cursor.iterator,
          totalCount: cursor.totalCount,
          isAborted: () => aborted,
        });
        gzip.end();
      } else {
        await streamExportRecipesToWritable({
          writable: res,
          format,
          rowsIterator: cursor.iterator,
          totalCount: cursor.totalCount,
          isAborted: () => aborted,
        });
        res.end();
      }
    } catch (err) {
      if (!res.headersSent) {
        res.status(500).json({ error: err instanceof Error ? err.message : 'Export failed.' });
      } else {
        res.end();
      }
    } finally {
      cursor.close();
    }
  });

  app.get('/api/local/schema.sql', (_req, res) => {
    const schemaPath = path.resolve(process.cwd(), 'db', 'schema.sql');
    res.setHeader('Content-Type', 'application/sql');
    res.setHeader('Content-Disposition', 'attachment; filename="foodcraft_schema.sql"');
    res.send(fs.readFileSync(schemaPath, 'utf-8'));
  });

  app.get('/api/local/sample/:format', (req, res) => {
    const fmt = req.params.format === 'jsonl' ? 'jsonl' : 'csv';
    if (fmt === 'jsonl') {
      res.setHeader('Content-Type', 'application/x-ndjson');
      res.setHeader('Content-Disposition', 'attachment; filename="sample_foodcraft_test.jsonl"');
      res.send(SAMPLE_TEST_JSONL);
      return;
    }
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', 'attachment; filename="sample_recipenlg_test.csv"');
    res.send(SAMPLE_TEST_CSV);
  });

  // =========================================================================
  // HEALTH CHECK, SELF-HOSTING DEPLOYMENT SCRIPTS & MYSQL / MARIADB BRIDGE
  // =========================================================================

  app.get('/api/health', (_req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    try {
      const count = (db.prepare('SELECT COUNT(*) as c FROM recipes').get() as { c: number }).c;
      res.json({
        status: 'ok',
        uptimeSec: Math.round(process.uptime()),
        dbEngine: (process.env.DB_ENGINE || 'sqlite').toLowerCase() === 'mysql' ? 'mysql' : 'sqlite',
        recipeCount: count,
      });
    } catch {
      res.status(503).json({ status: 'degraded' });
    }
  });

  app.get('/api/deploy/environment', (_req, res) => {
    res.json(detectRuntimeEnvironment(storagePaths, PORT));
  });

  app.get('/api/deploy/script/:id', (req, res) => {
    const id = String(req.params.id || '').trim();
    const resolved = getDeployScriptById(id);
    if (!resolved) {
      res.status(404).json({ error: 'Deployment script not found.' });
      return;
    }
    const content = fs.readFileSync(resolved.fullPath, 'utf-8');
    const safeFilename = resolved.descriptor.filename.replace(/["\r\n]/g, '_');
    res.setHeader('Content-Type', resolved.descriptor.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${safeFilename}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(content);
  });

  app.get('/api/deploy/cli-importer', (req, res) => {
    const rawTarget = String(req.query.target || 'powershell').toLowerCase().trim();
    const target = ['powershell', 'cmd', 'qnap_php', 'qnap_sh'].includes(rawTarget) ? rawTarget : 'powershell';
    const rawVis = String(req.query.visibility || 'private').toLowerCase().trim();
    const vis = ['private', 'shared', 'public'].includes(rawVis) ? rawVis : 'private';
    const rawDedupe = String(req.query.dedupe || 'exact_hash').toLowerCase().trim();
    const dedupe = ['exact_hash', 'ingredients', 'strict_title', 'allow_all'].includes(rawDedupe) ? rawDedupe : 'exact_hash';
    const turbo = String(req.query.turbo ?? '1') !== '0';
    const chunkSize = Math.max(100, Math.min(2000, Number(req.query.chunkSize || 1000) || 1000));
    const csvHint = String(req.query.csvPath || 'RecipeNLG_dataset.csv').replace(/[^a-zA-Z0-9._:/\\ -]/g, '').trim() || 'RecipeNLG_dataset.csv';
    const batchHint = String(req.query.batch || path.basename(csvHint)).replace(/[^a-zA-Z0-9._ -]/g, '').trim() || 'CLI Bulk Import';

    const hostHeader = String(req.headers.host || `localhost:${PORT}`).replace(/[^a-zA-Z0-9.:-]/g, '');
    const proto = req.protocol === 'https' ? 'https' : 'http';
    const baseUrl = `${proto}://${hostHeader}`;
    const dbHost = String(process.env.MYSQL_HOST || '192.168.43.8').replace(/[^a-zA-Z0-9._-]/g, '');
    const dbPort = Number(process.env.MYSQL_PORT || 3307) || 3307;
    const dbName = String(process.env.MYSQL_DATABASE || 'foodcraft').replace(/[^a-zA-Z0-9_]/g, '');
    const dbUser = String(process.env.MYSQL_USER || 'foodcraft').replace(/[^a-zA-Z0-9._-]/g, '');
    const usernameHint = (req.user?.username || 'xoxide101').replace(/[^a-zA-Z0-9._-]/g, '');

    let filename = 'foodcraft-import.ps1';
    let script = '';
    if (target === 'powershell') {
      filename = 'foodcraft-import.ps1';
      script = [
        `<# FoodCraft Background PowerShell CSV Importer`,
        `   Connected Target : ${baseUrl}`,
        `   Database Target  : ${dbUser}@${dbHost}:${dbPort}/${dbName}`,
        `   Security         : Prompts securely at runtime (or reads $env:FOODCRAFT_PASS). No passwords embedded.`,
        `#>`,
        `param(`,
        `  [string]$CsvPath = "${csvHint}",`,
        `  [string]$ServerUrl = "${baseUrl}",`,
        `  [string]$Username = "${usernameHint}",`,
        `  [string]$Visibility = "${vis}",`,
        `  [string]$DedupeMode = "${dedupe}",`,
        `  [string]$SourceBatch = "${batchHint}",`,
        `  [int]$ChunkSize = ${chunkSize},`,
        `  [int]$StartRow = 0,`,
        `  [bool]$Turbo = ${turbo ? '$true' : '$false'},`,
        `  [switch]$Background`,
        `)`,
        `$ErrorActionPreference = "Stop"`,
        `Add-Type -AssemblyName Microsoft.VisualBasic`,
        `if ($Background) {`,
        `  $log = Join-Path $PSScriptRoot ("foodcraft-import-" + (Get-Date -Format "yyyyMMdd-HHmmss") + ".log")`,
        `  Start-Process powershell.exe -WindowStyle Minimized -RedirectStandardOutput $log -ArgumentList @("-NoProfile","-ExecutionPolicy","Bypass","-File",$PSCommandPath,"-CsvPath",$CsvPath,"-ServerUrl",$ServerUrl,"-Username",$Username,"-Visibility",$Visibility,"-DedupeMode",$DedupeMode,"-SourceBatch",$SourceBatch,"-ChunkSize",$ChunkSize,"-StartRow",$StartRow,"-Turbo:$Turbo")`,
        `  Write-Host "Started in background. Live log: $log"; exit 0`,
        `}`,
        `if (-not (Test-Path -LiteralPath $CsvPath)) { $CsvPath = Read-Host "Full path to CSV file" }`,
        `$plainPass = $env:FOODCRAFT_PASS`,
        `if (-not $plainPass) { $s = Read-Host "Password for @$Username" -AsSecureString; $b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s); try { $plainPass = [Runtime.InteropServices.Marshal]::PtrToStringAuto($b) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b) } }`,
        `$ServerUrl = $ServerUrl.TrimEnd('/')`,
        `$login = Invoke-RestMethod -Uri "$ServerUrl/api/auth/login" -Method POST -ContentType "application/json" -Body (@{ username=$Username; password=$plainPass } | ConvertTo-Json)`,
        `$plainPass = $null; $hdr = @{ Authorization = "Bearer $($login.token)" }`,
        `if ($Turbo) { Invoke-RestMethod -Uri "$ServerUrl/api/import/turbo/begin" -Method POST -Headers $hdr -ContentType "application/json" -Body "{}" | Out-Null }`,
        `$p = New-Object Microsoft.VisualBasic.FileIO.TextFieldParser($CsvPath, [Text.Encoding]::UTF8); $p.HasFieldsEnclosedInQuotes = $true; $p.SetDelimiters(",")`,
        `try {`,
        `  $cols = $p.ReadFields(); $row = 0; $chunk = New-Object Collections.Generic.List[object]`,
        `  while (-not $p.EndOfData) {`,
        `    $f = $p.ReadFields(); $row++; if ($row -le $StartRow) { continue }`,
        `    $o = @{}; for ($i=0; $i -lt $cols.Length -and $i -lt $f.Length; $i++) { if ($cols[$i].Trim()) { $o[$cols[$i].Trim()] = $f[$i] } }`,
        `    $chunk.Add($o)`,
        `    if ($chunk.Count -ge $ChunkSize) {`,
        `      $r = Invoke-RestMethod -Uri "$ServerUrl/api/recipes/bulk" -Method POST -Headers $hdr -ContentType "application/json; charset=utf-8" -Body ([Text.Encoding]::UTF8.GetBytes((@{ recipes=$chunk; visibility=$Visibility; sourceBatch=$SourceBatch; dedupeMode=$DedupeMode; turbo=$Turbo } | ConvertTo-Json -Depth 6 -Compress)))`,
        `      Write-Host ("Row {0:N0} | Inserted +{1} | Skipped {2}" -f $row, $r.inserted, $r.duplicatesSkipped); $chunk.Clear()`,
        `    }`,
        `  }`,
        `  if ($chunk.Count -gt 0) { Invoke-RestMethod -Uri "$ServerUrl/api/recipes/bulk" -Method POST -Headers $hdr -ContentType "application/json; charset=utf-8" -Body ([Text.Encoding]::UTF8.GetBytes((@{ recipes=$chunk; visibility=$Visibility; sourceBatch=$SourceBatch; dedupeMode=$DedupeMode; turbo=$Turbo } | ConvertTo-Json -Depth 6 -Compress))) | Out-Null }`,
        `} finally {`,
        `  $p.Close()`,
        `  if ($Turbo) { Invoke-RestMethod -Uri "$ServerUrl/api/import/turbo/end" -Method POST -Headers $hdr -ContentType "application/json" -Body "{}" | Out-Null }`,
        `}`,
      ].join('\n');
    } else if (target === 'cmd') {
      filename = 'foodcraft-import.bat';
      script = [
        `@echo off`,
        `title FoodCraft Background Importer (${dbHost}:${dbPort}/${dbName})`,
        `set "CSV_PATH=%~1"`,
        `if "%CSV_PATH%"=="" set /p CSV_PATH=CSV file path [${csvHint}]: `,
        `if "%CSV_PATH%"=="" set "CSV_PATH=${csvHint}"`,
        `set /p START_ROW=Start row offset [0]: `,
        `if "%START_ROW%"=="" set "START_ROW=0"`,
        `start "FoodCraft Importer" /MIN powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0foodcraft-import.ps1" -CsvPath "%CSV_PATH%" -StartRow %START_ROW% -Visibility "${vis}" -DedupeMode "${dedupe}" -ChunkSize ${chunkSize} -Turbo:${turbo ? '$true' : '$false'}`,
        `echo Started in minimized background window!`,
      ].join('\r\n');
    } else if (target === 'qnap_sh') {
      filename = 'run-import-qnap.sh';
      script = [
        `#!/bin/sh`,
        `# FoodCraft QNAP / Linux Background MariaDB Turbo Importer Wrapper`,
        `# Target: ${dbUser}@${dbHost}:${dbPort}/${dbName} (reads local foodcraft.config.php)`,
        `CSV_FILE="\${1:-./data/imports/${csvHint}}"`,
        `START_ROW="\${2:-0}"`,
        `LOG_FILE="./data/exports/cli_import_$(date +%Y%m%d_%H%M%S).log"`,
        `mkdir -p ./data/exports`,
        `nohup php ./foodcraft-cli-import.php --file="$CSV_FILE" --start-row="$START_ROW" --visibility="${vis}" --dedupe="${dedupe}" --batch="${batchHint}" --chunk=${chunkSize} ${turbo ? '--turbo' : '--no-turbo'} > "$LOG_FILE" 2>&1 &`,
        `echo "Running in background (PID $!). Watch log: tail -f \\"$LOG_FILE\\""`,
      ].join('\n');
    } else {
      filename = 'foodcraft-cli-import.php';
      script = `<?php\n// Deploy to your QNAP Apache/PHP server beside foodcraft.config.php and download the full PHP CLI Turbo importer directly from your live QNAP FoodCraft instance.\n// Target DB: ${dbUser}@${dbHost}:${dbPort}/${dbName}\n`;
    }

    if (req.query.download === '1') {
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.send(script);
      return;
    }

    res.json({
      target,
      filename,
      serverUrl: baseUrl,
      dbSummary: `${dbUser}@${dbHost}:${dbPort}/${dbName}`,
      downloadUrl: `/api/deploy/cli-importer?target=${encodeURIComponent(target)}&download=1`,
      content: script,
    });
  });

  app.post('/api/deploy/mysql/test', requireAuth, async (req, res) => {
    if (req.user!.role !== 'owner') {
      res.status(403).json({ error: 'Owner account required to test database server connections.' });
      return;
    }
    try {
      const result = await testMysqlConnection({
        host: req.body?.host,
        port: req.body?.port,
        database: req.body?.database,
        user: req.body?.user,
        password: req.body?.password,
      });
      res.status(result.ok ? 200 : 400).json(result);
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Invalid MySQL/MariaDB settings.',
      });
    }
  });

  app.post('/api/deploy/mysql/init-schema', requireAuth, async (req, res) => {
    if (req.user!.role !== 'owner') {
      res.status(403).json({ error: 'Owner account required to initialize MySQL/MariaDB schema.' });
      return;
    }
    try {
      const result = await initMysqlSchema({
        host: req.body?.host,
        port: req.body?.port,
        database: req.body?.database,
        user: req.body?.user,
        password: req.body?.password,
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to initialize MySQL/MariaDB schema.',
      });
    }
  });

  app.post('/api/deploy/check-paths', requireAuth, (req, res) => {
    if (req.user!.role !== 'owner') {
      res.status(403).json({ error: 'Owner account required to inspect server configuration paths.' });
      return;
    }
    const result = checkConfigurationPaths({
      dataDir: typeof req.body?.dataDir === 'string' ? req.body.dataDir : undefined,
      hostVolumeDir: typeof req.body?.hostVolumeDir === 'string' ? req.body.hostVolumeDir : undefined,
    });
    res.json(result);
  });

  // =========================================================================
  // VITE DEV MIDDLEWARE / PRODUCTION STATIC ASSETS
  // =========================================================================

  const distDir = path.resolve(process.cwd(), 'dist');
  const distIndex = path.join(distDir, 'index.html');
  const useStaticDist = process.env.NODE_ENV === 'production' && fs.existsSync(distIndex);

  if (!useStaticDist) {
    if (process.env.NODE_ENV === 'production') {
      console.warn('dist/index.html not found — falling back to Vite dev middleware. Run "npm run build" for production static assets.');
    }
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(distIndex);
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(
      `FoodCraft running on http://0.0.0.0:${PORT} (SQLite DB: ${storagePaths.dbPath})`
    );
  });
}

startServer().catch((err) => {
  console.error('Failed to start FoodCraft server:', err);
  process.exit(1);
});
