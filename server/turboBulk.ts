import { db } from './db.ts';

const DEFERRED_SECONDARY_INDEXES: Array<{ name: string; createSql: string }> = [
  {
    name: 'idx_recipes_visibility',
    createSql: 'CREATE INDEX IF NOT EXISTS idx_recipes_visibility ON recipes(visibility)',
  },
  {
    name: 'idx_recipes_collection',
    createSql: 'CREATE INDEX IF NOT EXISTS idx_recipes_collection ON recipes(collection_id)',
  },
  {
    name: 'idx_recipes_cuisine',
    createSql: 'CREATE INDEX IF NOT EXISTS idx_recipes_cuisine ON recipes(cuisine)',
  },
  {
    name: 'idx_recipes_category',
    createSql:
      'CREATE INDEX IF NOT EXISTS idx_recipes_category ON recipes(category COLLATE NOCASE, subcategory COLLATE NOCASE)',
  },
  {
    name: 'idx_recipes_title_nocase',
    createSql: 'CREATE INDEX IF NOT EXISTS idx_recipes_title_nocase ON recipes(title COLLATE NOCASE)',
  },
  {
    name: 'idx_recipes_source_type',
    createSql: 'CREATE INDEX IF NOT EXISTS idx_recipes_source_type ON recipes(source_type)',
  },
  {
    name: 'idx_recipes_source_batch',
    createSql: 'CREATE INDEX IF NOT EXISTS idx_recipes_source_batch ON recipes(source_batch COLLATE NOCASE)',
  },
  {
    name: 'idx_recipes_owner_source_batch',
    createSql: 'CREATE INDEX IF NOT EXISTS idx_recipes_owner_source_batch ON recipes(owner_id, source_batch)',
  },
  {
    name: 'idx_recipes_created_at',
    createSql: 'CREATE INDEX IF NOT EXISTS idx_recipes_created_at ON recipes(created_at DESC)',
  },
];

const RECIPES_AI_TRIGGER_SQL = `
CREATE TRIGGER IF NOT EXISTS recipes_ai AFTER INSERT ON recipes BEGIN
  INSERT INTO recipes_fts(rowid, title, description, cuisine, ingredients_text, lifestyle_tags_text)
  VALUES (new.id, new.title, new.description, new.cuisine, new.ingredients_text, new.lifestyle_tags_text);
END;
`;

let turboSessionCount = 0;
let turboStartedAt: string | null = null;
let turboReason = '';

function setAppMeta(key: string, value: string): void {
  db.prepare(
    `INSERT INTO app_meta (key, value, updated_at)
     VALUES (?, ?, datetime('now'))
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`
  ).run(key, value);
}

function getAppMeta(key: string): string {
  const row = db.prepare('SELECT value FROM app_meta WHERE key = ?').get(key) as
    | { value?: string }
    | undefined;
  return row?.value ?? '';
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

export function getTurboBulkStatus(): TurboBulkStatus {
  const aiTrigger = db
    .prepare("SELECT 1 FROM sqlite_master WHERE type='trigger' AND name='recipes_ai'")
    .get();
  const existingIndexes = new Set(
    (
      db
        .prepare("SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='recipes'")
        .all() as Array<{ name: string }>
    ).map((r) => r.name)
  );
  const droppedIndexCount = DEFERRED_SECONDARY_INDEXES.filter(
    (idx) => !existingIndexes.has(idx.name)
  ).length;
  const ftsDirty = getAppMeta('fts_dirty') === '1';

  return {
    active: turboSessionCount > 0 || !aiTrigger || droppedIndexCount > 0,
    sessionCount: turboSessionCount,
    ftsPaused: !aiTrigger,
    ftsDirty,
    droppedIndexCount,
    startedAt: turboStartedAt,
    reason: turboReason,
  };
}

/**
 * Enters high-throughput SQLite bulk ingest mode:
 * - Raises page cache to 256 MB, mmap to 512 MB, WAL autocheckpoint to 25,000 pages (~100 MB), synchronous=OFF
 * - Pauses per-row FTS5 trigger (`recipes_ai`) so FTS5 doesn't stall merging segments mid-import
 * - Temporarily drops non-dedupe secondary sort/filter indexes while KEEPING all SHA-256/CRC-32 fingerprint indexes
 */
export function beginTurboBulkSession(reason = 'bulk-import'): {
  alreadyActive: boolean;
  status: TurboBulkStatus;
  prepMs: number;
} {
  const t0 = Date.now();
  const alreadyActive = turboSessionCount > 0;
  turboSessionCount++;
  if (!turboStartedAt) {
    turboStartedAt = new Date().toISOString();
  }
  if (reason) turboReason = reason.slice(0, 120);

  // Tune SQLite pragmas for steady multi-GB ingest
  db.pragma('cache_size = -262144'); // 256 MB RAM cache
  db.pragma('synchronous = OFF');
  db.pragma('wal_autocheckpoint = 25000'); // ~100 MB WAL checkpoint window
  db.pragma('mmap_size = 536870912'); // 512 MB mmap for fast index reads

  // Mark FTS dirty before pausing trigger so crashes know to rebuild
  setAppMeta('fts_dirty', '1');
  db.exec('DROP TRIGGER IF EXISTS recipes_ai');

  // Drop non-dedupe secondary indexes to avoid O(N log N) random page churn on every row
  for (const idx of DEFERRED_SECONDARY_INDEXES) {
    db.exec(`DROP INDEX IF EXISTS ${idx.name}`);
  }

  return {
    alreadyActive,
    status: getTurboBulkStatus(),
    prepMs: Date.now() - t0,
  };
}

/**
 * Restores full search & query indexes in one sequential pass after a Turbo Bulk import finishes or stops:
 * - Recreates all deferred secondary indexes sequentially
 * - Restores `recipes_ai` trigger
 * - Rebuilds FTS5 index cleanly (`INSERT INTO recipes_fts(recipes_fts) VALUES('rebuild')`)
 * - Restores `synchronous = NORMAL`, `wal_autocheckpoint = 4000`, `cache_size = -131072`, and checkpoints WAL
 */
export function endTurboBulkSession(options?: { force?: boolean; skipFtsRebuild?: boolean }): {
  finalized: boolean;
  rebuildIndexesMs: number;
  rebuildFtsMs: number;
  checkpointMs: number;
  totalFinalizeMs: number;
  status: TurboBulkStatus;
} {
  const tStart = Date.now();
  if (turboSessionCount > 0) {
    turboSessionCount--;
  }
  if (options?.force) {
    turboSessionCount = 0;
  }

  // If another concurrent bulk session is still active and not forced, wait until the last one ends
  if (turboSessionCount > 0 && !options?.force) {
    return {
      finalized: false,
      rebuildIndexesMs: 0,
      rebuildFtsMs: 0,
      checkpointMs: 0,
      totalFinalizeMs: Date.now() - tStart,
      status: getTurboBulkStatus(),
    };
  }

  // 1. Recreate all secondary indexes sequentially (fast sorted B-tree build)
  const tIdx = Date.now();
  for (const idx of DEFERRED_SECONDARY_INDEXES) {
    db.exec(idx.createSql);
  }
  const rebuildIndexesMs = Date.now() - tIdx;

  // 2. Restore FTS5 insert trigger
  db.exec(RECIPES_AI_TRIGGER_SQL);

  // 3. Rebuild FTS5 index in one sequential pass if dirty
  let rebuildFtsMs = 0;
  const isDirty = getAppMeta('fts_dirty') === '1';
  if (!options?.skipFtsRebuild && isDirty) {
    const tFts = Date.now();
    db.exec("INSERT INTO recipes_fts(recipes_fts) VALUES('rebuild')");
    rebuildFtsMs = Date.now() - tFts;
    setAppMeta('fts_dirty', '0');
  }

  // 4. Restore safe runtime pragmas and compact WAL
  const tChk = Date.now();
  db.pragma('synchronous = NORMAL');
  db.pragma('wal_autocheckpoint = 4000');
  db.pragma('cache_size = -131072');
  try {
    db.pragma('wal_checkpoint(TRUNCATE)');
  } catch {
    // Non-fatal if another reader holds a lock briefly
  }
  const checkpointMs = Date.now() - tChk;

  turboStartedAt = null;
  turboReason = '';

  return {
    finalized: true,
    rebuildIndexesMs,
    rebuildFtsMs,
    checkpointMs,
    totalFinalizeMs: Date.now() - tStart,
    status: getTurboBulkStatus(),
  };
}

export interface ImportCheckpointRecord {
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

function mapCheckpointRow(row: Record<string, unknown>): ImportCheckpointRecord {
  let headers: string[] = [];
  try {
    const parsed = JSON.parse(String(row.headers_json || '[]'));
    if (Array.isArray(parsed)) headers = parsed.map(String);
  } catch {
    headers = [];
  }
  return {
    id: Number(row.id),
    ownerId: Number(row.owner_id),
    fileKey: String(row.file_key || ''),
    filename: String(row.filename || ''),
    sourceKind:
      row.source_kind === 'browser_upload' || row.source_kind === 'local_disk'
        ? row.source_kind
        : 'google_drive',
    sourceBatch: String(row.source_batch || ''),
    format: String(row.format || 'csv'),
    detectedDelimiter: String(row.detected_delimiter || ','),
    headers,
    fileSizeBytes: Number(row.file_size_bytes || 0),
    byteOffset: Number(row.byte_offset || 0),
    rowsScanned: Number(row.rows_scanned || 0),
    rowsInserted: Number(row.rows_inserted || 0),
    duplicatesSkipped: Number(row.duplicates_skipped || 0),
    estimatedTotalRows: Number(row.estimated_total_rows || 0),
    status:
      row.status === 'running' || row.status === 'completed' ? row.status : 'paused',
    updatedAt: String(row.updated_at || ''),
  };
}

export function getImportCheckpoint(
  ownerId: number,
  fileKey: string
): ImportCheckpointRecord | null {
  const row = db
    .prepare('SELECT * FROM import_checkpoints WHERE owner_id = ? AND file_key = ?')
    .get(ownerId, fileKey) as Record<string, unknown> | undefined;
  return row ? mapCheckpointRow(row) : null;
}

export function listImportCheckpoints(ownerId: number): ImportCheckpointRecord[] {
  const rows = db
    .prepare(
      `SELECT * FROM import_checkpoints
       WHERE owner_id = ? AND status != 'completed'
       ORDER BY updated_at DESC
       LIMIT 30`
    )
    .all(ownerId) as Array<Record<string, unknown>>;
  return rows.map(mapCheckpointRow);
}

export function upsertImportCheckpoint(params: {
  ownerId: number;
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
}): ImportCheckpointRecord {
  db.prepare(
    `INSERT INTO import_checkpoints (
       owner_id, file_key, filename, source_kind, source_batch, format, detected_delimiter,
       headers_json, file_size_bytes, byte_offset, rows_scanned, rows_inserted,
       duplicates_skipped, estimated_total_rows, status, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT(owner_id, file_key) DO UPDATE SET
       filename = excluded.filename,
       source_kind = excluded.source_kind,
       source_batch = excluded.source_batch,
       format = excluded.format,
       detected_delimiter = excluded.detected_delimiter,
       headers_json = CASE WHEN length(excluded.headers_json) > 2 THEN excluded.headers_json ELSE import_checkpoints.headers_json END,
       file_size_bytes = excluded.file_size_bytes,
       byte_offset = excluded.byte_offset,
       rows_scanned = excluded.rows_scanned,
       rows_inserted = excluded.rows_inserted,
       duplicates_skipped = excluded.duplicates_skipped,
       estimated_total_rows = excluded.estimated_total_rows,
       status = excluded.status,
       updated_at = datetime('now')`
  ).run(
    params.ownerId,
    params.fileKey.slice(0, 200),
    params.filename.slice(0, 240),
    params.sourceKind,
    params.sourceBatch.slice(0, 140),
    params.format.slice(0, 20),
    (params.detectedDelimiter || ',').slice(0, 4),
    JSON.stringify((params.headers || []).slice(0, 80)),
    Math.max(0, Math.round(params.fileSizeBytes || 0)),
    Math.max(0, Math.round(params.byteOffset || 0)),
    Math.max(0, Math.round(params.rowsScanned || 0)),
    Math.max(0, Math.round(params.rowsInserted || 0)),
    Math.max(0, Math.round(params.duplicatesSkipped || 0)),
    Math.max(0, Math.round(params.estimatedTotalRows || 0)),
    params.status
  );

  return getImportCheckpoint(params.ownerId, params.fileKey)!;
}

export function deleteImportCheckpoint(ownerId: number, fileKey: string): boolean {
  const info = db
    .prepare('DELETE FROM import_checkpoints WHERE owner_id = ? AND file_key = ?')
    .run(ownerId, fileKey);
  return info.changes > 0;
}
