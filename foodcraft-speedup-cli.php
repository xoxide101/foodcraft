<?php
/**
 * FoodCraft Speed up from the command line (the same jobs as Manage › Speed up), and the foodcraft-worker container.
 *
 *   php foodcraft-speedup-cli.php                 steps 1 + 2: sort columns and the sort / A–Z indexes
 *   php foodcraft-speedup-cli.php --words         step 3 too: the ingredient CRC index (resumable; Ctrl+C and run again)
 *   php foodcraft-speedup-cli.php --lists         only the short tables (recipe_list + fc_ref, foodcraft-lists.php): build / catch up
 *   php foodcraft-speedup-cli.php --worker        the container: the short tables first, then steps 1-3, gently; then every few
 *                                                 minutes new and changed recipes; never ends
 *   --host=IP       which database server (default: FOODCRAFT_DB_HOST, else foodcraft.config.php's choice)
 *   --config=PATH   another foodcraft.config.php (default: the one next to this file)
 *   --chunk=N       recipes per step for the ingredient index (200-5000, default 2000)
 *
 * Command line only: it refuses to run as a web page. The password stays in foodcraft.config.php (never printed).
 * Progress: data/speedup-status-<host>.json (the Speed up window shows it). The SQL and word rules are the same as
 * api.php (/api/speed/step): keep the two in step.
 */
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }

require_once __DIR__ . DIRECTORY_SEPARATOR . 'foodcraft-lists.php';
$opts = getopt('', ['config:', 'words', 'worker', 'chunk:', 'host:', 'lists']);
$cfgPath = $opts['config'] ?? (__DIR__ . DIRECTORY_SEPARATOR . 'foodcraft.config.php');
$worker = isset($opts['worker']);
$chunk = max(200, min(5000, (int)($opts['chunk'] ?? 2000)));
function say(string $m): void { echo '[' . date('Y-m-d H:i:s') . "] $m\n"; @flush(); }

function fc_connect(string $cfgPath, array $opts): array {
    $cfg = @include $cfgPath;
    if (!is_array($cfg)) throw new RuntimeException("cannot read the settings at $cfgPath");
    $host = (string)($opts['host'] ?? (getenv('FOODCRAFT_DB_HOST') ?: ($cfg['host'] ?? '127.0.0.1')));
    $port = (int)($cfg['port'] ?? 3307);
    try {
        $pdo = new PDO(sprintf('mysql:host=%s;port=%d;dbname=%s;charset=utf8mb4', $host, $port, (string)($cfg['database'] ?? 'foodcraft')),
            (string)($cfg['user'] ?? 'foodcraft'), is_string($cfg['password'] ?? null) ? $cfg['password'] : '',
            [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC, PDO::ATTR_TIMEOUT => 10]);
    } catch (Throwable $e) { throw new RuntimeException('cannot connect to ' . $host . ':' . $port . ': ' . preg_replace('/using password.*/i', '', $e->getMessage())); }
    $pdo->exec('SET SESSION net_read_timeout = 3600, net_write_timeout = 3600, wait_timeout = 28800');
    return [$pdo, $host, $port];
}

// progress for the Speed up window: one file per database server (the mirror copies data/ between servers)
function status_put(string $host, array $s): void {
    $dir = __DIR__ . '/data'; if (!is_dir($dir)) @mkdir($dir, 0777, true);
    $key = in_array($host, ['127.0.0.1', 'localhost', '::1'], true) ? gethostname() : $host;   // this server's own database: named after the server
    $f = "$dir/speedup-status-" . preg_replace('/[^0-9a-z.\-]/i', '_', strtolower($key)) . '.json';
    $s['host'] = $host; $s['updated'] = date('c'); $s['pid'] = getmypid(); $s['worker'] = gethostname();
    @file_put_contents($f, json_encode($s, JSON_PRETTY_PRINT)); @chmod($f, 0666);
}

function has_index(PDO $pdo, string $n): bool { $st = $pdo->prepare('SHOW INDEX FROM recipes WHERE Key_name = ?'); $st->execute([$n]); return (bool)$st->fetch(); }

// steps 1 + 2 (each does nothing when already done)
function sort_steps(PDO $pdo, callable $note): void {
    $cols = []; foreach ($pdo->query('SHOW COLUMNS FROM recipes')->fetchAll() as $c) $cols[strtolower($c['Field'])] = true;
    $add = [];
    if (empty($cols['title_key'])) $add[] = 'ADD COLUMN title_key VARCHAR(64) AS (LOWER(LEFT(TRIM(title), 64))) VIRTUAL';
    if (empty($cols['first_letter'])) $add[] = "ADD COLUMN first_letter CHAR(1) AS (IF(UPPER(LEFT(TRIM(title), 1)) BETWEEN 'A' AND 'Z', UPPER(LEFT(TRIM(title), 1)), '#')) VIRTUAL";
    if ($add) { $note('1. adding the sort columns'); $t = microtime(true); $pdo->exec('ALTER TABLE recipes ' . implode(', ', $add)); say(sprintf('1. Sort columns added (%.1f s).', microtime(true) - $t)); }
    else say('1. Sort columns were already there.');
    foreach (['idx_recipes_title_key' => '(title_key, id)', 'idx_recipes_vis_letter' => '(visibility, first_letter, title_key)'] as $name => $def) {
        if (has_index($pdo, $name)) { say("2. $name was already there."); continue; }
        $note("2. building $name"); say("2. Building $name (reads every recipe; a few minutes)...");
        $t = microtime(true);
        try { $pdo->exec("ALTER TABLE recipes ADD INDEX $name $def, ALGORITHM=INPLACE, LOCK=NONE"); }
        catch (Throwable $e) { say('   (online build refused: ' . $e->getMessage() . '; building the plain way)'); $pdo->exec("ALTER TABLE recipes ADD INDEX $name $def"); }
        say(sprintf('   %s built (%.0f s).', $name, microtime(true) - $t));
    }
    foreach (glob(__DIR__ . '/data/cache/*.json') ?: [] as $f) @unlink($f);   // the page's cached totals start fresh
}

// step 3: ingredient CRC index (same rules as api.php)
const FC_STOP = ['cup','cups','tbsp','tsp','tablespoon','tablespoons','teaspoon','teaspoons','ounce','ounces','pound','pounds','lbs','gram','grams','ml','liter','liters','litre','pint','pints','quart','quarts','gallon','can','cans','jar','jars','package','packages','pkg','pkgs','box','bag','bunch','bunches','clove','cloves','slice','slices','piece','pieces','pinch','dash','sprig','sprigs','stalk','stalks','stick','sticks','large','small','medium','big','whole','fresh','freshly','frozen','dried','dry','chopped','minced','diced','sliced','grated','shredded','crushed','ground','finely','coarsely','thinly','lightly','peeled','seeded','cored','halved','quartered','cubed','beaten','melted','softened','room','temperature','taste','optional','divided','plus','more','about','cooked','uncooked','raw','boneless','skinless','lean','extra','virgin','low','sodium','reduced','fat','free','nonfat','light','unsalted','salted','sweetened','unsweetened','packed','firmly','drained','rinsed','canned','prepared','homemade','ripe','and','with','for','into','the','inch','inches','each','other','such','your','favorite','cut','size','bite','pieces','thick','thin','well','very','some','few','approximately','total','container','containers','envelope','carton','bottle','loaf','head','heads','strip','strips','fillet','fillets','leaves','leaf','sheet','sheets','handful','drop','drops','scoop','packet','packets','tub'];
function fc_norm_word(string $w): string {
    $n = strlen($w);
    if ($n > 4 && substr($w, -3) === 'ies') return substr($w, 0, -3) . 'y';
    if ($n > 4 && substr($w, -3) === 'oes') return substr($w, 0, -2);
    if ($n > 4 && preg_match('/(ches|shes|sses|xes)$/', $w)) return substr($w, 0, -2);
    if ($n > 3 && substr($w, -1) === 's' && substr($w, -2) !== 'ss' && substr($w, -2) !== 'us') return substr($w, 0, -1);
    return $w;
}
function fc_line_words(string $line): array {
    static $stop = null; if ($stop === null) $stop = array_flip(FC_STOP);
    $line = strtolower(preg_replace('/\([^)]*\)/', ' ', $line));
    $out = [];
    foreach (preg_split('/[^a-z]+/', $line) as $w) {
        if (strlen($w) < 3 || isset($stop[$w])) continue;
        $w = fc_norm_word($w);
        if (strlen($w) < 3 || isset($stop[$w])) continue;
        $out[] = $w;
    }
    return array_slice(array_values(array_unique($out)), -3);
}
function fc_ing_lines($json): array {
    $a = is_array($json) ? $json : json_decode((string)$json, true);
    if (!is_array($a)) return [];
    $out = [];
    foreach ($a as $i) $out[] = is_array($i) ? trim(($i['amount'] ?? '') . ' ' . ($i['item'] ?? '')) : (string)$i;
    return $out;
}
function words_tables(PDO $pdo): void {
    $pdo->exec('CREATE TABLE IF NOT EXISTS fc_jobs (name VARCHAR(40) NOT NULL PRIMARY KEY, cursor_id BIGINT UNSIGNED NOT NULL DEFAULT 0, done TINYINT NOT NULL DEFAULT 0, info TEXT NULL, updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4');
    $pdo->exec('CREATE TABLE IF NOT EXISTS recipe_words (word_crc INT UNSIGNED NOT NULL, recipe_id BIGINT UNSIGNED NOT NULL, line_no TINYINT UNSIGNED NOT NULL, PRIMARY KEY (word_crc, recipe_id, line_no), KEY idx_rw_recipe (recipe_id, word_crc)) ENGINE=InnoDB');
    $pdo->exec('CREATE TABLE IF NOT EXISTS recipe_word_df (word_crc INT UNSIGNED NOT NULL PRIMARY KEY, word VARCHAR(40) NOT NULL, df INT UNSIGNED NOT NULL DEFAULT 0) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4');
}
// one chunk of recipes with id > $cursor; returns the last id done (or $cursor when there is nothing new)
function words_chunk(PDO $pdo, int $cursor, int $limit, int $maxId): array {
    $sel = $pdo->prepare('SELECT id, ingredients_json FROM recipes WHERE id > ? ORDER BY id ASC LIMIT ' . $limit);
    $sel->execute([$cursor]); $rows = $sel->fetchAll();
    if (!$rows) return [$cursor, 0];
    $vals = []; $df = []; $last = $cursor;
    foreach ($rows as $r) {
        $id = (int)$r['id']; $last = $id; $seen = [];
        foreach (fc_ing_lines($r['ingredients_json']) as $ln => $line) {
            if ($ln > 250) break;
            foreach (fc_line_words($line) as $w) {
                $crc = crc32($w); $vals[] = "($crc,$id,$ln)";
                if (!isset($seen[$crc])) { $seen[$crc] = 1; if (!isset($df[$crc])) $df[$crc] = [$w, 0]; $df[$crc][1]++; }
            }
        }
    }
    $pdo->beginTransaction();
    foreach (array_chunk($vals, 4000) as $part) $pdo->exec('INSERT IGNORE INTO recipe_words (word_crc, recipe_id, line_no) VALUES ' . implode(',', $part));
    foreach (array_chunk($df, 1000, true) as $part) {
        $p = []; foreach ($part as $crc => [$w, $c]) array_push($p, $crc, $w, $c);
        $pdo->prepare('INSERT INTO recipe_word_df (word_crc, word, df) VALUES ' . implode(',', array_fill(0, count($part), '(?,?,?)')) . ' ON DUPLICATE KEY UPDATE df = df + VALUES(df)')->execute($p);
    }
    $pdo->prepare("INSERT INTO fc_jobs (name, cursor_id, done) VALUES ('words', ?, ?) ON DUPLICATE KEY UPDATE cursor_id = VALUES(cursor_id), done = VALUES(done)")->execute([$last, $last >= $maxId ? 1 : 0]);
    $pdo->commit();
    return [$last, count($rows)];
}
function words_cursor(PDO $pdo): int { return (int)($pdo->query("SELECT cursor_id FROM fc_jobs WHERE name = 'words'")->fetchColumn() ?: 0); }

// ---- one-off runs ---------------------------------------------------------------------------------------------
if (!$worker) {
    try { [$pdo, $host, $port] = fc_connect($cfgPath, $opts); } catch (Throwable $e) { fwrite(STDERR, $e->getMessage() . "\n"); exit(1); }
    say('Connected to ' . $pdo->query('SELECT VERSION()')->fetchColumn() . " at $host:$port");
    if (isset($opts['lists'])) {   // the short tables only
        $t0 = microtime(true); $last = 0;
        $r = fcl_sync($pdo, PHP_INT_MAX, 20000, function ($cur, $max) use (&$last, $t0) { if (microtime(true) - $last > 10) { $last = microtime(true); say(sprintf('   short list: id %d of %d (%.0f%%, %.0f s)', $cur, $max, 100 * $cur / max(1, $max), microtime(true) - $t0)); } });
        say(sprintf('Short tables ready: %d lines added, %d changed, %d references (%.0f s).', $r['added'], $r['changed'], $pdo->query('SELECT COUNT(*) FROM fc_ref')->fetchColumn(), microtime(true) - $t0));
        exit(0);
    }
    sort_steps($pdo, function () {});
    if (!isset($opts['words'])) { say('Done. (Step 3, the ingredient index: run again with --words.)'); exit(0); }
    words_tables($pdo);
    $cursor = words_cursor($pdo); $maxId = (int)$pdo->query('SELECT MAX(id) FROM recipes')->fetchColumn();
    say("3. Ingredient index from id $cursor to $maxId, $chunk recipes a step...");
    $t0 = microtime(true); $done = 0;
    while ($cursor < $maxId) {
        [$cursor, $n] = words_chunk($pdo, $cursor, $chunk, $maxId); if (!$n) break; $done += $n;
        if ($done % ($chunk * 20) < $chunk) { $rate = $done / max(1, microtime(true) - $t0); say(sprintf('   at id %d of %d (%d recipes/s, about %d min left)', $cursor, $maxId, $rate, ($maxId - $cursor) / max(1, $rate) / 60)); }
    }
    say('3. Ingredient index done: ' . $pdo->query('SELECT COUNT(*) FROM recipe_word_df')->fetchColumn() . ' different words.');
    exit(0);
}

// ---- the worker (foodcraft-worker container): never ends; a lost database is waited for, not an error -------------
say('foodcraft-worker starting (chunk ' . $chunk . ')');
$host = (string)($opts['host'] ?? (getenv('FOODCRAFT_DB_HOST') ?: '?'));
while (true) {
    try {
        [$pdo, $host, $port] = fc_connect($cfgPath, $opts);
        say('Connected to ' . $pdo->query('SELECT VERSION()')->fetchColumn() . " at $host:$port");
        $state = ['state' => 'sorting', 'step' => 'checking the sort columns and indexes'];
        status_put($host, $state);
        // the short tables first: they are what the pages read
        $r = fcl_sync($pdo, PHP_INT_MAX, 10000, function ($cur, $max) use ($host) { status_put($host, ['state' => 'indexing', 'step' => 'the short list (recipe_list)', 'cursor' => $cur, 'maxId' => $max, 'percent' => round(100 * $cur / max(1, $max), 1)]); usleep(200000); });
        say("short tables: {$r['added']} added, {$r['changed']} changed");
        sort_steps($pdo, function ($what) use ($host) { status_put($host, ['state' => 'sorting', 'step' => $what]); });
        words_tables($pdo);
        $idle = 0;
        while (true) {
            $r = fcl_sync($pdo, 200000, 10000);   // new and changed recipes into the short tables
            if ($r['added'] || $r['changed']) say("short tables: {$r['added']} added, {$r['changed']} changed");
            if (mt_rand(1, 36) === 1) { $g = fcl_prune($pdo); if ($g) say("short tables: $g deleted recipes taken out"); }   // about every 3 hours
            $maxId = (int)$pdo->query('SELECT MAX(id) FROM recipes')->fetchColumn();
            $cursor = words_cursor($pdo);
            $t0 = microtime(true); $done = 0;
            while ($cursor < $maxId) {
                [$cursor, $n] = words_chunk($pdo, $cursor, $chunk, $maxId);
                if (!$n) break;
                $done += $n;
                $rate = $done / max(1, microtime(true) - $t0);
                status_put($host, ['state' => 'indexing', 'step' => '3. ingredient index', 'cursor' => $cursor, 'maxId' => $maxId,
                    'percent' => round(100 * $cursor / max(1, $maxId), 1), 'perSecond' => (int)$rate, 'minutesLeft' => (int)(($maxId - $cursor) / max(1, $rate) / 60)]);
                if ($done % ($chunk * 25) < $chunk) say(sprintf('3. at id %d of %d (%.1f%%, %d recipes/s)', $cursor, $maxId, 100 * $cursor / max(1, $maxId), $rate));
                usleep(300000);   // a short breath between steps, so the web pages always get their turn
            }
            if ($done) say('3. Ingredient index up to date (' . $pdo->query('SELECT COUNT(*) FROM recipe_word_df')->fetchColumn() . ' different words).');
            status_put($host, ['state' => 'idle', 'step' => 'everything built; new and changed recipes are added every 5 minutes', 'cursor' => $cursor, 'maxId' => $maxId, 'percent' => 100]);
            if (!has_index($pdo, 'idx_recipes_title_key')) break;   // someone dropped an index: back to steps 1-2
            sleep(300);
        }
    } catch (Throwable $e) {
        say('waiting for the database: ' . $e->getMessage());
        status_put($host, ['state' => 'waiting', 'step' => 'the database is not answering; trying again in a minute', 'error' => substr($e->getMessage(), 0, 200)]);
        $pdo = null; sleep(60);
    }
}
