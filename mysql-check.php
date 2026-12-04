<?php
/**
 * ============================================================================
 * FoodCraft — Persistent Server Config, MariaDB/MySQL Validator & LAN API (PHP)
 * ============================================================================
 * Sits beside `index.html` on Apache / Nginx / QNAP Web Server.
 *
 * HOW PERSISTENT CONFIGURATION WORKS:
 *   - Save your database settings in `foodcraft.config.php` in this SAME folder
 *     (ignored by Git so it is never pushed to GitHub, and guarded so browsers
 *     cannot read it directly). `.env` in this folder is also supported.
 *   - FoodCraft automatically reads `foodcraft.config.php` on every page load,
 *     verifies the live MariaDB/MySQL connection, and lets you use the Home Page
 *     directly with your live MariaDB database.
 *
 * SECURITY:
 *   1. Strict LAN-only guard using real socket REMOTE_ADDR (127.0.0.1, ::1,
 *      192.168.x.x, 10.x.x.x, 172.16-31.x.x). Public WAN callers get HTTP 403.
 *   2. Database connections are restricted to localhost or private LAN hosts.
 *   3. Never returns or logs saved passwords in any response.
 *   4. All recipe queries use PDO prepared statements.
 * ============================================================================
 */

declare(strict_types=1);

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    http_response_code(405);
    echo json_encode(['ok' => false, 'error' => 'Method not allowed. Use POST.']);
    exit;
}

function fc_is_private_ip(string $ip): bool {
    if ($ip === '127.0.0.1' || $ip === '::1') return true;
    if (strpos($ip, '::ffff:') === 0) {
        $ip = substr($ip, 7);
    }
    if (strpos($ip, '192.168.') === 0) return true;
    if (strpos($ip, '10.') === 0) return true;
    if (preg_match('/^172\.(1[6-9]|2[0-9]|3[0-1])\./', $ip) === 1) return true;
    return false;
}

function fc_is_allowed_db_host(string $host): bool {
    $lower = strtolower($host);
    if ($lower === 'localhost' || $lower === '127.0.0.1' || $lower === '::1') return true;
    if (strpos($lower, '169.254.') === 0 || strpos($lower, 'fe80:') === 0) return false;
    return fc_is_private_ip($lower);
}

// Strict LAN-only guard using real socket REMOTE_ADDR (never trusts spoofable proxy headers)
$remoteIp = (string)($_SERVER['REMOTE_ADDR'] ?? '');
if (!fc_is_private_ip($remoteIp)) {
    http_response_code(403);
    echo json_encode([
        'ok' => false,
        'lanRequired' => true,
        'remoteIp' => $remoteIp,
        'error' => 'For security, FoodCraft server setup and database access only accept local network connections. Open FoodCraft using your local LAN address (for example http://192.168.43.8/craft/foodcraft/) instead of a public domain.'
    ]);
    exit;
}

$raw = file_get_contents('php://input');
$data = json_decode($raw ?: '', true);
if (!is_array($data)) {
    http_response_code(400);
    echo json_encode(['ok' => false, 'error' => 'Invalid JSON request body.']);
    exit;
}

/**
 * Loads saved server configuration from `foodcraft.config.php` (preferred)
 * or `.env` in the same folder. Never leaks passwords outside PHP memory.
 */
function fc_load_saved_config(): array {
    $phpCfgPath = __DIR__ . DIRECTORY_SEPARATOR . 'foodcraft.config.php';
    if (is_file($phpCfgPath) && is_readable($phpCfgPath)) {
        $loaded = include $phpCfgPath;
        if (is_array($loaded)) {
            $pwd = is_string($loaded['password'] ?? null) ? $loaded['password'] : '';
            return [
                'found' => true,
                'sourceFile' => 'foodcraft.config.php',
                'sourcePath' => $phpCfgPath,
                'dbEngine' => (string)($loaded['dbEngine'] ?? 'mysql'),
                'host' => trim((string)($loaded['host'] ?? '192.168.43.8')),
                'port' => (int)($loaded['port'] ?? 3307),
                'database' => trim((string)($loaded['database'] ?? 'foodcraft')),
                'user' => trim((string)($loaded['user'] ?? 'foodcraft')),
                'password' => $pwd,
                'dataDir' => trim((string)($loaded['dataDir'] ?? './data')),
            ];
        }
    }

    $envPath = __DIR__ . DIRECTORY_SEPARATOR . '.env';
    if (is_file($envPath) && is_readable($envPath)) {
        $lines = @file($envPath, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES);
        if (is_array($lines)) {
            $env = [];
            foreach ($lines as $line) {
                $t = trim($line);
                if ($t === '' || $t[0] === '#') continue;
                $eq = strpos($t, '=');
                if ($eq === false) continue;
                $k = trim(substr($t, 0, $eq));
                $v = trim(substr($t, $eq + 1));
                if (strlen($v) >= 2 && (($v[0] === '"' && $v[strlen($v) - 1] === '"') || ($v[0] === "'" && $v[strlen($v) - 1] === "'"))) {
                    $v = substr($v, 1, -1);
                }
                $env[$k] = $v;
            }
            if (!empty($env['MYSQL_HOST']) || !empty($env['MYSQL_USER']) || !empty($env['MYSQL_DATABASE'])) {
                return [
                    'found' => true,
                    'sourceFile' => '.env',
                    'sourcePath' => $envPath,
                    'dbEngine' => (string)($env['DB_ENGINE'] ?? 'mysql'),
                    'host' => trim((string)($env['MYSQL_HOST'] ?? '192.168.43.8')),
                    'port' => (int)($env['MYSQL_PORT'] ?? 3307),
                    'database' => trim((string)($env['MYSQL_DATABASE'] ?? 'foodcraft')),
                    'user' => trim((string)($env['MYSQL_USER'] ?? 'foodcraft')),
                    'password' => (string)($env['MYSQL_PASSWORD'] ?? ''),
                    'dataDir' => trim((string)($env['FOODCRAFT_DATA_DIR'] ?? './data')),
                ];
            }
        }
    }

    return [
        'found' => false,
        'sourceFile' => null,
        'sourcePath' => $phpCfgPath,
        'dbEngine' => 'mysql',
        'host' => '192.168.43.8',
        'port' => 3307,
        'database' => 'foodcraft',
        'user' => 'foodcraft',
        'password' => '',
        'dataDir' => './data',
    ];
}

function fc_is_placeholder_password(string $pwd): bool {
    $t = trim($pwd);
    if ($t === '') return true;
    $placeholders = [
        'PASTE_YOUR_PASSWORD_HERE',
        'CHANGE_ME_STRONG_PASSWORD',
        'YOUR_PASSWORD_HERE',
        'YOUR_MARIADB_PASSWORD_HERE',
    ];
    return in_array(strtoupper($t), $placeholders, true);
}

function fc_validate_conn_params(string $host, int $port, string $database, string $user): ?string {
    if ($host === '' || strlen($host) > 253 || preg_match('/^[a-zA-Z0-9._:-]+$/', $host) !== 1) {
        return 'Invalid MySQL/MariaDB host.';
    }
    if (!fc_is_allowed_db_host($host)) {
        return 'For security, FoodCraft only connects to localhost or private LAN MySQL/MariaDB hosts (127.0.0.1, 192.168.x.x, 10.x.x.x).';
    }
    if ($port < 1 || $port > 65535) {
        return 'Port must be between 1 and 65535 (typical ports: 3307 for QNAP MariaDB 10, or 3306 for standard MySQL).';
    }
    if (preg_match('/^[a-zA-Z0-9_]{1,64}$/', $database) !== 1) {
        return 'Database name may only contain letters, numbers, and underscores.';
    }
    if ($user === '' || strlen($user) > 80) {
        return 'MySQL/MariaDB username is required.';
    }
    return null;
}

function fc_connect_pdo(string $host, int $port, string $user, string $password): array {
    $opts = [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_TIMEOUT => 4,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
    ];
    $tcpHost = (strtolower($host) === 'localhost') ? '127.0.0.1' : $host;
    $attempts = [[$tcpHost, $port]];

    if ($port === 3306) {
        $attempts[] = [$tcpHost, 3307];
        if ($tcpHost !== '127.0.0.1') $attempts[] = ['127.0.0.1', 3307];
    } elseif ($port === 3307) {
        if ($tcpHost !== '127.0.0.1') $attempts[] = ['127.0.0.1', 3307];
        $attempts[] = [$tcpHost, 3306];
    }

    $lastError = null;
    foreach ($attempts as $idx => $pair) {
        $tryHost = $pair[0];
        $tryPort = $pair[1];
        try {
            $dsn = sprintf('mysql:host=%s;port=%d;charset=utf8mb4', $tryHost, $tryPort);
            $pdo = new PDO($dsn, $user, $password, $opts);
            return [
                'pdo' => $pdo,
                'host' => $tryHost,
                'port' => $tryPort,
                'autoAdjusted' => $idx > 0,
            ];
        } catch (Throwable $e) {
            $lastError = $e;
            $msg = $e->getMessage();
            if (stripos($msg, 'Access denied') !== false || strpos($msg, '1045') !== false) {
                throw $e;
            }
        }
    }
    throw $lastError ?: new RuntimeException('Unable to reach MySQL/MariaDB.');
}

function fc_inspect_database(PDO $pdo, string $database): array {
    $verRow = $pdo->query('SELECT VERSION() AS version')->fetch();
    $serverVersion = (string)($verRow['version'] ?? '');
    $isMariaDb = stripos($serverVersion, 'mariadb') !== false;

    $dbStmt = $pdo->prepare('SELECT SCHEMA_NAME FROM INFORMATION_SCHEMA.SCHEMATA WHERE SCHEMA_NAME = ? LIMIT 1');
    $dbStmt->execute([$database]);
    $databaseExists = (bool)$dbStmt->fetch();

    $existingTables = [];
    $recipeCount = null;
    if ($databaseExists) {
        $tblStmt = $pdo->prepare('SELECT TABLE_NAME FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = ? ORDER BY TABLE_NAME ASC');
        $tblStmt->execute([$database]);
        $existingTables = array_column($tblStmt->fetchAll(), 'TABLE_NAME');
        if (in_array('recipes', $existingTables, true)) {
            $pdo->exec("USE `{$database}`");
            $cntRow = $pdo->query('SELECT COUNT(*) AS c FROM recipes')->fetch();
            $recipeCount = (int)($cntRow['c'] ?? 0);
        }
    }

    return [
        'serverVersion' => $serverVersion,
        'isMariaDb' => $isMariaDb,
        'databaseExists' => $databaseExists,
        'existingTables' => $existingTables,
        'recipeCount' => $recipeCount,
        'tablesReady' => $databaseExists && in_array('recipes', $existingTables, true) && in_array('users', $existingTables, true),
    ];
}

function fc_ensure_default_owner(PDO $pdo): int {
    $row = $pdo->query('SELECT id FROM users ORDER BY id ASC LIMIT 1')->fetch();
    if ($row && isset($row['id'])) {
        return (int)$row['id'];
    }
    $stmt = $pdo->prepare(
        'INSERT IGNORE INTO users (id, username, display_name, email, role, claimed, lifestyle_preferences_json) VALUES (?, ?, ?, ?, ?, ?, ?)'
    );
    $stmt->execute([1, 'owner', 'Kitchen Owner', 'owner@foodcraft.local', 'owner', 0, '{}']);
    $row2 = $pdo->query('SELECT id FROM users ORDER BY id ASC LIMIT 1')->fetch();
    return $row2 ? (int)$row2['id'] : 1;
}

function fc_format_error(Throwable $e, string $user): string {
    $msg = $e->getMessage();
    if (stripos($msg, 'REFERENCES command denied') !== false) {
        return 'Your MariaDB/MySQL user needs the REFERENCES privilege to create foreign keys. In phpMyAdmin -> User accounts -> Edit privileges for "' . $user . '" -> check REFERENCES under Administration -> click Go, then try again.';
    }
    if (stripos($msg, 'Access denied') !== false) {
        return 'Login rejected for "' . $user . '". Double-check the password in phpMyAdmin (and confirm host is % or 127.0.0.1). Raw error: ' . $msg;
    }
    return $msg;
}

$rawAction = (string)($data['action'] ?? 'test');
$savedCfg = fc_load_saved_config();

// ============================================================================
// 1. STATUS ACTION: Reads saved `foodcraft.config.php` / `.env` and verifies!
// ============================================================================
if ($rawAction === 'status') {
    $started = microtime(true);
    $baseResponse = [
        'ok' => true,
        'action' => 'status',
        'appDir' => __DIR__,
        'expectedConfigPath' => __DIR__ . DIRECTORY_SEPARATOR . 'foodcraft.config.php',
        'pdoMysqlLoaded' => extension_loaded('pdo_mysql'),
        'configFound' => $savedCfg['found'],
        'configFile' => $savedCfg['sourceFile'],
        'configPath' => $savedCfg['sourcePath'],
        'settings' => [
            'dbEngine' => $savedCfg['dbEngine'],
            'host' => $savedCfg['host'],
            'port' => $savedCfg['port'],
            'database' => $savedCfg['database'],
            'user' => $savedCfg['user'],
            'dataDir' => $savedCfg['dataDir'],
            'hasPassword' => !fc_is_placeholder_password($savedCfg['password']),
        ],
        'connected' => false,
        'ready' => false,
    ];

    if (!$savedCfg['found']) {
        $baseResponse['message'] = 'No saved server config found yet. Complete Step 1 & Step 2 to save foodcraft.config.php in ' . __DIR__ . '.';
        echo json_encode($baseResponse);
        exit;
    }

    if (fc_is_placeholder_password($savedCfg['password'])) {
        $baseResponse['error'] = 'Found ' . $savedCfg['sourceFile'] . ' on the server, but the password is still empty or set to PASTE_YOUR_PASSWORD_HERE. Edit ' . $savedCfg['sourceFile'] . ' with your MariaDB password and click Verify Saved Config again.';
        echo json_encode($baseResponse);
        exit;
    }

    if (!extension_loaded('pdo_mysql')) {
        $baseResponse['error'] = 'PHP pdo_mysql extension is not enabled on this web server.';
        echo json_encode($baseResponse);
        exit;
    }

    $paramErr = fc_validate_conn_params($savedCfg['host'], $savedCfg['port'], $savedCfg['database'], $savedCfg['user']);
    if ($paramErr !== null) {
        $baseResponse['error'] = 'Invalid setting in ' . $savedCfg['sourceFile'] . ': ' . $paramErr;
        echo json_encode($baseResponse);
        exit;
    }

    try {
        $connInfo = fc_connect_pdo($savedCfg['host'], $savedCfg['port'], $savedCfg['user'], $savedCfg['password']);
        /** @var PDO $pdo */
        $pdo = $connInfo['pdo'];
        $info = fc_inspect_database($pdo, $savedCfg['database']);
        $baseResponse['connected'] = true;
        $baseResponse['host'] = $connInfo['host'];
        $baseResponse['port'] = $connInfo['port'];
        $baseResponse['autoAdjusted'] = $connInfo['autoAdjusted'];
        $baseResponse['serverVersion'] = $info['serverVersion'];
        $baseResponse['isMariaDb'] = $info['isMariaDb'];
        $baseResponse['databaseExists'] = $info['databaseExists'];
        $baseResponse['existingTables'] = $info['existingTables'];
        $baseResponse['recipeCount'] = $info['recipeCount'];
        $baseResponse['tablesReady'] = $info['tablesReady'];
        $baseResponse['ready'] = $info['tablesReady'];
        $baseResponse['latencyMs'] = (int)round((microtime(true) - $started) * 1000);
        if ($info['tablesReady']) {
            $baseResponse['message'] = 'All server settings are verified and active! You can go back to the Home Page and use FoodCraft with your live MariaDB/MySQL database.';
        } else {
            $baseResponse['message'] = 'Connected to MariaDB/MySQL using ' . $savedCfg['sourceFile'] . ', but database "' . $savedCfg['database'] . '" still needs its tables initialized. Click "Create & Initialize Database" once.';
        }
        echo json_encode($baseResponse);
    } catch (Throwable $e) {
        $baseResponse['error'] = fc_format_error($e, $savedCfg['user']);
        $baseResponse['latencyMs'] = (int)round((microtime(true) - $started) * 1000);
        echo json_encode($baseResponse);
    }
    exit;
}

// ============================================================================
// 2. CHECK CONFIGURATION PATHS ACTION
// ============================================================================
if ($rawAction === 'check_paths') {
    $dataDir = trim((string)($data['dataDir'] ?? $savedCfg['dataDir'] ?? './data'));
    $items = [];

    $cfgFileFull = __DIR__ . DIRECTORY_SEPARATOR . 'foodcraft.config.php';
    $cfgExists = is_file($cfgFileFull);
    $items[] = [
        'label' => 'Saved Server Config (foodcraft.config.php)',
        'path' => $cfgFileFull,
        'status' => $cfgExists ? 'ok' : 'warn',
        'detail' => $cfgExists
            ? (fc_is_placeholder_password($savedCfg['password']) ? 'File found, but password placeholder still needs to be replaced.' : 'Found & active on server (ignored by Git).')
            : 'Not uploaded yet — save foodcraft.config.php into this folder so settings stay permanent.',
    ];

    if ($dataDir === '' || strlen($dataDir) > 400 || strpos($dataDir, "\0") !== false) {
        $items[] = [
            'label' => 'Configured Data Directory',
            'path' => $dataDir,
            'status' => 'missing',
            'detail' => 'Invalid or empty path.',
        ];
    } else {
        $siteDataDir = __DIR__ . DIRECTORY_SEPARATOR . 'data';
        $isSiteData = ($dataDir === './data' || $dataDir === 'data' || $dataDir === '.\\data' || rtrim($dataDir, '/\\') === $siteDataDir);
        $resolvedData = $isSiteData
            ? $siteDataDir
            : (($dataDir[0] === '/' || preg_match('/^[a-zA-Z]:[\\\\\\/]/', $dataDir) === 1)
                ? $dataDir
                : __DIR__ . DIRECTORY_SEPARATOR . ltrim($dataDir, './\\'));

        $createdNow = false;
        if ($isSiteData && !is_dir($siteDataDir) && is_writable(__DIR__)) {
            $createdNow = @mkdir($siteDataDir, 0755, true);
        }
        if ($isSiteData && is_dir($siteDataDir) && is_writable($siteDataDir)) {
            $htPath = $siteDataDir . DIRECTORY_SEPARATOR . '.htaccess';
            if (!is_file($htPath)) {
                @file_put_contents(
                    $htPath,
                    "# Prevent direct web access to local data files\n<IfModule mod_authz_core.c>\n  Require all denied\n</IfModule>\n<IfModule !mod_authz_core.c>\n  Order allow,deny\n  Deny from all\n</IfModule>\n"
                );
            }
        }

        if (is_dir($resolvedData)) {
            $r = is_readable($resolvedData);
            $w = is_writable($resolvedData);
            $items[] = [
                'label' => 'Configured Data Directory',
                'path' => $resolvedData,
                'status' => ($r && $w) ? 'ok' : 'missing',
                'detail' => ($r && $w)
                    ? ($createdNow
                        ? 'Created ./data inside the site folder (protected by data/.htaccess) — readable & writable.'
                        : 'Directory exists inside/on server and is readable & writable.')
                    : 'Directory exists but lacks permissions (readable: ' . ($r ? 'yes' : 'no') . ', writable: ' . ($w ? 'yes' : 'no') . ').',
            ];
        } else {
            $parent = dirname($resolvedData);
            $parentOk = is_dir($parent) && is_writable($parent);
            $items[] = [
                'label' => 'Configured Data Directory',
                'path' => $resolvedData,
                'status' => $parentOk ? 'auto_create' : 'warn',
                'detail' => $parentOk
                    ? "Folder does not exist yet, but parent ({$parent}) is writable so it can be created automatically."
                    : 'Folder not found on this web host (switch Data Directory to ./data to keep data with the site).',
            ];
        }
    }

    $checks = [
        ['MySQL / MariaDB Schema', 'db/schema.mysql.sql', false],
        ['SQLite Schema', 'db/schema.sql', false],
        ['Apache Security Rules (.htaccess)', '.htaccess', true],
        ['Docker Compose', 'docker-compose.yml', false],
        ['Linux No-Docker Launcher', 'start-linux.sh', false],
        ['Windows No-Docker Launcher', 'start-windows.bat', false],
        ['Local .env File (Node / Docker)', '.env', true],
    ];
    foreach ($checks as $chk) {
        $label = $chk[0];
        $rel = $chk[1];
        $optional = $chk[2];
        $full = __DIR__ . DIRECTORY_SEPARATOR . str_replace('/', DIRECTORY_SEPARATOR, $rel);
        $exists = is_file($full);
        $items[] = [
            'label' => $label,
            'path' => $full,
            'status' => $exists ? 'ok' : ($optional ? 'warn' : 'missing'),
            'detail' => $exists ? 'Found in this folder.' : ($optional ? 'Optional — not created yet.' : 'Not found in this folder.'),
        ];
    }

    echo json_encode([
        'ok' => true,
        'action' => 'check_paths',
        'appDir' => __DIR__,
        'phpVersion' => PHP_VERSION,
        'pdoMysqlLoaded' => extension_loaded('pdo_mysql'),
        'items' => $items,
    ]);
    exit;
}

if (!extension_loaded('pdo_mysql')) {
    http_response_code(500);
    echo json_encode(['ok' => false, 'error' => 'PHP pdo_mysql extension is not enabled on this web server.']);
    exit;
}

// ============================================================================
// 3. LIVE MARIADB / MYSQL RECIPE OPERATIONS (Using saved foodcraft.config.php)
// ============================================================================
if ($rawAction === 'recipes_list' || $rawAction === 'recipes_add' || $rawAction === 'recipes_delete') {
    if (!$savedCfg['found'] || fc_is_placeholder_password($savedCfg['password'])) {
        http_response_code(400);
        echo json_encode(['ok' => false, 'error' => 'Server config file (foodcraft.config.php) is not configured yet.']);
        exit;
    }
    $paramErr = fc_validate_conn_params($savedCfg['host'], $savedCfg['port'], $savedCfg['database'], $savedCfg['user']);
    if ($paramErr !== null) {
        http_response_code(400);
        echo json_encode(['ok' => false, 'error' => $paramErr]);
        exit;
    }

    try {
        $connInfo = fc_connect_pdo($savedCfg['host'], $savedCfg['port'], $savedCfg['user'], $savedCfg['password']);
        /** @var PDO $pdo */
        $pdo = $connInfo['pdo'];
        $pdo->exec("USE `{$savedCfg['database']}`");

        if ($rawAction === 'recipes_list') {
            $limit = (int)($data['limit'] ?? 200);
            if ($limit < 1 || $limit > 1000) $limit = 200;
            $q = trim((string)($data['q'] ?? ''));

            if ($q !== '') {
                $like = '%' . $q . '%';
                $stmt = $pdo->prepare(
                    'SELECT id, title, description, cuisine, category, prep_minutes, cook_minutes, servings, ingredients_json, instructions_json, lifestyle_tags_json, created_at
                     FROM recipes
                     WHERE title LIKE ? OR cuisine LIKE ? OR category LIKE ? OR ingredients_text LIKE ? OR lifestyle_tags_text LIKE ?
                     ORDER BY id DESC LIMIT ' . $limit
                );
                $stmt->execute([$like, $like, $like, $like, $like]);
            } else {
                $stmt = $pdo->query(
                    'SELECT id, title, description, cuisine, category, prep_minutes, cook_minutes, servings, ingredients_json, instructions_json, lifestyle_tags_json, created_at
                     FROM recipes ORDER BY id DESC LIMIT ' . $limit
                );
            }

            $rows = $stmt->fetchAll();
            $recipes = [];
            foreach ($rows as $row) {
                $ingRaw = json_decode((string)($row['ingredients_json'] ?? '[]'), true);
                $ings = [];
                if (is_array($ingRaw)) {
                    foreach ($ingRaw as $item) {
                        if (is_string($item)) {
                            $ings[] = $item;
                        } elseif (is_array($item)) {
                            $txt = trim(((string)($item['amount'] ?? '')) . ' ' . ((string)($item['item'] ?? '')));
                            if ($txt !== '') $ings[] = $txt;
                        }
                    }
                }
                $stepsRaw = json_decode((string)($row['instructions_json'] ?? '[]'), true);
                $tagsRaw = json_decode((string)($row['lifestyle_tags_json'] ?? '[]'), true);
                $recipes[] = [
                    'id' => (int)$row['id'],
                    'title' => (string)$row['title'],
                    'description' => (string)($row['description'] ?? ''),
                    'cuisine' => (string)($row['cuisine'] ?? 'Global'),
                    'category' => (string)($row['category'] ?? 'Main Dishes'),
                    'prepMinutes' => (int)($row['prep_minutes'] ?? 15),
                    'cookMinutes' => (int)($row['cook_minutes'] ?? 20),
                    'servings' => (int)($row['servings'] ?? 4),
                    'ingredients' => $ings,
                    'instructions' => is_array($stepsRaw) ? array_values(array_map('strval', $stepsRaw)) : [],
                    'tags' => is_array($tagsRaw) ? array_values(array_map('strval', $tagsRaw)) : [],
                ];
            }

            $cntRow = $pdo->query('SELECT COUNT(*) AS c FROM recipes')->fetch();
            echo json_encode([
                'ok' => true,
                'total' => (int)($cntRow['c'] ?? count($recipes)),
                'recipes' => $recipes,
            ]);
            exit;
        }

        if ($rawAction === 'recipes_add') {
            $items = is_array($data['recipes'] ?? null) ? $data['recipes'] : (is_array($data['recipe'] ?? null) ? [$data['recipe']] : []);
            if (count($items) === 0) {
                http_response_code(400);
                echo json_encode(['ok' => false, 'error' => 'No recipes provided.']);
                exit;
            }
            $items = array_slice($items, 0, 2000);
            $ownerId = fc_ensure_default_owner($pdo);

            $stmt = $pdo->prepare(
                'INSERT INTO recipes (
                    owner_id, title, description, cuisine, category, subcategory,
                    prep_minutes, cook_minutes, servings,
                    ingredients_json, ingredients_text, instructions_json,
                    lifestyle_tags_json, lifestyle_tags_text, nutrition_json,
                    visibility, source_type, source_batch, remix_notes, swaps_json,
                    image_url, recipe_uid, content_hash, ingredient_hash, title_hash, checksum
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
            );

            $pdo->beginTransaction();
            $inserted = 0;
            foreach ($items as $item) {
                if (!is_array($item)) continue;
                $title = trim(substr((string)($item['title'] ?? ''), 0, 250));
                if ($title === '') continue;
                $desc = trim((string)($item['description'] ?? ''));
                $cuisine = trim(substr((string)($item['cuisine'] ?? 'Global'), 0, 80)) ?: 'Global';
                $category = trim(substr((string)($item['category'] ?? 'Custom'), 0, 80)) ?: 'Custom';
                $prep = max(0, (int)($item['prepMinutes'] ?? 15));
                $cook = max(0, (int)($item['cookMinutes'] ?? 20));
                $servings = max(1, (int)($item['servings'] ?? 4));
                $rawIngs = is_array($item['ingredients'] ?? null) ? $item['ingredients'] : [];
                $ingObjs = [];
                $ingFlat = [];
                foreach ($rawIngs as $ing) {
                    $line = is_string($ing) ? trim($ing) : trim(((string)($ing['amount'] ?? '')) . ' ' . ((string)($ing['item'] ?? '')));
                    if ($line === '') continue;
                    $ingObjs[] = ['amount' => '', 'item' => $line];
                    $ingFlat[] = $line;
                }
                $rawSteps = is_array($item['instructions'] ?? null) ? array_values(array_filter(array_map('trim', array_map('strval', $item['instructions'])))) : [];
                $rawTags = is_array($item['tags'] ?? null) ? array_values(array_filter(array_map('trim', array_map('strval', $item['tags'])))) : [];
                $ingJson = json_encode($ingObjs, JSON_UNESCAPED_UNICODE) ?: '[]';
                $ingText = implode(', ', $ingFlat);
                $stepsJson = json_encode($rawSteps, JSON_UNESCAPED_UNICODE) ?: '[]';
                $tagsJson = json_encode($rawTags, JSON_UNESCAPED_UNICODE) ?: '[]';
                $tagsText = implode(', ', $rawTags);
                $uid = bin2hex(random_bytes(8));
                $cHash = hash('sha256', strtolower($title) . '|' . strtolower($ingText));
                $iHash = hash('sha256', strtolower($ingText));
                $tHash = hash('sha256', strtolower($title));
                $chk = substr($cHash, 0, 16);

                $stmt->execute([
                    $ownerId, $title, $desc, $cuisine, $category, '',
                    $prep, $cook, $servings,
                    $ingJson, $ingText, $stepsJson,
                    $tagsJson, $tagsText, '{}',
                    'private', count($items) > 1 ? 'imported' : 'original', '', '', '[]',
                    '', $uid, $cHash, $iHash, $tHash, $chk
                ]);
                $inserted++;
            }
            $pdo->commit();

            echo json_encode(['ok' => true, 'inserted' => $inserted]);
            exit;
        }

        if ($rawAction === 'recipes_delete') {
            $id = (int)($data['id'] ?? 0);
            if ($id <= 0) {
                http_response_code(400);
                echo json_encode(['ok' => false, 'error' => 'Invalid recipe ID.']);
                exit;
            }
            $stmt = $pdo->prepare('DELETE FROM recipes WHERE id = ?');
            $stmt->execute([$id]);
            echo json_encode(['ok' => true, 'deleted' => $stmt->rowCount()]);
            exit;
        }
    } catch (Throwable $e) {
        if (isset($pdo) && $pdo instanceof PDO && $pdo->inTransaction()) {
            $pdo->rollBack();
        }
        http_response_code(400);
        echo json_encode(['ok' => false, 'error' => fc_format_error($e, $savedCfg['user'])]);
        exit;
    }
}

// ============================================================================
// 4. TEST CONNECTION & INITIALIZE SCHEMA ACTIONS
// ============================================================================
$action = $rawAction === 'init_schema' ? 'init_schema' : 'test';
$host = trim((string)($data['host'] ?? $savedCfg['host'] ?? '192.168.43.8'));
$port = (int)($data['port'] ?? $savedCfg['port'] ?? 3307);
$database = trim((string)($data['database'] ?? $savedCfg['database'] ?? 'foodcraft'));
$user = trim((string)($data['user'] ?? $savedCfg['user'] ?? 'foodcraft'));
$inputPassword = is_string($data['password'] ?? null) ? $data['password'] : '';
// Allow testing/initializing with the saved server password if the form password was left blank
$password = $inputPassword !== '' ? $inputPassword : (!fc_is_placeholder_password($savedCfg['password']) ? $savedCfg['password'] : '');

$paramErr = fc_validate_conn_params($host, $port, $database, $user);
if ($paramErr !== null) {
    http_response_code(400);
    echo json_encode(['ok' => false, 'error' => $paramErr]);
    exit;
}

$started = microtime(true);

try {
    $connInfo = fc_connect_pdo($host, $port, $user, $password);
    /** @var PDO $pdo */
    $pdo = $connInfo['pdo'];
    $usedHost = $connInfo['host'];
    $usedPort = $connInfo['port'];
    $autoAdjusted = $connInfo['autoAdjusted'];

    if ($action === 'init_schema') {
        $schemaPath = __DIR__ . DIRECTORY_SEPARATOR . 'db' . DIRECTORY_SEPARATOR . 'schema.mysql.sql';
        if (!is_file($schemaPath)) {
            throw new RuntimeException('db/schema.mysql.sql was not found beside mysql-check.php.');
        }
        try {
            $pdo->exec("CREATE DATABASE IF NOT EXISTS `{$database}` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci");
        } catch (Throwable $ignored) {
            // Non-fatal if DB already exists
        }
        $pdo->exec("USE `{$database}`");
        $schemaSql = file_get_contents($schemaPath);
        if ($schemaSql === false) {
            throw new RuntimeException('Unable to read db/schema.mysql.sql.');
        }
        $pdo->exec($schemaSql);
        fc_ensure_default_owner($pdo);

        $stmt = $pdo->prepare('SELECT TABLE_NAME FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = ? ORDER BY TABLE_NAME ASC');
        $stmt->execute([$database]);
        $tables = array_column($stmt->fetchAll(), 'TABLE_NAME');

        echo json_encode([
            'ok' => true,
            'action' => 'init_schema',
            'host' => $usedHost,
            'port' => $usedPort,
            'autoAdjusted' => $autoAdjusted,
            'database' => $database,
            'tablesCreated' => $tables,
            'appDir' => __DIR__,
            'expectedConfigPath' => __DIR__ . DIRECTORY_SEPARATOR . 'foodcraft.config.php',
            'configFound' => $savedCfg['found'],
            'latencyMs' => (int)round((microtime(true) - $started) * 1000),
        ]);
        exit;
    }

    $info = fc_inspect_database($pdo, $database);

    echo json_encode([
        'ok' => true,
        'host' => $usedHost,
        'port' => $usedPort,
        'autoAdjusted' => $autoAdjusted,
        'database' => $database,
        'serverVersion' => $info['serverVersion'],
        'isMariaDb' => $info['isMariaDb'],
        'databaseExists' => $info['databaseExists'],
        'existingTables' => $info['existingTables'],
        'recipeCount' => $info['recipeCount'],
        'tablesReady' => $info['tablesReady'],
        'appDir' => __DIR__,
        'expectedConfigPath' => __DIR__ . DIRECTORY_SEPARATOR . 'foodcraft.config.php',
        'configFound' => $savedCfg['found'],
        'latencyMs' => (int)round((microtime(true) - $started) * 1000),
    ]);
} catch (Throwable $e) {
    http_response_code(400);
    echo json_encode([
        'ok' => false,
        'host' => $host,
        'port' => $port,
        'database' => $database,
        'latencyMs' => (int)round((microtime(true) - $started) * 1000),
        'error' => fc_format_error($e, $user),
    ]);
}
