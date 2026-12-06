<?php
/**
 * craft-db.php: the Craft database rota, shared by every Craft app with a database (master: pluginscraft/include).
 * An app keeps a LIST of databases (add as many as you like). Each request uses the first one in the list that is
 * alive AND set up for this app; the list order is the preference (with "own server first", the database on the
 * server the page came from goes to the top). Every 30 seconds each database is checked:
 *   green  alive        it says hello and this app's login + database work there
 *   yellow unconfigured it says hello, but this app is not set up there (no login, wrong password, no database)
 *   red    down         no hello within 2 seconds (stopped, or stuck: a stuck server takes the call but never answers)
 * What each request used (which database, how long, ok or the error) is kept as "activity" (the last 60).
 * Nothing here ever returns a password.
 *
 *   $cfg = craft_db_pick(__DIR__, 'foodcraft', $base);   // $base = the app's own settings (host, port, database, user, password)
 *   craft_db_note('foodcraft', $cfg['id'], '/api/recipes', $ms, $error);
 *   craft_db_route(__DIR__, 'foodcraft', $base, $route, $method, $body, $isOwner);   // /api/db/status, /api/db/check, /api/db/servers
 * The list lives in <app>.databases.php beside the app (never in git; each server keeps its own).
 */
if (basename(__FILE__) === basename($_SERVER['SCRIPT_FILENAME'] ?? '')) { http_response_code(403); exit('Forbidden'); }

const CRAFT_DB_VERSION = '2026-12-06';

function craft_db_file(string $dir, string $app): string { return $dir . DIRECTORY_SEPARATOR . $app . '.databases.php'; }
function craft_db_tmp(string $app, string $what): string { return sys_get_temp_dir() . "/craft-db-$app-$what.json"; }
function craft_db_read(string $f): array { $j = @json_decode((string)@file_get_contents($f), true); return is_array($j) ? $j : []; }
function craft_db_write(string $f, array $j): void { @file_put_contents($f, json_encode($j, JSON_UNESCAPED_SLASHES), LOCK_EX); }
function craft_db_id(string $host, int $port, string $db): string { return substr(sha1(strtolower("$host:$port/$db")), 0, 8); }

/** the server this page runs on (its LAN address) */
function craft_db_me(): string {
    $me = (string)($_SERVER['SERVER_ADDR'] ?? '');
    if ($me === '' || $me === '127.0.0.1' || $me === '::1') { $ips = @gethostbynamel((string)gethostname()) ?: []; foreach ($ips as $ip) if (strpos($ip, '127.') !== 0) { $me = $ip; break; } }
    return $me;
}

/** the list of databases: the app's <app>.databases.php, or (first time) made from its settings file */
function craft_db_list(string $dir, string $app, array $base): array {
    $f = craft_db_file($dir, $app);
    $saved = is_file($f) ? (include $f) : null;
    if (!is_array($saved) || empty($saved['servers'])) {
        $hosts = !empty($base['servers']) ? (array)$base['servers'] : [(string)($base['host'] ?? '127.0.0.1')];
        $saved = ['ownFirst' => true, 'servers' => array_map(fn ($h) => ['host' => (string)$h], $hosts)];
    }
    $out = [];
    foreach ($saved['servers'] as $s) {
        $s = (array)$s;
        $e = [
            'host' => trim((string)($s['host'] ?? '')), 'port' => (int)($s['port'] ?? 0) ?: (int)($base['port'] ?? 3306),
            'database' => trim((string)($s['database'] ?? '')) ?: (string)($base['database'] ?? ''),
            'user' => trim((string)($s['user'] ?? '')) ?: (string)($base['user'] ?? ''),
            'password' => (string)($s['password'] ?? '') !== '' ? (string)$s['password'] : (string)($base['password'] ?? ''),
            'ownLogin' => (string)($s['password'] ?? '') !== '' || trim((string)($s['user'] ?? '')) !== '',
            'name' => trim((string)($s['name'] ?? '')), 'enabled' => !array_key_exists('enabled', $s) || !empty($s['enabled']),
        ];
        if ($e['host'] === '') continue;
        $e['id'] = craft_db_id($e['host'], $e['port'], $e['database']);
        if ($e['name'] === '') $e['name'] = $e['host'];
        $out[] = $e;
    }
    return ['ownFirst' => !array_key_exists('ownFirst', $saved) || !empty($saved['ownFirst']), 'use' => (string)($saved['use'] ?? ''), 'servers' => $out];
}

/** the order requests try them in: the list order, with this server's own database first when ownFirst is on */
function craft_db_order(array $L): array {
    $s = array_values(array_filter($L['servers'], fn ($e) => $e['enabled']));
    if ($L['ownFirst']) { $me = craft_db_me(); usort($s, fn ($a, $b) => ($b['host'] === $me) <=> ($a['host'] === $me)); }
    // "Use this one" (chosen by hand) goes before everything; if it is down, the rest stand in until it is back
    $use = (string)($L['use'] ?? '');
    if ($use !== '') usort($s, fn ($a, $b) => ($b['id'] === $use) <=> ($a['id'] === $use));
    return $s;
}

/** one database: green / yellow / red, with the time it took and what went wrong */
function craft_db_probe(array $e): array {
    $t = microtime(true);
    $sock = @fsockopen($e['host'], $e['port'], $errno, $errstr, 2);
    if (!$sock) return ['state' => 'down', 'ms' => (int)round((microtime(true) - $t) * 1000), 'error' => 'no answer at ' . $e['host'] . ':' . $e['port'] . ($errstr ? " ($errstr)" : '')];
    stream_set_timeout($sock, 2); $hello = (string)@fread($sock, 128); fclose($sock);
    if (strlen($hello) < 6 || ord($hello[4]) !== 10) return ['state' => 'down', 'ms' => (int)round((microtime(true) - $t) * 1000), 'error' => 'the server took the call but never said hello (stuck or busy)'];
    $nul = strpos($hello, "\0", 5); $version = $nul ? substr($hello, 5, $nul - 5) : '';
    if ($e['user'] === '' || $e['password'] === '' || $e['database'] === '') return ['state' => 'unconfigured', 'ms' => (int)round((microtime(true) - $t) * 1000), 'version' => $version, 'error' => 'no login or database set for this app'];
    try {
        $pdo = new PDO("mysql:host={$e['host']};port={$e['port']};dbname={$e['database']};charset=utf8mb4", $e['user'], $e['password'], [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_TIMEOUT => 3]);
        $pdo->query('SELECT 1')->fetchColumn(); $pdo = null;
        return ['state' => 'alive', 'ms' => (int)round((microtime(true) - $t) * 1000), 'version' => $version];
    } catch (Throwable $x) {
        $m = preg_replace('/using password: \w+/i', '', $x->getMessage());
        $why = stripos($m, '1045') !== false || stripos($m, 'Access denied') !== false ? "this app's login is not set up there (or its password differs)"
             : (stripos($m, '1049') !== false || stripos($m, 'Unknown database') !== false ? "there is no '{$e['database']}' database there" : trim($m));
        return ['state' => 'unconfigured', 'ms' => (int)round((microtime(true) - $t) * 1000), 'version' => $version, 'error' => $why];
    }
}

/** check every database (at most every 30 s unless $force); remembers which is preferred and which is in use */
function craft_db_check(string $dir, string $app, array $base, bool $force = false): array {
    $f = craft_db_tmp($app, 'state'); $st = craft_db_read($f);
    if (!$force && ($st['checkedAt'] ?? 0) > time() - 30 && isset($st['servers'])) return $st;
    $L = craft_db_list($dir, $app, $base); $order = craft_db_order($L);
    $servers = [];
    foreach ($L['servers'] as $e) $servers[$e['id']] = $e['enabled'] ? craft_db_probe($e) + ['checkedAt' => time()] : ['state' => 'off', 'checkedAt' => time()];
    $inUse = null; foreach ($order as $e) if (($servers[$e['id']]['state'] ?? '') === 'alive') { $inUse = $e['id']; break; }
    $st = ['checkedAt' => time(), 'me' => craft_db_me(), 'preferred' => $order[0]['id'] ?? null, 'inUse' => $inUse, 'servers' => $servers];
    craft_db_write($f, $st);
    return $st;
}

/** the settings for this request: the database in use (or the preferred one when none is alive, so the error says why) */
function craft_db_pick(string $dir, string $app, array $base): array {
    $st = craft_db_check($dir, $app, $base);
    $L = craft_db_list($dir, $app, $base);
    $want = $st['inUse'] ?? $st['preferred'] ?? null;
    foreach ($L['servers'] as $e) if ($e['id'] === $want) return array_merge($base, $e);
    return array_merge($base, $L['servers'][0] ?? []);
}

/** the computer asking: its address and a short name for its browser and system ("Chrome · Windows") */
function craft_db_client(): array {
    $ua = (string)($_SERVER['HTTP_USER_AGENT'] ?? '');
    $b = preg_match('/Edg\//', $ua) ? 'Edge' : (preg_match('/OPR\//', $ua) ? 'Opera' : (preg_match('/Firefox\//', $ua) ? 'Firefox' : (preg_match('/Chrome\//', $ua) ? 'Chrome' : (preg_match('/Safari\//', $ua) ? 'Safari' : (preg_match('/curl|php|python|wget/i', $ua) ? 'script' : 'browser')))));
    $o = preg_match('/Windows/', $ua) ? 'Windows' : (preg_match('/Android/', $ua) ? 'Android' : (preg_match('/iPhone|iPad/', $ua) ? 'iPhone/iPad' : (preg_match('/Mac OS/', $ua) ? 'Mac' : (preg_match('/Linux/', $ua) ? 'Linux' : ''))));
    return ['ip' => (string)($_SERVER['REMOTE_ADDR'] ?? ''), 'device' => $b . ($o ? " · $o" : '')];
}

/** a request has opened its database connection: remember which computer it is for (so "Right now" can say so) */
function craft_db_begin(string $app, string $id, int $conn, string $what): void {
    if ($conn <= 0) return;
    $f = craft_db_tmp($app, 'live'); $L = craft_db_read($f); $now = microtime(true);
    foreach ($L as $k => $e) if (($e['at'] ?? 0) < $now - 900) unset($L[$k]);   // forgotten ones (a crash) go after 15 min
    $L[$id . ':' . $conn] = ['at' => round($now, 2), 'db' => $id, 'conn' => $conn, 'what' => substr($what, 0, 160)] + craft_db_client();
    craft_db_write($f, $L);
}

/** one request's use of a database (and when it failed, mark that one down so the next request moves on at once)
 *  $extra: who (user name), conn (its connection number, to take it off the live list) */
function craft_db_note(string $app, string $id, string $what, float $ms, ?string $error = null, array $extra = []): void {
    if (!empty($extra['conn'])) { $lf = craft_db_tmp($app, 'live'); $L = craft_db_read($lf); unset($L[$id . ':' . (int)$extra['conn']]); craft_db_write($lf, $L); }
    $f = craft_db_tmp($app, 'activity'); $a = craft_db_read($f);
    $a[] = ['at' => round(microtime(true), 2), 'db' => $id, 'what' => substr($what, 0, 160), 'ms' => (int)round($ms), 'ok' => $error === null, 'error' => $error === null ? null : substr(preg_replace('/using password: \w+/i', '', $error), 0, 200),
        'who' => substr((string)($extra['who'] ?? ''), 0, 60)] + craft_db_client();
    if (count($a) > 200) $a = array_slice($a, -200);
    craft_db_write($f, $a);
    if ($error !== null && preg_match('/2002|2006|2013|gone away|timed out|refused|Lost connection/i', $error)) {
        $sf = craft_db_tmp($app, 'state'); $st = craft_db_read($sf);
        if (isset($st['servers'][$id])) { $st['servers'][$id] = ['state' => 'down', 'error' => substr($error, 0, 200), 'checkedAt' => time()]; $st['checkedAt'] = 0; craft_db_write($sf, $st); }
    }
}

/** what the page shows (no passwords; addresses only for LAN visitors) */
function craft_db_public(string $dir, string $app, array $base, bool $lan): array {
    $st = craft_db_check($dir, $app, $base); $L = craft_db_list($dir, $app, $base);
    $out = [];
    foreach ($L['servers'] as $i => $e) {
        $p = $st['servers'][$e['id']] ?? ['state' => 'unknown'];
        $out[] = ['id' => $e['id'], 'pos' => $i + 1, 'name' => $e['name'], 'host' => $lan ? $e['host'] : null, 'port' => $lan ? $e['port'] : null,
            'database' => $lan ? $e['database'] : null, 'user' => $lan ? $e['user'] : null, 'ownLogin' => $e['ownLogin'], 'enabled' => $e['enabled'],
            'thisServer' => $e['host'] === ($st['me'] ?? ''), 'preferred' => $e['id'] === ($st['preferred'] ?? null), 'chosen' => $e['id'] === $L['use'], 'inUse' => $e['id'] === ($st['inUse'] ?? null)] + $p;
    }
    return ['app' => $app, 'version' => CRAFT_DB_VERSION, 'now' => time(), 'me' => $lan ? ($st['me'] ?? '') : null, 'ownFirst' => $L['ownFirst'], 'use' => $L['use'], 'checkedAt' => $st['checkedAt'] ?? 0,
        'listFile' => is_file(craft_db_file($dir, $app)) ? basename(craft_db_file($dir, $app)) : null, 'servers' => $out,
        'activity' => array_map(fn ($a) => $lan ? $a : array_diff_key($a, ['ip' => 1, 'who' => 1]), craft_db_read(craft_db_tmp($app, 'activity')))];
}

/** change the list (owner only): add, update, remove, move up/down, on/off, ownFirst, use (pin one by hand) */
function craft_db_change(string $dir, string $app, array $base, array $b): void {
    $f = craft_db_file($dir, $app);
    $saved = is_file($f) ? (include $f) : null;
    if (!is_array($saved) || empty($saved['servers'])) { $L = craft_db_list($dir, $app, $base); $saved = ['ownFirst' => $L['ownFirst'], 'servers' => array_map(fn ($e) => ['host' => $e['host'], 'port' => $e['port'], 'name' => $e['name']], $L['servers'])]; }
    $ids = array_map(fn ($s) => craft_db_id(trim((string)($s['host'] ?? '')), (int)($s['port'] ?? 0) ?: (int)($base['port'] ?? 3306), trim((string)($s['database'] ?? '')) ?: (string)($base['database'] ?? '')), $saved['servers']);
    $at = array_search((string)($b['id'] ?? ''), $ids, true);
    $act = (string)($b['action'] ?? '');
    $clean = function (array $s) use ($base): array {
        $host = trim((string)($s['host'] ?? ''));
        if (!preg_match('/^[A-Za-z0-9.\-:]{1,100}$/', $host)) throw new InvalidArgumentException('That address does not look right.');
        $db = trim((string)($s['database'] ?? ''));
        if ($db !== '' && !preg_match('/^[A-Za-z0-9_]{1,64}$/', $db)) throw new InvalidArgumentException('A database name is letters, digits and _ only.');
        $o = ['host' => $host, 'port' => (int)($s['port'] ?? 0) ?: (int)($base['port'] ?? 3306), 'name' => substr(trim((string)($s['name'] ?? '')), 0, 60), 'database' => $db,
              'user' => substr(trim((string)($s['user'] ?? '')), 0, 80), 'enabled' => !array_key_exists('enabled', $s) || !empty($s['enabled'])];
        if ((string)($s['password'] ?? '') !== '') $o['password'] = (string)$s['password'];
        return $o;
    };
    if ($act === 'add') $saved['servers'][] = $clean($b);
    elseif ($act === 'ownFirst') $saved['ownFirst'] = !empty($b['on']);
    elseif ($act === 'use') {   // pin one database by hand ('' = automatic again)
        if ((string)($b['id'] ?? '') !== '' && $at === false) throw new InvalidArgumentException('That database is not in the list.');
        if ((string)($b['id'] ?? '') === '') unset($saved['use']); else $saved['use'] = (string)$b['id'];
    }
    else {
        if ($at === false) throw new InvalidArgumentException('That database is not in the list.');
        if ($act === 'update') { $n = $clean($b + $saved['servers'][$at]); if (!isset($n['password']) && !empty($b['keepPassword']) && isset($saved['servers'][$at]['password'])) $n['password'] = $saved['servers'][$at]['password']; $saved['servers'][$at] = $n; }
        elseif ($act === 'remove') { if (count($saved['servers']) < 2) throw new InvalidArgumentException('Keep at least one database.'); array_splice($saved['servers'], $at, 1); }
        elseif ($act === 'up' || $act === 'down') { $to = $at + ($act === 'up' ? -1 : 1); if ($to >= 0 && $to < count($saved['servers'])) { $t = $saved['servers'][$to]; $saved['servers'][$to] = $saved['servers'][$at]; $saved['servers'][$at] = $t; } }
        elseif ($act === 'enable') $saved['servers'][$at]['enabled'] = !empty($b['on']);
        else throw new InvalidArgumentException('Unknown change.');
    }
    $php = "<?php\n// $app: the databases it may use, in order of preference (made by craft-db.php; never commit: it can hold passwords)\n"
         . "if (basename(__FILE__) === basename(\$_SERVER['SCRIPT_FILENAME'] ?? '')) { http_response_code(403); exit('Forbidden'); }\nreturn " . var_export($saved, true) . ";\n";
    if (@file_put_contents($f, $php, LOCK_EX) === false) throw new RuntimeException('Could not save ' . basename($f) . ' (is the folder writable?).');
    if (function_exists('opcache_invalidate')) @opcache_invalidate($f, true);
    @unlink(craft_db_tmp($app, 'state'));
}

/** full diagnostics of one database (owner): speeds, server facts, every table with rows and sizes */
function craft_db_diag(string $dir, string $app, array $base, string $id): array {
    $L = craft_db_list($dir, $app, $base); $e = null;
    foreach ($L['servers'] as $s) if ($s['id'] === $id || ($id === '' && !$e)) $e = $s;
    if (!$e) throw new InvalidArgumentException('That database is not in the list.');
    $r = ['id' => $e['id'], 'name' => $e['name'], 'host' => $e['host'], 'port' => $e['port'], 'database' => $e['database']];
    $t = microtime(true); $p = craft_db_probe($e); $r['probe'] = $p;
    if ($p['state'] !== 'alive') return $r;
    $t = microtime(true);
    $pdo = new PDO("mysql:host={$e['host']};port={$e['port']};dbname={$e['database']};charset=utf8mb4", $e['user'], $e['password'], [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_TIMEOUT => 4, PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC]);
    $speed = ['connectMs' => round((microtime(true) - $t) * 1000, 1)];
    $pings = []; for ($i = 0; $i < 5; $i++) { $t = microtime(true); $pdo->query('SELECT 1')->fetchColumn(); $pings[] = (microtime(true) - $t) * 1000; }
    $speed['pingMs'] = ['min' => round(min($pings), 2), 'avg' => round(array_sum($pings) / 5, 2), 'max' => round(max($pings), 2)];
    $t = microtime(true); $pdo->query('SELECT COUNT(*) FROM information_schema.TABLES')->fetchColumn(); $speed['catalogMs'] = round((microtime(true) - $t) * 1000, 1);
    $r['speed'] = $speed;
    $v = []; foreach ($pdo->query("SHOW GLOBAL VARIABLES WHERE Variable_name IN ('version','version_comment','innodb_buffer_pool_size','max_connections','log_bin','expire_logs_days','binlog_expire_logs_seconds','datadir','wait_timeout','max_allowed_packet')") as $x) $v[$x['Variable_name']] = $x['Value'];
    $g = []; foreach ($pdo->query("SHOW GLOBAL STATUS WHERE Variable_name IN ('Uptime','Threads_connected','Threads_running','Max_used_connections','Questions','Slow_queries','Innodb_buffer_pool_read_requests','Innodb_buffer_pool_reads','Aborted_connects')") as $x) $g[$x['Variable_name']] = $x['Value'];
    $hit = ($g['Innodb_buffer_pool_read_requests'] ?? 0) > 0 ? round(100 * (1 - ($g['Innodb_buffer_pool_reads'] ?? 0) / $g['Innodb_buffer_pool_read_requests']), 2) : null;
    $r['server'] = ['variables' => $v, 'status' => $g, 'cacheHitPercent' => $hit, 'queriesPerSecond' => ($g['Uptime'] ?? 0) > 0 ? round($g['Questions'] / $g['Uptime'], 2) : null];
    $q = $pdo->prepare('SELECT TABLE_NAME name, ENGINE engine, TABLE_ROWS rows_estimate, DATA_LENGTH data_bytes, INDEX_LENGTH index_bytes, DATA_FREE free_bytes, CREATE_TIME created, UPDATE_TIME updated FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? ORDER BY DATA_LENGTH + INDEX_LENGTH DESC');
    $q->execute([$e['database']]); $tables = $q->fetchAll();
    $r['tables'] = $tables;
    $r['totals'] = ['tables' => count($tables), 'rows_estimate' => array_sum(array_column($tables, 'rows_estimate')), 'data_bytes' => array_sum(array_column($tables, 'data_bytes')), 'index_bytes' => array_sum(array_column($tables, 'index_bytes'))];
    try { $r['processes'] = $pdo->query("SELECT ID id, USER user, COMMAND command, TIME seconds, STATE state, LEFT(INFO, 120) query FROM information_schema.PROCESSLIST WHERE COMMAND <> 'Sleep' ORDER BY TIME DESC LIMIT 20")->fetchAll(); } catch (Throwable $x) { $r['processes'] = []; }
    return $r;
}

/** the routes every app answers; returns false when the route is not one of them */
function craft_db_route(string $dir, string $app, array $base, string $route, string $method, array $body, callable $isOwner, callable $isLan): bool {
    $send = function (array $j, int $code = 200) { http_response_code($code); header('Content-Type: application/json; charset=utf-8'); header('Cache-Control: no-store'); echo json_encode($j, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE); exit; };
    if ($route === '/api/db/status' && $method === 'GET') $send(craft_db_public($dir, $app, $base, $isLan()));
    if ($route === '/api/db/check' && $method === 'POST') { craft_db_check($dir, $app, $base, true); $send(craft_db_public($dir, $app, $base, $isLan())); }
    if ($route === '/api/db/servers' && $method === 'POST') {
        if (!$isLan() || !$isOwner()) $send(['error' => 'Only the owner can change the databases (from the home network).'], 403);
        try { craft_db_change($dir, $app, $base, $body); craft_db_check($dir, $app, $base, true); $send(craft_db_public($dir, $app, $base, true)); }
        catch (Throwable $x) { $send(['error' => $x->getMessage()], 400); }
    }
    if ($route === '/api/db/diag' && $method === 'GET') {
        if (!$isLan() || !$isOwner()) $send(['error' => 'Diagnostics are for the owner (from the home network).'], 403);
        $ids = isset($_GET['id']) ? [(string)$_GET['id']] : array_column(craft_db_list($dir, $app, $base)['servers'], 'id');
        $out = []; foreach ($ids as $i) { try { $out[] = craft_db_diag($dir, $app, $base, $i); } catch (Throwable $x) { $out[] = ['id' => $i, 'error' => preg_replace('/using password: \w+/i', '', $x->getMessage())]; } }
        $send(['app' => $app, 'at' => time(), 'me' => craft_db_me(), 'databases' => $out]);
    }
    if ($route === '/api/db/now' && $method === 'GET') {
        if (!$isLan() || !$isOwner()) $send(['error' => 'Right now is for the owner (from the home network).'], 403);
        $send(craft_db_now($dir, $app, $base, isset($_GET['id']) ? (string)$_GET['id'] : null));
    }
    return false;
}

/** what the database is doing right now: every query it is running, each labelled with the computer and request
 *  that caused it (when it came through this web server), plus this web server's requests still in progress */
function craft_db_now(string $dir, string $app, array $base, ?string $id): array {
    $L = craft_db_list($dir, $app, $base); $st = craft_db_check($dir, $app, $base);
    $id = $id ?: ($st['inUse'] ?? $st['preferred'] ?? ($L['servers'][0]['id'] ?? ''));
    $e = null; foreach ($L['servers'] as $x) if ($x['id'] === $id) $e = $x;
    $live = craft_db_read(craft_db_tmp($app, 'live')); $now = microtime(true);
    $out = ['app' => $app, 'at' => round($now, 2), 'me' => craft_db_me(), 'db' => $id, 'name' => $e['name'] ?? $id, 'queries' => [], 'requests' => []];
    foreach ($live as $r) $out['requests'][] = $r + ['secs' => round($now - (float)$r['at'], 1)];
    if (!$e) { $out['error'] = 'That database is not in the list.'; return $out; }
    try {
        $pdo = new PDO("mysql:host={$e['host']};port={$e['port']};charset=utf8mb4", $e['user'], $e['password'], [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_TIMEOUT => 3]);
        $rows = $pdo->query("SELECT ID, USER, HOST, DB, COMMAND, TIME_MS, STATE, LEFT(INFO, 400) AS INFO FROM information_schema.PROCESSLIST
            WHERE COMMAND NOT IN ('Sleep', 'Daemon', 'Binlog Dump') AND ID <> CONNECTION_ID() ORDER BY TIME_MS DESC")->fetchAll(PDO::FETCH_ASSOC);
        foreach ($rows as $r) {
            $tag = $live[$id . ':' . (int)$r['ID']] ?? null;
            $out['queries'][] = ['conn' => (int)$r['ID'], 'user' => $r['USER'], 'from' => preg_replace('/:\d+$/', '', (string)$r['HOST']), 'db' => $r['DB'],
                'secs' => round(((float)$r['TIME_MS']) / 1000, 1), 'state' => $r['STATE'] ?: $r['COMMAND'], 'sql' => preg_replace('/\s+/', ' ', (string)$r['INFO']),
                'computer' => $tag['ip'] ?? null, 'device' => $tag['device'] ?? null, 'request' => $tag['what'] ?? null];
        }
    } catch (Throwable $x) { $out['error'] = preg_replace('/using password: \w+/i', '', $x->getMessage()); }
    return $out;
}
