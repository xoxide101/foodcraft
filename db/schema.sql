-- FoodCraft Local SQLite + FTS5 Schema
-- Portable SQL file that follows the repository folder and git.
-- Designed for multi-million-row recipe archives with multi-user relational access control.

PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA foreign_keys = ON;
PRAGMA temp_store = MEMORY;
PRAGMA cache_size = -131072;
PRAGMA wal_autocheckpoint = 4000;

-- 1. Local Users (Self-hosted accounts with scrypt password hashes)
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  display_name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'member')),
  password_hash TEXT,
  password_salt TEXT,
  claimed INTEGER NOT NULL DEFAULT 0 CHECK (claimed IN (0, 1)),
  lifestyle_preferences_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 2. Collections (Group recipes and share entire collections with specific users)
CREATE TABLE IF NOT EXISTS collections (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  visibility TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('private', 'shared', 'public')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_collections_owner ON collections(owner_id);
CREATE INDEX IF NOT EXISTS idx_collections_visibility ON collections(visibility);

-- 3. Collection-Level Per-Person Access Grants
CREATE TABLE IF NOT EXISTS collection_shares (
  collection_id INTEGER NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  shared_with_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  permission TEXT NOT NULL DEFAULT 'view' CHECK (permission IN ('view', 'remix')),
  granted_by INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (collection_id, shared_with_user_id)
);

CREATE INDEX IF NOT EXISTS idx_collection_shares_user ON collection_shares(shared_with_user_id);

-- 4. Master Recipes Table (Engineered to scale to 4M+ rows)
CREATE TABLE IF NOT EXISTS recipes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  collection_id INTEGER REFERENCES collections(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  cuisine TEXT NOT NULL DEFAULT 'Global',
  category TEXT NOT NULL DEFAULT 'Uncategorized',
  subcategory TEXT NOT NULL DEFAULT '',
  prep_minutes INTEGER NOT NULL DEFAULT 15,
  cook_minutes INTEGER NOT NULL DEFAULT 20,
  servings INTEGER NOT NULL DEFAULT 4,
  ingredients_json TEXT NOT NULL DEFAULT '[]',
  ingredients_text TEXT NOT NULL DEFAULT '',
  instructions_json TEXT NOT NULL DEFAULT '[]',
  lifestyle_tags_json TEXT NOT NULL DEFAULT '[]',
  lifestyle_tags_text TEXT NOT NULL DEFAULT '',
  nutrition_json TEXT NOT NULL DEFAULT '{}',
  visibility TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('private', 'shared', 'public')),
  source_type TEXT NOT NULL DEFAULT 'original' CHECK (source_type IN ('original', 'imported', 'remix')),
  source_batch TEXT NOT NULL DEFAULT '',
  parent_recipe_id INTEGER REFERENCES recipes(id) ON DELETE SET NULL,
  remix_notes TEXT NOT NULL DEFAULT '',
  swaps_json TEXT NOT NULL DEFAULT '[]',
  image_url TEXT NOT NULL DEFAULT '',
  recipe_uid TEXT NOT NULL DEFAULT '',
  content_hash TEXT NOT NULL DEFAULT '',
  ingredient_hash TEXT NOT NULL DEFAULT '',
  title_hash TEXT NOT NULL DEFAULT '',
  checksum TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_recipes_owner ON recipes(owner_id);
CREATE INDEX IF NOT EXISTS idx_recipes_visibility ON recipes(visibility);
CREATE INDEX IF NOT EXISTS idx_recipes_collection ON recipes(collection_id);
CREATE INDEX IF NOT EXISTS idx_recipes_cuisine ON recipes(cuisine);
CREATE INDEX IF NOT EXISTS idx_recipes_category ON recipes(category COLLATE NOCASE, subcategory COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS idx_recipes_title_nocase ON recipes(title COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS idx_recipes_source_type ON recipes(source_type);
CREATE INDEX IF NOT EXISTS idx_recipes_source_batch ON recipes(source_batch COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS idx_recipes_owner_source_batch ON recipes(owner_id, source_batch);
CREATE INDEX IF NOT EXISTS idx_recipes_created_at ON recipes(created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_recipes_uid ON recipes(recipe_uid) WHERE recipe_uid != '';
CREATE INDEX IF NOT EXISTS idx_recipes_content_hash ON recipes(content_hash);
CREATE INDEX IF NOT EXISTS idx_recipes_ingredient_hash ON recipes(ingredient_hash);
CREATE INDEX IF NOT EXISTS idx_recipes_title_hash ON recipes(title_hash);
CREATE INDEX IF NOT EXISTS idx_recipes_checksum ON recipes(checksum);

-- 5. Recipe-Level Per-Person Access Grants ("available or not available to certain people")
CREATE TABLE IF NOT EXISTS recipe_shares (
  recipe_id INTEGER NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
  shared_with_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  permission TEXT NOT NULL DEFAULT 'view' CHECK (permission IN ('view', 'remix')),
  granted_by INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (recipe_id, shared_with_user_id)
);

CREATE INDEX IF NOT EXISTS idx_recipe_shares_user ON recipe_shares(shared_with_user_id);

-- 5b. Source-List / Import-Batch Level Per-Person Access Grants (O(users) scaling for multi-GB lists)
CREATE TABLE IF NOT EXISTS source_list_shares (
  owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source_batch TEXT NOT NULL,
  shared_with_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  permission TEXT NOT NULL DEFAULT 'view' CHECK (permission IN ('view', 'remix')),
  granted_by INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (owner_id, source_batch, shared_with_user_id)
);

CREATE INDEX IF NOT EXISTS idx_source_list_shares_user ON source_list_shares(shared_with_user_id, source_batch);

-- 6. FTS5 Full-Text Search Index (Sub-second search across millions of recipes)
CREATE VIRTUAL TABLE IF NOT EXISTS recipes_fts USING fts5(
  title,
  description,
  cuisine,
  ingredients_text,
  lifestyle_tags_text,
  content='recipes',
  content_rowid='id',
  tokenize='porter unicode61'
);

-- Keep FTS5 automatically synchronized on insert/update/delete
CREATE TRIGGER IF NOT EXISTS recipes_ai AFTER INSERT ON recipes BEGIN
  INSERT INTO recipes_fts(rowid, title, description, cuisine, ingredients_text, lifestyle_tags_text)
  VALUES (new.id, new.title, new.description, new.cuisine, new.ingredients_text, new.lifestyle_tags_text);
END;

CREATE TRIGGER IF NOT EXISTS recipes_ad AFTER DELETE ON recipes BEGIN
  INSERT INTO recipes_fts(recipes_fts, rowid, title, description, cuisine, ingredients_text, lifestyle_tags_text)
  VALUES ('delete', old.id, old.title, old.description, old.cuisine, old.ingredients_text, old.lifestyle_tags_text);
END;

CREATE TRIGGER IF NOT EXISTS recipes_au AFTER UPDATE OF title, description, cuisine, ingredients_text, lifestyle_tags_text ON recipes BEGIN
  INSERT INTO recipes_fts(recipes_fts, rowid, title, description, cuisine, ingredients_text, lifestyle_tags_text)
  VALUES ('delete', old.id, old.title, old.description, old.cuisine, old.ingredients_text, old.lifestyle_tags_text);
  INSERT INTO recipes_fts(rowid, title, description, cuisine, ingredients_text, lifestyle_tags_text)
  VALUES (new.id, new.title, new.description, new.cuisine, new.ingredients_text, new.lifestyle_tags_text);
END;

-- 7. Import Batch History (Tracks bulk CSV/JSON/JSONL ingestions from D:\foodcraft or uploads)
CREATE TABLE IF NOT EXISTS import_batches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  filename TEXT NOT NULL,
  format TEXT NOT NULL,
  rows_imported INTEGER NOT NULL DEFAULT 0,
  duplicates_skipped INTEGER NOT NULL DEFAULT 0,
  dedupe_mode TEXT NOT NULL DEFAULT 'exact_hash',
  batch_checksum TEXT NOT NULL DEFAULT '',
  visibility TEXT NOT NULL DEFAULT 'private',
  collection_id INTEGER REFERENCES collections(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 8. Import & Section Debug Run Traces (Start/End markers, detected schema, throughput & problem counts)
CREATE TABLE IF NOT EXISTS import_debug_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_uid TEXT NOT NULL UNIQUE,
  owner_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  source_kind TEXT NOT NULL DEFAULT 'browser_upload',
  filename TEXT NOT NULL,
  format TEXT NOT NULL DEFAULT '',
  file_size_bytes INTEGER NOT NULL DEFAULT 0,
  detected_delimiter TEXT NOT NULL DEFAULT '',
  detected_columns_json TEXT NOT NULL DEFAULT '[]',
  column_map_json TEXT NOT NULL DEFAULT '{}',
  massage_options_json TEXT NOT NULL DEFAULT '{}',
  dedupe_mode TEXT NOT NULL DEFAULT 'exact_hash',
  row_limit INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'running',
  started_at TEXT NOT NULL DEFAULT (datetime('now')),
  ended_at TEXT,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  chunks_processed INTEGER NOT NULL DEFAULT 0,
  rows_scanned INTEGER NOT NULL DEFAULT 0,
  rows_inserted INTEGER NOT NULL DEFAULT 0,
  duplicates_skipped INTEGER NOT NULL DEFAULT 0,
  exact_duplicates INTEGER NOT NULL DEFAULT 0,
  ingredient_duplicates INTEGER NOT NULL DEFAULT 0,
  title_duplicates INTEGER NOT NULL DEFAULT 0,
  rows_invalid INTEGER NOT NULL DEFAULT 0,
  problem_count INTEGER NOT NULL DEFAULT 0,
  first_row_title TEXT NOT NULL DEFAULT '',
  last_row_title TEXT NOT NULL DEFAULT '',
  first_recipe_id INTEGER,
  last_recipe_id INTEGER,
  first_checksum TEXT NOT NULL DEFAULT '',
  last_checksum TEXT NOT NULL DEFAULT '',
  batch_checksum TEXT NOT NULL DEFAULT '',
  avg_rows_per_sec REAL NOT NULL DEFAULT 0,
  peak_chunk_ms INTEGER NOT NULL DEFAULT 0,
  last_error TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_debug_runs_started ON import_debug_runs(started_at DESC);

-- 9. Import Debug Section Checkpoints & Problem Samples (Capped per run for multi-GB safety)
CREATE TABLE IF NOT EXISTS import_debug_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_uid TEXT NOT NULL,
  level TEXT NOT NULL DEFAULT 'info',
  category TEXT NOT NULL DEFAULT 'lifecycle',
  chunk_index INTEGER NOT NULL DEFAULT 0,
  row_offset INTEGER NOT NULL DEFAULT 0,
  message TEXT NOT NULL,
  detail_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_debug_events_run ON import_debug_events(run_uid, id ASC);

-- 10. App Metadata (Tracks Turbo Bulk / FTS5 rebuild recovery flags)
CREATE TABLE IF NOT EXISTS app_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 11. Resumable Byte-Offset Import Checkpoints (Pause/resume multi-GB Drive & local uploads cleanly)
CREATE TABLE IF NOT EXISTS import_checkpoints (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  file_key TEXT NOT NULL,
  filename TEXT NOT NULL,
  source_kind TEXT NOT NULL DEFAULT 'google_drive',
  source_batch TEXT NOT NULL DEFAULT '',
  format TEXT NOT NULL DEFAULT 'csv',
  detected_delimiter TEXT NOT NULL DEFAULT ',',
  headers_json TEXT NOT NULL DEFAULT '[]',
  file_size_bytes INTEGER NOT NULL DEFAULT 0,
  byte_offset INTEGER NOT NULL DEFAULT 0,
  rows_scanned INTEGER NOT NULL DEFAULT 0,
  rows_inserted INTEGER NOT NULL DEFAULT 0,
  duplicates_skipped INTEGER NOT NULL DEFAULT 0,
  estimated_total_rows INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'paused',
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(owner_id, file_key)
);

CREATE INDEX IF NOT EXISTS idx_import_checkpoints_owner ON import_checkpoints(owner_id, updated_at DESC);
