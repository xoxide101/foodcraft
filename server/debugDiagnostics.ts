import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import { db, storagePaths } from './db.ts';
import type {
  DebugEventLevel,
  DebugOverviewResponse,
  DebugRunSummary,
  DedupeMode,
} from '../src/types.ts';

const MAX_PROBLEM_EVENTS_PER_RUN = 45;
const MAX_SECTION_EVENTS_PER_RUN = 60;

export function generateDebugRunUid(): string {
  const now = new Date();
  const stamp = [
    now.getUTCFullYear(),
    String(now.getUTCMonth() + 1).padStart(2, '0'),
    String(now.getUTCDate()).padStart(2, '0'),
    '-',
    String(now.getUTCHours()).padStart(2, '0'),
    String(now.getUTCMinutes()).padStart(2, '0'),
    String(now.getUTCSeconds()).padStart(2, '0'),
  ].join('');
  const rand = crypto.randomBytes(2).toString('hex').toUpperCase();
  return `RUN-${stamp}-${rand}`;
}

export function startDebugRun(params: {
  ownerId: number | null;
  sourceKind: 'browser_upload' | 'google_drive' | 'local_disk';
  filename: string;
  format: string;
  fileSizeBytes?: number;
  detectedDelimiter?: string;
  detectedColumns?: string[];
  columnMap?: Record<string, unknown>;
  massageOptions?: Record<string, unknown>;
  dedupeMode?: DedupeMode;
  rowLimit?: number;
}): string {
  const runUid = generateDebugRunUid();
  db.prepare(
    `INSERT INTO import_debug_runs (
      run_uid, owner_id, source_kind, filename, format, file_size_bytes,
      detected_delimiter, detected_columns_json, column_map_json, massage_options_json,
      dedupe_mode, row_limit, status
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'running')`
  ).run(
    runUid,
    params.ownerId,
    params.sourceKind,
    params.filename.slice(0, 240),
    params.format.slice(0, 24),
    Math.max(0, Number(params.fileSizeBytes || 0)),
    String(params.detectedDelimiter || '').slice(0, 16),
    JSON.stringify((params.detectedColumns || []).slice(0, 80)),
    JSON.stringify(params.columnMap || {}),
    JSON.stringify(params.massageOptions || {}),
    params.dedupeMode || 'exact_hash',
    Math.max(0, Number(params.rowLimit || 0))
  );

  recordDebugEvent({
    runUid,
    level: 'start',
    category: 'lifecycle',
    chunkIndex: 0,
    rowOffset: 0,
    message: `Started ${params.sourceKind.replace('_', ' ')} import of "${params.filename}" (${params.format.toUpperCase() || 'unknown'}).`,
    detail: {
      fileSizeBytes: params.fileSizeBytes || 0,
      delimiter: params.detectedDelimiter || 'auto',
      detectedColumnsCount: (params.detectedColumns || []).length,
      detectedColumns: (params.detectedColumns || []).slice(0, 25),
      dedupeMode: params.dedupeMode || 'exact_hash',
      rowLimit: params.rowLimit || 0,
    },
  });

  // Warn immediately if someone tries a giant single-array .json file
  if (
    params.format.toLowerCase() === 'json' &&
    (params.fileSizeBytes || 0) > 100 * 1024 * 1024
  ) {
    recordDebugEvent({
      runUid,
      level: 'warn',
      category: 'performance',
      chunkIndex: 0,
      rowOffset: 0,
      message:
        'Large .json file (>100 MB) detected: standard JSON arrays load entirely into memory. Prefer streaming .csv or .jsonl for 2.5 GB archives.',
      detail: { fileSizeBytes: params.fileSizeBytes },
    });
  }

  return runUid;
}

export function recordDebugEvent(params: {
  runUid: string;
  level: DebugEventLevel;
  category: string;
  chunkIndex?: number;
  rowOffset?: number;
  message: string;
  detail?: Record<string, unknown>;
}): void {
  try {
    if (params.level === 'warn' || params.level === 'error') {
      const existingProblems = (
        db
          .prepare(
            "SELECT COUNT(*) as c FROM import_debug_events WHERE run_uid = ? AND level IN ('warn', 'error')"
          )
          .get(params.runUid) as { c: number }
      ).c;
      if (existingProblems >= MAX_PROBLEM_EVENTS_PER_RUN) {
        return;
      }
    } else if (params.level === 'section') {
      const existingSections = (
        db
          .prepare(
            "SELECT COUNT(*) as c FROM import_debug_events WHERE run_uid = ? AND level = 'section'"
          )
          .get(params.runUid) as { c: number }
      ).c;
      if (existingSections >= MAX_SECTION_EVENTS_PER_RUN) {
        return;
      }
    }

    db.prepare(
      `INSERT INTO import_debug_events (run_uid, level, category, chunk_index, row_offset, message, detail_json)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(
      params.runUid,
      params.level,
      params.category.slice(0, 40),
      Math.max(0, Number(params.chunkIndex || 0)),
      Math.max(0, Number(params.rowOffset || 0)),
      params.message.slice(0, 600),
      JSON.stringify(params.detail || {}).slice(0, 2000)
    );
  } catch {
    // Diagnostics must never crash an active import
  }
}

export function recordDebugChunk(params: {
  runUid: string;
  chunkIndex: number;
  rowOffset: number;
  rowsScanned: number;
  rowsInserted: number;
  duplicatesSkipped: number;
  exactDuplicates: number;
  ingredientDuplicates: number;
  titleDuplicates: number;
  rowsInvalid: number;
  problemCount: number;
  chunkMs: number;
  firstRowTitle?: string;
  lastRowTitle?: string;
  firstRecipeId?: number;
  lastRecipeId?: number;
  firstChecksum?: string;
  lastChecksum?: string;
  batchChecksum?: string;
}): void {
  try {
    const existing = db
      .prepare(
        'SELECT first_row_title, first_recipe_id, first_checksum, peak_chunk_ms, chunks_processed FROM import_debug_runs WHERE run_uid = ?'
      )
      .get(params.runUid) as
      | {
          first_row_title: string;
          first_recipe_id: number | null;
          first_checksum: string;
          peak_chunk_ms: number;
          chunks_processed: number;
        }
      | undefined;

    if (!existing) return;

    const nextFirstTitle = existing.first_row_title || params.firstRowTitle || '';
    const nextFirstId = existing.first_recipe_id ?? params.firstRecipeId ?? null;
    const nextFirstChecksum = existing.first_checksum || params.firstChecksum || '';
    const nextPeakMs = Math.max(existing.peak_chunk_ms || 0, Math.round(params.chunkMs));
    const nextChunks = (existing.chunks_processed || 0) + 1;

    db.prepare(
      `UPDATE import_debug_runs SET
        chunks_processed = chunks_processed + 1,
        rows_scanned = rows_scanned + ?,
        rows_inserted = rows_inserted + ?,
        duplicates_skipped = duplicates_skipped + ?,
        exact_duplicates = exact_duplicates + ?,
        ingredient_duplicates = ingredient_duplicates + ?,
        title_duplicates = title_duplicates + ?,
        rows_invalid = rows_invalid + ?,
        problem_count = problem_count + ?,
        first_row_title = ?,
        last_row_title = CASE WHEN ? != '' THEN ? ELSE last_row_title END,
        first_recipe_id = ?,
        last_recipe_id = CASE WHEN ? IS NOT NULL THEN ? ELSE last_recipe_id END,
        first_checksum = ?,
        last_checksum = CASE WHEN ? != '' THEN ? ELSE last_checksum END,
        batch_checksum = CASE WHEN ? != '' THEN ? ELSE batch_checksum END,
        peak_chunk_ms = ?
       WHERE run_uid = ?`
    ).run(
      params.rowsScanned,
      params.rowsInserted,
      params.duplicatesSkipped,
      params.exactDuplicates,
      params.ingredientDuplicates,
      params.titleDuplicates,
      params.rowsInvalid,
      params.problemCount,
      nextFirstTitle.slice(0, 220),
      (params.lastRowTitle || '').slice(0, 220),
      (params.lastRowTitle || '').slice(0, 220),
      nextFirstId,
      params.lastRecipeId ?? null,
      params.lastRecipeId ?? null,
      nextFirstChecksum,
      params.lastChecksum || '',
      params.lastChecksum || '',
      params.batchChecksum || '',
      params.batchChecksum || '',
      nextPeakMs,
      params.runUid
    );

    // Log section boundary checkpoints: every chunk for first 5 chunks, then every 5th chunk to stay lean on 2.5GB runs
    if (nextChunks <= 5 || nextChunks % 5 === 0) {
      const rowsPerSec =
        params.chunkMs > 0 ? Math.round((params.rowsScanned / params.chunkMs) * 1000) : params.rowsScanned;
      recordDebugEvent({
        runUid: params.runUid,
        level: 'section',
        category: 'lifecycle',
        chunkIndex: params.chunkIndex,
        rowOffset: params.rowOffset,
        message: `Section #${params.chunkIndex} (${params.rowsScanned} rows in ${Math.round(params.chunkMs)} ms · ${rowsPerSec.toLocaleString()} rows/s): +${params.rowsInserted} inserted, ${params.duplicatesSkipped} dupes, ${params.rowsInvalid} invalid.`,
        detail: {
          startTitle: params.firstRowTitle || null,
          endTitle: params.lastRowTitle || null,
          startId: params.firstRecipeId ?? null,
          endId: params.lastRecipeId ?? null,
          startCrc: params.firstChecksum || null,
          endCrc: params.lastChecksum || null,
          chunkMs: Math.round(params.chunkMs),
          rowsPerSec,
        },
      });
    }

    if (params.chunkMs >= 2500) {
      recordDebugEvent({
        runUid: params.runUid,
        level: 'warn',
        category: 'performance',
        chunkIndex: params.chunkIndex,
        rowOffset: params.rowOffset,
        message: `Slow section write detected (${Math.round(params.chunkMs)} ms for ${params.rowsScanned} rows). Consider running WAL Checkpoint & Optimize between large segments.`,
        detail: { chunkMs: Math.round(params.chunkMs), rowsScanned: params.rowsScanned },
      });
    }
  } catch {
    // Non-fatal
  }
}

export function finishDebugRun(params: {
  runUid: string;
  status: 'completed' | 'aborted' | 'failed';
  durationMs?: number;
  batchChecksum?: string;
  lastError?: string;
  extraNotes?: Record<string, unknown>;
}): void {
  try {
    const row = db
      .prepare('SELECT rows_scanned, rows_inserted, duplicates_skipped, rows_invalid, problem_count, started_at, first_row_title, last_row_title, first_recipe_id, last_recipe_id FROM import_debug_runs WHERE run_uid = ?')
      .get(params.runUid) as
      | {
          rows_scanned: number;
          rows_inserted: number;
          duplicates_skipped: number;
          rows_invalid: number;
          problem_count: number;
          started_at: string;
          first_row_title: string;
          last_row_title: string;
          first_recipe_id: number | null;
          last_recipe_id: number | null;
        }
      | undefined;

    if (!row) return;

    const computedDurationMs =
      params.durationMs && params.durationMs > 0
        ? Math.round(params.durationMs)
        : Math.max(1, Date.now() - Date.parse(row.started_at + 'Z'));
    const avgRowsPerSec =
      computedDurationMs > 0
        ? Math.round(((row.rows_scanned || row.rows_inserted) / computedDurationMs) * 10000) / 10
        : 0;

    db.prepare(
      `UPDATE import_debug_runs SET
        status = ?,
        ended_at = datetime('now'),
        duration_ms = ?,
        avg_rows_per_sec = ?,
        batch_checksum = CASE WHEN ? != '' THEN ? ELSE batch_checksum END,
        last_error = CASE WHEN ? != '' THEN ? ELSE last_error END
       WHERE run_uid = ?`
    ).run(
      params.status,
      computedDurationMs,
      avgRowsPerSec,
      params.batchChecksum || '',
      params.batchChecksum || '',
      (params.lastError || '').slice(0, 600),
      (params.lastError || '').slice(0, 600),
      params.runUid
    );

    recordDebugEvent({
      runUid: params.runUid,
      level: params.status === 'failed' ? 'error' : 'end',
      category: 'lifecycle',
      chunkIndex: 0,
      rowOffset: row.rows_scanned,
      message:
        params.status === 'failed'
          ? `Import failed after ${row.rows_scanned.toLocaleString()} rows: ${params.lastError || 'Unknown error'}`
          : `Import ${params.status} in ${(computedDurationMs / 1000).toFixed(2)}s (${avgRowsPerSec.toLocaleString()} rows/s): +${row.rows_inserted.toLocaleString()} inserted, ${row.duplicates_skipped.toLocaleString()} dupes, ${row.rows_invalid.toLocaleString()} invalid, ${row.problem_count.toLocaleString()} warnings.`,
      detail: {
        status: params.status,
        firstRowTitle: row.first_row_title || null,
        lastRowTitle: row.last_row_title || null,
        firstRecipeId: row.first_recipe_id,
        lastRecipeId: row.last_recipe_id,
        batchChecksum: params.batchChecksum || null,
        ...(params.extraNotes || {}),
      },
    });
  } catch {
    // Non-fatal
  }
}

function safeFileSize(p: string): number {
  try {
    return fs.statSync(p).size;
  } catch {
    return 0;
  }
}

function getDiskSpaceInfo(targetDir: string): {
  freeBytes: number | null;
  totalBytes: number | null;
} {
  try {
    const statfs = (fs as unknown as { statfsSync?: (p: string) => { bavail: number; blocks: number; bsize: number } })
      .statfsSync;
    if (typeof statfs === 'function') {
      const st = statfs(targetDir);
      return {
        freeBytes: st.bavail * st.bsize,
        totalBytes: st.blocks * st.bsize,
      };
    }
  } catch {
    // unsupported platform or restricted sandbox
  }
  return { freeBytes: null, totalBytes: null };
}

export function getDebugOverview(): DebugOverviewResponse {
  const sqliteVersion = (
    db.prepare('SELECT sqlite_version() as v').get() as { v: string }
  ).v;

  const pragmaVal = <T = string | number>(name: string): T => {
    const row = db.prepare(`PRAGMA ${name}`).get() as Record<string, T> | undefined;
    if (!row) return '' as unknown as T;
    return Object.values(row)[0];
  };

  const journalMode = String(pragmaVal('journal_mode') || 'wal');
  const synchronous = Number(pragmaVal('synchronous') ?? 1);
  const pageSize = Number(pragmaVal('page_size') ?? 4096);
  const pageCount = Number(pragmaVal('page_count') ?? 0);
  const freelistCount = Number(pragmaVal('freelist_count') ?? 0);
  const cacheSize = Number(pragmaVal('cache_size') ?? -2000);
  const tempStore = Number(pragmaVal('temp_store') ?? 0);
  const walAutocheckpoint = Number(pragmaVal('wal_autocheckpoint') ?? 1000);

  const dbBytes = safeFileSize(storagePaths.dbPath);
  const walBytes = safeFileSize(`${storagePaths.dbPath}-wal`);
  const shmBytes = safeFileSize(`${storagePaths.dbPath}-shm`);
  const disk = getDiskSpaceInfo(storagePaths.activeDataDir);

  const mem = process.memoryUsage();

  // Tables & row counts
  const tableRows = db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'recipes_fts_%' ORDER BY name ASC"
    )
    .all() as Array<{ name: string }>;

  const tables = tableRows.map((t) => {
    let rowCount = 0;
    try {
      rowCount = (db.prepare(`SELECT COUNT(*) as c FROM "${t.name.replace(/"/g, '')}"`).get() as { c: number }).c;
    } catch {
      rowCount = -1;
    }
    return { name: t.name, rowCount };
  });

  // Indexes
  const indexRows = db
    .prepare(
      "SELECT name, tbl_name as tableName, sql FROM sqlite_master WHERE type='index' AND name NOT LIKE 'sqlite_%' ORDER BY tbl_name, name"
    )
    .all() as Array<{ name: string; tableName: string; sql: string | null }>;

  const indexes = indexRows.map((idx) => ({
    name: idx.name,
    tableName: idx.tableName,
    unique: Boolean(idx.sql && /CREATE\s+UNIQUE\s+INDEX/i.test(idx.sql)),
  }));

  // Fingerprint & data quality summary in a single fast SQL scan
  const qualityRow = db
    .prepare(
      `SELECT
        COUNT(*) as totalRecipes,
        SUM(CASE WHEN recipe_uid != '' AND length(content_hash) = 64 AND length(ingredient_hash) = 32 AND length(title_hash) = 16 AND length(checksum) = 8 THEN 1 ELSE 0 END) as fullFingerprints,
        SUM(CASE WHEN recipe_uid = '' OR content_hash = '' OR checksum = '' THEN 1 ELSE 0 END) as missingFingerprints,
        SUM(CASE WHEN ingredients_json = '[]' OR trim(ingredients_json) = '' THEN 1 ELSE 0 END) as emptyIngredients,
        SUM(CASE WHEN instructions_json = '[]' OR trim(instructions_json) = '' THEN 1 ELSE 0 END) as emptyInstructions,
        SUM(CASE WHEN lower(trim(category)) = 'uncategorized' OR trim(category) = '' THEN 1 ELSE 0 END) as uncategorized,
        SUM(CASE WHEN length(trim(title)) < 3 THEN 1 ELSE 0 END) as shortTitles,
        AVG(length(ingredients_json) + length(instructions_json) + length(description) + length(title)) as avgPayloadBytes
       FROM recipes`
    )
    .get() as Record<string, number | null>;

  // Installed segments grouped by source_batch (shows exact start/end IDs & titles per imported file!)
  const segmentRows = db
    .prepare(
      `SELECT
        CASE WHEN trim(source_batch) = '' THEN '(Manual / Seeded)' ELSE source_batch END as segment,
        COUNT(*) as rowCount,
        MIN(id) as firstId,
        MAX(id) as lastId,
        SUM(CASE WHEN lower(trim(category)) = 'uncategorized' OR trim(category) = '' THEN 1 ELSE 0 END) as uncategorizedCount,
        MIN(created_at) as firstImportedAt,
        MAX(created_at) as lastImportedAt
       FROM recipes
       GROUP BY segment
       ORDER BY lastId DESC
       LIMIT 30`
    )
    .all() as Array<{
    segment: string;
    rowCount: number;
    firstId: number;
    lastId: number;
    uncategorizedCount: number;
    firstImportedAt: string;
    lastImportedAt: string;
  }>;

  const lookupTitleStmt = db.prepare('SELECT title, checksum FROM recipes WHERE id = ?');
  const segments = segmentRows.map((seg) => {
    const first = lookupTitleStmt.get(seg.firstId) as { title: string; checksum: string } | undefined;
    const last = lookupTitleStmt.get(seg.lastId) as { title: string; checksum: string } | undefined;
    return {
      segment: seg.segment,
      rowCount: seg.rowCount,
      firstId: seg.firstId,
      lastId: seg.lastId,
      firstTitle: first?.title || '',
      lastTitle: last?.title || '',
      firstChecksum: first?.checksum || '',
      lastChecksum: last?.checksum || '',
      uncategorizedCount: seg.uncategorizedCount,
      firstImportedAt: seg.firstImportedAt,
      lastImportedAt: seg.lastImportedAt,
    };
  });

  // Recent import debug runs + their timeline events
  const runRows = db
    .prepare('SELECT * FROM import_debug_runs ORDER BY id DESC LIMIT 20')
    .all() as Array<Record<string, unknown>>;

  const eventsStmt = db.prepare(
    'SELECT id, level, category, chunk_index, row_offset, message, detail_json, created_at FROM import_debug_events WHERE run_uid = ? ORDER BY id ASC LIMIT 120'
  );

  const runs: DebugRunSummary[] = runRows.map((r) => {
    const runUid = String(r.run_uid);
    const evRows = eventsStmt.all(runUid) as Array<Record<string, unknown>>;
    const safeJson = <T,>(raw: unknown, fb: T): T => {
      try {
        return JSON.parse(String(raw || '')) as T;
      } catch {
        return fb;
      }
    };
    return {
      id: Number(r.id),
      runUid,
      sourceKind: String(r.source_kind) as DebugRunSummary['sourceKind'],
      filename: String(r.filename),
      format: String(r.format || ''),
      fileSizeBytes: Number(r.file_size_bytes || 0),
      detectedDelimiter: String(r.detected_delimiter || ''),
      detectedColumns: safeJson<string[]>(r.detected_columns_json, []),
      columnMap: safeJson<Record<string, string>>(r.column_map_json, {}),
      massageOptions: safeJson<Record<string, unknown>>(r.massage_options_json, {}),
      dedupeMode: String(r.dedupe_mode || 'exact_hash') as DedupeMode,
      rowLimit: Number(r.row_limit || 0),
      status: String(r.status || 'completed') as DebugRunSummary['status'],
      startedAt: String(r.started_at),
      endedAt: r.ended_at ? String(r.ended_at) : null,
      durationMs: Number(r.duration_ms || 0),
      chunksProcessed: Number(r.chunks_processed || 0),
      rowsScanned: Number(r.rows_scanned || 0),
      rowsInserted: Number(r.rows_inserted || 0),
      duplicatesSkipped: Number(r.duplicates_skipped || 0),
      exactDuplicates: Number(r.exact_duplicates || 0),
      ingredientDuplicates: Number(r.ingredient_duplicates || 0),
      titleDuplicates: Number(r.title_duplicates || 0),
      rowsInvalid: Number(r.rows_invalid || 0),
      problemCount: Number(r.problem_count || 0),
      firstRowTitle: String(r.first_row_title || ''),
      lastRowTitle: String(r.last_row_title || ''),
      firstRecipeId: r.first_recipe_id ? Number(r.first_recipe_id) : null,
      lastRecipeId: r.last_recipe_id ? Number(r.last_recipe_id) : null,
      firstChecksum: String(r.first_checksum || ''),
      lastChecksum: String(r.last_checksum || ''),
      batchChecksum: String(r.batch_checksum || ''),
      avgRowsPerSec: Number(r.avg_rows_per_sec || 0),
      peakChunkMs: Number(r.peak_chunk_ms || 0),
      lastError: String(r.last_error || ''),
      events: evRows.map((ev) => ({
        id: Number(ev.id),
        level: String(ev.level) as DebugEventLevel,
        category: String(ev.category),
        chunkIndex: Number(ev.chunk_index || 0),
        rowOffset: Number(ev.row_offset || 0),
        message: String(ev.message),
        detail: safeJson<Record<string, unknown>>(ev.detail_json, {}),
        createdAt: String(ev.created_at),
      })),
    };
  });

  // 2.5 GB Scale Readiness Checks
  const readinessChecks: Array<{
    id: string;
    label: string;
    status: 'ok' | 'warn' | 'critical';
    detail: string;
  }> = [];

  const requiredIndexes = [
    'idx_recipes_uid',
    'idx_recipes_content_hash',
    'idx_recipes_ingredient_hash',
    'idx_recipes_title_hash',
    'idx_recipes_checksum',
    'idx_recipes_title_nocase',
    'idx_recipes_category',
  ];
  const presentIndexNames = new Set(indexes.map((i) => i.name));
  const missingIdx = requiredIndexes.filter((name) => !presentIndexNames.has(name));
  readinessChecks.push({
    id: 'indexes',
    label: 'Hash, Checksum, A–Z & Category Indexes',
    status: missingIdx.length === 0 ? 'ok' : 'warn',
    detail:
      missingIdx.length === 0
        ? `All ${requiredIndexes.length} core SQLite indexes + FTS5 are active for O(log N) duplicate lookups and sorting.`
        : `Missing indexes: ${missingIdx.join(', ')}`,
  });

  readinessChecks.push({
    id: 'wal_cache',
    label: 'SQLite WAL & Bulk Write Cache',
    status: journalMode.toLowerCase() === 'wal' && cacheSize <= -32000 ? 'ok' : 'warn',
    detail: `journal_mode=${journalMode.toUpperCase()}, synchronous=${synchronous}, cache_size=${cacheSize} (${cacheSize < 0 ? `${Math.abs(cacheSize / 1000).toFixed(0)} MB` : `${cacheSize} pages`}), WAL size=${(walBytes / (1024 * 1024)).toFixed(2)} MB.`,
  });

  if (disk.freeBytes !== null) {
    const freeGb = disk.freeBytes / (1024 * 1024 * 1024);
    readinessChecks.push({
      id: 'disk_space',
      label: 'Target Volume Free Space (2.5 GB Import Needs ~6–8 GB Headroom)',
      status: freeGb >= 8 ? 'ok' : freeGb >= 4 ? 'warn' : 'critical',
      detail: `${freeGb.toFixed(2)} GB free on ${storagePaths.activeDataDir} (a 2.5 GB raw CSV expands to ~4–6 GB in SQLite with FTS5 + hash indexes + WAL).`,
    });
  } else {
    readinessChecks.push({
      id: 'disk_space',
      label: 'Target Volume Storage Path',
      status: storagePaths.usingConfiguredDir ? 'ok' : 'warn',
      detail: storagePaths.usingConfiguredDir
        ? `Writing directly to configured folder ${storagePaths.activeDataDir}.`
        : `Sandbox preview uses ${storagePaths.activeDataDir} (not D:\\foodcraft). For the full 2.5 GB dataset, run locally on Windows targeting D:\\foodcraft\\imports\\.`,
    });
  }

  readinessChecks.push({
    id: 'auto_sort',
    label: 'On-Import Auto-Categorization & A–Z Indexing',
    status: 'ok',
    detail:
      'Recipes are auto-classified into Food Categories/Subcategories and indexed for 0–9/A–Z + FTS5 DURING import. Run the Category Sorter afterward only to refine Uncategorized items or custom categories.',
  });

  readinessChecks.push({
    id: 'ingest_path',
    label: 'Recommended 2.5 GB Ingest Path',
    status: 'ok',
    detail:
      'Use streaming .csv/.jsonl (2 MB slices / 500–2,000-row WAL transactions) or drop directly into D:\\foodcraft\\imports\\ for disk-speed streaming. Avoid single-array .json files > 100 MB.',
  });

  return {
    generatedAt: new Date().toISOString(),
    database: {
      sqliteVersion,
      dbPath: storagePaths.dbPath,
      activeDataDir: storagePaths.activeDataDir,
      configuredDataDir: storagePaths.configuredDataDir,
      usingConfiguredDir: storagePaths.usingConfiguredDir,
      dbBytes,
      walBytes,
      shmBytes,
      totalFootprintBytes: dbBytes + walBytes + shmBytes,
      journalMode,
      synchronous,
      pageSize,
      pageCount,
      freelistCount,
      fragmentationPct: pageCount > 0 ? Math.round((freelistCount / pageCount) * 1000) / 10 : 0,
      cacheSize,
      tempStore,
      walAutocheckpoint,
      diskFreeBytes: disk.freeBytes,
      diskTotalBytes: disk.totalBytes,
    },
    runtime: {
      nodeVersion: process.version,
      platform: os.platform(),
      arch: os.arch(),
      cpuCount: os.cpus().length,
      uptimeSeconds: Math.round(process.uptime()),
      rssBytes: mem.rss,
      heapUsedBytes: mem.heapUsed,
      heapTotalBytes: mem.heapTotal,
      systemFreeMemBytes: os.freemem(),
      systemTotalMemBytes: os.totalmem(),
    },
    tables,
    indexes,
    dataQuality: {
      totalRecipes: Number(qualityRow.totalRecipes || 0),
      fullFingerprints: Number(qualityRow.fullFingerprints || 0),
      missingFingerprints: Number(qualityRow.missingFingerprints || 0),
      emptyIngredients: Number(qualityRow.emptyIngredients || 0),
      emptyInstructions: Number(qualityRow.emptyInstructions || 0),
      uncategorized: Number(qualityRow.uncategorized || 0),
      shortTitles: Number(qualityRow.shortTitles || 0),
      avgPayloadBytes: Math.round(Number(qualityRow.avgPayloadBytes || 0)),
    },
    segments,
    readinessChecks,
    runs,
  };
}

export function runDebugMaintenance(action: 'checkpoint_wal' | 'integrity_check' | 'clear_debug_logs'): {
  action: string;
  ok: boolean;
  summary: string;
  detail?: unknown;
} {
  if (action === 'checkpoint_wal') {
    const start = Date.now();
    const res = db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').all();
    db.exec('PRAGMA optimize');
    const ms = Date.now() - start;
    return {
      action,
      ok: true,
      summary: `WAL checkpoint (TRUNCATE) + PRAGMA optimize completed in ${ms} ms.`,
      detail: res,
    };
  }
  if (action === 'integrity_check') {
    const start = Date.now();
    const rows = db.prepare('PRAGMA quick_check').all() as Array<{ quick_check: string }>;
    const ms = Date.now() - start;
    const isOk = rows.length === 1 && rows[0].quick_check === 'ok';
    return {
      action,
      ok: isOk,
      summary: isOk
        ? `SQLite PRAGMA quick_check passed ("ok") in ${ms} ms.`
        : `SQLite quick_check reported ${rows.length} issue(s) in ${ms} ms.`,
      detail: rows,
    };
  }
  const evDel = db.prepare('DELETE FROM import_debug_events').run().changes;
  const runDel = db.prepare('DELETE FROM import_debug_runs').run().changes;
  return {
    action,
    ok: true,
    summary: `Cleared ${runDel} debug run trace(s) and ${evDel} event(s). Recipe archive untouched.`,
  };
}
