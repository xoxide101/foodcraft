<?php
/**
 * FoodCraft's short tables (the "retrieve, then view" read side). Pages never dig through the 2.2M-row recipes table
 * to show a list or a count:
 *   recipe_list  one thin line per recipe: only what lists filter and sort on (about a tenth of a recipe), with an index
 *                for each view (A-Z, a letter, newest, a category, a source). Pages pick 24 ids here, then fetch those 24.
 *   fc_ref       the references with their counts: every category, subcategory, cuisine and source, and how many
 *                recipes each has (menus and statistics read a few hundred lines instead of counting millions).
 * Kept current by fcl_sync(): new recipes (by id) and changed ones (by updated_at) are copied in; the worker container
 * runs it every few minutes and the API runs a small one when it sees new recipes. Same columns, same names as recipes,
 * so the list's WHERE works on either table unchanged.
 * Used by api.php and foodcraft-speedup-cli.php (the worker): php foodcraft-speedup-cli.php --lists builds it by hand.
 */
if (basename(__FILE__) === basename($_SERVER['SCRIPT_FILENAME'] ?? '') && PHP_SAPI !== 'cli') { http_response_code(404); exit; }

function fcl_tables(PDO $pdo): void {
    $pdo->exec("CREATE TABLE IF NOT EXISTS recipe_list (
        id BIGINT UNSIGNED NOT NULL PRIMARY KEY,
        owner_id BIGINT UNSIGNED NOT NULL,
        visibility ENUM('private','shared','public') NOT NULL DEFAULT 'private',
        collection_id BIGINT UNSIGNED NULL,
        source_batch VARCHAR(160) NOT NULL DEFAULT '',
        category VARCHAR(80) NOT NULL DEFAULT '',
        subcategory VARCHAR(80) NOT NULL DEFAULT '',
        cuisine VARCHAR(80) NOT NULL DEFAULT '',
        prep_minutes INT NOT NULL DEFAULT 0,
        cook_minutes INT NOT NULL DEFAULT 0,
        title_key VARCHAR(64) NOT NULL DEFAULT '',
        first_letter CHAR(1) NOT NULL DEFAULT '#',
        created_at DATETIME NULL,
        updated_at DATETIME NULL,
        KEY rl_title (title_key, id),
        KEY rl_letter (first_letter, title_key, id),
        KEY rl_newest (created_at, id),
        KEY rl_category (category, subcategory, title_key),
        KEY rl_cuisine (cuisine, title_key),
        KEY rl_source (source_batch, title_key),
        KEY rl_owner (owner_id, visibility)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci");
    // the same text rules as recipes (utf8mb4_unicode_ci): the owner's filter compares source names with source_list_shares,
    // and two different rules there is an error ("Illegal mix of collations"). Each MariaDB has its own default, so name it.
    if (PHP_SAPI === 'cli') foreach (['recipe_list', 'fc_ref'] as $t) if (fcl_collation($pdo, $t) !== 'utf8mb4_unicode_ci')
        $pdo->exec("ALTER TABLE {$t} CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci");
    // guests see only the public few: an index that starts with visibility keeps those together (A-Z and newest)
    $have = $pdo->query("SHOW INDEX FROM recipe_list WHERE Key_name = 'rl_vis'")->fetchAll();
    if (!$have) $pdo->exec('ALTER TABLE recipe_list ADD KEY rl_vis (visibility, title_key, id), ADD KEY rl_vis_new (visibility, created_at, id)');
    $pdo->exec("CREATE TABLE IF NOT EXISTS fc_ref (
        kind VARCHAR(16) NOT NULL, name VARCHAR(200) NOT NULL, parent VARCHAR(80) NOT NULL DEFAULT '',
        n INT NOT NULL DEFAULT 0, n_public INT NOT NULL DEFAULT 0, updated DATETIME NULL,
        PRIMARY KEY (kind, parent, name), KEY ref_count (kind, n)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci");
    // (the same jobs table the Speed-up's ingredient index uses)
    $pdo->exec("CREATE TABLE IF NOT EXISTS fc_jobs (name VARCHAR(40) NOT NULL PRIMARY KEY, cursor_id BIGINT UNSIGNED NOT NULL DEFAULT 0, done TINYINT NOT NULL DEFAULT 0, info TEXT NULL, updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci");
}

/** the SELECT that turns recipes into recipe_list lines (the same rules as the Speed-up's title_key / first_letter) */
function fcl_select(string $where): string {
    return "SELECT id, owner_id, visibility, collection_id, COALESCE(source_batch, ''), COALESCE(category, ''), COALESCE(subcategory, ''),
        COALESCE(cuisine, ''), COALESCE(prep_minutes, 0), COALESCE(cook_minutes, 0), LOWER(LEFT(TRIM(title), 64)),
        IF(UPPER(LEFT(TRIM(title), 1)) BETWEEN 'A' AND 'Z', UPPER(LEFT(TRIM(title), 1)), '#'), created_at, updated_at
        FROM recipes WHERE $where";
}
const FCL_COLS = '(id, owner_id, visibility, collection_id, source_batch, category, subcategory, cuisine, prep_minutes, cook_minutes, title_key, first_letter, created_at, updated_at)';

function fcl_cursor(PDO $pdo, string $name): array {
    $r = $pdo->prepare('SELECT cursor_id, done, info FROM fc_jobs WHERE name = ?'); $r->execute([$name]);
    return $r->fetch(PDO::FETCH_ASSOC) ?: ['cursor_id' => 0, 'done' => 0, 'info' => null];
}
function fcl_set(PDO $pdo, string $name, int $cursor, ?string $note = null, bool $done = false): void {
    $pdo->prepare('INSERT INTO fc_jobs (name, cursor_id, done, info) VALUES (?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE cursor_id = VALUES(cursor_id), info = VALUES(info)' . ($done ? ', done = 1' : ''))->execute([$name, $cursor, $done ? 1 : 0, $note]);
}

function fcl_collation(PDO $pdo, string $t): string {
    $r = $pdo->prepare('SELECT TABLE_COLLATION FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?'); $r->execute([$t]);
    return (string)$r->fetchColumn();
}

/** true once every recipe has its line and the table uses the same text rules as recipes (pages then read recipe_list) */
function fcl_ready(PDO $pdo): bool {
    static $ready = null; if ($ready !== null) return $ready;
    try { $c = fcl_cursor($pdo, 'list'); return $ready = !empty($c['done']) && fcl_collation($pdo, 'recipe_list') === 'utf8mb4_unicode_ci'; } catch (Throwable $e) { return $ready = false; }
}

/**
 * Copy new and changed recipes in. $budget = most rows this call (the API passes a small one; the worker a big one).
 * Returns ['added' => n, 'changed' => n, 'cursor' => id, 'maxId' => id, 'done' => bool].
 */
function fcl_sync(PDO $pdo, int $budget = 50000, int $chunk = 5000, ?callable $note = null): array {
    fcl_tables($pdo);
    $c = fcl_cursor($pdo, 'list'); $cursor = (int)$c['cursor_id'];
    $maxId = (int)$pdo->query('SELECT COALESCE(MAX(id), 0) FROM recipes')->fetchColumn();
    $added = 0;
    while ($cursor < $maxId && $added < $budget) {
        $to = min($maxId, $cursor + $chunk);
        $n = $pdo->exec('REPLACE INTO recipe_list ' . FCL_COLS . ' ' . fcl_select("id > $cursor AND id <= $to"));
        $added += max(0, (int)$n); $cursor = $to;
        fcl_set($pdo, 'list', $cursor, "copied up to id $cursor of $maxId");
        if ($note) $note($cursor, $maxId);
    }
    $done = $cursor >= $maxId;
    $changed = 0;
    if ($done) {
        // changed since the last look (an edit, a new category, made public): by updated_at
        $since = (string)(fcl_cursor($pdo, 'list-changed')['info'] ?? '');
        if ($since !== '') {
            $st = $pdo->prepare('REPLACE INTO recipe_list ' . FCL_COLS . ' ' . fcl_select('updated_at > ? AND id <= ' . $maxId));
            $st->execute([$since]); $changed = $st->rowCount();
        }
        $now = (string)$pdo->query('SELECT COALESCE(MAX(updated_at), NOW()) FROM recipes')->fetchColumn();
        fcl_set($pdo, 'list-changed', 0, $now);
        $was = fcl_cursor($pdo, 'list');
        fcl_set($pdo, 'list', $cursor, 'every recipe has its line', true);
        if (empty($was['done']) || $added || $changed) fcl_counts($pdo);
    }
    return ['added' => $added, 'changed' => $changed, 'cursor' => $cursor, 'maxId' => $maxId, 'done' => $done];
}

/** recipes deleted from recipes: take their lines out (the worker, now and then; chunked so it never blocks) */
function fcl_prune(PDO $pdo, int $chunk = 50000): int {
    $gone = 0; $from = 0; $max = (int)$pdo->query('SELECT COALESCE(MAX(id), 0) FROM recipe_list')->fetchColumn();
    while ($from < $max) {
        $to = $from + $chunk;
        $gone += (int)$pdo->exec("DELETE l FROM recipe_list l LEFT JOIN recipes r ON r.id = l.id WHERE l.id > $from AND l.id <= $to AND r.id IS NULL");
        $from = $to;
    }
    if ($gone) fcl_counts($pdo);
    return $gone;
}

/** the reference table: every category / subcategory / cuisine / source with its counts (from the thin table: seconds) */
function fcl_counts(PDO $pdo): void {
    $pdo->beginTransaction();
    try {
        $pdo->exec('DELETE FROM fc_ref');
        $pdo->exec("INSERT INTO fc_ref (kind, parent, name, n, n_public, updated)
            SELECT 'category', '', category, COUNT(*), SUM(visibility = 'public'), NOW() FROM recipe_list GROUP BY category");
        $pdo->exec("INSERT INTO fc_ref (kind, parent, name, n, n_public, updated)
            SELECT 'subcategory', category, subcategory, COUNT(*), SUM(visibility = 'public'), NOW() FROM recipe_list GROUP BY category, subcategory");
        $pdo->exec("INSERT INTO fc_ref (kind, parent, name, n, n_public, updated)
            SELECT 'cuisine', '', cuisine, COUNT(*), SUM(visibility = 'public'), NOW() FROM recipe_list GROUP BY cuisine");
        $pdo->exec("INSERT INTO fc_ref (kind, parent, name, n, n_public, updated)
            SELECT 'source', '', source_batch, COUNT(*), SUM(visibility = 'public'), NOW() FROM recipe_list GROUP BY source_batch");
        $pdo->exec("INSERT INTO fc_ref (kind, parent, name, n, n_public, updated)
            SELECT 'visibility', '', visibility, COUNT(*), SUM(visibility = 'public'), NOW() FROM recipe_list GROUP BY visibility");
        $pdo->commit();
    } catch (Throwable $e) { $pdo->rollBack(); throw $e; }
}
