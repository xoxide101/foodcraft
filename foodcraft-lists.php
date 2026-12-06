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

/** THE sort rule (user, 2026-12-06: marks must not change where a title sorts): every character that is not a letter,
 *  digit or space is dropped, spaces squeezed, lower case. "*Peanut Brittle" → "peanut brittle", "?Chicken?…" → "chicken…",
 *  "K~F~C" → "kfc". POSIX classes (no backslashes to lose between PHP and SQL); Unicode-aware in MariaDB 10.5 and 13. */
function fc_key_sql(string $col = 'title'): string {
    return "LOWER(LEFT(TRIM(REGEXP_REPLACE(REGEXP_REPLACE($col, '[^[:alnum:][:space:]]+', ''), '[[:space:]]+', ' ')), 64))";
}
/** the letter-bar letter: the first letter of the sort key; digits, other scripts and empty keys go under 0-9 (#) */
function fc_letter_sql(string $col = 'title'): string {
    $k = fc_key_sql($col);
    return "IF(UPPER(LEFT($k, 1)) BETWEEN 'A' AND 'Z', UPPER(LEFT($k, 1)), '#')";
}
/** the same rule in PHP, for search words */
function fc_key_php(string $s): string {
    return mb_strtolower(trim(preg_replace('/\s+/u', ' ', preg_replace('/[^\p{L}\p{N}\s]+/u', '', $s))));
}
/** moves an older title_key / first_letter (plain LOWER(LEFT(TRIM(title)))) to the rule above, then refreshes recipe_list.
 *  Returns what it did. The ALTER rebuilds the two title indexes (a few minutes on 2M recipes). */
function fc_sortkey_upgrade(PDO $pdo): string {
    $g = $pdo->query("SELECT GENERATION_EXPRESSION FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'recipes' AND column_name = 'title_key'")->fetchColumn();
    if ($g === false || $g === null) {
        // no column on recipes (the Speed-up has not run here): work the keys out from the titles themselves
        $n = $pdo->exec('UPDATE recipe_list l JOIN recipes r ON r.id = l.id SET l.title_key = ' . fc_key_sql('r.title') . ', l.first_letter = ' . fc_letter_sql('r.title') . '
            WHERE BINARY l.title_key <> BINARY ' . fc_key_sql('r.title') . ' OR l.first_letter <> ' . fc_letter_sql('r.title'));
        return 'recipes has no title_key column; recipe_list: ' . (int)$n . ' lines re-keyed from the titles';
    }
    $did = 'already the new rule';
    if (stripos((string)$g, 'regexp_replace') === false) {
        $pdo->exec('ALTER TABLE recipes MODIFY COLUMN title_key VARCHAR(64) AS (' . fc_key_sql() . ') VIRTUAL, MODIFY COLUMN first_letter CHAR(1) AS (' . fc_letter_sql() . ') VIRTUAL');
        $did = 'recipes: new sort rule';
    }
    $n = $pdo->exec('UPDATE recipe_list l JOIN recipes r ON r.id = l.id SET l.title_key = r.title_key, l.first_letter = r.first_letter
        WHERE l.title_key <> r.title_key OR l.first_letter <> r.first_letter');
    return $did . '; recipe_list: ' . (int)$n . ' lines re-keyed';
}

/** the SELECT that turns recipes into recipe_list lines (the same rules as the Speed-up's title_key / first_letter) */
function fcl_select(string $where): string {
    return "SELECT id, owner_id, visibility, collection_id, COALESCE(source_batch, ''), COALESCE(category, ''), COALESCE(subcategory, ''),
        COALESCE(cuisine, ''), COALESCE(prep_minutes, 0), COALESCE(cook_minutes, 0), " . fc_key_sql() . ",
        " . fc_letter_sql() . ", created_at, updated_at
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

// ---------------------------------------------------------------------------------------------- the work ledger
/*
 * Big jobs are cut into chunks of ids, one ledger line each: todo → out (a worker checked it out) → in (checked back
 * in, with how many rows and how long) or failed (with the error). Any number of workers take the next todo line;
 * one UPDATE claims it, so two never get the same chunk. A line left "out" too long (its worker died) goes back to
 * todo. The ledger is also the record of who did what, when.
 */
function fcw_table(PDO $pdo): void {
    static $done = false; if ($done) return; $done = true;
    $pdo->exec("CREATE TABLE IF NOT EXISTS fc_work (
        id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
        job VARCHAR(40) NOT NULL,
        id_from BIGINT UNSIGNED NOT NULL, id_to BIGINT UNSIGNED NOT NULL,
        state ENUM('todo','out','in','failed') NOT NULL DEFAULT 'todo',
        worker VARCHAR(60) NULL, token CHAR(16) NULL, tries TINYINT UNSIGNED NOT NULL DEFAULT 0,
        taken_at DATETIME NULL, done_at DATETIME NULL, rows_done INT UNSIGNED NULL, ms INT UNSIGNED NULL, error VARCHAR(255) NULL,
        UNIQUE KEY w_chunk (job, id_from),
        KEY w_state (job, state, id_from),
        KEY w_token (token)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci");
}
/** add todo lines for ids $from..$to in chunks (lines already in the ledger are kept); returns how many were added */
function fcw_plan(PDO $pdo, string $job, int $from, int $to, int $chunk): int {
    fcw_table($pdo); $add = 0;
    $ins = $pdo->prepare('INSERT IGNORE INTO fc_work (job, id_from, id_to) VALUES (?, ?, ?)');
    for ($a = $from; $a < $to; $a += $chunk) { $ins->execute([$job, $a, min($to, $a + $chunk)]); $add += $ins->rowCount(); }
    return $add;
}
/** check the next chunk out: ['id', 'id_from', 'id_to'] or null when there is nothing left to take */
/** run $f again when two workers trip over each other's locks (deadlock / lock wait): the ledger's small writes are safe to repeat */
function fcw_again(callable $f) {
    for ($try = 1; ; $try++) {
        try { return $f(); }
        catch (PDOException $e) { if ($try >= 8 || !in_array((int)($e->errorInfo[1] ?? 0), [1213, 1205], true)) throw $e; usleep(random_int(50000, 250000) * $try); }
    }
}
function fcw_take(PDO $pdo, string $job, string $worker, int $staleMin = 15): ?array {
    fcw_table($pdo);
    // lines left "out" by a worker that died go back to todo (looked at once a minute per worker, written only when there are some)
    static $swept = 0;
    if (time() - $swept > 60) {
        $swept = time();
        $st = $pdo->prepare("SELECT id FROM fc_work WHERE job = ? AND state = 'out' AND taken_at < NOW() - INTERVAL {$staleMin} MINUTE"); $st->execute([$job]);
        foreach ($st->fetchAll(PDO::FETCH_COLUMN) as $lid) fcw_again(fn () => $pdo->prepare("UPDATE fc_work SET state = 'todo', token = NULL WHERE id = ? AND state = 'out'")->execute([$lid]));
    }
    $token = bin2hex(random_bytes(8));
    $up = $pdo->prepare("UPDATE fc_work SET state = 'out', worker = ?, token = ?, taken_at = NOW(), tries = tries + 1 WHERE job = ? AND state = 'todo' ORDER BY id_from LIMIT 1");
    fcw_again(fn () => $up->execute([$worker, $token, $job]));
    if (!$up->rowCount()) return null;
    $st = $pdo->prepare('SELECT id, id_from, id_to FROM fc_work WHERE token = ?'); $st->execute([$token]);
    return $st->fetch(PDO::FETCH_ASSOC) ?: null;
}
/** check a chunk back in (done, or failed with the error: a failed line can be put back with fcw_retry) */
function fcw_back(PDO $pdo, int $lineId, ?int $rows, int $ms, ?string $error = null): void {
    fcw_again(fn () => $pdo->prepare("UPDATE fc_work SET state = ?, done_at = NOW(), rows_done = ?, ms = ?, error = ?, token = NULL WHERE id = ?")
        ->execute([$error === null ? 'in' : 'failed', $rows, $ms, $error === null ? null : mb_substr($error, 0, 255), $lineId]));
}
function fcw_retry(PDO $pdo, string $job): int { return $pdo->exec("UPDATE fc_work SET state = 'todo', error = NULL WHERE job = " . $pdo->quote($job) . " AND state = 'failed'"); }
function fcw_clear(PDO $pdo, string $job): void { fcw_table($pdo); $pdo->prepare('DELETE FROM fc_work WHERE job = ?')->execute([$job]); }
/** where the job stands: counts per state, rows done, the busy workers */
function fcw_state(PDO $pdo, string $job): array {
    fcw_table($pdo);
    $st = $pdo->prepare("SELECT state, COUNT(*) n, COALESCE(SUM(rows_done), 0) r, COALESCE(SUM(ms), 0) ms FROM fc_work WHERE job = ? GROUP BY state"); $st->execute([$job]);
    $out = ['todo' => 0, 'out' => 0, 'in' => 0, 'failed' => 0, 'rows' => 0, 'ms' => 0];
    foreach ($st as $r) { $out[$r['state']] = (int)$r['n']; $out['rows'] += (int)$r['r']; $out['ms'] += (int)$r['ms']; }
    $w = $pdo->prepare("SELECT worker, id_from, id_to, taken_at FROM fc_work WHERE job = ? AND state = 'out' ORDER BY id_from"); $w->execute([$job]);
    $out['busy'] = $w->fetchAll(PDO::FETCH_ASSOC);
    return $out;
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
