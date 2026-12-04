-- ============================================================================
-- FoodCraft MySQL 8.0+ / MariaDB 10.6+ Production Schema
-- ============================================================================
-- Character set: utf8mb4 / InnoDB (full Unicode + culinary symbols + FULLTEXT)
-- Run this against your `foodcraft` database (e.g., on 192.168.43.8:3306)
-- either manually via mysql/mariadb CLI, phpMyAdmin, or directly from the
-- FoodCraft UI under: Import & SQL -> Server, Docker & MySQL -> Initialize Schema.
-- ============================================================================

SET NAMES utf8mb4;
SET FOREIGN_KEY_CHECKS = 0;

-- 1. Local Users (Self-hosted accounts with scrypt password hashes)
CREATE TABLE IF NOT EXISTS users (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  username VARCHAR(80) NOT NULL,
  display_name VARCHAR(160) NOT NULL,
  email VARCHAR(255) NOT NULL,
  role ENUM('owner', 'member') NOT NULL DEFAULT 'member',
  password_hash VARCHAR(255) NULL,
  password_salt VARCHAR(255) NULL,
  claimed TINYINT(1) NOT NULL DEFAULT 0,
  lifestyle_preferences_json LONGTEXT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_users_username (username),
  UNIQUE KEY uq_users_email (email)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 2. Collections (Group recipes and share entire collections with specific users)
CREATE TABLE IF NOT EXISTS collections (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  owner_id BIGINT UNSIGNED NOT NULL,
  name VARCHAR(180) NOT NULL,
  description TEXT NOT NULL,
  visibility ENUM('private', 'shared', 'public') NOT NULL DEFAULT 'private',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_collections_owner (owner_id),
  KEY idx_collections_visibility (visibility),
  CONSTRAINT fk_collections_owner FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 3. Collection-Level Per-Person Access Grants
CREATE TABLE IF NOT EXISTS collection_shares (
  collection_id BIGINT UNSIGNED NOT NULL,
  shared_with_user_id BIGINT UNSIGNED NOT NULL,
  permission ENUM('view', 'remix') NOT NULL DEFAULT 'view',
  granted_by BIGINT UNSIGNED NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (collection_id, shared_with_user_id),
  KEY idx_collection_shares_user (shared_with_user_id),
  CONSTRAINT fk_col_shares_collection FOREIGN KEY (collection_id) REFERENCES collections(id) ON DELETE CASCADE,
  CONSTRAINT fk_col_shares_user FOREIGN KEY (shared_with_user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_col_shares_granter FOREIGN KEY (granted_by) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 4. Master Recipes Table (Engineered for multi-million-row recipe archives)
CREATE TABLE IF NOT EXISTS recipes (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  owner_id BIGINT UNSIGNED NOT NULL,
  collection_id BIGINT UNSIGNED NULL,
  title VARCHAR(255) NOT NULL,
  description TEXT NOT NULL,
  cuisine VARCHAR(80) NOT NULL DEFAULT 'Global',
  category VARCHAR(80) NOT NULL DEFAULT 'Uncategorized',
  subcategory VARCHAR(80) NOT NULL DEFAULT '',
  prep_minutes INT NOT NULL DEFAULT 15,
  cook_minutes INT NOT NULL DEFAULT 20,
  servings INT NOT NULL DEFAULT 4,
  ingredients_json LONGTEXT NOT NULL,
  ingredients_text MEDIUMTEXT NOT NULL,
  instructions_json LONGTEXT NOT NULL,
  lifestyle_tags_json TEXT NOT NULL,
  lifestyle_tags_text TEXT NOT NULL,
  nutrition_json TEXT NOT NULL,
  visibility ENUM('private', 'shared', 'public') NOT NULL DEFAULT 'private',
  source_type ENUM('original', 'imported', 'remix') NOT NULL DEFAULT 'original',
  source_batch VARCHAR(160) NOT NULL DEFAULT '',
  parent_recipe_id BIGINT UNSIGNED NULL,
  remix_notes TEXT NOT NULL,
  swaps_json LONGTEXT NOT NULL,
  image_url VARCHAR(512) NOT NULL DEFAULT '',
  recipe_uid VARCHAR(64) NOT NULL DEFAULT '',
  content_hash CHAR(64) NOT NULL DEFAULT '',
  ingredient_hash CHAR(64) NOT NULL DEFAULT '',
  title_hash CHAR(64) NOT NULL DEFAULT '',
  checksum VARCHAR(32) NOT NULL DEFAULT '',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_recipes_owner (owner_id),
  KEY idx_recipes_visibility (visibility),
  KEY idx_recipes_collection (collection_id),
  KEY idx_recipes_cuisine (cuisine),
  KEY idx_recipes_category (category, subcategory),
  KEY idx_recipes_title (title(120)),
  KEY idx_recipes_source_type (source_type),
  KEY idx_recipes_source_batch (source_batch),
  KEY idx_recipes_owner_source_batch (owner_id, source_batch),
  KEY idx_recipes_created_at (created_at),
  KEY idx_recipes_uid (recipe_uid),
  KEY idx_recipes_content_hash (content_hash),
  KEY idx_recipes_ingredient_hash (ingredient_hash),
  KEY idx_recipes_title_hash (title_hash),
  KEY idx_recipes_checksum (checksum),
  FULLTEXT KEY ft_recipes_search (title, description, cuisine, ingredients_text, lifestyle_tags_text),
  CONSTRAINT fk_recipes_owner FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_recipes_collection FOREIGN KEY (collection_id) REFERENCES collections(id) ON DELETE SET NULL,
  CONSTRAINT fk_recipes_parent FOREIGN KEY (parent_recipe_id) REFERENCES recipes(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 5. Recipe-Level Per-Person Access Grants
CREATE TABLE IF NOT EXISTS recipe_shares (
  recipe_id BIGINT UNSIGNED NOT NULL,
  shared_with_user_id BIGINT UNSIGNED NOT NULL,
  permission ENUM('view', 'remix') NOT NULL DEFAULT 'view',
  granted_by BIGINT UNSIGNED NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (recipe_id, shared_with_user_id),
  KEY idx_recipe_shares_user (shared_with_user_id),
  CONSTRAINT fk_recipe_shares_recipe FOREIGN KEY (recipe_id) REFERENCES recipes(id) ON DELETE CASCADE,
  CONSTRAINT fk_recipe_shares_user FOREIGN KEY (shared_with_user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_recipe_shares_granter FOREIGN KEY (granted_by) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 6. Source-List / Import-Batch Level Per-Person Access Grants
CREATE TABLE IF NOT EXISTS source_list_shares (
  owner_id BIGINT UNSIGNED NOT NULL,
  source_batch VARCHAR(160) NOT NULL,
  shared_with_user_id BIGINT UNSIGNED NOT NULL,
  permission ENUM('view', 'remix') NOT NULL DEFAULT 'view',
  granted_by BIGINT UNSIGNED NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (owner_id, source_batch, shared_with_user_id),
  KEY idx_source_list_shares_user (shared_with_user_id, source_batch),
  CONSTRAINT fk_sls_owner FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_sls_user FOREIGN KEY (shared_with_user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_sls_granter FOREIGN KEY (granted_by) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 7. Import Batch History
CREATE TABLE IF NOT EXISTS import_batches (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  owner_id BIGINT UNSIGNED NOT NULL,
  filename VARCHAR(255) NOT NULL,
  format VARCHAR(32) NOT NULL,
  rows_imported INT NOT NULL DEFAULT 0,
  duplicates_skipped INT NOT NULL DEFAULT 0,
  dedupe_mode VARCHAR(32) NOT NULL DEFAULT 'exact_hash',
  batch_checksum VARCHAR(64) NOT NULL DEFAULT '',
  visibility ENUM('private', 'shared', 'public') NOT NULL DEFAULT 'private',
  collection_id BIGINT UNSIGNED NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_import_batches_owner (owner_id, created_at),
  CONSTRAINT fk_import_batches_owner FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_import_batches_col FOREIGN KEY (collection_id) REFERENCES collections(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 8. Import & Section Debug Run Traces
CREATE TABLE IF NOT EXISTS import_debug_runs (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  run_uid VARCHAR(64) NOT NULL,
  owner_id BIGINT UNSIGNED NULL,
  source_kind VARCHAR(32) NOT NULL DEFAULT 'browser_upload',
  filename VARCHAR(255) NOT NULL,
  format VARCHAR(32) NOT NULL DEFAULT '',
  file_size_bytes BIGINT NOT NULL DEFAULT 0,
  detected_delimiter VARCHAR(8) NOT NULL DEFAULT '',
  detected_columns_json TEXT NOT NULL,
  column_map_json TEXT NOT NULL,
  massage_options_json TEXT NOT NULL,
  dedupe_mode VARCHAR(32) NOT NULL DEFAULT 'exact_hash',
  row_limit INT NOT NULL DEFAULT 0,
  status VARCHAR(32) NOT NULL DEFAULT 'running',
  started_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ended_at DATETIME NULL,
  duration_ms BIGINT NOT NULL DEFAULT 0,
  chunks_processed INT NOT NULL DEFAULT 0,
  rows_scanned INT NOT NULL DEFAULT 0,
  rows_inserted INT NOT NULL DEFAULT 0,
  duplicates_skipped INT NOT NULL DEFAULT 0,
  exact_duplicates INT NOT NULL DEFAULT 0,
  ingredient_duplicates INT NOT NULL DEFAULT 0,
  title_duplicates INT NOT NULL DEFAULT 0,
  rows_invalid INT NOT NULL DEFAULT 0,
  problem_count INT NOT NULL DEFAULT 0,
  first_row_title VARCHAR(255) NOT NULL DEFAULT '',
  last_row_title VARCHAR(255) NOT NULL DEFAULT '',
  first_recipe_id BIGINT UNSIGNED NULL,
  last_recipe_id BIGINT UNSIGNED NULL,
  first_checksum VARCHAR(32) NOT NULL DEFAULT '',
  last_checksum VARCHAR(32) NOT NULL DEFAULT '',
  batch_checksum VARCHAR(64) NOT NULL DEFAULT '',
  avg_rows_per_sec DOUBLE NOT NULL DEFAULT 0,
  peak_chunk_ms INT NOT NULL DEFAULT 0,
  last_error TEXT NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_debug_runs_uid (run_uid),
  KEY idx_debug_runs_started (started_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 9. Import Debug Section Checkpoints & Problem Samples
CREATE TABLE IF NOT EXISTS import_debug_events (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  run_uid VARCHAR(64) NOT NULL,
  level VARCHAR(16) NOT NULL DEFAULT 'info',
  category VARCHAR(32) NOT NULL DEFAULT 'lifecycle',
  chunk_index INT NOT NULL DEFAULT 0,
  row_offset INT NOT NULL DEFAULT 0,
  message TEXT NOT NULL,
  detail_json TEXT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_debug_events_run (run_uid, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 10. App Metadata
CREATE TABLE IF NOT EXISTS app_meta (
  meta_key VARCHAR(120) NOT NULL,
  meta_value TEXT NOT NULL,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (meta_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 11. Resumable Byte-Offset Import Checkpoints
CREATE TABLE IF NOT EXISTS import_checkpoints (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  owner_id BIGINT UNSIGNED NOT NULL,
  file_key VARCHAR(255) NOT NULL,
  filename VARCHAR(255) NOT NULL,
  source_kind VARCHAR(32) NOT NULL DEFAULT 'google_drive',
  source_batch VARCHAR(160) NOT NULL DEFAULT '',
  format VARCHAR(32) NOT NULL DEFAULT 'csv',
  detected_delimiter VARCHAR(8) NOT NULL DEFAULT ',',
  headers_json TEXT NOT NULL,
  file_size_bytes BIGINT NOT NULL DEFAULT 0,
  byte_offset BIGINT NOT NULL DEFAULT 0,
  rows_scanned INT NOT NULL DEFAULT 0,
  rows_inserted INT NOT NULL DEFAULT 0,
  duplicates_skipped INT NOT NULL DEFAULT 0,
  estimated_total_rows INT NOT NULL DEFAULT 0,
  status VARCHAR(32) NOT NULL DEFAULT 'paused',
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_import_checkpoints_owner_file (owner_id, file_key),
  KEY idx_import_checkpoints_owner (owner_id, updated_at),
  CONSTRAINT fk_checkpoints_owner FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

SET FOREIGN_KEY_CHECKS = 1;
