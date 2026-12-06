<?php
/**
 * Sort FoodCraft's recipes into the category trees (command line only), through the work ledger (fc_work):
 * fills fc_recipe_cat (P# / S#), fc_recipe_food (every food, for diet exclusions) and fc_recipe_unsure (for the local
 * AI or a look by hand). When the last chunk is checked in, the counts per branch are rebuilt.
 *
 *   php foodcraft-cats-cli.php --plan [--from=ID] [--to=ID] [--chunk=2000] [--restart]   put chunks on the ledger
 *   php foodcraft-cats-cli.php --work [--name=w1]     take chunks until none are left (start as many as you like)
 *   php foodcraft-cats-cli.php --state                where the job stands
 *   php foodcraft-cats-cli.php --retry                put failed chunks back
 *   php foodcraft-cats-cli.php --counts               only the counts
 * After the trees change: --plan --restart, then workers again.
 */
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
$_SERVER['SCRIPT_FILENAME'] = __FILE__;
require_once __DIR__ . '/foodcraft-lists.php';
require_once __DIR__ . '/foodcraft-cats.php';
ini_set('memory_limit', '1024M');
const JOB = 'cats-sort';
function say(string $m): void { echo '[' . date('H:i:s') . "] $m\n"; @flush(); }

$o = getopt('', ['plan', 'work', 'state', 'retry', 'counts', 'from:', 'to:', 'chunk:', 'restart', 'name:', 'config:']);
$cfg = @include ($o['config'] ?? __DIR__ . '/foodcraft.config.php');
if (!is_array($cfg)) { say('cannot read the settings'); exit(1); }
$pdo = new PDO(sprintf('mysql:host=%s;port=%d;dbname=%s;charset=utf8mb4', (string)($cfg['host'] ?? '127.0.0.1'), (int)($cfg['port'] ?? 3307), (string)($cfg['database'] ?? 'foodcraft')),
    (string)($cfg['user'] ?? 'foodcraft'), is_string($cfg['password'] ?? null) ? $cfg['password'] : '',
    [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC, PDO::ATTR_TIMEOUT => 10]);
$pdo->exec('SET SESSION net_read_timeout = 3600, net_write_timeout = 3600, wait_timeout = 28800');
fcl_tables($pdo); fcc_tables($pdo); fcw_table($pdo);

$show = function () use ($pdo) {
    $s = fcw_state($pdo, JOB); $all = $s['todo'] + $s['out'] + $s['in'] + $s['failed'];
    $rate = $s['ms'] ? $s['rows'] / ($s['ms'] / 1000) : 0;
    say(sprintf('ledger: %d chunks · %d in · %d out · %d todo · %d failed · %s recipes sorted · %d/s per worker',
        $all, $s['in'], $s['out'], $s['todo'], $s['failed'], number_format($s['rows']), $rate));
    foreach ($s['busy'] as $b) say("   {$b['worker']} has {$b['id_from']}–{$b['id_to']} since {$b['taken_at']}");
    return $s;
};

if (isset($o['plan'])) {
    if (isset($o['restart'])) fcw_clear($pdo, JOB);
    $pdo->exec("UPDATE fc_jobs SET done = 0 WHERE name = '" . JOB . "-counted'");   // new work: the counts are made again at the end
    $max = (int)$pdo->query('SELECT MAX(id) FROM recipes')->fetchColumn();
    $n = fcw_plan($pdo, JOB, (int)($o['from'] ?? 0), min($max, (int)($o['to'] ?? $max)), max(200, min(10000, (int)($o['chunk'] ?? 2000))));
    say("planned {$n} new chunks"); $show();
}
if (isset($o['retry'])) { say('put back: ' . fcw_retry($pdo, JOB)); $pdo->exec("UPDATE fc_jobs SET done = 0 WHERE name = '" . JOB . "-counted'"); $show(); }
if (isset($o['state'])) $show();
if (isset($o['work'])) {
    $me = ($o['name'] ?? 'w') . '@' . gethostname() . ':' . getmypid(); $n = 0;
    say("{$me}: working");
    while ($line = fcw_take($pdo, JOB, $me)) {
        $t = microtime(true);
        try { $rows = fcc_sort_range($pdo, (int)$line['id_from'], (int)$line['id_to']); fcw_back($pdo, (int)$line['id'], $rows, (int)((microtime(true) - $t) * 1000)); $n += $rows; }
        catch (Throwable $e) { fcw_back($pdo, (int)$line['id'], null, (int)((microtime(true) - $t) * 1000), $e->getMessage()); say("  {$line['id_from']}–{$line['id_to']} failed: " . $e->getMessage()); }
        if ($n && $n % 50000 < 2000) $show();
    }
    say("{$me}: nothing left to take ({$n} recipes sorted by me)");
    // the last worker out rebuilds the counts (once: a lock stops two doing it together)
    $s = fcw_state($pdo, JOB);
    if (!$s['todo'] && !$s['out'] && (int)$pdo->query("SELECT GET_LOCK('fc-cats-counts', 0)")->fetchColumn()) {
        if (empty(fcl_cursor($pdo, JOB . '-counted')['done'])) { say('counts…'); fcc_counts($pdo); fcl_set($pdo, JOB . '-counted', 0, date('c'), true); }
        $pdo->query("SELECT RELEASE_LOCK('fc-cats-counts')");
    }
}
if (isset($o['counts'])) { say('counts…'); fcc_counts($pdo); }
$u = $pdo->query('SELECT why, COUNT(*) n FROM fc_recipe_unsure GROUP BY why')->fetchAll(PDO::FETCH_KEY_PAIR);
say('unsure so far: ' . json_encode($u));
