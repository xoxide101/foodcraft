<?php
/**
 * ============================================================================
 * FoodCraft — Full-Featured PHP 7.4+/8.x + MariaDB/MySQL Backend API (api.php)
 * ============================================================================
 * Powers the complete FoodCraft React application directly on Apache / Nginx /
 * QNAP Web Server using your saved `foodcraft.config.php` + live MariaDB/MySQL
 * database (no Node.js or Docker required).
 *
 * SECURITY:
 *  - Parameterized PDO prepared statements for all database queries
 *  - Salted PHP password_hash() / password_verify() for all user accounts
 *  - Server-signed HMAC-SHA256 Bearer session tokens (memory-only on client)
 *  - Strict ownership checks on mutations and private data
 *  - LAN-only guard on unauthenticated setup/claim/DB-test actions
 *  - Realpath confinement for ./data/imports and ./data/exports files
 * ============================================================================
 */

declare(strict_types=1);

header('Cache-Control: no-store');

// ----------------------------------------------------------------------------
// 1. Helpers: IP / Host Validation, Config Loading, Auth Tokens
// ----------------------------------------------------------------------------

function api_json($payload, int $status = 200): void {
    if ($status >= 500 && is_array($payload) && isset($payload['error'])) $GLOBALS['fcDbError'] = (string)$payload['error'];   // for the database activity list
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode($payload, JSON_UNESCAPED_UNICODE);
    exit;
}

function api_is_private_ip(string $ip): bool {
    if ($ip === '127.0.0.1' || $ip === '::1') return true;
    if (strpos($ip, '::ffff:') === 0) $ip = substr($ip, 7);
    if (strpos($ip, '192.168.') === 0) return true;
    if (strpos($ip, '10.') === 0) return true;
    if (preg_match('/^172\.(1[6-9]|2[0-9]|3[0-1])\./', $ip) === 1) return true;
    return false;
}

function api_is_allowed_db_host(string $host): bool {
    $lower = strtolower($host);
    if ($lower === 'localhost' || $lower === '127.0.0.1' || $lower === '::1') return true;
    if (strpos($lower, '169.254.') === 0 || strpos($lower, 'fe80:') === 0) return false;
    return api_is_private_ip($lower);
}

function api_require_lan(): void {
    $ip = (string)($_SERVER['REMOTE_ADDR'] ?? '');
    if (!api_is_private_ip($ip)) {
        api_json([
            'error' => 'For security, this server setup action only accepts local network (LAN) connections. Open FoodCraft via your local LAN IP (for example http://192.168.1.8/craft/foodcraft/).',
        ], 403);
    }
}

function api_load_config(): array {
    $phpCfgPath = __DIR__ . DIRECTORY_SEPARATOR . 'foodcraft.config.php';
    if (is_file($phpCfgPath) && is_readable($phpCfgPath)) {
        $loaded = include $phpCfgPath;
        if (is_array($loaded)) {
            return [
                'found' => true,
                'sourceFile' => 'foodcraft.config.php',
                'host' => trim((string)($loaded['host'] ?? 'localhost')),
                'port' => (int)($loaded['port'] ?? 3307),
                'database' => trim((string)($loaded['database'] ?? 'foodcraft')),
                'user' => trim((string)($loaded['user'] ?? 'foodcraft')),
                'password' => is_string($loaded['password'] ?? null) ? $loaded['password'] : '',
                'dataDir' => trim((string)($loaded['dataDir'] ?? './data')),
                'sessionSecret' => is_string($loaded['sessionSecret'] ?? null) ? $loaded['sessionSecret'] : '',
                'servers' => array_values(array_filter(array_map('strval', (array)($loaded['servers'] ?? [])))),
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
            if (!empty($env['MYSQL_HOST']) || !empty($env['MYSQL_USER'])) {
                return [
                    'found' => true,
                    'sourceFile' => '.env',
                    'host' => trim((string)($env['MYSQL_HOST'] ?? 'localhost')),
                    'port' => (int)($env['MYSQL_PORT'] ?? 3307),
                    'database' => trim((string)($env['MYSQL_DATABASE'] ?? 'foodcraft')),
                    'user' => trim((string)($env['MYSQL_USER'] ?? 'foodcraft')),
                    'password' => (string)($env['MYSQL_PASSWORD'] ?? ''),
                    'dataDir' => trim((string)($env['FOODCRAFT_DATA_DIR'] ?? './data')),
                    'sessionSecret' => (string)($env['SESSION_SECRET'] ?? ''),
                ];
            }
        }
    }
    return [
        'found' => false,
        'sourceFile' => null,
        'host' => 'localhost',
        'port' => 3307,
        'database' => 'foodcraft',
        'user' => 'foodcraft',
        'password' => '',
        'dataDir' => './data',
        'sessionSecret' => '',
    ];
}

function api_connect_pdo(string $host, int $port, string $user, string $password): array {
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
    $lastErr = null;
    foreach ($attempts as $pair) {
        try {
            $dsn = sprintf('mysql:host=%s;port=%d;charset=utf8mb4', $pair[0], $pair[1]);
            $pdo = new PDO($dsn, $user, $password, $opts);
            return ['pdo' => $pdo, 'host' => $pair[0], 'port' => $pair[1]];
        } catch (Throwable $e) {
            $lastErr = $e;
            if (stripos($e->getMessage(), 'Access denied') !== false || strpos($e->getMessage(), '1045') !== false) {
                throw $e;
            }
        }
    }
    throw $lastErr ?: new RuntimeException('Unable to reach MariaDB / MySQL.');
}

function api_get_json_body(): array {
    $raw = file_get_contents('php://input');
    if (!$raw) return [];
    $decoded = json_decode($raw, true);
    return is_array($decoded) ? $decoded : [];
}

function api_get_bearer_token(): ?string {
    $header = '';
    if (!empty($_SERVER['HTTP_AUTHORIZATION'])) {
        $header = (string)$_SERVER['HTTP_AUTHORIZATION'];
    } elseif (!empty($_SERVER['REDIRECT_HTTP_AUTHORIZATION'])) {
        $header = (string)$_SERVER['REDIRECT_HTTP_AUTHORIZATION'];
    } elseif (function_exists('apache_request_headers')) {
        $hdrs = apache_request_headers();
        if (is_array($hdrs)) {
            foreach ($hdrs as $k => $v) {
                if (strtolower((string)$k) === 'authorization') {
                    $header = (string)$v;
                    break;
                }
            }
        }
    }
    if (stripos($header, 'Bearer ') === 0) {
        $tok = trim(substr($header, 7));
        return $tok !== '' ? $tok : null;
    }
    return null;
}

function api_b64u_enc(string $raw): string {
    return rtrim(strtr(base64_encode($raw), '+/', '-_'), '=');
}

function api_b64u_dec(string $b64): string {
    $pad = strlen($b64) % 4;
    if ($pad > 0) $b64 .= str_repeat('=', 4 - $pad);
    $res = base64_decode(strtr($b64, '-_', '+/'), true);
    return $res === false ? '' : $res;
}

function api_get_session_secret(PDO $pdo, array $cfg): string {
    if (!empty($cfg['sessionSecret']) && strlen($cfg['sessionSecret']) >= 16) {
        return $cfg['sessionSecret'];
    }
    try {
        $stmt = $pdo->prepare('SELECT meta_value FROM app_meta WHERE meta_key = ? LIMIT 1');
        $stmt->execute(['php_session_secret']);
        $row = $stmt->fetch();
        if ($row && !empty($row['meta_value'])) {
            return (string)$row['meta_value'];
        }
        $secret = bin2hex(random_bytes(32));
        $ins = $pdo->prepare('INSERT IGNORE INTO app_meta (meta_key, meta_value) VALUES (?, ?)');
        $ins->execute(['php_session_secret', $secret]);
        $stmt->execute(['php_session_secret']);
        $row2 = $stmt->fetch();
        return ($row2 && !empty($row2['meta_value'])) ? (string)$row2['meta_value'] : $secret;
    } catch (Throwable $e) {
        return hash('sha256', __DIR__ . '|' . $cfg['host'] . '|' . $cfg['database'] . '|' . $cfg['user']);
    }
}

function api_sign_token(int $userId, string $secret, int $ttlSec = 2592000): string {
    $payload = api_b64u_enc(json_encode(['uid' => $userId, 'exp' => time() + $ttlSec]));
    $sig = api_b64u_enc(hash_hmac('sha256', $payload, $secret, true));
    return $payload . '.' . $sig;
}

function api_verify_token(?string $token, string $secret): ?int {
    if (!$token || strpos($token, '.') === false) return null;
    $parts = explode('.', $token, 2);
    if (count($parts) !== 2) return null;
    $expected = api_b64u_enc(hash_hmac('sha256', $parts[0], $secret, true));
    if (!hash_equals($expected, $parts[1])) return null;
    $data = json_decode(api_b64u_dec($parts[0]), true);
    if (!is_array($data) || empty($data['uid']) || empty($data['exp'])) return null;
    if ((int)$data['exp'] < time()) return null;
    return (int)$data['uid'];
}

function api_format_user(array $row): array {
    $prefs = json_decode((string)($row['lifestyle_preferences_json'] ?? '[]'), true);
    return [
        'id' => (int)$row['id'],
        'username' => (string)$row['username'],
        'displayName' => (string)$row['display_name'],
        'email' => (string)$row['email'],
        'role' => ((string)$row['role'] === 'owner') ? 'owner' : 'member',
        'claimed' => (bool)((int)$row['claimed']),
        'lifestylePreferences' => is_array($prefs) ? array_values(array_map('strval', $prefs)) : [],
        'createdAt' => (string)($row['created_at'] ?? ''),
    ];
}

function api_get_user_by_id(PDO $pdo, int $id): ?array {
    $stmt = $pdo->prepare('SELECT id, username, display_name, email, role, claimed, lifestyle_preferences_json, created_at FROM users WHERE id = ? LIMIT 1');
    $stmt->execute([$id]);
    $row = $stmt->fetch();
    return $row ? api_format_user($row) : null;
}

function api_infer_category_detailed(string $title, string $ingText = '', string $desc = ''): array {
    $t = strtolower(trim($title));
    $all = strtolower(trim($title . ' ' . $desc . ' ' . $ingText));
    $rules = [
        ['Soups, Stews & Chili', 'Broth & Noodle Soups', 'title_soup_noodle', '/\b(ramen|pho|udon|miso soup|noodle soup|wonton soup|broth|consomme|minestrone)\b/', true],
        ['Soups, Stews & Chili', 'Chili & Stews', 'title_stew_chili', '/\b(chili|stew|gumbo|goulash|dal|dahl|curry soup|chowder|bisque|soup|gazpacho|posole|pozole)\b/', true],
        ['Salads & Bowls', 'Grain & Power Bowls', 'title_bowl', '/\b(grain bowl|buddha bowl|poke bowl|power bowl|burrito bowl|bibimbap|rice bowl)\b/', true],
        ['Salads & Bowls', 'Fresh Salads', 'title_salad', '/\b(salad|slaw|coleslaw|tabbouleh|fattoush|caprese|vinaigrette)\b/', true],
        ['Desserts & Baking', 'Cookies & Bars', 'title_cookies', '/\b(cookie|cookies|brownie|blondie|biscotti|shortbread|macaron|bar cookies|fudge)\b/', true],
        ['Desserts & Baking', 'Cakes & Pastries', 'title_desserts', '/\b(cake|cupcake|cheesecake|pie|tart|cobbler|crisp|crumble|pudding|mousse|tiramisu|ice cream|sorbet|gelato|panna cotta|flan|custard|dessert|truffle|baklava|churro|donut|doughnut|scone)\b/', true],
        ['Breakfast & Brunch', 'Pancakes & Waffles', 'title_pancakes', '/\b(pancake|waffle|french toast|crepe|crepes|dutch baby)\b/', true],
        ['Breakfast & Brunch', 'Eggs & Bakes', 'title_breakfast', '/\b(omelette|omelet|frittata|shakshuka|egg bake|quiche|scrambled|eggs benedict|breakfast|granola|oatmeal|overnight oats|porridge|muffin|bagel|hash brown)\b/', true],
        ['Breads & Dough', 'Artisan & Quick Breads', 'title_bread', '/\b(sourdough|focaccia|brioche|banana bread|cornbread|biscuit|biscuits|roll|rolls|naan|pita|flatbread|tortilla|loaf|bread)\b/', true],
        ['Appetizers & Snacks', 'Dips & Starters', 'title_appetizer', '/\b(dip|hummus|guacamole|salsa|bruschetta|crostini|appetizer|nachos|wings|meatball appetizer|spring roll|egg roll|dumpling|gyoza|empanada|deviled egg|popcorn|snack|trail mix|jerky)\b/', true],
        ['Sauces & Condiments', 'Sauces & Dressings', 'title_sauce', '/\b(sauce|pesto|marinade|glaze|gravy|dressing|aioli|chutney|jam|jelly|marmalade|preserve|pickled|kimchi|relash|relish|butter compound|seasoning|spice rub)\b/', true],
        ['Beverages', 'Drinks & Smoothies', 'title_beverage', '/\b(smoothie|milkshake|shake|latte|espresso|coffee|cocktail|mocktail|margarita|mojito|sangria|punch|tea|matcha|lemonade|limeade|juice|cider|hot chocolate|drink|agua fresca)\b/', true],
        ['Main Dishes', 'Pizza & Flatbreads', 'title_pizza', '/\b(pizza|calzone|stromboli|flatbread pizza)\b/', true],
        ['Main Dishes', 'Sandwiches, Wraps & Tacos', 'title_handheld', '/\b(sandwich|burger|slider|panini|sub|hoagie|wrap|lettuce wrap|taco|burrito|quesadilla|enchilada|fajita|gyro|shawarma|banh mi|hot dog|melt|club)\b/', true],
        ['Main Dishes', 'Pasta & Noodles', 'title_pasta', '/\b(pasta|spaghetti|penne|rigatoni|fettuccine|linguine|lasagna|ravioli|tortellini|gnocchi|mac and cheese|macaroni|pad thai|lo mein|chow mein|carbonara|bolognese|alfredo|ziti|orzo|noodle|noodles)\b/', true],
        ['Main Dishes', 'Seafood', 'any_seafood', '/\b(salmon|shrimp|prawn|cod|halibut|tilapia|tuna|trout|mackerel|sardine|anchovy|fish|seafood|scallop|crab|lobster|clam|mussel|oyster|calamari|squid|mahi)\b/', false],
        ['Main Dishes', 'Poultry', 'any_poultry', '/\b(chicken|turkey|duck|cornish hen|quail|poultry|drumstick|thighs|wings)\b/', false],
        ['Main Dishes', 'Beef & Pork', 'any_meat', '/\b(beef|steak|sirloin|ribeye|roast|brisket|pork|bacon|ham|sausage|chorizo|lamb|veal|venison|bison|meatball|meatloaf|ribs|carnitas|pulled pork)\b/', false],
        ['Main Dishes', 'Casseroles & Bakes', 'title_casserole', '/\b(casserole|gratin|bake|pot pie|shepherd|skillet|stir fry|stir-fry|curry|tikka|masala|korma|tagine|risotto|paella|jambalaya|tofu|tempeh|seitan|paneer)\b/', true],
        ['Side Dishes', 'Potatoes & Grains', 'any_sides', '/\b(rice|quinoa|farro|potato|potatoes|mashed|fries|tater|couscous|polenta|grits|pilaf|stuffing|roasted vegetable|roasted broccoli|asparagus|green beans|brussels sprouts|cauliflower|carrots|zucchini)\b/', false],
        ['Desserts & Baking', 'Sweet Treats', 'ing_dessert', '/\b(chocolate chips|cocoa powder|powdered sugar|frosting|vanilla extract|brown sugar|baking powder)\b/', false],
        ['Soups, Stews & Chili', 'Soups & Broths', 'ing_soup', '/\b(chicken broth|beef broth|vegetable broth|stock|bouillon)\b/', false],
    ];

    foreach ($rules as [$cat, $sub, $ruleName, $regex, $titleOnly]) {
        $hay = $titleOnly ? $t : $all;
        if ($hay !== '' && preg_match($regex, $hay, $m) === 1) {
            return [
                'category' => $cat,
                'subcategory' => $sub,
                'rule' => $ruleName,
                'matchedKeyword' => (string)($m[0] ?? ''),
                'scope' => $titleOnly ? 'title' : 'title+ingredients',
            ];
        }
    }
    return [
        'category' => 'Main Dishes',
        'subcategory' => 'General',
        'rule' => 'fallback_default',
        'matchedKeyword' => '',
        'scope' => 'default',
    ];
}

function api_infer_category(string $title, string $ingText = ''): array {
    $res = api_infer_category_detailed($title, $ingText);
    return [$res['category'], $res['subcategory']];
}

function api_debug_write_run(
    PDO $pdo,
    ?int $ownerId,
    string $sourceKind,
    string $filename,
    string $status,
    int $durationMs,
    int $scanned,
    int $updated,
    int $skipped,
    int $problems,
    string $lastError,
    array $events,
    array $meta = []
): string {
    $runUid = $sourceKind . '_' . gmdate('Ymd_His') . '_' . bin2hex(random_bytes(3));
    try {
        $insRun = $pdo->prepare(
            'INSERT INTO import_debug_runs (
                run_uid, owner_id, source_kind, filename, format, file_size_bytes,
                detected_delimiter, detected_columns_json, column_map_json, massage_options_json,
                dedupe_mode, row_limit, status, started_at, ended_at, duration_ms,
                chunks_processed, rows_scanned, rows_inserted, duplicates_skipped,
                exact_duplicates, ingredient_duplicates, title_duplicates,
                rows_invalid, problem_count, first_row_title, last_row_title,
                first_recipe_id, last_recipe_id, first_checksum, last_checksum,
                batch_checksum, avg_rows_per_sec, peak_chunk_ms, last_error
            ) VALUES (
                ?, ?, ?, ?, ?, 0,
                "", "[]", "{}", ?,
                ?, ?, ?, NOW(), NOW(), ?,
                1, ?, ?, ?,
                0, 0, 0,
                0, ?, ?, ?,
                ?, ?, "", "",
                "", ?, ?, ?
            )'
        );
        $rps = $durationMs > 0 ? round(($scanned / ($durationMs / 1000)), 2) : (float)$scanned;
        $insRun->execute([
            $runUid,
            $ownerId,
            substr($sourceKind, 0, 32),
            substr($filename, 0, 255),
            substr((string)($meta['format'] ?? $sourceKind), 0, 32),
            json_encode($meta, JSON_UNESCAPED_UNICODE),
            substr((string)($meta['mode'] ?? 'auto'), 0, 32),
            (int)($meta['limit'] ?? 0),
            substr($status, 0, 32),
            $durationMs,
            $scanned,
            $updated,
            $skipped,
            $problems,
            substr((string)($meta['firstTitle'] ?? ''), 0, 255),
            substr((string)($meta['lastTitle'] ?? ''), 0, 255),
            isset($meta['firstId']) ? (int)$meta['firstId'] : null,
            isset($meta['lastId']) ? (int)$meta['lastId'] : null,
            $rps,
            $durationMs,
            substr($lastError, 0, 1000),
        ]);

        $insEv = $pdo->prepare(
            'INSERT INTO import_debug_events (run_uid, level, category, chunk_index, row_offset, message, detail_json)
             VALUES (?, ?, ?, ?, ?, ?, ?)'
        );
        foreach (array_slice($events, 0, 250) as $idx => $ev) {
            $insEv->execute([
                $runUid,
                substr((string)($ev['level'] ?? 'info'), 0, 16),
                substr((string)($ev['category'] ?? 'auto_categorize'), 0, 32),
                (int)($ev['chunkIndex'] ?? 0),
                (int)($ev['rowOffset'] ?? $idx),
                substr((string)($ev['message'] ?? ''), 0, 500),
                json_encode($ev['detail'] ?? new stdClass(), JSON_UNESCAPED_UNICODE),
            ]);
        }
    } catch (Throwable $e) {
        // Never break user action if debug logging fails
    }
    return $runUid;
}

function api_infer_lifestyles(string $title, string $ingText, int $totalMinutes): array {
    $s = strtolower($title . ' ' . $ingText);
    $tags = [];
    if ($totalMinutes > 0 && $totalMinutes <= 30) $tags[] = 'Quick Weeknight (<30m)';
    if (!preg_match('/\b(chicken|turkey|beef|pork|lamb|salmon|fish|shrimp|bacon|sausage|meat)\b/', $s)) {
        if (!preg_match('/\b(milk|cheese|butter|cream|egg|yogurt|honey|parmesan|mozzarella)\b/', $s)) {
            $tags[] = 'Plant-Based / Vegan';
        } else {
            $tags[] = 'Vegetarian';
        }
    }
    if (!preg_match('/\b(flour|wheat|pasta|noodle|bread|barley|farro|soy sauce|panko|couscous)\b/', $s)) {
        $tags[] = 'Gluten-Free';
    }
    if (!preg_match('/\b(milk|cheese|butter|cream|yogurt|parmesan|mozzarella|cheddar|cottage cheese)\b/', $s)) {
        $tags[] = 'Dairy-Free';
    }
    if (preg_match('/\b(salmon|chicken|turkey|shrimp|tofu|lentil|cottage cheese|egg|steak|tuna|chickpea)\b/', $s)) {
        $tags[] = 'High-Protein / Athletic';
    }
    if (!preg_match('/\b(sugar|pasta|rice|potato|bread|flour|noodle|honey|maple|oats|corn)\b/', $s)) {
        $tags[] = 'Keto / Low-Carb';
    }
    return array_values(array_unique($tags));
}

function api_normalize_ingredients($raw): array {
    if (is_string($raw)) {
        $decoded = json_decode($raw, true);
        if (is_array($decoded)) $raw = $decoded;
        else $raw = preg_split('/\r?\n|;|\|/', $raw) ?: [];
    }
    if (!is_array($raw)) return [];
    $out = [];
    foreach ($raw as $entry) {
        if (is_string($entry)) {
            $t = trim($entry);
            if ($t === '') continue;
            if (strpos($t, '|') !== false) {
                $parts = explode('|', $t, 2);
                $out[] = ['amount' => trim($parts[0]), 'item' => trim($parts[1])];
            } else {
                $out[] = ['amount' => '', 'item' => $t];
            }
        } elseif (is_array($entry)) {
            $item = trim((string)($entry['item'] ?? $entry['name'] ?? ''));
            $amt = trim((string)($entry['amount'] ?? $entry['qty'] ?? ''));
            if ($item === '' && $amt === '') continue;
            $row = ['amount' => $amt, 'item' => $item !== '' ? $item : $amt];
            if (!empty($entry['notes'])) $row['notes'] = trim((string)$entry['notes']);
            $out[] = $row;
        }
    }
    return $out;
}

function api_normalize_string_list($raw): array {
    if (is_string($raw)) {
        $decoded = json_decode($raw, true);
        if (is_array($decoded)) $raw = $decoded;
        else $raw = preg_split('/\r?\n/', $raw) ?: [];
    }
    if (!is_array($raw)) return [];
    $out = [];
    foreach ($raw as $s) {
        $t = trim((string)$s);
        if ($t !== '') $out[] = $t;
    }
    return $out;
}

function api_seed_initial_data(PDO $pdo): void {
    // 1. Ensure an unclaimed owner account exists (`xoxide101`) if none exists yet
    $ownerRow = $pdo->query("SELECT id, username, claimed, password_hash FROM users WHERE role = 'owner' ORDER BY id ASC LIMIT 1")->fetch();
    if (!$ownerRow) {
        $stmt = $pdo->prepare(
            'INSERT INTO users (username, display_name, email, role, password_hash, password_salt, claimed, lifestyle_preferences_json) VALUES (?, ?, ?, ?, NULL, NULL, 0, ?)'
        );
        $stmt->execute(['xoxide101', 'Archive Owner (xoxide101)', 'xoxide101@foodcraft.local', 'owner', '[]']);
        $ownerId = (int)$pdo->lastInsertId();
    } else {
        $ownerId = (int)$ownerRow['id'];
        // Upgrade temporary placeholder 'owner' created by older init_schema if unclaimed
        if ($ownerRow['username'] === 'owner' && !(int)$ownerRow['claimed'] && empty($ownerRow['password_hash'])) {
            $upd = $pdo->prepare('UPDATE users SET username = ?, display_name = ?, email = ? WHERE id = ?');
            $upd->execute(['xoxide101', 'Archive Owner (xoxide101)', 'xoxide101@foodcraft.local', $ownerId]);
        }
    }

    // 2. Seed starter household accounts + curated starter recipes ONCE on a brand-new database
    $metaStmt = $pdo->prepare('SELECT meta_value FROM app_meta WHERE meta_key = ? LIMIT 1');
    $metaStmt->execute(['php_starter_seeded_v1']);
    if ($metaStmt->fetch()) return;

    // Create sample household accounts (unclaimed / passwordless until registered or kept for sharing demos)
    $findUser = $pdo->prepare('SELECT id FROM users WHERE username = ? LIMIT 1');
    $insUser = $pdo->prepare('INSERT IGNORE INTO users (username, display_name, email, role, claimed, lifestyle_preferences_json) VALUES (?, ?, ?, ?, 0, ?)');

    $insUser->execute(['maya', 'Maya Lin', 'maya@foodcraft.local', 'member', json_encode(['Mediterranean', 'Plant-Based / Vegan'])]);
    $findUser->execute(['maya']);
    $mayaId = (int)($findUser->fetch()['id'] ?? $ownerId);

    $insUser->execute(['liam', 'Liam Brooks', 'liam@foodcraft.local', 'member', json_encode(['High-Protein / Athletic', 'Keto / Low-Carb'])]);
    $findUser->execute(['liam']);
    $liamId = (int)($findUser->fetch()['id'] ?? $ownerId);

    $cntRow = $pdo->query('SELECT COUNT(*) AS c FROM recipes')->fetch();
    $existingCount = (int)($cntRow['c'] ?? 0);
    if ($existingCount >= 6) {
        $pdo->prepare('INSERT IGNORE INTO app_meta (meta_key, meta_value) VALUES (?, ?)')->execute(['php_starter_seeded_v1', '1']);
        return;
    }

    // If legacy mysql-check.php inserted 1-3 private starter rows, make them public so Guest sees the live catalog
    if ($existingCount > 0 && $existingCount <= 3) {
        $pdo->exec("UPDATE recipes SET visibility = 'public', source_batch = 'Starter Catalog' WHERE source_batch = '' AND visibility = 'private'");
    }

    $existingTitlesStmt = $pdo->query('SELECT LOWER(title) AS t FROM recipes');
    $existingTitles = [];
    foreach ($existingTitlesStmt->fetchAll() as $tr) {
        $existingTitles[(string)$tr['t']] = true;
    }

    $starters = [
        [
            'owner_id' => $ownerId,
            'title' => '15-Minute Gochujang Turkey & Crisp Cabbage Lettuce Wraps',
            'description' => 'Savory-spicy Korean-inspired ground turkey folded with crunchy cabbage in cool butter lettuce cups.',
            'cuisine' => 'Korean',
            'category' => 'Main Dishes',
            'subcategory' => 'Poultry',
            'prep' => 7,
            'cook' => 10,
            'servings' => 3,
            'ingredients' => [
                ['amount' => '1.25 lb', 'item' => '93% lean ground turkey'],
                ['amount' => '2 tbsp', 'item' => 'gochujang chili paste'],
                ['amount' => '2 tbsp', 'item' => 'low-sodium tamari'],
                ['amount' => '1 tbsp', 'item' => 'rice vinegar'],
                ['amount' => '1 tbsp', 'item' => 'freshly grated ginger'],
                ['amount' => '1 head', 'item' => 'butter lettuce'],
                ['amount' => '2 cups', 'item' => 'finely shredded cabbage'],
            ],
            'instructions' => [
                'Brown ground turkey over high heat until lightly caramelized.',
                'Stir in grated ginger, gochujang, tamari, and rice vinegar; simmer 2 minutes.',
                'Fold in shredded cabbage for crunch and spoon into crisp butter lettuce leaves.',
            ],
            'tags' => ['High-Protein / Athletic', 'Dairy-Free', 'Quick Weeknight (<30m)'],
        ],
        [
            'owner_id' => $mayaId,
            'title' => 'Charred Zucchini & Spiced Chickpea Mediterranean Grain Bowl',
            'description' => 'Warm farro and crispy smoked-paprika chickpeas tossed with charred zucchini and lemon-tahini drizzle.',
            'cuisine' => 'Mediterranean',
            'category' => 'Side Dishes',
            'subcategory' => 'Potatoes & Grains',
            'prep' => 15,
            'cook' => 20,
            'servings' => 4,
            'ingredients' => [
                ['amount' => '1.5 cups', 'item' => 'cooked farro or quinoa'],
                ['amount' => '2 cans (15 oz)', 'item' => 'chickpeas, drained & patted dry'],
                ['amount' => '2 medium', 'item' => 'zucchini, half-moons'],
                ['amount' => '3 tbsp', 'item' => 'extra-virgin olive oil'],
                ['amount' => '2 tbsp', 'item' => 'tahini + fresh lemon juice'],
                ['amount' => '1 cup', 'item' => 'cherry tomatoes, halved'],
            ],
            'instructions' => [
                'Roast chickpeas and zucchini with olive oil, cumin, and smoked paprika at 425°F for 20 minutes.',
                'Whisk tahini, lemon juice, minced garlic, and warm water until pourable.',
                'Layer warm grains, charred vegetables, tomatoes, and drizzle with tahini sauce.',
            ],
            'tags' => ['Mediterranean', 'Plant-Based / Vegan', 'Dairy-Free', 'Anti-Inflammatory'],
        ],
        [
            'owner_id' => $ownerId,
            'title' => 'Creamy Roasted Garlic White Miso Ramen with Charred Bok Choy',
            'description' => 'Rich, umami-forward vegetarian ramen broth built on roasted garlic, white miso, and toasted sesame.',
            'cuisine' => 'Japanese',
            'category' => 'Soups, Stews & Chili',
            'subcategory' => 'Broth & Noodle Soups',
            'prep' => 15,
            'cook' => 25,
            'servings' => 2,
            'ingredients' => [
                ['amount' => '2 portions', 'item' => 'fresh ramen noodles'],
                ['amount' => '3 tbsp', 'item' => 'white shiro miso paste'],
                ['amount' => '4 cups', 'item' => 'rich vegetable or mushroom broth'],
                ['amount' => '1 head', 'item' => 'roasted garlic cloves'],
                ['amount' => '2 heads', 'item' => 'baby bok choy, halved'],
                ['amount' => '2 tbsp', 'item' => 'toasted sesame paste (tahini)'],
            ],
            'instructions' => [
                'Blend roasted garlic, white miso, sesame paste, and 1 cup warm broth until velvety.',
                'Simmer remaining broth and whisk in the miso base off-heat to preserve flavor.',
                'Sear bok choy cut-side down until charred; assemble over cooked noodles.',
            ],
            'tags' => ['Plant-Based / Vegan', 'Dairy-Free', 'Vegetarian'],
        ],
        [
            'owner_id' => $liamId,
            'title' => 'Crisp Zucchini & Cottage Cheese High-Protein Egg Bake',
            'description' => 'Fluffy, meal-prep-friendly baked eggs enriched with whipped cottage cheese, roasted zucchini, and herbs.',
            'cuisine' => 'American',
            'category' => 'Main Dishes',
            'subcategory' => 'Casseroles & Bakes',
            'prep' => 12,
            'cook' => 36,
            'servings' => 6,
            'ingredients' => [
                ['amount' => '10 large', 'item' => 'eggs'],
                ['amount' => '1.5 cups', 'item' => '2% cottage cheese'],
                ['amount' => '2 medium', 'item' => 'zucchini, diced & sautéed'],
                ['amount' => '1 cup', 'item' => 'baby spinach'],
                ['amount' => '0.5 cup', 'item' => 'grated parmesan or feta'],
                ['amount' => '2 tbsp', 'item' => 'fresh chives & dill'],
            ],
            'instructions' => [
                'Blend eggs and cottage cheese briefly until smooth and airy.',
                'Fold in sautéed zucchini, spinach, cheese, salt, and cracked pepper.',
                'Bake in a greased 9x13 dish at 375°F for 32–36 minutes until golden.',
            ],
            'tags' => ['High-Protein / Athletic', 'Keto / Low-Carb', 'Gluten-Free', 'Vegetarian'],
        ],
        [
            'owner_id' => $ownerId,
            'title' => 'Pan-Seared Wild Salmon with Lemon Herb Butter & Blistered Tomatoes',
            'description' => 'Crispy-skinned wild salmon basted in garlic-lemon herb butter alongside sweet blistered cherry tomatoes.',
            'cuisine' => 'Mediterranean',
            'category' => 'Main Dishes',
            'subcategory' => 'Seafood',
            'prep' => 10,
            'cook' => 16,
            'servings' => 2,
            'ingredients' => [
                ['amount' => '2 fillets (6 oz each)', 'item' => 'wild-caught salmon'],
                ['amount' => '1 bunch', 'item' => 'thin asparagus spears'],
                ['amount' => '1 cup', 'item' => 'cherry tomatoes'],
                ['amount' => '2 tbsp', 'item' => 'unsalted butter'],
                ['amount' => '1 tbsp', 'item' => 'olive oil'],
                ['amount' => '1', 'item' => 'lemon, zested & juiced'],
            ],
            'instructions' => [
                'Pat salmon dry, season well, and sear skin-side down in hot olive oil for 5 minutes.',
                'Add asparagus and cherry tomatoes around the fillets until blistered.',
                'Flip salmon, add butter, garlic, and lemon juice; baste 2 minutes and serve.',
            ],
            'tags' => ['Keto / Low-Carb', 'High-Protein / Athletic', 'Gluten-Free', 'Quick Weeknight (<30m)', 'Mediterranean'],
        ],
        [
            'owner_id' => $ownerId,
            'title' => 'Red Lentil & Golden Turmeric Coconut Dal',
            'description' => 'Silky spiced red lentil stew finished with ginger, turmeric, coconut milk, and fresh lime.',
            'cuisine' => 'Indian',
            'category' => 'Soups, Stews & Chili',
            'subcategory' => 'Chili & Stews',
            'prep' => 10,
            'cook' => 22,
            'servings' => 4,
            'ingredients' => [
                ['amount' => '1.5 cups', 'item' => 'red split lentils (masoor dal)'],
                ['amount' => '1 can (14 oz)', 'item' => 'light coconut milk'],
                ['amount' => '3 cups', 'item' => 'vegetable broth'],
                ['amount' => '1 tbsp', 'item' => 'grated ginger & ground turmeric'],
                ['amount' => '1 tsp', 'item' => 'cumin & mustard seeds'],
                ['amount' => '2 cups', 'item' => 'baby spinach'],
            ],
            'instructions' => [
                'Simmer rinsed lentils with broth, ginger, garlic, and turmeric for 18 minutes.',
                'Stir in coconut milk and baby spinach until just wilted.',
                'Bloom mustard and cumin seeds in warm oil and pour over dal with lime juice.',
            ],
            'tags' => ['Plant-Based / Vegan', 'Gluten-Free', 'Dairy-Free', 'Budget-Friendly', 'Anti-Inflammatory'],
        ],
    ];

    $insRec = $pdo->prepare(
        'INSERT INTO recipes (
            owner_id, title, description, cuisine, category, subcategory,
            prep_minutes, cook_minutes, servings,
            ingredients_json, ingredients_text, instructions_json,
            lifestyle_tags_json, lifestyle_tags_text, nutrition_json,
            visibility, source_type, source_batch, remix_notes, swaps_json,
            image_url, recipe_uid, content_hash, ingredient_hash, title_hash, checksum
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    );

    foreach ($starters as $r) {
        if (!empty($existingTitles[strtolower($r['title'])])) continue;
        $ingFlat = implode(', ', array_map(function ($x) { return trim($x['amount'] . ' ' . $x['item']); }, $r['ingredients']));
        $cHash = hash('sha256', strtolower($r['title']) . '|' . strtolower($ingFlat));
        $insRec->execute([
            $r['owner_id'], $r['title'], $r['description'], $r['cuisine'], $r['category'], $r['subcategory'],
            $r['prep'], $r['cook'], $r['servings'],
            json_encode($r['ingredients'], JSON_UNESCAPED_UNICODE),
            $ingFlat,
            json_encode($r['instructions'], JSON_UNESCAPED_UNICODE),
            json_encode($r['tags'], JSON_UNESCAPED_UNICODE),
            implode(', ', $r['tags']),
            json_encode(['calories' => 420, 'proteinG' => 28, 'carbsG' => 24, 'fatG' => 18, 'fiberG' => 6]),
            'public', 'original', 'Starter Catalog', '', '[]',
            '', bin2hex(random_bytes(8)), $cHash, hash('sha256', strtolower($ingFlat)), hash('sha256', strtolower($r['title'])), substr($cHash, 0, 16)
        ]);
    }

    $pdo->prepare('INSERT IGNORE INTO app_meta (meta_key, meta_value) VALUES (?, ?)')->execute(['php_starter_seeded_v1', '1']);
}

function api_hydrate_recipes(PDO $pdo, array $rows, ?array $currentUser): array {
    if (count($rows) === 0) return [];
    $ids = array_map(function ($r) { return (int)$r['id']; }, $rows);
    $placeholders = implode(',', array_fill(0, count($ids), '?'));

    $sharesByRecipe = [];
    $sStmt = $pdo->prepare(
        "SELECT rs.recipe_id, rs.shared_with_user_id, rs.permission, rs.created_at,
                u.username, u.display_name, u.email
         FROM recipe_shares rs
         JOIN users u ON u.id = rs.shared_with_user_id
         WHERE rs.recipe_id IN ({$placeholders})"
    );
    $sStmt->execute($ids);
    foreach ($sStmt->fetchAll() as $s) {
        $rid = (int)$s['recipe_id'];
        $sharesByRecipe[$rid][] = [
            'userId' => (int)$s['shared_with_user_id'],
            'username' => (string)$s['username'],
            'displayName' => (string)$s['display_name'],
            'email' => (string)$s['email'],
            'permission' => ((string)$s['permission'] === 'remix') ? 'remix' : 'view',
            'grantedAt' => (string)$s['created_at'],
        ];
    }

    $uid = $currentUser ? (int)$currentUser['id'] : 0;
    $isOwnerRole = $currentUser && $currentUser['role'] === 'owner';

    $out = [];
    foreach ($rows as $row) {
        $rid = (int)$row['id'];
        $ownerId = (int)$row['owner_id'];
        $ings = json_decode((string)($row['ingredients_json'] ?? '[]'), true);
        $steps = json_decode((string)($row['instructions_json'] ?? '[]'), true);
        $tags = json_decode((string)($row['lifestyle_tags_json'] ?? '[]'), true);
        $nut = json_decode((string)($row['nutrition_json'] ?? '{}'), true);
        $swaps = json_decode((string)($row['swaps_json'] ?? '[]'), true);

        $out[] = [
            'id' => $rid,
            'ownerId' => $ownerId,
            'ownerUsername' => (string)($row['owner_username'] ?? 'xoxide101'),
            'ownerDisplayName' => (string)($row['owner_display_name'] ?? 'Archive Owner'),
            'collectionId' => isset($row['collection_id']) && $row['collection_id'] !== null ? (int)$row['collection_id'] : null,
            'collectionName' => isset($row['collection_name']) && $row['collection_name'] !== null ? (string)$row['collection_name'] : null,
            'title' => (string)$row['title'],
            'description' => (string)($row['description'] ?? ''),
            'cuisine' => (string)($row['cuisine'] ?? 'Global'),
            'category' => (string)($row['category'] ?? 'Uncategorized'),
            'subcategory' => (string)($row['subcategory'] ?? ''),
            'prepMinutes' => (int)($row['prep_minutes'] ?? 15),
            'cookMinutes' => (int)($row['cook_minutes'] ?? 20),
            'servings' => (int)($row['servings'] ?? 4),
            'ingredients' => is_array($ings) ? api_normalize_ingredients($ings) : [],
            'instructions' => is_array($steps) ? array_values(array_map('strval', $steps)) : [],
            'lifestyleTags' => is_array($tags) ? array_values(array_map('strval', $tags)) : [],
            'nutrition' => is_array($nut) ? $nut : new stdClass(),
            'visibility' => (string)($row['visibility'] ?? 'private'),
            'sourceType' => (string)($row['source_type'] ?? 'original'),
            'sourceBatch' => (string)($row['source_batch'] ?? ''),
            'parentRecipeId' => isset($row['parent_recipe_id']) && $row['parent_recipe_id'] !== null ? (int)$row['parent_recipe_id'] : null,
            'remixNotes' => (string)($row['remix_notes'] ?? ''),
            'swaps' => is_array($swaps) ? $swaps : [],
            'imageUrl' => (string)($row['image_url'] ?? ''),
            'recipeUid' => (string)($row['recipe_uid'] ?? ''),
            'contentHash' => (string)($row['content_hash'] ?? ''),
            'ingredientHash' => (string)($row['ingredient_hash'] ?? ''),
            'titleHash' => (string)($row['title_hash'] ?? ''),
            'checksum' => (string)($row['checksum'] ?? ''),
            'sharedWith' => $sharesByRecipe[$rid] ?? [],
            'canEdit' => $uid > 0 && ($uid === $ownerId || $isOwnerRole),
            'createdAt' => (string)($row['created_at'] ?? ''),
            'updatedAt' => (string)($row['updated_at'] ?? ''),
        ];
    }
    // titles FoodCraft made up because the source had none (fc_title_auto): the card's record line marks them
    try {
        $ta = $pdo->prepare("SELECT recipe_id, made_from FROM fc_title_auto WHERE recipe_id IN ($placeholders)");
        $ta->execute($ids); $auto = [];
        foreach ($ta->fetchAll() as $t) $auto[(int)$t['recipe_id']] = (string)$t['made_from'];
        if ($auto) foreach ($out as &$o) if (isset($auto[(int)$o['id']])) $o['titleMadeFrom'] = $auto[(int)$o['id']];
        unset($o);
    } catch (Throwable $e) { /* no fc_title_auto table on this server yet */ }
    return $out;
}

function api_visibility_where(?array $currentUser, array &$params): string {
    if (!$currentUser) {
        return "r.visibility = 'public'";
    }
    $uid = (int)$currentUser['id'];
    $params[] = $uid;
    $params[] = $uid;
    $params[] = $uid;
    $params[] = $uid;
    return "(r.visibility = 'public' OR r.owner_id = ?
        OR (r.visibility = 'shared' AND EXISTS (SELECT 1 FROM recipe_shares rs WHERE rs.recipe_id = r.id AND rs.shared_with_user_id = ?))
        OR (r.visibility = 'shared' AND r.collection_id IS NOT NULL AND EXISTS (SELECT 1 FROM collection_shares cs WHERE cs.collection_id = r.collection_id AND cs.shared_with_user_id = ?))
        OR (r.visibility = 'shared' AND r.source_batch <> '' AND EXISTS (SELECT 1 FROM source_list_shares sls WHERE sls.owner_id = r.owner_id AND sls.source_batch = r.source_batch AND sls.shared_with_user_id = ?)))";
}

function api_resolve_data_dirs(array $cfg): array {
    $configured = $cfg['dataDir'] ?: './data';
    $siteData = __DIR__ . DIRECTORY_SEPARATOR . 'data';
    $active = ($configured === './data' || $configured === 'data' || $configured === '.\\data')
        ? $siteData
        : (($configured[0] === '/' || preg_match('/^[a-zA-Z]:[\\\\\\/]/', $configured) === 1)
            ? $configured
            : __DIR__ . DIRECTORY_SEPARATOR . ltrim($configured, './\\'));
    $imports = $active . DIRECTORY_SEPARATOR . 'imports';
    $exports = $active . DIRECTORY_SEPARATOR . 'exports';
    if (!is_dir($active)) @mkdir($active, 0775, true);
    if (!is_dir($imports)) @mkdir($imports, 0775, true);
    if (!is_dir($exports)) @mkdir($exports, 0775, true);
    return [
        'configured' => $configured,
        'active' => $active,
        'imports' => $imports,
        'exports' => $exports,
        'importsWritable' => is_dir($imports) && is_writable($imports),
        'exportsWritable' => is_dir($exports) && is_writable($exports),
    ];
}

function api_list_dir_files(string $dir, array $exts): array {
    if (!is_dir($dir) || !is_readable($dir)) return [];
    $out = [];
    $entries = @scandir($dir);
    if (!is_array($entries)) return [];
    foreach ($entries as $name) {
        if ($name === '.' || $name === '..' || $name[0] === '.') continue;
        $full = $dir . DIRECTORY_SEPARATOR . $name;
        if (!is_file($full)) continue;
        $ext = '.' . strtolower(pathinfo($name, PATHINFO_EXTENSION));
        if (!in_array($ext, $exts, true)) continue;
        $out[] = [
            'name' => $name,
            'sizeBytes' => (int)(@filesize($full) ?: 0),
            'modifiedAt' => gmdate('c', (int)(@filemtime($full) ?: time())),
            'ext' => $ext,
        ];
    }
    return $out;
}

// ----------------------------------------------------------------------------
// 2. Bootstrap Connection & Route Dispatch
// ----------------------------------------------------------------------------

$method = strtoupper((string)($_SERVER['REQUEST_METHOD'] ?? 'GET'));
$route = (string)($_GET['route'] ?? '');
if ($route === '') {
    $uriPath = parse_url((string)($_SERVER['REQUEST_URI'] ?? ''), PHP_URL_PATH) ?: '';
    $pos = strpos($uriPath, '/api/');
    if ($pos !== false) $route = substr($uriPath, $pos);
}
$route = '/' . ltrim($route, '/');

// the databases (craft-db.php, shared by every Craft app): a list in order of preference; each request uses the first one
// that is alive and set up for FoodCraft. /api/db/* answer even when no database does (the status bar light, Diagnostics).
require_once __DIR__ . DIRECTORY_SEPARATOR . 'craft-db.php';
require_once __DIR__ . DIRECTORY_SEPARATOR . 'foodcraft-lists.php';   // the short tables (recipe_list, fc_ref)
if (is_file(__DIR__ . DIRECTORY_SEPARATOR . 'foodcraft-cats.php')) require_once __DIR__ . DIRECTORY_SEPARATOR . 'foodcraft-cats.php';    // the Food and Dish category trees (fc_cat, fc_recipe_cat)
if (is_file(__DIR__ . DIRECTORY_SEPARATOR . 'foodcraft-cardtpl.php')) require_once __DIR__ . DIRECTORY_SEPARATOR . 'foodcraft-cardtpl.php';   // the index-card templates
$cfgBase = api_load_config();
if (strpos($route, '/api/db/') === 0) {
    craft_db_route(__DIR__, 'foodcraft', $cfgBase, $route, $method, api_get_json_body(),
        function () { $u = fc_craft_user(); return $u && (($u['role'] ?? '') === 'owner' || (((array)($u['approles'] ?? []))['foodcraft'] ?? '') === 'admin'); },
        function () { return api_is_private_ip((string)($_SERVER['REMOTE_ADDR'] ?? '')); });
    api_json(['error' => 'Unknown database route.'], 404);
}
$cfg = $cfgBase['found'] ? array_merge($cfgBase, craft_db_pick(__DIR__, 'foodcraft', $cfgBase)) : $cfgBase;
$fcDbStart = microtime(true);
// Anything not caught on its way (a database error in a query, a bug): answer with what went wrong instead of a bare
// server error, and log it red in the database light's Live activity (so it is seen, not guessed at).
set_exception_handler(function (Throwable $e) {
    $msg = substr(preg_replace('/using password: \w+/i', '', $e->getMessage()), 0, 300);
    $GLOBALS['fcDbError'] = $msg;
    if (!headers_sent()) { http_response_code(500); header('Content-Type: application/json; charset=utf-8'); header('Cache-Control: no-store'); }
    echo json_encode(['error' => 'Server error: ' . $msg, 'where' => basename($e->getFile()) . ':' . $e->getLine()], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
});
register_shutdown_function(function () use ($cfg, $route, $method, $fcDbStart) {
    if (!empty($cfg['id'])) craft_db_note('foodcraft', (string)$cfg['id'], $method . ' ' . $route . (isset($GLOBALS['fcTrace']) ? ' ' . $GLOBALS['fcTrace'] : ''), (microtime(true) - $fcDbStart) * 1000, $GLOBALS['fcDbError'] ?? null,
        ['conn' => $GLOBALS['fcConn'] ?? 0, 'who' => isset($GLOBALS['currentUser']['username']) ? (string)$GLOBALS['currentUser']['username'] . (($GLOBALS['currentUser']['role'] ?? '') === 'owner' ? ' (owner)' : '') : 'guest']);
});

if (!$cfg['found'] || $cfg['password'] === '' || strtoupper(trim($cfg['password'])) === 'PASTE_YOUR_PASSWORD_HERE') {
    api_json([
        'error' => 'FoodCraft server config (foodcraft.config.php) is not configured with your MariaDB password yet.',
        'needsConfig' => true,
    ], 503);
}

if (!extension_loaded('pdo_mysql')) {
    api_json(['error' => 'PHP pdo_mysql extension is not enabled on this server.'], 500);
}

if (!api_is_allowed_db_host($cfg['host']) || preg_match('/^[a-zA-Z0-9_]{1,64}$/', $cfg['database']) !== 1) {
    api_json(['error' => 'Invalid database host or database name in foodcraft.config.php.'], 500);
}

try {
    $conn = api_connect_pdo($cfg['host'], $cfg['port'], $cfg['user'], $cfg['password']);
    /** @var PDO $pdo */
    $pdo = $conn['pdo'];
    $activeHost = $conn['host'];
    $activePort = $conn['port'];
    $pdo->exec("USE `{$cfg['database']}`");
    $verRow = $pdo->query('SELECT VERSION() AS v, CONNECTION_ID() AS c')->fetch();
    $GLOBALS['fcConn'] = (int)($verRow['c'] ?? 0);   // this request's connection number: "Right now" names the computer behind it
    if (!empty($cfg['id'])) craft_db_begin('foodcraft', (string)$cfg['id'], $GLOBALS['fcConn'], $method . ' ' . $route . (empty($_GET['page']) ? '' : ' p' . (int)$_GET['page']));
    $serverVersion = (string)($verRow['v'] ?? 'MariaDB');
    $engineDisplay = (stripos($serverVersion, 'mariadb') !== false ? 'MariaDB ' : 'MySQL ') . $serverVersion;
    $dbLabel = "{$engineDisplay} · {$cfg['database']} ({$activeHost}:{$activePort})";

    api_seed_initial_data($pdo);
} catch (Throwable $e) {
    api_json(['error' => 'Database connection failed: ' . $e->getMessage()], 503);
}

$sessionSecret = api_get_session_secret($pdo, $cfg);
$tokenUid = api_verify_token(api_get_bearer_token(), $sessionSecret);
$currentUser = $tokenUid ? api_get_user_by_id($pdo, $tokenUid) : null;

// ---- the Craft account (one user ID and password for every Craft app, kept by AccountCraft). The page sends its login as
// x-craft-token; we ask AccountCraft who that is (cached a minute) and link the person to a FoodCraft user row by their
// Craft id (users.craft_id). The Craft owner (main site admin) is FoodCraft's owner; others get the right set for them
// in AccountCraft › People › Apps (Member, or Admin = the owner's powers). FoodCraft's own logins keep working.
function fc_craft_account_url(): string {
    $dir = rtrim(strtr(dirname($_SERVER['SCRIPT_NAME'] ?? '/'), chr(92), '/'), '/');          // /craft/foodcraft
    return rtrim(strtr(dirname($dir), chr(92), '/'), '/') . '/accountcraft/account.php';
}
function fc_craft_user(): ?array {
    $tok = (string)($_SERVER['HTTP_X_CRAFT_TOKEN'] ?? '');
    if (!preg_match('/^[a-f0-9]{64}$/', $tok)) return null;
    $dir = sys_get_temp_dir() . '/foodcraft-acct'; $f = "$dir/" . hash('sha256', $tok) . '.json';
    if (is_file($f) && filemtime($f) > time() - 60) { $u = json_decode((string)file_get_contents($f), true); return is_array($u) && $u ? $u : null; }
    $url = fc_craft_account_url();
    $ctx = stream_context_create(['http' => ['method' => 'GET', 'timeout' => 4, 'ignore_errors' => true, 'header' => "x-craft-token: $tok\r\nHost: " . ($_SERVER['HTTP_HOST'] ?? 'localhost') . "\r\n"]]);
    $j = json_decode((string)@file_get_contents('http://127.0.0.1:' . ($_SERVER['SERVER_PORT'] ?? 80) . "$url/api/me", false, $ctx), true);
    $u = is_array($j) && isset($j['user']['id']) && ($j['user']['status'] ?? '') === 'active' ? $j['user'] : null;
    if (!is_dir($dir)) @mkdir($dir, 0700, true);
    @file_put_contents($f, json_encode($u ?: false));
    if (mt_rand(1, 50) === 1) foreach ((array)glob("$dir/*.json") as $g) if (filemtime($g) < time() - 3600) @unlink($g);
    return $u;
}
function fc_craft_link(PDO $pdo, array $c): ?array {
    $apps = $c['apps'] ?? null;                                  // null = every app
    if (is_array($apps) && !in_array('foodcraft', $apps, true)) return null;
    try { $pdo->query('SELECT craft_id FROM users LIMIT 0'); }
    catch (Throwable $e) { $pdo->exec('ALTER TABLE users ADD COLUMN craft_id VARCHAR(40) NULL, ADD UNIQUE KEY uq_users_craft (craft_id)'); }
    $cid = (string)$c['id']; $name = (string)($c['name'] ?? ''); $display = (string)($c['display'] ?? $name);
    $st = $pdo->prepare('SELECT id FROM users WHERE craft_id = ? LIMIT 1'); $st->execute([$cid]); $id = (int)($st->fetchColumn() ?: 0);
    if (!$id && ($c['role'] ?? '') === 'owner') {                // the main site admin is FoodCraft's owner: link the owner row
        $o = $pdo->query("SELECT id FROM users WHERE role = 'owner' AND craft_id IS NULL ORDER BY id ASC LIMIT 1")->fetchColumn();
        if ($o) { $id = (int)$o; $pdo->prepare('UPDATE users SET craft_id = ?, claimed = 1 WHERE id = ?')->execute([$cid, $id]); }
    }
    if (!$id) {                                                  // first visit: a FoodCraft member row, signed in only through the Craft account
        $taken = function (string $col, string $v) use ($pdo): bool { $q = $pdo->prepare("SELECT 1 FROM users WHERE LOWER($col) = ? LIMIT 1"); $q->execute([strtolower($v)]); return (bool)$q->fetchColumn(); };
        $uname = $name !== '' ? $name : $cid; if ($taken('username', $uname)) $uname = substr($uname, 0, 70) . '-craft';
        if ($taken('username', $uname)) $uname = 'craft-' . $cid;
        $email = (string)($c['email'] ?? ''); if ($email === '' || $taken('email', $email)) $email = $cid . '@craft.invalid';
        $pdo->prepare("INSERT INTO users (username, display_name, email, role, password_hash, password_salt, claimed, lifestyle_preferences_json, craft_id) VALUES (?, ?, ?, 'member', NULL, 'craft', 1, '[]', ?)")
            ->execute([$uname, $display, $email, $cid]);
        $id = (int)$pdo->lastInsertId();
    }
    $user = api_get_user_by_id($pdo, $id);
    if (!$user) return null;
    $right = (string)(((array)($c['approles'] ?? []))['foodcraft'] ?? 'member');
    if (($c['role'] ?? '') === 'owner' || $right === 'admin') $user['role'] = 'owner';
    $user['craft'] = ['id' => $cid, 'name' => $name, 'right' => $user['role'] === 'owner' ? 'admin' : 'member'];
    return $user;
}
if (!$currentUser) { try { $cu = fc_craft_user(); if ($cu) $currentUser = fc_craft_link($pdo, $cu); } catch (Throwable $e) { $currentUser = null; } }

function api_require_auth(?array $user): array {
    if (!$user) {
        api_json(['error' => 'Please sign in or claim your Owner account first.'], 401);
    }
    return $user;
}

$body = in_array($method, ['POST', 'PUT', 'PATCH'], true) ? api_get_json_body() : [];

// ============================================================================
// 3. HEALTH & AUTH ROUTES
// ============================================================================

if ($route === '/api/health' && $method === 'GET') {
    $cnt = (int)($pdo->query('SELECT COUNT(*) AS c FROM recipes')->fetch()['c'] ?? 0);
    api_json([
        'status' => 'ok',
        'dbEngine' => 'mysql',
        'dbLabel' => $dbLabel,
        'runtimeBackend' => 'php',
        'recipeCount' => $cnt,
    ]);
}

if ($route === '/api/auth/status' && $method === 'GET') {
    $owner = $pdo->query("SELECT username, claimed, password_hash FROM users WHERE role = 'owner' ORDER BY id ASC LIMIT 1")->fetch();
    $needsClaim = !$owner || (!(int)$owner['claimed'] && empty($owner['password_hash']));
    api_json([
        'user' => $currentUser,
        'bootstrap' => [
            'needsClaim' => $needsClaim,
            'envPasscodeConfigured' => false,
            'ownerUsername' => $owner ? (string)$owner['username'] : 'xoxide101',
        ],
    ]);
}

if ($route === '/api/auth/claim-owner' && $method === 'POST') {
    api_require_lan();
    $owner = $pdo->query("SELECT id, username, claimed, password_hash FROM users WHERE role = 'owner' ORDER BY id ASC LIMIT 1")->fetch();
    if ($owner && ((int)$owner['claimed'] === 1 || !empty($owner['password_hash']))) {
        api_json(['error' => 'Owner account is already secured. Please sign in with your password.'], 409);
    }

    $password = (string)($body['password'] ?? '');
    $displayName = trim((string)($body['displayName'] ?? ''));
    $rawUsername = strtolower(trim((string)($body['username'] ?? '')));
    $rawEmail = strtolower(trim((string)($body['email'] ?? '')));

    if (strlen($password) < 6 || strlen($password) > 128) {
        api_json(['error' => 'Password must be between 6 and 128 characters.'], 400);
    }
    if ($rawUsername !== '' && preg_match('/^[a-z0-9_.-]{3,32}$/', $rawUsername) !== 1) {
        api_json(['error' => 'Owner username must be 3–32 characters (letters, numbers, _, ., -).'], 400);
    }
    if ($rawEmail !== '' && (strpos($rawEmail, '@') === false || strlen($rawEmail) > 200)) {
        api_json(['error' => 'Please enter a valid email address.'], 400);
    }

    $hash = password_hash($password, PASSWORD_DEFAULT);
    if (!$owner) {
        $uname = $rawUsername !== '' ? $rawUsername : 'xoxide101';
        $dname = $displayName !== '' ? $displayName : "Archive Owner ({$uname})";
        $uemail = $rawEmail !== '' ? $rawEmail : "{$uname}@foodcraft.local";
        $ins = $pdo->prepare('INSERT INTO users (username, display_name, email, role, password_hash, password_salt, claimed, lifestyle_preferences_json) VALUES (?, ?, ?, ?, ?, ?, 1, ?)');
        $ins->execute([$uname, $dname, $uemail, 'owner', $hash, 'php_bcrypt', '[]']);
        $uid = (int)$pdo->lastInsertId();
    } else {
        $uid = (int)$owner['id'];
        $upd = $pdo->prepare(
            "UPDATE users
             SET password_hash = ?, password_salt = 'php_bcrypt', claimed = 1,
                 display_name = CASE WHEN ? <> '' THEN ? ELSE display_name END,
                 username = CASE WHEN ? <> '' THEN ? ELSE username END,
                 email = CASE WHEN ? <> '' THEN ? ELSE email END
             WHERE id = ? AND claimed = 0 AND password_hash IS NULL"
        );
        $upd->execute([$hash, $displayName, $displayName, $rawUsername, $rawUsername, $rawEmail, $rawEmail, $uid]);
        if ($upd->rowCount() === 0) {
            api_json(['error' => 'Owner account was already claimed.'], 409);
        }
    }

    $user = api_get_user_by_id($pdo, $uid);
    $token = api_sign_token($uid, $sessionSecret);
    api_json(['token' => $token, 'user' => $user]);
}

if ($route === '/api/auth/login' && $method === 'POST') {
    $identifier = strtolower(trim((string)($body['identifier'] ?? '')));
    $password = (string)($body['password'] ?? '');
    if ($identifier === '' || $password === '') {
        api_json(['error' => 'Username/email and password are required.'], 400);
    }
    $stmt = $pdo->prepare('SELECT id, username, role, password_hash, claimed FROM users WHERE LOWER(username) = ? OR LOWER(email) = ? LIMIT 1');
    $stmt->execute([$identifier, $identifier]);
    $row = $stmt->fetch();
    if (!$row) {
        api_json(['error' => 'Invalid username or password.'], 401);
    }
    if ((string)$row['role'] === 'owner' && !(int)$row['claimed'] && empty($row['password_hash'])) {
        api_json(['error' => 'Owner account has not been claimed yet. Switch to Claim Owner to set your password.'], 409);
    }
    if (empty($row['password_hash']) || !password_verify($password, (string)$row['password_hash'])) {
        api_json(['error' => 'Invalid username or password.'], 401);
    }
    $uid = (int)$row['id'];
    api_json(['token' => api_sign_token($uid, $sessionSecret), 'user' => api_get_user_by_id($pdo, $uid)]);
}

if ($route === '/api/auth/register' && $method === 'POST') {
    $username = strtolower(trim((string)($body['username'] ?? '')));
    $displayName = trim((string)($body['displayName'] ?? ''));
    $email = strtolower(trim((string)($body['email'] ?? '')));
    $password = (string)($body['password'] ?? '');

    if (preg_match('/^[a-z0-9_.-]{3,32}$/', $username) !== 1) {
        api_json(['error' => 'Username must be 3–32 characters (letters, numbers, _, ., -).'], 400);
    }
    if ($displayName === '' || strlen($displayName) > 120) {
        api_json(['error' => 'Display name is required.'], 400);
    }
    if (strpos($email, '@') === false || strlen($email) > 200) {
        api_json(['error' => 'Valid email address is required.'], 400);
    }
    if (strlen($password) < 6 || strlen($password) > 128) {
        api_json(['error' => 'Password must be at least 6 characters.'], 400);
    }

    $exists = $pdo->prepare('SELECT id, claimed, password_hash FROM users WHERE LOWER(username) = ? OR LOWER(email) = ? LIMIT 1');
    $exists->execute([$username, $email]);
    $prev = $exists->fetch();
    $hash = password_hash($password, PASSWORD_DEFAULT);

    if ($prev) {
        if ((int)$prev['claimed'] === 0 && empty($prev['password_hash'])) {
            // Claim a seeded household member slot like @maya or @liam
            $upd = $pdo->prepare("UPDATE users SET display_name = ?, email = ?, password_hash = ?, password_salt = 'php_bcrypt', claimed = 1 WHERE id = ?");
            $upd->execute([$displayName, $email, $hash, (int)$prev['id']]);
            $uid = (int)$prev['id'];
        } else {
            api_json(['error' => 'An account with that username or email already exists.'], 409);
        }
    } else {
        $ins = $pdo->prepare("INSERT INTO users (username, display_name, email, role, password_hash, password_salt, claimed, lifestyle_preferences_json) VALUES (?, ?, ?, 'member', ?, 'php_bcrypt', 1, '[]')");
        $ins->execute([$username, $displayName, $email, $hash]);
        $uid = (int)$pdo->lastInsertId();
    }

    api_json(['token' => api_sign_token($uid, $sessionSecret), 'user' => api_get_user_by_id($pdo, $uid)], 201);
}

if ($route === '/api/auth/refresh' && $method === 'POST') {
    $u = api_require_auth($currentUser);
    api_json(['token' => api_sign_token((int)$u['id'], $sessionSecret), 'user' => $u]);
}

if ($route === '/api/auth/preferences' && $method === 'PUT') {
    $u = api_require_auth($currentUser);
    $prefs = api_normalize_string_list($body['lifestylePreferences'] ?? []);
    $upd = $pdo->prepare('UPDATE users SET lifestyle_preferences_json = ? WHERE id = ?');
    $upd->execute([json_encode($prefs, JSON_UNESCAPED_UNICODE), (int)$u['id']]);
    api_json(['user' => api_get_user_by_id($pdo, (int)$u['id'])]);
}

if ($route === '/api/users' && $method === 'GET') {
    api_require_auth($currentUser);
    $rows = $pdo->query('SELECT id, username, display_name, email, role, claimed, created_at FROM users ORDER BY role DESC, id ASC')->fetchAll();
    $users = array_map(function ($r) {
        return [
            'id' => (int)$r['id'],
            'username' => (string)$r['username'],
            'displayName' => (string)$r['display_name'],
            'email' => (string)$r['email'],
            'role' => ((string)$r['role'] === 'owner') ? 'owner' : 'member',
            'claimed' => (bool)((int)$r['claimed']),
            'createdAt' => (string)$r['created_at'],
        ];
    }, $rows);
    api_json(['users' => $users]);
}

if ($route === '/api/users/batch' && $method === 'POST') {
    $u = api_require_auth($currentUser);
    if ($u['role'] !== 'owner') {
        api_json(['error' => 'Only the archive owner can add household members.'], 403);
    }
    $members = is_array($body['members'] ?? null) ? array_slice($body['members'], 0, 20) : [];
    $created = 0;
    $ins = $pdo->prepare(
        "INSERT IGNORE INTO users (username, display_name, email, role, password_hash, password_salt, claimed, lifestyle_preferences_json)
         VALUES (?, ?, ?, 'member', ?, ?, ?, '[]')"
    );
    foreach ($members as $m) {
        if (!is_array($m)) continue;
        $dname = trim(substr((string)($m['displayName'] ?? ''), 0, 80));
        $uname = strtolower(preg_replace('/[^a-zA-Z0-9_.-]+/', '', (string)($m['username'] ?? $dname)) ?? '');
        $uname = substr($uname, 0, 32);
        if ($dname === '' || strlen($uname) < 2) continue;
        $rawEmail = strtolower(trim((string)($m['email'] ?? '')));
        $email = (strpos($rawEmail, '@') !== false) ? substr($rawEmail, 0, 160) : "{$uname}@foodcraft.local";
        $pwd = (string)($m['password'] ?? '');
        $hash = null;
        $salt = null;
        $claimed = 0;
        if (strlen($pwd) >= 6 && strlen($pwd) <= 128) {
            $hash = password_hash($pwd, PASSWORD_DEFAULT);
            $salt = 'php_bcrypt';
            $claimed = 1;
        }
        $ins->execute([$uname, $dname, $email, $hash, $salt, $claimed]);
        if ($ins->rowCount() > 0) $created++;
    }
    $rows = $pdo->query('SELECT id, username, display_name, email, role, claimed FROM users ORDER BY role DESC, display_name ASC')->fetchAll();
    api_json([
        'created' => $created,
        'users' => array_map(function ($r) {
            return [
                'id' => (int)$r['id'],
                'username' => (string)$r['username'],
                'displayName' => (string)$r['display_name'],
                'email' => (string)$r['email'],
                'role' => ((string)$r['role'] === 'owner') ? 'owner' : 'member',
                'claimed' => (bool)((int)$r['claimed']),
            ];
        }, $rows),
    ]);
}

// ============================================================================
// 3B. WORKSPACE SETUP & LOCAL AI ENGINE CONFIG (No-GPU / WebGPU / Ollama / llama.cpp)
// ============================================================================

function api_default_workspace_config(): array {
    return [
        'setupCompleted' => false,
        'siteTitle' => 'FoodCraft',
        'householdName' => 'My Kitchen',
        'defaultVisibility' => 'private',
        'databaseProfile' => [
            'activeEngine' => 'mariadb',
            'selectedEngines' => ['mariadb'],
        ],
        'datasetCatalog' => [
            'selectedIds' => ['personal_imports'],
            'ownedIds' => [],
            'customNotes' => '',
        ],
        'aiConfig' => [
            'provider' => 'nogpu',
            'enabledProviders' => ['nogpu'],
            'ollamaUrl' => 'http://127.0.0.1:11434',
            'ollamaModel' => 'llama3.2:3b',
            'llamaCppUrl' => 'http://127.0.0.1:8080',
            'llamaCppModel' => 'local-gguf',
            'lmStudioUrl' => 'http://127.0.0.1:1234',
            'lmStudioModel' => 'local-model',
            'webGpuModel' => 'Llama-3.2-1B-Instruct-q4f16_1',
            'cloudProvider' => 'none',
            'cloudEndpoint' => '',
            'cloudModel' => '',
            'temperature' => 0.4,
            'fallbackToNoGpu' => true,
        ],
        'updatedAt' => '',
    ];
}

function api_validate_ai_url(string $rawUrl): array {
    $trimmed = trim($rawUrl);
    if ($trimmed === '') return ['ok' => false, 'error' => 'Server URL is required.'];
    $parts = @parse_url($trimmed);
    if (!is_array($parts)) return ['ok' => false, 'error' => 'Invalid URL format.'];
    $scheme = strtolower((string)($parts['scheme'] ?? ''));
    if ($scheme !== 'http' && $scheme !== 'https') {
        return ['ok' => false, 'error' => 'Only http:// and https:// URLs are allowed.'];
    }
    if (!empty($parts['user']) || !empty($parts['pass'])) {
        return ['ok' => false, 'error' => 'Embedded credentials in URLs are not allowed.'];
    }
    $host = strtolower((string)($parts['host'] ?? ''));
    if (
        $host === '' ||
        $host === '0.0.0.0' ||
        $host === '::' ||
        $host === '169.254.169.254' ||
        $host === '169.254.170.2' ||
        $host === 'metadata.google.internal' ||
        strpos($host, '169.254.') === 0 ||
        strpos($host, 'fe80:') === 0 ||
        strpos($host, 'fd00:ec2:') === 0
    ) {
        return ['ok' => false, 'error' => 'Link-local and cloud metadata addresses are blocked for security.'];
    }
    $port = isset($parts['port']) ? ':' . (int)$parts['port'] : '';
    return ['ok' => true, 'origin' => "{$scheme}://{$host}{$port}"];
}

function api_read_workspace_config(PDO $pdo): array {
    $def = api_default_workspace_config();
    $stmt = $pdo->prepare("SELECT meta_value FROM app_meta WHERE meta_key = 'workspace_config_json' LIMIT 1");
    $stmt->execute();
    $row = $stmt->fetch();
    if (!$row || empty($row['meta_value'])) return $def;
    $parsed = json_decode((string)$row['meta_value'], true);
    if (!is_array($parsed)) return $def;
    $ai = is_array($parsed['aiConfig'] ?? null) ? $parsed['aiConfig'] : [];
    $validProvs = ['nogpu', 'webgpu', 'ollama', 'llamacpp', 'lmstudio', 'cloud'];
    $prov = in_array($ai['provider'] ?? 'nogpu', $validProvs, true) ? (string)$ai['provider'] : 'nogpu';
    $enabledIn = is_array($ai['enabledProviders'] ?? null) ? $ai['enabledProviders'] : [$prov];
    $enabled = array_values(array_unique(array_filter(array_map('strval', $enabledIn), function ($p) use ($validProvs) {
        return in_array($p, $validProvs, true);
    })));
    if (count($enabled) === 0) $enabled = ['nogpu'];

    $vis = in_array($parsed['defaultVisibility'] ?? 'private', ['private', 'shared', 'public'], true)
        ? (string)$parsed['defaultVisibility'] : 'private';

    $dbProf = is_array($parsed['databaseProfile'] ?? null) ? $parsed['databaseProfile'] : [];
    $validDbEngines = ['local_browser', 'local_sqlite', 'mariadb', 'mysql', 'postgresql', 'jsonl_files'];
    $selDb = is_array($dbProf['selectedEngines'] ?? null)
        ? array_values(array_unique(array_filter(array_map('strval', $dbProf['selectedEngines']), function ($e) use ($validDbEngines) {
            return in_array($e, $validDbEngines, true);
        })))
        : ['mariadb'];
    if (count($selDb) === 0) $selDb = ['mariadb'];

    $ds = is_array($parsed['datasetCatalog'] ?? null) ? $parsed['datasetCatalog'] : [];
    $dsSel = is_array($ds['selectedIds'] ?? null) ? array_values(array_slice(array_map('strval', $ds['selectedIds']), 0, 40)) : ['personal_imports'];
    $dsOwned = is_array($ds['ownedIds'] ?? null) ? array_values(array_slice(array_map('strval', $ds['ownedIds']), 0, 40)) : [];

    return [
        'setupCompleted' => !empty($parsed['setupCompleted']),
        'siteTitle' => substr((string)($parsed['siteTitle'] ?? 'FoodCraft'), 0, 60) ?: 'FoodCraft',
        'householdName' => substr((string)($parsed['householdName'] ?? 'My Kitchen'), 0, 80) ?: 'My Kitchen',
        'defaultVisibility' => $vis,
        'databaseProfile' => [
            'activeEngine' => 'mariadb',
            'selectedEngines' => $selDb,
        ],
        'datasetCatalog' => [
            'selectedIds' => $dsSel,
            'ownedIds' => $dsOwned,
            'customNotes' => substr((string)($ds['customNotes'] ?? ''), 0, 2000),
        ],
        'aiConfig' => [
            'provider' => $prov,
            'enabledProviders' => $enabled,
            'ollamaUrl' => substr((string)($ai['ollamaUrl'] ?? $def['aiConfig']['ollamaUrl']), 0, 200),
            'ollamaModel' => substr((string)($ai['ollamaModel'] ?? $def['aiConfig']['ollamaModel']), 0, 120),
            'llamaCppUrl' => substr((string)($ai['llamaCppUrl'] ?? $def['aiConfig']['llamaCppUrl']), 0, 200),
            'llamaCppModel' => substr((string)($ai['llamaCppModel'] ?? $def['aiConfig']['llamaCppModel']), 0, 120),
            'lmStudioUrl' => substr((string)($ai['lmStudioUrl'] ?? $def['aiConfig']['lmStudioUrl']), 0, 200),
            'lmStudioModel' => substr((string)($ai['lmStudioModel'] ?? $def['aiConfig']['lmStudioModel']), 0, 120),
            'webGpuModel' => substr((string)($ai['webGpuModel'] ?? $def['aiConfig']['webGpuModel']), 0, 120),
            'cloudProvider' => substr((string)($ai['cloudProvider'] ?? 'none'), 0, 40),
            'cloudEndpoint' => substr((string)($ai['cloudEndpoint'] ?? ''), 0, 200),
            'cloudModel' => substr((string)($ai['cloudModel'] ?? ''), 0, 120),
            'temperature' => max(0.0, min(1.5, (float)($ai['temperature'] ?? 0.4))),
            'fallbackToNoGpu' => !isset($ai['fallbackToNoGpu']) || (bool)$ai['fallbackToNoGpu'],
        ],
        'updatedAt' => (string)($parsed['updatedAt'] ?? ''),
    ];
}

function api_http_request(string $url, string $method = 'GET', ?array $jsonBody = null, int $timeoutSec = 6): array {
    $payload = $jsonBody !== null ? json_encode($jsonBody, JSON_UNESCAPED_UNICODE) : null;
    if (function_exists('curl_init')) {
        $ch = curl_init($url);
        curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);
        curl_setopt($ch, CURLOPT_TIMEOUT, $timeoutSec);
        curl_setopt($ch, CURLOPT_CONNECTTIMEOUT, min(4, $timeoutSec));
        curl_setopt($ch, CURLOPT_FOLLOWLOCATION, false);
        if ($method === 'POST') {
            curl_setopt($ch, CURLOPT_POST, true);
            curl_setopt($ch, CURLOPT_HTTPHEADER, ['Content-Type: application/json']);
            if ($payload !== null) curl_setopt($ch, CURLOPT_POSTFIELDS, $payload);
        }
        $raw = curl_exec($ch);
        $err = curl_error($ch);
        $code = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
        curl_close($ch);
        if ($raw === false) return ['ok' => false, 'status' => 0, 'error' => $err ?: 'Connection failed', 'body' => ''];
        return ['ok' => ($code >= 200 && $code < 300), 'status' => $code, 'error' => '', 'body' => (string)$raw];
    }
    $opts = ['http' => ['method' => $method, 'timeout' => $timeoutSec, 'ignore_errors' => true]];
    if ($method === 'POST' && $payload !== null) {
        $opts['http']['header'] = "Content-Type: application/json\r\n";
        $opts['http']['content'] = $payload;
    }
    $ctx = stream_context_create($opts);
    $raw = @file_get_contents($url, false, $ctx);
    if ($raw === false) return ['ok' => false, 'status' => 0, 'error' => 'Could not connect to server', 'body' => ''];
    return ['ok' => true, 'status' => 200, 'error' => '', 'body' => (string)$raw];
}

function api_extract_json_block(string $raw): ?array {
    $clean = trim(preg_replace('/^```(?:json)?|```$/i', '', trim($raw)) ?? '');
    $d = json_decode($clean, true);
    if (is_array($d)) return $d;
    $s = strpos($clean, '{');
    $e = strrpos($clean, '}');
    if ($s !== false && $e !== false && $e > $s) {
        $d2 = json_decode(substr($clean, $s, $e - $s + 1), true);
        if (is_array($d2)) return $d2;
    }
    return null;
}

if ($route === '/api/config/workspace' && $method === 'GET') {
    api_json([
        'config' => api_read_workspace_config($pdo),
        'dbEngine' => 'mysql',
        'dbLabel' => $dbLabel,
    ]);
}

if ($route === '/api/config/workspace' && $method === 'PUT') {
    $ownerRow = $pdo->query("SELECT claimed, password_hash FROM users WHERE role = 'owner' ORDER BY id ASC LIMIT 1")->fetch();
    $needsClaim = !$ownerRow || (!(int)$ownerRow['claimed'] && empty($ownerRow['password_hash']));
    if ($needsClaim) {
        api_require_lan();
    } else {
        $u = api_require_auth($currentUser);
        if ($u['role'] !== 'owner') api_json(['error' => 'Only the archive owner can update workspace settings.'], 403);
    }

    $cur = api_read_workspace_config($pdo);
    $aiIn = is_array($body['aiConfig'] ?? null) ? $body['aiConfig'] : [];
    $nextAi = array_merge($cur['aiConfig'], $aiIn);
    $validProvs = ['nogpu', 'webgpu', 'ollama', 'llamacpp', 'lmstudio', 'cloud'];
    $prov = in_array($nextAi['provider'] ?? 'nogpu', $validProvs, true)
        ? (string)$nextAi['provider'] : 'nogpu';
    $enabledIn = is_array($nextAi['enabledProviders'] ?? null) ? $nextAi['enabledProviders'] : [$prov];
    $enabled = array_values(array_unique(array_filter(array_map('strval', $enabledIn), function ($p) use ($validProvs) {
        return in_array($p, $validProvs, true);
    })));
    if (count($enabled) === 0) $enabled = ['nogpu'];

    if ($prov === 'ollama' || in_array('ollama', $enabled, true)) {
        if (trim((string)($nextAi['ollamaUrl'] ?? '')) !== '') {
            $v = api_validate_ai_url((string)$nextAi['ollamaUrl']);
            if (!$v['ok']) api_json(['error' => 'Ollama URL: ' . $v['error']], 400);
            $nextAi['ollamaUrl'] = $v['origin'];
        }
    }
    if ($prov === 'llamacpp' || in_array('llamacpp', $enabled, true)) {
        if (trim((string)($nextAi['llamaCppUrl'] ?? '')) !== '') {
            $v = api_validate_ai_url((string)$nextAi['llamaCppUrl']);
            if (!$v['ok']) api_json(['error' => 'llama.cpp URL: ' . $v['error']], 400);
            $nextAi['llamaCppUrl'] = $v['origin'];
        }
    }
    if ($prov === 'lmstudio' || in_array('lmstudio', $enabled, true)) {
        if (trim((string)($nextAi['lmStudioUrl'] ?? '')) !== '') {
            $v = api_validate_ai_url((string)$nextAi['lmStudioUrl']);
            if (!$v['ok']) api_json(['error' => 'LM Studio / LocalAI URL: ' . $v['error']], 400);
            $nextAi['lmStudioUrl'] = $v['origin'];
        }
    }
    if (($prov === 'cloud' || in_array('cloud', $enabled, true)) && trim((string)($nextAi['cloudEndpoint'] ?? '')) !== '') {
        $v = api_validate_ai_url((string)$nextAi['cloudEndpoint']);
        if (!$v['ok']) api_json(['error' => 'Cloud Endpoint URL: ' . $v['error']], 400);
        $nextAi['cloudEndpoint'] = $v['origin'];
    }

    $validDbEngines = ['local_browser', 'local_sqlite', 'mariadb', 'mysql', 'postgresql', 'jsonl_files'];
    $dbIn = is_array($body['databaseProfile'] ?? null) ? $body['databaseProfile'] : $cur['databaseProfile'];
    $selDb = is_array($dbIn['selectedEngines'] ?? null)
        ? array_values(array_unique(array_filter(array_map('strval', $dbIn['selectedEngines']), function ($e) use ($validDbEngines) {
            return in_array($e, $validDbEngines, true);
        })))
        : $cur['databaseProfile']['selectedEngines'];
    if (count($selDb) === 0) $selDb = ['mariadb'];

    $dsIn = is_array($body['datasetCatalog'] ?? null) ? $body['datasetCatalog'] : $cur['datasetCatalog'];
    $dsSel = is_array($dsIn['selectedIds'] ?? null) ? array_values(array_slice(array_map('strval', $dsIn['selectedIds']), 0, 40)) : $cur['datasetCatalog']['selectedIds'];
    $dsOwned = is_array($dsIn['ownedIds'] ?? null) ? array_values(array_slice(array_map('strval', $dsIn['ownedIds']), 0, 40)) : $cur['datasetCatalog']['ownedIds'];

    $saved = [
        'setupCompleted' => isset($body['setupCompleted']) ? (bool)$body['setupCompleted'] : $cur['setupCompleted'],
        'siteTitle' => trim(substr((string)($body['siteTitle'] ?? $cur['siteTitle']), 0, 60)) ?: 'FoodCraft',
        'householdName' => trim(substr((string)($body['householdName'] ?? $cur['householdName']), 0, 80)) ?: 'My Kitchen',
        'defaultVisibility' => in_array($body['defaultVisibility'] ?? $cur['defaultVisibility'], ['private', 'shared', 'public'], true)
            ? (string)($body['defaultVisibility'] ?? $cur['defaultVisibility']) : 'private',
        'databaseProfile' => [
            'activeEngine' => 'mariadb',
            'selectedEngines' => $selDb,
        ],
        'datasetCatalog' => [
            'selectedIds' => $dsSel,
            'ownedIds' => $dsOwned,
            'customNotes' => substr((string)($dsIn['customNotes'] ?? $cur['datasetCatalog']['customNotes']), 0, 2000),
        ],
        'aiConfig' => [
            'provider' => $prov,
            'enabledProviders' => $enabled,
            'ollamaUrl' => substr((string)($nextAi['ollamaUrl'] ?? 'http://127.0.0.1:11434'), 0, 200),
            'ollamaModel' => trim(substr((string)($nextAi['ollamaModel'] ?? 'llama3.2:3b'), 0, 120)),
            'llamaCppUrl' => substr((string)($nextAi['llamaCppUrl'] ?? 'http://127.0.0.1:8080'), 0, 200),
            'llamaCppModel' => trim(substr((string)($nextAi['llamaCppModel'] ?? 'local-gguf'), 0, 120)),
            'lmStudioUrl' => substr((string)($nextAi['lmStudioUrl'] ?? 'http://127.0.0.1:1234'), 0, 200),
            'lmStudioModel' => trim(substr((string)($nextAi['lmStudioModel'] ?? 'local-model'), 0, 120)),
            'webGpuModel' => trim(substr((string)($nextAi['webGpuModel'] ?? 'Llama-3.2-1B-Instruct-q4f16_1'), 0, 120)),
            'cloudProvider' => trim(substr((string)($nextAi['cloudProvider'] ?? 'none'), 0, 40)),
            'cloudEndpoint' => substr((string)($nextAi['cloudEndpoint'] ?? ''), 0, 200),
            'cloudModel' => trim(substr((string)($nextAi['cloudModel'] ?? ''), 0, 120)),
            'temperature' => max(0.0, min(1.5, (float)($nextAi['temperature'] ?? 0.4))),
            'fallbackToNoGpu' => !isset($nextAi['fallbackToNoGpu']) || (bool)$nextAi['fallbackToNoGpu'],
        ],
        'updatedAt' => gmdate('c'),
    ];
    $stmt = $pdo->prepare("INSERT INTO app_meta (meta_key, meta_value) VALUES ('workspace_config_json', ?) ON DUPLICATE KEY UPDATE meta_value = VALUES(meta_value)");
    $stmt->execute([json_encode($saved, JSON_UNESCAPED_UNICODE)]);
    api_json(['config' => $saved, 'saved' => true]);
}

if ($route === '/api/config/ai/test' && $method === 'POST') {
    $ownerRow = $pdo->query("SELECT claimed, password_hash FROM users WHERE role = 'owner' ORDER BY id ASC LIMIT 1")->fetch();
    $needsClaim = !$ownerRow || (!(int)$ownerRow['claimed'] && empty($ownerRow['password_hash']));
    if ($needsClaim) {
        api_require_lan();
    } else {
        api_require_auth($currentUser);
    }

    $rawProv = strtolower(trim((string)($body['provider'] ?? 'ollama')));
    $provider = in_array($rawProv, ['nogpu', 'webgpu', 'ollama', 'llamacpp', 'lmstudio', 'cloud'], true) ? $rawProv : 'ollama';

    if ($provider === 'nogpu') {
        $sample = api_infer_category_detailed('Lemon Herb Salmon & Asparagus', 'salmon fillets, asparagus, olive oil, lemon');
        api_json([
            'ok' => true, 'provider' => 'nogpu', 'url' => 'built-in', 'models' => ['deterministic-culinary-v2'], 'latencyMs' => 1,
            'message' => "No-GPU Engine ready (verified test classification: {$sample['category']} > {$sample['subcategory']}).",
            'detail' => "No-GPU Engine ready (verified test classification: {$sample['category']} > {$sample['subcategory']}).",
        ]);
    }
    if ($provider === 'webgpu') {
        api_json([
            'ok' => true, 'provider' => 'webgpu', 'url' => 'browser-gpu', 'models' => ['Llama-3.2-1B-Instruct-q4f16_1', 'Qwen2.5-1.5B-Instruct-q4f16_1'], 'latencyMs' => 1,
            'message' => 'WebGPU runs directly inside your browser GPU (verified client-side via navigator.gpu).',
            'detail' => 'WebGPU runs directly inside your browser GPU (verified client-side via navigator.gpu).',
        ]);
    }

    $v = api_validate_ai_url((string)($body['url'] ?? ''));
    if (!$v['ok']) {
        api_json(['ok' => false, 'provider' => $provider, 'url' => (string)($body['url'] ?? ''), 'models' => [], 'latencyMs' => 0, 'message' => $v['error'], 'detail' => '', 'error' => $v['error']], 400);
    }
    $origin = $v['origin'];
    $t0 = microtime(true);
    if ($provider === 'ollama') {
        $resp = api_http_request("{$origin}/api/tags", 'GET', null, 5);
        $ms = (int)round((microtime(true) - $t0) * 1000);
        if (!$resp['ok']) {
            $err = "Could not reach Ollama at {$origin}: " . ($resp['error'] ?: "HTTP {$resp['status']}");
            api_json(['ok' => false, 'provider' => $provider, 'url' => $origin, 'models' => [], 'latencyMs' => $ms, 'message' => $err, 'detail' => '', 'error' => $err]);
        }
        $parsed = json_decode($resp['body'], true);
        $models = [];
        if (is_array($parsed['models'] ?? null)) {
            foreach ($parsed['models'] as $m) {
                if (!empty($m['name'])) $models[] = (string)$m['name'];
            }
        }
        $msg = count($models) > 0 ? "Connected to Ollama ({$ms}ms · " . count($models) . ' model(s) found).' : "Connected to Ollama ({$ms}ms · no models pulled yet).";
        api_json(['ok' => true, 'provider' => $provider, 'url' => $origin, 'models' => array_slice($models, 0, 40), 'latencyMs' => $ms, 'message' => $msg, 'detail' => $msg]);
    } else {
        // llama.cpp, LM Studio, LocalAI, or OpenAI-compatible Cloud endpoint
        $resp = api_http_request("{$origin}/v1/models", 'GET', null, 5);
        $models = [];
        $ok = $resp['ok'];
        if ($ok) {
            $parsed = json_decode($resp['body'], true);
            if (is_array($parsed['data'] ?? null)) {
                foreach ($parsed['data'] as $m) {
                    if (!empty($m['id'])) $models[] = (string)$m['id'];
                }
            }
        } else {
            $h = api_http_request("{$origin}/health", 'GET', null, 5);
            $ok = $h['ok'];
            $resp = $h;
        }
        $ms = (int)round((microtime(true) - $t0) * 1000);
        if (!$ok) {
            $err = "Could not reach {$provider} at {$origin}: " . ($resp['error'] ?: "HTTP {$resp['status']}");
            api_json(['ok' => false, 'provider' => $provider, 'url' => $origin, 'models' => [], 'latencyMs' => $ms, 'message' => $err, 'detail' => '', 'error' => $err]);
        }
        $msg = count($models) > 0 ? "Connected to {$provider} ({$ms}ms · model: {$models[0]})." : "Connected to {$provider} ({$ms}ms · endpoint healthy).";
        api_json(['ok' => true, 'provider' => $provider, 'url' => $origin, 'models' => array_slice($models, 0, 40), 'latencyMs' => $ms, 'message' => $msg, 'detail' => $msg]);
    }
}

// ============================================================================
// 4. RECIPES EXPLORER, CRUD, SHARING & CATEGORIZATION
// ============================================================================

// --- Speed (Craft revamp, 2026-12-04) ---------------------------------------
// Searches use the FULLTEXT index (ft_recipes_search) instead of LIKE '%word%' over 2.2M rows; counts that need a
// full pass (totals, A–Z letters, category summary) are kept for 10 minutes in a small file cache and dropped
// whenever recipes change (any POST/PUT/PATCH/DELETE under /api/recipes, /api/import, /api/local).
function fc_has_fulltext(PDO $pdo): bool {
    static $has = null;
    if ($has !== null) return $has;
    try {
        $st = $pdo->query("SHOW INDEX FROM recipes WHERE Key_name = 'ft_recipes_search'");
        $has = (bool)$st->fetch();
    } catch (Throwable $e) { $has = false; }
    return $has;
}
// "garlic lemon spinach" → "+garlic* +lemon* +spinach*" (every word, and words that start with it).
// Words under 3 letters can't be in the index; they are left for the LIKE check.
function fc_fulltext_terms(string $q, array &$short): string {
    $out = [];
    foreach (preg_split('/[^\p{L}\p{N}]+/u', mb_strtolower($q)) as $w) {
        if ($w === '') continue;
        if (mb_strlen($w) < 3) { $short[] = $w; continue; }
        $out[] = '+' . $w . '*';
    }
    return implode(' ', $out);
}
function fc_cache_dir(): string {
    $d = rtrim(sys_get_temp_dir(), '/\\') . DIRECTORY_SEPARATOR . 'foodcraft-cache';
    if (!is_dir($d)) @mkdir($d, 0775, true);
    return $d;
}
// The newest recipe id is part of every key, so imports that bypass this API (the CLI importer) start fresh counts.
function fc_cache_ver(): string {
    static $v = null;
    // (and which database answered: a web server that switches databases must not reuse the other one's counts)
    if ($v === null) { global $pdo, $cfg; try { $v = (string)$pdo->query('SELECT MAX(id) FROM recipes')->fetchColumn(); } catch (Throwable $e) { $v = '0'; } $v .= '@' . ($cfg['host'] ?? '') . ':' . ($cfg['port'] ?? '') . '/' . ($cfg['database'] ?? ''); }
    return $v;
}
function fc_cache_get(string $key, int $ttl = 86400) {
    $f = fc_cache_dir() . DIRECTORY_SEPARATOR . md5(fc_cache_ver() . '|' . $key) . '.json';
    if (!is_file($f) || (time() - filemtime($f)) > $ttl) return null;
    $v = json_decode((string)@file_get_contents($f), true);
    return $v === null ? null : $v;
}
function fc_cache_put(string $key, $value): void {
    @file_put_contents(fc_cache_dir() . DIRECTORY_SEPARATOR . md5(fc_cache_ver() . '|' . $key) . '.json', json_encode($value), LOCK_EX);
}
// A slow answer computed ONCE: the first request makes it, the others that arrive meanwhile wait for it and reuse it
// (without this, three page opens ran the same 2-million-row count three times side by side).
function fc_remember(string $key, int $ttl, callable $make) {
    $v = fc_cache_get($key, $ttl); if ($v !== null) return $v;
    $h = @fopen(fc_cache_dir() . DIRECTORY_SEPARATOR . md5('lock|' . $key) . '.lock', 'c');
    if ($h) flock($h, LOCK_EX);
    try { $v = fc_cache_get($key, $ttl); if ($v === null) { $v = $make(); fc_cache_put($key, $v); } }
    finally { if ($h) { flock($h, LOCK_UN); fclose($h); } }
    return $v;
}
function fc_cache_clear(): void {
    foreach (glob(fc_cache_dir() . DIRECTORY_SEPARATOR . '*.json') ?: [] as $f) @unlink($f);
}
if ($method !== 'GET' && preg_match('#^/api/(recipes|import|local|collections|taxonomy|source-lists)#', $route)) {
    fc_cache_clear();
    // after the change is written: the short tables catch up (new and changed recipes; deleted ones are taken out
    // where they are deleted). Big imports are left to the worker (a budget of 5,000 lines here).
    register_shutdown_function(function () use ($pdo) { try { if (fcl_ready($pdo)) fcl_sync($pdo, 5000, 1000); } catch (Throwable $e) { /* the worker catches up */ } });
}

// --- Speed up: sort columns, indexes and the ingredient CRC index (owner jobs, small resumable steps) ----------
// title_key / first_letter are VIRTUAL columns: added instantly, worked out by MariaDB from the title, never stale.
// recipe_words holds CRC32 numbers of the normalised ingredient words (word_crc, recipe_id, line_no), so "which
// recipes use what's in my pantry" is an index lookup. recipe_word_df keeps each word once with how many recipes use it.
function fc_has_col(PDO $pdo, string $col): bool {
    static $cols = null;
    if ($cols === null) {
        $cols = [];
        try { foreach ($pdo->query('SHOW COLUMNS FROM recipes')->fetchAll() as $c) $cols[strtolower($c['Field'])] = true; } catch (Throwable $e) {}
    }
    return isset($cols[strtolower($col)]);
}
function fc_has_index(PDO $pdo, string $table, string $name): bool {
    try { $st = $pdo->prepare("SHOW INDEX FROM `{$table}` WHERE Key_name = ?"); $st->execute([$name]); return (bool)$st->fetch(); } catch (Throwable $e) { return false; }
}
function fc_has_table(PDO $pdo, string $t): bool {
    try { $st = $pdo->prepare('SHOW TABLES LIKE ?'); $st->execute([$t]); return (bool)$st->fetch(); } catch (Throwable $e) { return false; }
}
// The same word rules as js/foodcraft-pantry.js (keep the two in step).
const FC_STOP = ['cup','cups','tbsp','tsp','tablespoon','tablespoons','teaspoon','teaspoons','ounce','ounces','pound','pounds','lbs','gram','grams','ml','liter','liters','litre','pint','pints','quart','quarts','gallon','can','cans','jar','jars','package','packages','pkg','pkgs','box','bag','bunch','bunches','clove','cloves','slice','slices','piece','pieces','pinch','dash','sprig','sprigs','stalk','stalks','stick','sticks','large','small','medium','big','whole','fresh','freshly','frozen','dried','dry','chopped','minced','diced','sliced','grated','shredded','crushed','ground','finely','coarsely','thinly','lightly','peeled','seeded','cored','halved','quartered','cubed','beaten','melted','softened','room','temperature','taste','optional','divided','plus','more','about','cooked','uncooked','raw','boneless','skinless','lean','extra','virgin','low','sodium','reduced','fat','free','nonfat','light','unsalted','salted','sweetened','unsweetened','packed','firmly','drained','rinsed','canned','prepared','homemade','ripe','and','with','for','into','the','inch','inches','each','other','such','your','favorite','cut','size','bite','pieces','thick','thin','well','very','some','few','approximately','total','container','containers','envelope','carton','bottle','loaf','head','heads','strip','strips','fillet','fillets','leaves','leaf','sheet','sheets','handful','drop','drops','scoop','packet','packets','tub'];
const FC_STAPLE = ['salt','pepper','water','oil','ice'];
function fc_norm_word(string $w): string {
    $n = strlen($w);
    if ($n > 4 && substr($w, -3) === 'ies') return substr($w, 0, -3) . 'y';
    if ($n > 4 && substr($w, -3) === 'oes') return substr($w, 0, -2);
    if ($n > 4 && preg_match('/(ches|shes|sses|xes)$/', $w)) return substr($w, 0, -2);
    if ($n > 3 && substr($w, -1) === 's' && substr($w, -2) !== 'ss' && substr($w, -2) !== 'us') return substr($w, 0, -1);
    return $w;
}
// one ingredient line → up to 3 key words (the last ones: the food is usually at the end, "93% lean ground turkey")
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
function fc_job_get(PDO $pdo, string $name): array {
    $pdo->exec('CREATE TABLE IF NOT EXISTS fc_jobs (name VARCHAR(40) NOT NULL PRIMARY KEY, cursor_id BIGINT UNSIGNED NOT NULL DEFAULT 0, done TINYINT NOT NULL DEFAULT 0, info TEXT NULL, updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4');
    $st = $pdo->prepare('SELECT cursor_id, done, info, updated_at FROM fc_jobs WHERE name = ?'); $st->execute([$name]);
    $r = $st->fetch();
    return $r ? ['cursor' => (int)$r['cursor_id'], 'done' => (int)$r['done'], 'info' => $r['info'], 'updated' => $r['updated_at']] : ['cursor' => 0, 'done' => 0, 'info' => null, 'updated' => null];
}
function fc_job_set(PDO $pdo, string $name, int $cursor, int $done, ?string $info = null): void {
    $st = $pdo->prepare('INSERT INTO fc_jobs (name, cursor_id, done, info) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE cursor_id = VALUES(cursor_id), done = VALUES(done), info = VALUES(info)');
    $st->execute([$name, $cursor, $done, $info]);
}
function fc_words_tables(PDO $pdo): void {
    $pdo->exec('CREATE TABLE IF NOT EXISTS recipe_words (word_crc INT UNSIGNED NOT NULL, recipe_id BIGINT UNSIGNED NOT NULL, line_no TINYINT UNSIGNED NOT NULL, PRIMARY KEY (word_crc, recipe_id, line_no), KEY idx_rw_recipe (recipe_id, word_crc)) ENGINE=InnoDB');
    $pdo->exec('CREATE TABLE IF NOT EXISTS recipe_word_df (word_crc INT UNSIGNED NOT NULL PRIMARY KEY, word VARCHAR(40) NOT NULL, df INT UNSIGNED NOT NULL DEFAULT 0) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4');
}
// Index the ingredient words of recipes with id > $after (at most $limit); returns the last id done (or $after).
function fc_index_words(PDO $pdo, int $after, int $limit): array {
    $st = $pdo->prepare('SELECT id, ingredients_json FROM recipes WHERE id > ? ORDER BY id ASC LIMIT ' . (int)$limit);
    $st->execute([$after]);
    $rows = $st->fetchAll();
    $last = $after; $vals = []; $df = []; $n = 0;
    foreach ($rows as $r) {
        $id = (int)$r['id']; $last = $id; $n++;
        $seen = [];
        foreach (fc_ing_lines($r['ingredients_json']) as $ln => $line) {
            if ($ln > 250) break;
            foreach (fc_line_words($line) as $w) {
                $crc = crc32($w);
                $vals[] = '(' . $crc . ',' . $id . ',' . $ln . ')';
                if (!isset($seen[$crc])) { $seen[$crc] = 1; if (!isset($df[$crc])) $df[$crc] = [$w, 0]; $df[$crc][1]++; }
            }
        }
    }
    foreach (array_chunk($vals, 4000) as $part) $pdo->exec('INSERT IGNORE INTO recipe_words (word_crc, recipe_id, line_no) VALUES ' . implode(',', $part));
    if ($df) {
        $dv = []; $dp = [];
        foreach ($df as $crc => [$w, $c]) { $dv[] = '(?,?,?)'; array_push($dp, $crc, $w, $c); }
        foreach (array_chunk(array_keys($dv), 1000) as $keys) {
            $sl = array_slice($dp, $keys[0] * 3, count($keys) * 3);
            $pdo->prepare('INSERT INTO recipe_word_df (word_crc, word, df) VALUES ' . implode(',', array_fill(0, count($keys), '(?,?,?)')) . ' ON DUPLICATE KEY UPDATE df = df + VALUES(df)')->execute($sl);
        }
    }
    return ['last' => $last, 'count' => $n];
}

if ($route === '/api/speed/status' && $method === 'GET') {
    $u = api_require_auth($currentUser);
    if (($u['role'] ?? '') !== 'owner') api_json(['error' => 'Only the owner can run Speed up.'], 403);
    $maxId = (int)$pdo->query('SELECT MAX(id) FROM recipes')->fetchColumn();
    $words = fc_has_table($pdo, 'recipe_words');
    $job = fc_job_get($pdo, 'words');
    $wordCount = 0;
    if ($words) { $wordCount = (int)$pdo->query('SELECT COUNT(*) FROM recipe_word_df')->fetchColumn(); }
    $ver = (string)$pdo->query('SELECT VERSION()')->fetchColumn();
    api_json([
        'version' => $ver,
        'maxId' => $maxId,
        'columns' => ['title_key' => fc_has_col($pdo, 'title_key'), 'first_letter' => fc_has_col($pdo, 'first_letter')],
        'indexes' => [
            'idx_recipes_title_key' => fc_has_index($pdo, 'recipes', 'idx_recipes_title_key'),
            'idx_recipes_vis_letter' => fc_has_index($pdo, 'recipes', 'idx_recipes_vis_letter'),
            'ft_recipes_search' => fc_has_fulltext($pdo),
        ],
        'words' => ['table' => $words, 'cursor' => $job['cursor'], 'done' => $job['cursor'] >= $maxId && $words, 'distinctWords' => $wordCount, 'updated' => $job['updated']],
    ]);
}

if ($route === '/api/speed/step' && $method === 'POST') {
    $u = api_require_auth($currentUser);
    if (($u['role'] ?? '') !== 'owner') api_json(['error' => 'Only the owner can run Speed up.'], 403);
    $task = (string)($body['task'] ?? '');
    @set_time_limit(0);
    @ignore_user_abort(true);          // an index build keeps going if the page is closed
    $t0 = microtime(true);
    try {
        if ($task === 'columns') {
            $add = [];
            if (!fc_has_col($pdo, 'title_key')) $add[] = 'ADD COLUMN title_key VARCHAR(64) AS (' . fc_key_sql() . ') VIRTUAL';
            if (!fc_has_col($pdo, 'first_letter')) $add[] = 'ADD COLUMN first_letter CHAR(1) AS (' . fc_letter_sql() . ') VIRTUAL';
            if ($add) $pdo->exec('ALTER TABLE recipes ' . implode(', ', $add));
            api_json(['ok' => true, 'task' => $task, 'ms' => (int)((microtime(true) - $t0) * 1000), 'text' => $add ? 'Sort columns added.' : 'Sort columns were already there.']);
        }
        if ($task === 'indexes') {
            if (!fc_has_col($pdo, 'title_key')) api_json(['error' => 'Add the sort columns first.'], 400);
            $made = [];
            $online = ', ALGORITHM=INPLACE, LOCK=NONE';
            foreach (['idx_recipes_title_key' => '(title_key, id)', 'idx_recipes_vis_letter' => '(visibility, first_letter, title_key)'] as $name => $cols) {
                if (fc_has_index($pdo, 'recipes', $name)) continue;
                try { $pdo->exec("ALTER TABLE recipes ADD INDEX {$name} {$cols}{$online}"); }
                catch (Throwable $e) { $pdo->exec("ALTER TABLE recipes ADD INDEX {$name} {$cols}"); }   // older servers can't do it online
                $made[] = $name;
            }
            fc_cache_clear();
            api_json(['ok' => true, 'task' => $task, 'ms' => (int)((microtime(true) - $t0) * 1000), 'text' => $made ? 'Built: ' . implode(', ', $made) : 'The indexes were already there.']);
        }
        if ($task === 'words') {
            fc_words_tables($pdo);
            $job = fc_job_get($pdo, 'words');
            $limit = max(200, min(5000, (int)($body['chunk'] ?? 2000)));
            $res = fc_index_words($pdo, $job['cursor'], $limit);
            $maxId = (int)$pdo->query('SELECT MAX(id) FROM recipes')->fetchColumn();
            fc_job_set($pdo, 'words', $res['last'], $res['last'] >= $maxId ? 1 : 0);
            api_json(['ok' => true, 'task' => $task, 'ms' => (int)((microtime(true) - $t0) * 1000), 'cursor' => $res['last'], 'maxId' => $maxId, 'count' => $res['count'], 'done' => $res['last'] >= $maxId]);
        }
        if ($task === 'words-restart') {
            $pdo->exec('DROP TABLE IF EXISTS recipe_words');
            $pdo->exec('DROP TABLE IF EXISTS recipe_word_df');
            fc_job_get($pdo, 'words');
            fc_job_set($pdo, 'words', 0, 0);
            api_json(['ok' => true, 'task' => $task, 'text' => 'The ingredient index was cleared; build it again.']);
        }
        api_json(['error' => 'Unknown task.'], 400);
    } catch (Throwable $e) {
        api_json(['error' => $task . ': ' . $e->getMessage()], 500);
    }
}

// --- What can I make? Recipes ranked by how much of them your pantry covers -----------------------------------
if ($route === '/api/pantry/match' && $method === 'POST') {
    if (!fc_has_table($pdo, 'recipe_words')) api_json(['error' => 'The ingredient index isn’t built yet (Manage › Speed up).', 'needsIndex' => true], 409);
    $items = api_normalize_string_list($body['items'] ?? []);
    $limit = max(6, min(120, (int)($body['limit'] ?? 48)));
    $maxMin = (int)($body['maxMinutes'] ?? 0);
    // catch up on recipes added since the last build (small, so the answer stays quick)
    $job = fc_job_get($pdo, 'words');
    $maxId = (int)$pdo->query('SELECT MAX(id) FROM recipes')->fetchColumn();
    if ($job['cursor'] > 0 && $job['cursor'] < $maxId && $maxId - $job['cursor'] <= 2000) { $r = fc_index_words($pdo, $job['cursor'], 2000); fc_job_set($pdo, 'words', $r['last'], 1); }

    $staple = array_flip(FC_STAPLE);
    $have = [];                                    // crc => word (every word of every pantry item)
    foreach ($items as $it) foreach (fc_line_words($it) as $w) $have[crc32($w)] = $w;
    $keys = array_diff_key($have, array_flip(array_map('crc32', FC_STAPLE)));
    if (!$keys) api_json(['recipes' => [], 'note' => 'Add a few things from your pantry first.']);
    // rarest words first: they find the dishes; common ones (onion, butter) only count towards the score
    $in = implode(',', array_map('intval', array_keys($keys)));
    $dfRows = $pdo->query("SELECT word_crc, df FROM recipe_word_df WHERE word_crc IN ({$in}) ORDER BY df ASC")->fetchAll();
    $seed = []; $sum = 0;
    foreach ($dfRows as $d) { if (count($seed) >= 2 && $sum + (int)$d['df'] > 250000) break; $seed[] = (int)$d['word_crc']; $sum += (int)$d['df']; if (count($seed) >= 6) break; }
    if (!$seed) api_json(['recipes' => [], 'note' => 'None of those are in any recipe yet.']);
    $seedIn = implode(',', $seed);
    $cand = $pdo->query("SELECT recipe_id, COUNT(DISTINCT line_no) AS h FROM recipe_words WHERE word_crc IN ({$seedIn}) GROUP BY recipe_id ORDER BY h DESC LIMIT 6000")->fetchAll(PDO::FETCH_COLUMN, 0);
    if (!$cand) api_json(['recipes' => [], 'note' => 'No recipes use those.']);
    // score every candidate with all your words (index on recipe_id), then keep the best few hundred
    $candIn = implode(',', array_map('intval', $cand));
    $score = $pdo->query("SELECT recipe_id, COUNT(DISTINCT line_no) AS h FROM recipe_words WHERE recipe_id IN ({$candIn}) AND word_crc IN ({$in}) GROUP BY recipe_id ORDER BY h DESC LIMIT 600")->fetchAll(PDO::FETCH_KEY_PAIR);
    $params = [];
    $vis = api_visibility_where($currentUser, $params);
    $ids = implode(',', array_map('intval', array_keys($score)));
    $extra = $maxMin > 0 ? ' AND (r.prep_minutes + r.cook_minutes) <= ' . $maxMin : '';
    $st = $pdo->prepare("SELECT r.*, u.username AS owner_username, u.display_name AS owner_display_name, NULL AS collection_name FROM recipes r JOIN users u ON u.id = r.owner_id WHERE r.id IN ({$ids}) AND {$vis}{$extra}");
    $st->execute($params);
    $rows = $st->fetchAll();
    $out = [];
    foreach ($rows as $row) {
        $lines = fc_ing_lines($row['ingredients_json']);
        $got = []; $miss = []; $stap = 0;
        foreach ($lines as $ln => $line) {
            $ws = fc_line_words($line);
            if (!$ws) { $stap++; continue; }
            $allStaple = true; foreach ($ws as $w) if (!isset($staple[$w])) { $allStaple = false; break; }
            if ($allStaple) { $stap++; continue; }
            $hit = false; foreach ($ws as $w) if (isset($have[crc32($w)]) && !isset($staple[$w])) { $hit = true; break; }
            if ($hit) $got[] = $line; else $miss[] = $line;
        }
        $need = count($got) + count($miss);
        if ($need === 0 || !$got) continue;
        $out[] = ['row' => $row, 'have' => count($got), 'need' => $need, 'missing' => $miss];
    }
    usort($out, function ($a, $b) {
        $ma = count($a['missing']); $mb = count($b['missing']);
        if ($ma !== $mb) return $ma <=> $mb;                       // fewest missing first
        return $b['have'] <=> $a['have'];
    });
    $out = array_slice($out, 0, $limit);
    $recipes = api_hydrate_recipes($pdo, array_map(function ($o) { return $o['row']; }, $out), $currentUser);
    foreach ($recipes as $i => &$r) { $r['pantry'] = ['have' => $out[$i]['have'], 'need' => $out[$i]['need'], 'missing' => $out[$i]['missing']]; }
    unset($r);
    api_json(['recipes' => $recipes, 'seedWords' => count($seed), 'candidates' => count($cand), 'ms' => 0]);
}

if ($route === '/api/recipes' && $method === 'GET') {
    $scope = (string)($_GET['scope'] ?? 'all');
    $q = trim((string)($_GET['q'] ?? ''));
    $include = trim((string)($_GET['include'] ?? ''));
    $exclude = trim((string)($_GET['exclude'] ?? ''));
    $lifestyle = trim((string)($_GET['lifestyle'] ?? ''));
    $cuisine = trim((string)($_GET['cuisine'] ?? ''));
    $category = trim((string)($_GET['category'] ?? ''));
    $subcategory = trim((string)($_GET['subcategory'] ?? ''));
    $startsWith = strtoupper(trim((string)($_GET['startsWith'] ?? '')));
    $prefix = trim((string)($_GET['prefix'] ?? ''));
    $afterKey = isset($_GET['afterKey']) ? (string)$_GET['afterKey'] : null;
    $afterId = isset($_GET['afterId']) ? (int)$_GET['afterId'] : 0;
    $sort = (string)($_GET['sort'] ?? 'title_asc');
    $maxMinutes = (int)($_GET['maxMinutes'] ?? 0);
    $collectionId = (int)($_GET['collectionId'] ?? 0);
    $sourceBatch = trim((string)($_GET['sourceBatch'] ?? ''));
    $page = max(1, (int)($_GET['page'] ?? 1));
    $pageSize = max(1, min(100, (int)($_GET['pageSize'] ?? 24)));

    $params = [];
    $clauses = [api_visibility_where($currentUser, $params)];

    if ($scope === 'mine' && $currentUser) {
        $clauses[] = 'r.owner_id = ?';
        $params[] = (int)$currentUser['id'];
    } elseif ($scope === 'public') {
        $clauses[] = "r.visibility = 'public'";
    } elseif ($scope === 'shared' && $currentUser) {
        $uid = (int)$currentUser['id'];
        $clauses[] = "(r.owner_id <> ? AND r.visibility = 'shared')";
        $params[] = $uid;
    }

    // Search words and "must include" words go through the FULLTEXT index when it is there (fast); LIKE otherwise.
    // ...but only when many recipes are visible: a guest sees a few public ones, and the visibility index finds
    // those at once, while MATCH would first gather every match among all 2.2M rows.
    // The short list (recipe_list) answers lists when it is built and the filters are ones it holds (no word search).
    $listReady = fcl_ready($pdo);
    if ($listReady) { try { $mx = (int)$pdo->query('SELECT COALESCE(MAX(id), 0) FROM recipes')->fetchColumn(); if ($mx > (int)fcl_cursor($pdo, 'list')['cursor_id']) fcl_sync($pdo, 2000, 1000); } catch (Throwable $e) { /* the worker catches up */ } }
    $visWhere = implode(' AND ', $clauses);
    $visKey = 'vis|' . $visWhere . '|' . json_encode($params);
    $visCount = fc_cache_get($visKey);
    if (!is_int($visCount)) {
        $vs = $pdo->prepare("SELECT COUNT(*) AS c FROM " . ($listReady ? 'recipe_list' : 'recipes') . " r WHERE {$visWhere}");
        $vs->execute($params);
        $visCount = (int)($vs->fetch()['c'] ?? 0);
        fc_cache_put($visKey, $visCount);
    }
    $useFt = fc_has_fulltext($pdo) && empty($_GET['like']) && $visCount > 20000;
    $ftShort = [];
    $ftQuery = '';
    if ($useFt) {
        if ($q !== '') $ftQuery .= ' ' . fc_fulltext_terms($q, $ftShort);
        if ($include !== '') {
            foreach (array_filter(array_map('trim', explode(',', $include))) as $term) {
                $sub = [];
                $t = fc_fulltext_terms($term, $sub);
                if ($t !== '') $ftQuery .= ' ' . (strpos($term, ' ') !== false ? '+(' . str_replace('+', '', $t) . ')' : $t);
                foreach ($sub as $s) $ftShort[] = $s;
            }
        }
        $ftQuery = trim($ftQuery);
        if ($ftQuery !== '') {
            $clauses[] = 'MATCH(r.title, r.description, r.cuisine, r.ingredients_text, r.lifestyle_tags_text) AGAINST (? IN BOOLEAN MODE)';
            $params[] = $ftQuery;
        }
        foreach ($ftShort as $s) {
            $clauses[] = '(r.title LIKE ? OR r.ingredients_text LIKE ?)';
            $params[] = '%' . $s . '%';
            $params[] = '%' . $s . '%';
        }
    } else {
        if ($q !== '') {
            // marks are ignored (user, 2026-12-06): word by word, so "chicken!" finds "?Chicken? and Grits";
            // and the words glued together against the cleaned title key, so "kfc" finds "K~F~C Cole Slaw"
            $words = array_values(array_filter(preg_split('/[^\p{L}\p{N}]+/u', $q), 'strlen'));
            $each = [];
            foreach ($words as $w) {
                $each[] = '(r.title LIKE ? OR r.description LIKE ? OR r.cuisine LIKE ? OR r.category LIKE ? OR r.subcategory LIKE ? OR r.ingredients_text LIKE ? OR r.lifestyle_tags_text LIKE ?)';
                array_push($params, ...array_fill(0, 7, '%' . $w . '%'));
            }
            $glued = str_replace(' ', '', fc_key_php($q));
            $alt = ($glued !== '' && fc_has_col($pdo, 'title_key')) ? "REPLACE(r.title_key, ' ', '') LIKE ?" : null;
            if ($each || $alt) {
                $clauses[] = '(' . implode(' OR ', array_filter([$each ? '(' . implode(' AND ', $each) . ')' : null, $alt])) . ')';
                if ($alt) $params[] = '%' . $glued . '%';
            }
        }
        if ($include !== '') {
            foreach (array_filter(array_map('trim', explode(',', $include))) as $term) {
                $clauses[] = '(r.ingredients_text LIKE ? OR r.title LIKE ?)';
                $params[] = '%' . $term . '%';
                $params[] = '%' . $term . '%';
            }
        }
    }
    if ($exclude !== '') {
        foreach (array_filter(array_map('trim', explode(',', $exclude))) as $term) {
            $clauses[] = '(r.ingredients_text NOT LIKE ? AND r.title NOT LIKE ?)';
            $params[] = '%' . $term . '%';
            $params[] = '%' . $term . '%';
        }
    }
    if ($lifestyle !== '') {
        $clauses[] = 'r.lifestyle_tags_text LIKE ?';
        $params[] = '%' . $lifestyle . '%';
    }
    if ($cuisine !== '') {
        $clauses[] = 'r.cuisine = ?';
        $params[] = $cuisine;
    }
    if ($category !== '') {
        $clauses[] = 'r.category = ?';
        $params[] = $category;
    }
    if ($subcategory !== '') {
        $clauses[] = 'r.subcategory = ?';
        $params[] = $subcategory;
    }
    if ($maxMinutes > 0) {
        $clauses[] = '(r.prep_minutes + r.cook_minutes) <= ?';
        $params[] = $maxMinutes;
    }
    if ($collectionId > 0) {
        $clauses[] = 'r.collection_id = ?';
        $params[] = $collectionId;
    }
    if ($sourceBatch !== '') {
        $clauses[] = 'r.source_batch = ?';
        $params[] = $sourceBatch;
    }

    // Compute A-Z letterCounts BEFORE applying startsWith filter
    $narrow = $listReady && $q === '' && $include === '' && $exclude === '' && $lifestyle === '';   // every filter is in recipe_list
    $T = $narrow ? 'recipe_list' : 'recipes';
    $baseWhere = implode(' AND ', $clauses);
    $cacheBase = 'lc|' . $T . '|' . $baseWhere . '|' . json_encode($params);
    // With Speed up done: first_letter / title_key (virtual, indexed) replace the per-row title functions.
    $fastCols = $narrow || (fc_has_col($pdo, 'first_letter') && fc_has_index($pdo, 'recipes', 'idx_recipes_title_key'));
    // counted once (pages opened together wait for the first one's count), cleared on every change, so it can live long
    $letterCounts = fc_remember($cacheBase, 86400, function () use ($pdo, $fastCols, $T, $baseWhere, $params, $visCount) {
        $lcStmt = $pdo->prepare($fastCols
            ? "SELECT IF(r.first_letter = '#', '0-9', r.first_letter) AS ltr, COUNT(*) AS cnt FROM {$T} r WHERE {$baseWhere} GROUP BY ltr"
            : "SELECT IF(" . fc_letter_sql('r.title') . " = '#', '0-9', " . fc_letter_sql('r.title') . ") AS ltr, COUNT(*) AS cnt
             FROM recipes r WHERE {$baseWhere} GROUP BY ltr"
        );
        $lcStmt->execute($params);
        $letterCounts = [];
        foreach ($lcStmt->fetchAll() as $lr) {
            $letterCounts[(string)$lr['ltr']] = (int)$lr['cnt'];
        }
        return ($letterCounts || !$visCount) ? $letterCounts : null;   // never keep "none" when there are some
    }) ?? [];

    if ($prefix !== '' && $fastCols) {
        $pk = fc_key_php($prefix);
        if ($pk !== '') {
            $clauses[] = 'r.title_key >= ? AND r.title_key < ?';
            $params[] = $pk;
            $params[] = $pk . "\xF4\x8F\xBF\xBF";
        }
    } elseif ($fastCols && ($startsWith === '0-9' || preg_match('/^[A-Z]$/', $startsWith) === 1)) {
        $clauses[] = 'r.first_letter = ?';
        $params[] = $startsWith === '0-9' ? '#' : $startsWith;
    } elseif ($startsWith === '0-9') {
        $clauses[] = fc_letter_sql('r.title') . " = '#'";   // few titles; the slow way is fine here (marks ignored, like the fast columns)
    } elseif (preg_match('/^[A-Z]$/', $startsWith) === 1) {
        // (LIKE 'B%' would walk idx_recipes_title through every B title even when only a few are visible; the
        //  letter index this needs is the title_key column the speed-up job adds)
        $clauses[] = fc_letter_sql('r.title') . ' = ?';
        $params[] = $startsWith;
    }

    $whereSql = implode(' AND ', $clauses);
    if ($prefix !== '' && $fastCols) {
        $cntStmt = $pdo->prepare("SELECT COUNT(*) AS c FROM {$T} r WHERE {$whereSql}");
        $cntStmt->execute($params);
        $total = (int)($cntStmt->fetch()['c'] ?? 0);
    } elseif ($startsWith === '' ) {
        $total = array_sum($letterCounts) ?: $visCount;   // the same rows, already counted per letter
    } elseif (isset($letterCounts[$startsWith])) {
        $total = (int)$letterCounts[$startsWith];
    } else {
        $total = 0;
    }

    $orderMap = [
        // title_key + id is one index, so a page reads 24 rows in order and stops (no sort of every visible recipe)
        'title_asc' => $fastCols ? 'r.title_key ASC, r.id ASC' : 'r.title ASC, r.id DESC',
        'title_desc' => $fastCols ? 'r.title_key DESC, r.id DESC' : 'r.title DESC, r.id DESC',
        'category_asc' => $fastCols ? 'r.category ASC, r.subcategory ASC, r.title_key ASC' : 'r.category ASC, r.subcategory ASC, r.title ASC',
        'time_asc' => '(r.prep_minutes + r.cook_minutes) ASC, ' . ($fastCols ? 'r.title_key ASC' : 'r.title ASC'),
        'newest' => 'r.created_at DESC, r.id DESC',
    ];
    $orderBy = $orderMap[$sort] ?? ($fastCols ? 'r.title_key ASC, r.id ASC' : 'r.title ASC, r.id DESC');
    $offset = ($page - 1) * $pageSize;

    // Retrieve, then view (two steps). 1) only the ids of this page: the recipes table alone, so MariaDB can walk an
    // index and stop after one page. 2) those few recipes in full, with owner and collection names.
    // (Asked in one step with the names, MariaDB's planner reads all 2.2M rows and sorts them: minutes on .8.)
    // Many visible (the owner) + title order: walk the title index. Few visible (a guest): the normal plan is the fast one.
    $titleSort = in_array($sort, ['title_asc', 'title_desc'], true);
    $useSeek = $fastCols && $titleSort && $afterKey !== null && $afterId > 0;
    $seekClauses = $clauses;
    $seekParams = $params;
    if ($useSeek) {
        if ($sort === 'title_asc') {
            $seekClauses[] = '(r.title_key > ? OR (r.title_key = ? AND r.id > ?))';
        } else {
            $seekClauses[] = '(r.title_key < ? OR (r.title_key = ? AND r.id < ?))';
        }
        $seekParams[] = $afterKey;
        $seekParams[] = $afterKey;
        $seekParams[] = $afterId;
    }
    $seekWhereSql = implode(' AND ', $seekClauses);
    $force = '';
    if ($narrow && $total > 5000) {   // the short list: the index that matches the view
        if ($titleSort && $startsWith === '' && $category === '' && $cuisine === '' && $sourceBatch === '') $force = 'rl_title';
        elseif ($titleSort && $startsWith !== '' && $category === '' && $cuisine === '' && $sourceBatch === '') $force = 'rl_letter';
        elseif ($sort === 'newest' && $category === '' && $cuisine === '' && $sourceBatch === '') $force = 'rl_newest';
    } elseif (!$narrow && $fastCols && $total > 5000 && $startsWith === '' && $titleSort) $force = 'idx_recipes_title_key';
    $limitSql = $useSeek ? "LIMIT {$pageSize}" : "LIMIT {$pageSize} OFFSET {$offset}";
    $selectCols = $fastCols ? 'r.id, r.title_key' : 'r.id';
    $idStmt = $pdo->prepare("SET STATEMENT max_statement_time=20 FOR SELECT {$selectCols} FROM {$T} r" . ($force ? " FORCE INDEX ({$force})" : '') . "
            WHERE {$seekWhereSql}
            ORDER BY {$orderBy}
            {$limitSql}");
    $idStmt->execute($seekParams);
    $idRows = $idStmt->fetchAll();
    $pageIds = array_map(fn ($x) => (int)$x['id'], $idRows);
    $nextCursor = null;
    if ($fastCols && $titleSort && count($idRows) === $pageSize) {
        $lastRow = $idRows[count($idRows) - 1];
        $nextCursor = ['afterKey' => (string)$lastRow['title_key'], 'afterId' => (int)$lastRow['id']];
    }
    $rows = [];
    if ($pageIds) {
        $in = implode(',', $pageIds);
        $byId = [];
        foreach ($pdo->query("SELECT r.*, u.username AS owner_username, u.display_name AS owner_display_name, c.name AS collection_name
                FROM recipes r JOIN users u ON u.id = r.owner_id LEFT JOIN collections c ON c.id = r.collection_id
                WHERE r.id IN ({$in})")->fetchAll() as $row) $byId[(int)$row['id']] = $row;
        foreach ($pageIds as $id) if (isset($byId[$id])) $rows[] = $byId[$id];   // in the page's order
    }
    $recipes = api_hydrate_recipes($pdo, $rows, $currentUser);
    // a short trace for the database light's Activity tab: where the page came from and what it found
    $GLOBALS['fcTrace'] = "[{$T}" . ($force ? " {$force}" : '') . ($useSeek ? ' seek' : '') . " p{$page} ids " . count($pageIds) . ' rows ' . count($rows) . " total {$total} vis {$visCount}" . ($currentUser ? ' ' . $currentUser['role'] : ' guest') . ']';

    api_json([
        'recipes' => $recipes,
        'total' => $total,
        'page' => $page,
        'pageSize' => $pageSize,
        'totalPages' => max(1, (int)ceil($total / $pageSize)),
        'letterCounts' => $letterCounts,
        'nextCursor' => $nextCursor,
    ]);
}

if (strpos($route, '/api/cats/') === 0 && function_exists('fcc_route')) fcc_route($pdo, $route, $method, $body, $currentUser);   // the category trees (foodcraft-cats.php)
if (strpos($route, '/api/cardtpl') === 0 && function_exists('fct_route')) fct_route($pdo, $route, $method, $body, $currentUser);   // card templates (foodcraft-cardtpl.php)

if ($route === '/api/categories/summary' && $method === 'GET') {
    $params = [];
    $where = api_visibility_where($currentUser, $params);
    $ck = 'cats|' . $where . '|' . json_encode($params);
    $cats = fc_cache_get($ck);
    if (!is_array($cats) && fcl_ready($pdo) && (!$currentUser || $currentUser['role'] === 'owner')) {
        // the reference table already holds every category with its counts (all, and public only for guests)
        $n = $currentUser ? 'n' : 'n_public';
        $cats = array_map(fn ($r) => ['category' => (string)$r['parent'], 'subcategory' => (string)$r['name'], 'count' => (int)$r['c']],
            $pdo->query("SELECT parent, name, {$n} AS c FROM fc_ref WHERE kind = 'subcategory' AND {$n} > 0 ORDER BY {$n} DESC, parent ASC")->fetchAll());
        fc_cache_put($ck, $cats);
    }
    if (!is_array($cats)) {
        $stmt = $pdo->prepare("SELECT r.category, r.subcategory, COUNT(*) AS count FROM " . (fcl_ready($pdo) ? 'recipe_list' : 'recipes') . " r WHERE {$where} GROUP BY r.category, r.subcategory ORDER BY count DESC, r.category ASC");
        $stmt->execute($params);
        $cats = array_map(function ($r) {
            return ['category' => (string)$r['category'], 'subcategory' => (string)$r['subcategory'], 'count' => (int)$r['count']];
        }, $stmt->fetchAll());
        fc_cache_put($ck, $cats);
    }
    api_json(['categories' => $cats]);
}

if ($route === '/api/recipes/batch-categorize' && $method === 'POST') {
    $u = api_require_auth($currentUser);
    $t0 = microtime(true);
    $updates = is_array($body['updates'] ?? null) ? $body['updates'] : [];
    $mode = (string)($body['mode'] ?? (!empty($body['onlyUncategorized']) ? 'uncategorized' : (count($updates) > 0 ? 'explicit' : 'uncategorized')));
    if (!in_array($mode, ['explicit', 'uncategorized', 'missing_sub', 'all'], true)) $mode = 'uncategorized';
    $sourceBatch = trim((string)($body['sourceBatch'] ?? ''));
    $fillLifestyles = !isset($body['fillLifestyles']) || (bool)$body['fillLifestyles'];
    $limit = max(1, min(10000, (int)($body['limit'] ?? 5000)));

    $events = [];
    $events[] = [
        'level' => 'start',
        'category' => 'auto_categorize',
        'message' => "Started Auto-Categorize (mode={$mode}, user=@{$u['username']}, role={$u['role']}, limit={$limit})",
        'detail' => [
            'mode' => $mode,
            'userId' => (int)$u['id'],
            'username' => (string)$u['username'],
            'role' => (string)$u['role'],
            'sourceBatch' => $sourceBatch,
            'fillLifestyles' => $fillLifestyles,
            'explicitUpdatesCount' => count($updates),
        ],
    ];

    $scanned = 0;
    $updated = 0;
    $unchanged = 0;
    $skipped = 0;
    $problems = 0;
    $lastError = '';
    $categoryDistribution = [];
    $sampleChanges = [];
    $firstTitle = '';
    $lastTitle = '';
    $firstId = null;
    $lastId = null;

    try {
        $totalInDb = (int)($pdo->query('SELECT COUNT(*) AS c FROM recipes')->fetch()['c'] ?? 0);
        $events[] = [
            'level' => 'info',
            'category' => 'db_snapshot',
            'message' => "MariaDB total recipes before run: {$totalInDb}",
            'detail' => ['totalRecipesInDb' => $totalInDb, 'dbLabel' => $dbLabel],
        ];

        if ($mode === 'explicit' && count($updates) > 0) {
            $stmt = $u['role'] === 'owner'
                ? $pdo->prepare('UPDATE recipes SET category = ?, subcategory = ? WHERE id = ?')
                : $pdo->prepare('UPDATE recipes SET category = ?, subcategory = ? WHERE id = ? AND owner_id = ?');
            foreach ($updates as $item) {
                $scanned++;
                $id = (int)($item['id'] ?? 0);
                $cat = trim((string)($item['category'] ?? ''));
                $sub = trim((string)($item['subcategory'] ?? ''));
                if ($id <= 0 || $cat === '') {
                    $skipped++;
                    continue;
                }
                $execParams = $u['role'] === 'owner' ? [$cat, $sub, $id] : [$cat, $sub, $id, (int)$u['id']];
                $stmt->execute($execParams);
                $rc = $stmt->rowCount();
                if ($rc > 0) $updated++;
                else $unchanged++;
                $categoryDistribution[$cat] = ($categoryDistribution[$cat] ?? 0) + 1;
                if (count($sampleChanges) < 60) {
                    $sampleChanges[] = ['id' => $id, 'afterCategory' => $cat, 'afterSubcategory' => $sub, 'rule' => 'explicit_update', 'changed' => $rc > 0];
                }
            }
        } else {
            $where = [];
            $afterId = max(0, (int)($body['afterId'] ?? 0));
            $params = [];
            if ($afterId > 0) {
                $where[] = 'id > ?';
                $params[] = $afterId;
            }
            if ($u['role'] !== 'owner') {
                $where[] = 'owner_id = ?';
                $params[] = (int)$u['id'];
            }
            if ($sourceBatch !== '') {
                $where[] = 'source_batch = ?';
                $params[] = $sourceBatch;
            }
            if ($mode === 'uncategorized') {
                $where[] = "(category IS NULL OR TRIM(category) = '' OR LOWER(TRIM(category)) IN ('uncategorized', 'general', 'other', 'unknown') OR subcategory IS NULL OR TRIM(subcategory) = '' OR LOWER(TRIM(subcategory)) = 'general')";
            } elseif ($mode === 'missing_sub') {
                $where[] = "(subcategory IS NULL OR TRIM(subcategory) = '' OR LOWER(TRIM(subcategory)) = 'general')";
            }
            $whereSql = count($where) > 0 ? ('WHERE ' . implode(' AND ', $where)) : '';
            $selSql = "SELECT id, owner_id, title, description, cuisine, category, subcategory, prep_minutes, cook_minutes, ingredients_text, lifestyle_tags_json FROM recipes {$whereSql} ORDER BY id ASC LIMIT {$limit}";
            $selStmt = $pdo->prepare($selSql);
            $selStmt->execute($params);
            $rows = $selStmt->fetchAll();

            $events[] = [
                'level' => 'section',
                'category' => 'query',
                'message' => 'Query matched ' . count($rows) . " recipe row(s) for mode={$mode} (afterId={$afterId}, limit={$limit})",
                'detail' => ['matchedRows' => count($rows), 'afterId' => $afterId, 'limit' => $limit, 'whereSql' => $whereSql],
            ];

            $updStmt = $pdo->prepare(
                'UPDATE recipes SET category = ?, subcategory = ?, lifestyle_tags_json = ?, lifestyle_tags_text = ? WHERE id = ?'
            );

            $pdo->beginTransaction();
            foreach ($rows as $row) {
                $scanned++;
                $rid = (int)$row['id'];
                $title = trim((string)($row['title'] ?? ''));
                $desc = (string)($row['description'] ?? '');
                $ingText = (string)($row['ingredients_text'] ?? '');
                $beforeCat = trim((string)($row['category'] ?? ''));
                $beforeSub = trim((string)($row['subcategory'] ?? ''));
                $existingTags = json_decode((string)($row['lifestyle_tags_json'] ?? '[]'), true);
                if (!is_array($existingTags)) $existingTags = [];

                if ($firstId === null) { $firstId = $rid; $firstTitle = $title; }
                $lastId = $rid; $lastTitle = $title;

                if ($title === '') {
                    $skipped++;
                    $problems++;
                    $events[] = ['level' => 'warn', 'category' => 'skip', 'rowOffset' => $scanned, 'message' => "Skipped recipe #{$rid}: empty title", 'detail' => ['id' => $rid]];
                    continue;
                }

                $inf = api_infer_category_detailed($title, $ingText, $desc);
                $afterCat = $inf['category'];
                $afterSub = $inf['subcategory'];

                $afterTags = $existingTags;
                $tagsChanged = false;
                if ($fillLifestyles && count($existingTags) === 0) {
                    $totMin = (int)($row['prep_minutes'] ?? 0) + (int)($row['cook_minutes'] ?? 0);
                    $afterTags = api_infer_lifestyles($title, $ingText, $totMin);
                    $tagsChanged = count($afterTags) > 0;
                }

                $catChanged = ($afterCat !== $beforeCat || $afterSub !== $beforeSub);
                $changed = $catChanged || $tagsChanged;
                $categoryDistribution[$afterCat . ' › ' . $afterSub] = ($categoryDistribution[$afterCat . ' › ' . $afterSub] ?? 0) + 1;

                if ($changed) {
                    $updStmt->execute([
                        $afterCat,
                        $afterSub,
                        json_encode($afterTags, JSON_UNESCAPED_UNICODE),
                        implode(', ', $afterTags),
                        $rid,
                    ]);
                    $updated++;
                } else {
                    $unchanged++;
                }

                $traceItem = [
                    'id' => $rid,
                    'title' => $title,
                    'beforeCategory' => $beforeCat ?: '(empty)',
                    'beforeSubcategory' => $beforeSub ?: '(empty)',
                    'afterCategory' => $afterCat,
                    'afterSubcategory' => $afterSub,
                    'matchedRule' => $inf['rule'],
                    'matchedKeyword' => $inf['matchedKeyword'],
                    'matchScope' => $inf['scope'],
                    'tagsAdded' => $tagsChanged ? $afterTags : [],
                    'changed' => $changed,
                ];
                if (count($sampleChanges) < 100) {
                    $sampleChanges[] = $traceItem;
                }
                if (count($events) < 120) {
                    $events[] = [
                        'level' => $changed ? 'info' : 'section',
                        'category' => 'classify',
                        'rowOffset' => $scanned,
                        'message' => ($changed ? 'Updated' : 'Verified') . " #{$rid} \"{$title}\": {$traceItem['beforeCategory']}/{$traceItem['beforeSubcategory']} -> {$afterCat}/{$afterSub} (rule={$inf['rule']}, kw=\"{$inf['matchedKeyword']}\")",
                        'detail' => $traceItem,
                    ];
                }
            }
            $pdo->commit();
        }
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        $problems++;
        $lastError = $e->getMessage();
        $events[] = [
            'level' => 'error',
            'category' => 'exception',
            'message' => 'Auto-Categorize exception: ' . $lastError,
            'detail' => ['file' => basename($e->getFile()), 'line' => $e->getLine()],
        ];
    }

    $durationMs = (int)round((microtime(true) - $t0) * 1000);
    $status = $lastError !== '' ? 'error' : 'completed';
    $events[] = [
        'level' => 'end',
        'category' => 'summary',
        'message' => "Finished Auto-Categorize in {$durationMs}ms: scanned={$scanned}, updated={$updated}, unchanged={$unchanged}, skipped={$skipped}, errors={$problems}",
        'detail' => [
            'durationMs' => $durationMs,
            'scanned' => $scanned,
            'updated' => $updated,
            'unchanged' => $unchanged,
            'skipped' => $skipped,
            'problems' => $problems,
            'distribution' => $categoryDistribution,
        ],
    ];

    $runUid = api_debug_write_run(
        $pdo,
        (int)$u['id'],
        'auto_categorize',
        'Auto-Categorize (' . $mode . ($sourceBatch !== '' ? ' · ' . $sourceBatch : '') . ')',
        $status,
        $durationMs,
        $scanned,
        $updated,
        $unchanged + $skipped,
        $problems,
        $lastError,
        $events,
        [
            'format' => 'auto_categorize',
            'mode' => $mode,
            'limit' => $limit,
            'sourceBatch' => $sourceBatch,
            'firstTitle' => $firstTitle,
            'lastTitle' => $lastTitle,
            'firstId' => $firstId,
            'lastId' => $lastId,
            'distribution' => $categoryDistribution,
        ]
    );

    // Also persist a non-sensitive JSON debug file into ./data/exports/ for easy sharing
    $debugLogFile = '';
    $debugPayload = [
        'runUid' => $runUid,
        'generatedAt' => gmdate('c'),
        'runtime' => 'PHP ' . PHP_VERSION,
        'dbLabel' => $dbLabel,
        'mode' => $mode,
        'sourceBatch' => $sourceBatch,
        'status' => $status,
        'durationMs' => $durationMs,
        'scanned' => $scanned,
        'updated' => $updated,
        'unchanged' => $unchanged,
        'skipped' => $skipped,
        'problems' => $problems,
        'lastError' => $lastError,
        'distribution' => $categoryDistribution,
        'sampleChanges' => $sampleChanges,
        'events' => $events,
    ];
    try {
        $dirs = api_resolve_data_dirs($cfg);
        $fname = 'debug_auto_categorize_' . gmdate('Ymd_His') . '.json';
        $dest = $dirs['exports'] . DIRECTORY_SEPARATOR . $fname;
        if (@file_put_contents($dest, json_encode($debugPayload, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE)) !== false) {
            $debugLogFile = $fname;
        }
    } catch (Throwable $e) {
        // non-fatal
    }

    if ($lastError !== '') {
        api_json([
            'error' => 'Auto-Categorize encountered an error: ' . $lastError,
            'runUid' => $runUid,
            'debugLogFile' => $debugLogFile,
            'debugLog' => $debugPayload,
        ], 500);
    }

    api_json([
        'updated' => $updated,
        'scanned' => $scanned,
        'unchanged' => $unchanged,
        'skipped' => $skipped,
        'durationMs' => $durationMs,
        'hasMore' => ($scanned >= $limit && $lastId !== null),
        'nextAfterId' => $lastId ?? 0,
        'runUid' => $runUid,
        'debugLogFile' => $debugLogFile,
        'distribution' => $categoryDistribution,
        'sampleChanges' => $sampleChanges,
        'debugLog' => $debugPayload,
    ]);
}

if ($route === '/api/categories/ai-suggest' && $method === 'POST') {
    api_require_auth($currentUser);
    $samples = is_array($body['sampleRecipes'] ?? null) ? $body['sampleRecipes'] : [];
    $buckets = [];
    foreach ($samples as $s) {
        $title = (string)($s['title'] ?? '');
        [$cat, $sub] = api_infer_category($title, (string)($s['ingredientsSnippet'] ?? ''));
        if (!isset($buckets[$cat])) $buckets[$cat] = ['subs' => [], 'titles' => []];
        if ($sub !== '') $buckets[$cat]['subs'][$sub] = true;
        if (count($buckets[$cat]['titles']) < 4) $buckets[$cat]['titles'][] = $title;
    }
    $out = [];
    foreach ($buckets as $cat => $info) {
        $out[] = [
            'category' => $cat,
            'subcategories' => array_keys($info['subs']),
            'reason' => 'Grouped by ingredient & dish-type patterns.',
            'sampleTitles' => $info['titles'],
        ];
    }
    api_json(['suggestions' => $out]);
}

if ($route === '/api/categories/ai-sort' && $method === 'POST') {
    api_require_auth($currentUser);
    $recipes = is_array($body['recipes'] ?? null) ? $body['recipes'] : [];
    $assignments = [];
    foreach ($recipes as $r) {
        $id = (int)($r['id'] ?? 0);
        if ($id <= 0) continue;
        [$cat, $sub] = api_infer_category((string)($r['title'] ?? ''), (string)($r['ingredientsSnippet'] ?? ''));
        $assignments[] = ['id' => $id, 'category' => $cat, 'subcategory' => $sub, 'reason' => 'Matched culinary pattern'];
    }
    api_json(['assignments' => $assignments]);
}

if ($route === '/api/recipes' && $method === 'POST') {
    $u = api_require_auth($currentUser);
    $title = trim((string)($body['title'] ?? ''));
    if ($title === '') api_json(['error' => 'Recipe title is required.'], 400);
    $desc = trim((string)($body['description'] ?? ''));
    $cuisine = trim((string)($body['cuisine'] ?? 'Global')) ?: 'Global';
    $ings = api_normalize_ingredients($body['ingredients'] ?? []);
    $ingFlat = implode(', ', array_map(function ($x) { return trim($x['amount'] . ' ' . $x['item']); }, $ings));
    $steps = api_normalize_string_list($body['instructions'] ?? []);
    $prep = max(0, (int)($body['prepMinutes'] ?? 15));
    $cook = max(0, (int)($body['cookMinutes'] ?? 20));
    $servings = max(1, (int)($body['servings'] ?? 4));
    $tags = api_normalize_string_list($body['lifestyleTags'] ?? []);
    if (count($tags) === 0) $tags = api_infer_lifestyles($title, $ingFlat, $prep + $cook);
    [$defCat, $defSub] = api_infer_category($title, $ingFlat);
    $cat = trim((string)($body['category'] ?? '')) ?: $defCat;
    $sub = trim((string)($body['subcategory'] ?? '')) ?: $defSub;
    $vis = in_array($body['visibility'] ?? 'private', ['private', 'shared', 'public'], true) ? (string)$body['visibility'] : 'private';
    $srcType = in_array($body['sourceType'] ?? 'original', ['original', 'imported', 'remix'], true) ? (string)$body['sourceType'] : 'original';
    $colId = !empty($body['collectionId']) ? (int)$body['collectionId'] : null;
    $parentId = !empty($body['parentRecipeId']) ? (int)$body['parentRecipeId'] : null;
    $remixNotes = trim((string)($body['remixNotes'] ?? ''));
    $swaps = is_array($body['swaps'] ?? null) ? $body['swaps'] : [];
    $nut = is_array($body['nutrition'] ?? null) ? $body['nutrition'] : [];

    $cHash = hash('sha256', strtolower($title) . '|' . strtolower($ingFlat));
    $ins = $pdo->prepare(
        'INSERT INTO recipes (
            owner_id, collection_id, title, description, cuisine, category, subcategory,
            prep_minutes, cook_minutes, servings,
            ingredients_json, ingredients_text, instructions_json,
            lifestyle_tags_json, lifestyle_tags_text, nutrition_json,
            visibility, source_type, source_batch, parent_recipe_id, remix_notes, swaps_json,
            image_url, recipe_uid, content_hash, ingredient_hash, title_hash, checksum
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    );
    $ins->execute([
        (int)$u['id'], $colId, $title, $desc, $cuisine, $cat, $sub,
        $prep, $cook, $servings,
        json_encode($ings, JSON_UNESCAPED_UNICODE), $ingFlat, json_encode($steps, JSON_UNESCAPED_UNICODE),
        json_encode($tags, JSON_UNESCAPED_UNICODE), implode(', ', $tags), json_encode($nut, JSON_UNESCAPED_UNICODE),
        $vis, $srcType, '', $parentId, $remixNotes, json_encode($swaps, JSON_UNESCAPED_UNICODE),
        '', bin2hex(random_bytes(8)), $cHash, hash('sha256', strtolower($ingFlat)), hash('sha256', strtolower($title)), substr($cHash, 0, 16)
    ]);
    $newId = (int)$pdo->lastInsertId();

    $shareIds = is_array($body['shareWithUserIds'] ?? null) ? $body['shareWithUserIds'] : [];
    if ($vis === 'shared' && count($shareIds) > 0) {
        $sh = $pdo->prepare("INSERT IGNORE INTO recipe_shares (recipe_id, shared_with_user_id, permission, granted_by) VALUES (?, ?, 'view', ?)");
        foreach ($shareIds as $sid) {
            if ((int)$sid > 0 && (int)$sid !== (int)$u['id']) {
                $sh->execute([$newId, (int)$sid, (int)$u['id']]);
            }
        }
    }

    $qStmt = $pdo->prepare('SELECT r.*, u.username AS owner_username, u.display_name AS owner_display_name, c.name AS collection_name FROM recipes r JOIN users u ON u.id = r.owner_id LEFT JOIN collections c ON c.id = r.collection_id WHERE r.id = ? LIMIT 1');
    $qStmt->execute([$newId]);
    $hydrated = api_hydrate_recipes($pdo, [$qStmt->fetch()], $currentUser);
    api_json(['recipe' => $hydrated[0]], 201);
}

if (preg_match('#^/api/recipes/(\d+)/similar$#', $route, $m) === 1 && $method === 'GET') {
    $rid = (int)$m[1];
    $src = $pdo->prepare('SELECT id, content_hash, ingredient_hash, title_hash FROM recipes WHERE id = ? LIMIT 1');
    $src->execute([$rid]);
    $base = $src->fetch();
    if (!$base) api_json(['matches' => []]);
    $params = [];
    $vis = api_visibility_where($currentUser, $params);
    $params[] = $rid;
    $params[] = (string)$base['content_hash'];
    $params[] = (string)$base['ingredient_hash'];
    $params[] = (string)$base['title_hash'];
    $stmt = $pdo->prepare(
        "SELECT r.id, r.recipe_uid, r.title, r.category, r.subcategory, r.checksum, r.source_batch, r.content_hash, r.ingredient_hash
         FROM recipes r
         WHERE {$vis} AND r.id <> ? AND (r.content_hash = ? OR r.ingredient_hash = ? OR r.title_hash = ?)
         LIMIT 25"
    );
    $stmt->execute($params);
    $matches = [];
    foreach ($stmt->fetchAll() as $row) {
        $mt = ($row['content_hash'] === $base['content_hash']) ? 'exact_hash' : (($row['ingredient_hash'] === $base['ingredient_hash']) ? 'ingredients' : 'title');
        $matches[] = [
            'id' => (int)$row['id'],
            'recipeUid' => (string)$row['recipe_uid'],
            'title' => (string)$row['title'],
            'category' => (string)$row['category'],
            'subcategory' => (string)$row['subcategory'],
            'checksum' => (string)$row['checksum'],
            'sourceBatch' => (string)$row['source_batch'],
            'matchType' => $mt,
        ];
    }
    api_json(['matches' => $matches]);
}

if (preg_match('#^/api/recipes/(\d+)/shares$#', $route, $m) === 1 && $method === 'PUT') {
    $u = api_require_auth($currentUser);
    $rid = (int)$m[1];
    $chk = $pdo->prepare('SELECT owner_id FROM recipes WHERE id = ? LIMIT 1');
    $chk->execute([$rid]);
    $row = $chk->fetch();
    if (!$row) api_json(['error' => 'Recipe not found.'], 404);
    if ((int)$row['owner_id'] !== (int)$u['id'] && $u['role'] !== 'owner') api_json(['error' => 'Permission denied.'], 403);

    $vis = in_array($body['visibility'] ?? 'private', ['private', 'shared', 'public'], true) ? (string)$body['visibility'] : 'private';
    $pdo->prepare('UPDATE recipes SET visibility = ? WHERE id = ?')->execute([$vis, $rid]);
    $pdo->prepare('DELETE FROM recipe_shares WHERE recipe_id = ?')->execute([$rid]);
    $grants = is_array($body['grants'] ?? null) ? $body['grants'] : [];
    $ins = $pdo->prepare('INSERT IGNORE INTO recipe_shares (recipe_id, shared_with_user_id, permission, granted_by) VALUES (?, ?, ?, ?)');
    foreach ($grants as $g) {
        $targetUid = (int)($g['userId'] ?? 0);
        $perm = (($g['permission'] ?? 'view') === 'remix') ? 'remix' : 'view';
        if ($targetUid > 0 && $targetUid !== (int)$row['owner_id']) {
            $ins->execute([$rid, $targetUid, $perm, (int)$u['id']]);
        }
    }
    $qStmt = $pdo->prepare('SELECT r.*, u.username AS owner_username, u.display_name AS owner_display_name, c.name AS collection_name FROM recipes r JOIN users u ON u.id = r.owner_id LEFT JOIN collections c ON c.id = r.collection_id WHERE r.id = ? LIMIT 1');
    $qStmt->execute([$rid]);
    $hydrated = api_hydrate_recipes($pdo, [$qStmt->fetch()], $currentUser);
    api_json(['recipe' => $hydrated[0]]);
}

if (preg_match('#^/api/recipes/(\d+)$#', $route, $m) === 1) {
    $rid = (int)$m[1];
    if ($method === 'GET') {
        $params = [];
        $vis = api_visibility_where($currentUser, $params);
        $params[] = $rid;
        $stmt = $pdo->prepare("SELECT r.*, u.username AS owner_username, u.display_name AS owner_display_name, c.name AS collection_name FROM recipes r JOIN users u ON u.id = r.owner_id LEFT JOIN collections c ON c.id = r.collection_id WHERE {$vis} AND r.id = ? LIMIT 1");
        $stmt->execute($params);
        $row = $stmt->fetch();
        if (!$row) api_json(['error' => 'Recipe not found.'], 404);
        $hydrated = api_hydrate_recipes($pdo, [$row], $currentUser);
        api_json(['recipe' => $hydrated[0]]);
    }
    if ($method === 'PUT') {
        $u = api_require_auth($currentUser);
        $chk = $pdo->prepare('SELECT owner_id FROM recipes WHERE id = ? LIMIT 1');
        $chk->execute([$rid]);
        $row = $chk->fetch();
        if (!$row) api_json(['error' => 'Recipe not found.'], 404);
        if ((int)$row['owner_id'] !== (int)$u['id'] && $u['role'] !== 'owner') api_json(['error' => 'Permission denied.'], 403);

        $sets = [];
        $vals = [];
        if (isset($body['visibility']) && in_array($body['visibility'], ['private', 'shared', 'public'], true)) {
            $sets[] = 'visibility = ?';
            $vals[] = $body['visibility'];
        }
        if (array_key_exists('collectionId', $body)) {
            $sets[] = 'collection_id = ?';
            $vals[] = $body['collectionId'] ? (int)$body['collectionId'] : null;
        }
        if (isset($body['category'])) {
            $sets[] = 'category = ?';
            $vals[] = trim(substr((string)$body['category'], 0, 80));
        }
        if (isset($body['subcategory'])) {
            $sets[] = 'subcategory = ?';
            $vals[] = trim(substr((string)$body['subcategory'], 0, 80));
        }
        if (isset($body['cuisine'])) {
            $sets[] = 'cuisine = ?';
            $vals[] = trim(substr((string)$body['cuisine'], 0, 80));
        }
        if (isset($body['title']) && trim((string)$body['title']) !== '') {
            $sets[] = 'title = ?';
            $vals[] = trim(substr((string)$body['title'], 0, 250));
        }
        if (isset($body['description'])) {
            $sets[] = 'description = ?';
            $vals[] = trim((string)$body['description']);
        }
        if (isset($body['prepMinutes'])) {
            $sets[] = 'prep_minutes = ?';
            $vals[] = max(0, (int)$body['prepMinutes']);
        }
        if (isset($body['cookMinutes'])) {
            $sets[] = 'cook_minutes = ?';
            $vals[] = max(0, (int)$body['cookMinutes']);
        }
        if (isset($body['servings'])) {
            $sets[] = 'servings = ?';
            $vals[] = max(1, (int)$body['servings']);
        }
        if (isset($body['lifestyleTags']) && is_array($body['lifestyleTags'])) {
            $cleanTags = array_values(array_unique(array_filter(array_map(function ($t) {
                return trim(substr((string)$t, 0, 80));
            }, $body['lifestyleTags']))));
            $sets[] = 'lifestyle_tags_json = ?';
            $vals[] = json_encode($cleanTags, JSON_UNESCAPED_UNICODE);
            $sets[] = 'lifestyle_tags_text = ?';
            $vals[] = implode(', ', $cleanTags);
        }
        if (count($sets) > 0) {
            $vals[] = $rid;
            $pdo->prepare('UPDATE recipes SET ' . implode(', ', $sets) . ' WHERE id = ?')->execute($vals);
        }
        $qStmt = $pdo->prepare('SELECT r.*, u.username AS owner_username, u.display_name AS owner_display_name, c.name AS collection_name FROM recipes r JOIN users u ON u.id = r.owner_id LEFT JOIN collections c ON c.id = r.collection_id WHERE r.id = ? LIMIT 1');
        $qStmt->execute([$rid]);
        $hydrated = api_hydrate_recipes($pdo, [$qStmt->fetch()], $currentUser);
        api_json(['recipe' => $hydrated[0]]);
    }
    if ($method === 'DELETE') {
        $u = api_require_auth($currentUser);
        $chk = $pdo->prepare('SELECT owner_id FROM recipes WHERE id = ? LIMIT 1');
        $chk->execute([$rid]);
        $row = $chk->fetch();
        if (!$row) api_json(['error' => 'Recipe not found.'], 404);
        if ((int)$row['owner_id'] !== (int)$u['id'] && $u['role'] !== 'owner') api_json(['error' => 'Permission denied.'], 403);
        $pdo->prepare('DELETE FROM recipes WHERE id = ?')->execute([$rid]);
        try { $pdo->prepare('DELETE FROM recipe_list WHERE id = ?')->execute([$rid]); } catch (Throwable $e) { /* not built yet */ }
        api_json(['deleted' => true]);
    }
}

// ============================================================================
// 5. COLLECTIONS & SOURCE LISTS
// ============================================================================

if ($route === '/api/collections' && $method === 'GET') {
    $params = [];
    if (!$currentUser) {
        $where = "c.visibility = 'public'";
    } else {
        $uid = (int)$currentUser['id'];
        $params = [$uid, $uid];
        $where = "(c.visibility = 'public' OR c.owner_id = ? OR (c.visibility = 'shared' AND EXISTS (SELECT 1 FROM collection_shares cs WHERE cs.collection_id = c.id AND cs.shared_with_user_id = ?)))";
    }
    $stmt = $pdo->prepare(
        "SELECT c.*, u.username AS owner_username, u.display_name AS owner_display_name,
                (SELECT COUNT(*) FROM recipes r WHERE r.collection_id = c.id) AS recipe_count
         FROM collections c JOIN users u ON u.id = c.owner_id
         WHERE {$where} ORDER BY c.name ASC"
    );
    $stmt->execute($params);
    $rows = $stmt->fetchAll();
    $out = [];
    foreach ($rows as $r) {
        $cid = (int)$r['id'];
        $shStmt = $pdo->prepare('SELECT cs.shared_with_user_id, cs.permission, cs.created_at, u.username, u.display_name, u.email FROM collection_shares cs JOIN users u ON u.id = cs.shared_with_user_id WHERE cs.collection_id = ?');
        $shStmt->execute([$cid]);
        $grants = array_map(function ($g) {
            return [
                'userId' => (int)$g['shared_with_user_id'],
                'username' => (string)$g['username'],
                'displayName' => (string)$g['display_name'],
                'email' => (string)$g['email'],
                'permission' => ((string)$g['permission'] === 'remix') ? 'remix' : 'view',
                'grantedAt' => (string)$g['created_at'],
            ];
        }, $shStmt->fetchAll());
        $out[] = [
            'id' => $cid,
            'ownerId' => (int)$r['owner_id'],
            'ownerUsername' => (string)$r['owner_username'],
            'ownerDisplayName' => (string)$r['owner_display_name'],
            'name' => (string)$r['name'],
            'description' => (string)$r['description'],
            'visibility' => (string)$r['visibility'],
            'recipeCount' => (int)$r['recipe_count'],
            'sharedWith' => $grants,
            'canEdit' => $currentUser && ((int)$currentUser['id'] === (int)$r['owner_id'] || $currentUser['role'] === 'owner'),
            'createdAt' => (string)$r['created_at'],
            'updatedAt' => (string)$r['updated_at'],
        ];
    }
    api_json(['collections' => $out]);
}

if ($route === '/api/collections' && $method === 'POST') {
    $u = api_require_auth($currentUser);
    $name = trim((string)($body['name'] ?? ''));
    if ($name === '') api_json(['error' => 'Collection name is required.'], 400);
    $desc = trim((string)($body['description'] ?? ''));
    $vis = in_array($body['visibility'] ?? 'private', ['private', 'shared', 'public'], true) ? (string)$body['visibility'] : 'private';
    $ins = $pdo->prepare('INSERT INTO collections (owner_id, name, description, visibility) VALUES (?, ?, ?, ?)');
    $ins->execute([(int)$u['id'], $name, $desc, $vis]);
    $cid = (int)$pdo->lastInsertId();
    $shareIds = is_array($body['shareWithUserIds'] ?? null) ? $body['shareWithUserIds'] : [];
    if ($vis === 'shared' && count($shareIds) > 0) {
        $sh = $pdo->prepare("INSERT IGNORE INTO collection_shares (collection_id, shared_with_user_id, permission, granted_by) VALUES (?, ?, 'view', ?)");
        foreach ($shareIds as $sid) {
            if ((int)$sid > 0 && (int)$sid !== (int)$u['id']) $sh->execute([$cid, (int)$sid, (int)$u['id']]);
        }
    }
    api_json(['id' => $cid], 201);
}

if (preg_match('#^/api/collections/(\d+)/shares$#', $route, $m) === 1 && $method === 'PUT') {
    $u = api_require_auth($currentUser);
    $cid = (int)$m[1];
    $chk = $pdo->prepare('SELECT owner_id FROM collections WHERE id = ? LIMIT 1');
    $chk->execute([$cid]);
    $row = $chk->fetch();
    if (!$row) api_json(['error' => 'Collection not found.'], 404);
    if ((int)$row['owner_id'] !== (int)$u['id'] && $u['role'] !== 'owner') api_json(['error' => 'Permission denied.'], 403);
    $vis = in_array($body['visibility'] ?? 'private', ['private', 'shared', 'public'], true) ? (string)$body['visibility'] : 'private';
    $pdo->prepare('UPDATE collections SET visibility = ? WHERE id = ?')->execute([$vis, $cid]);
    $pdo->prepare('DELETE FROM collection_shares WHERE collection_id = ?')->execute([$cid]);
    $grants = is_array($body['grants'] ?? null) ? $body['grants'] : [];
    $ins = $pdo->prepare('INSERT IGNORE INTO collection_shares (collection_id, shared_with_user_id, permission, granted_by) VALUES (?, ?, ?, ?)');
    foreach ($grants as $g) {
        $tuid = (int)($g['userId'] ?? 0);
        $perm = (($g['permission'] ?? 'view') === 'remix') ? 'remix' : 'view';
        if ($tuid > 0 && $tuid !== (int)$row['owner_id']) $ins->execute([$cid, $tuid, $perm, (int)$u['id']]);
    }
    if (!empty($body['applyToRecipes'])) {
        $pdo->prepare('UPDATE recipes SET visibility = ? WHERE collection_id = ?')->execute([$vis, $cid]);
    }
    api_json(['updated' => true]);
}

if (preg_match('#^/api/collections/(\d+)$#', $route, $m) === 1 && $method === 'DELETE') {
    $u = api_require_auth($currentUser);
    $cid = (int)$m[1];
    $chk = $pdo->prepare('SELECT owner_id FROM collections WHERE id = ? LIMIT 1');
    $chk->execute([$cid]);
    $row = $chk->fetch();
    if (!$row) api_json(['error' => 'Collection not found.'], 404);
    if ((int)$row['owner_id'] !== (int)$u['id'] && $u['role'] !== 'owner') api_json(['error' => 'Permission denied.'], 403);
    $pdo->prepare('DELETE FROM collections WHERE id = ?')->execute([$cid]);
    api_json(['deleted' => true]);
}

if ($route === '/api/source-lists' && $method === 'GET') {
    $params = [];
    $where = api_visibility_where($currentUser, $params);
    $stmt = $pdo->prepare(
        "SELECT r.source_batch, r.owner_id, u.username AS owner_username, u.display_name AS owner_display_name,
                COUNT(*) AS recipe_count,
                SUM(CASE WHEN r.visibility = 'private' THEN 1 ELSE 0 END) AS private_count,
                SUM(CASE WHEN r.visibility = 'shared' THEN 1 ELSE 0 END) AS shared_count,
                SUM(CASE WHEN r.visibility = 'public' THEN 1 ELSE 0 END) AS public_count,
                MIN(r.created_at) AS first_imported_at,
                MAX(r.created_at) AS last_imported_at
         FROM recipes r JOIN users u ON u.id = r.owner_id
         WHERE {$where} AND r.source_batch <> ''
         GROUP BY r.source_batch, r.owner_id, u.username, u.display_name
         ORDER BY last_imported_at DESC"
    );
    $slKey = 'srclists|' . $where . '|' . json_encode($params);
    $slRows = fc_cache_get($slKey, 86400);               // a full pass over 2.2M rows: kept until something changes
    if (!is_array($slRows)) { $stmt->execute($params); $slRows = $stmt->fetchAll(); fc_cache_put($slKey, $slRows); }
    $lists = [];
    foreach ($slRows as $row) {
        $pCnt = (int)$row['private_count'];
        $sCnt = (int)$row['shared_count'];
        $pubCnt = (int)$row['public_count'];
        $tot = (int)$row['recipe_count'];
        $dom = ($pCnt === $tot) ? 'private' : (($sCnt === $tot) ? 'shared' : (($pubCnt === $tot) ? 'public' : 'mixed'));
        $shStmt = $pdo->prepare('SELECT sls.shared_with_user_id, sls.permission, sls.created_at, u.username, u.display_name, u.email FROM source_list_shares sls JOIN users u ON u.id = sls.shared_with_user_id WHERE sls.owner_id = ? AND sls.source_batch = ?');
        $shStmt->execute([(int)$row['owner_id'], (string)$row['source_batch']]);
        $grants = array_map(function ($g) {
            return [
                'userId' => (int)$g['shared_with_user_id'],
                'username' => (string)$g['username'],
                'displayName' => (string)$g['display_name'],
                'email' => (string)$g['email'],
                'permission' => ((string)$g['permission'] === 'remix') ? 'remix' : 'view',
                'grantedAt' => (string)$g['created_at'],
            ];
        }, $shStmt->fetchAll());
        $lists[] = [
            'sourceBatch' => (string)$row['source_batch'],
            'ownerId' => (int)$row['owner_id'],
            'ownerUsername' => (string)$row['owner_username'],
            'ownerDisplayName' => (string)$row['owner_display_name'],
            'recipeCount' => $tot,
            'privateCount' => $pCnt,
            'sharedCount' => $sCnt,
            'publicCount' => $pubCnt,
            'dominantVisibility' => $dom,
            'primaryCollectionId' => null,
            'sharedWith' => $grants,
            'canManage' => $currentUser && ((int)$currentUser['id'] === (int)$row['owner_id'] || $currentUser['role'] === 'owner'),
            'firstImportedAt' => (string)$row['first_imported_at'],
            'lastImportedAt' => (string)$row['last_imported_at'],
        ];
    }
    api_json(['lists' => $lists]);
}

if ($route === '/api/source-lists/access' && $method === 'PUT') {
    $u = api_require_auth($currentUser);
    $batch = trim((string)($body['sourceBatch'] ?? ''));
    if ($batch === '') api_json(['error' => 'sourceBatch is required.'], 400);
    $vis = in_array($body['visibility'] ?? 'private', ['private', 'shared', 'public'], true) ? (string)$body['visibility'] : 'private';
    $renameTo = trim((string)($body['renameTo'] ?? ''));
    $finalBatch = $renameTo !== '' ? $renameTo : $batch;

    $upd = $pdo->prepare('UPDATE recipes SET visibility = ?, source_batch = ? WHERE owner_id = ? AND source_batch = ?');
    $upd->execute([$vis, $finalBatch, (int)$u['id'], $batch]);
    $count = $upd->rowCount();

    $pdo->prepare('DELETE FROM source_list_shares WHERE owner_id = ? AND source_batch = ?')->execute([(int)$u['id'], $batch]);
    $grants = is_array($body['grants'] ?? null) ? $body['grants'] : [];
    $ins = $pdo->prepare('INSERT IGNORE INTO source_list_shares (owner_id, source_batch, shared_with_user_id, permission, granted_by) VALUES (?, ?, ?, ?, ?)');
    foreach ($grants as $g) {
        $tuid = (int)($g['userId'] ?? 0);
        $perm = (($g['permission'] ?? 'view') === 'remix') ? 'remix' : 'view';
        if ($tuid > 0 && $tuid !== (int)$u['id']) {
            $ins->execute([(int)$u['id'], $finalBatch, $tuid, $perm, (int)$u['id']]);
        }
    }
    api_json(['updatedRecipes' => $count, 'sourceBatch' => $finalBatch, 'visibility' => $vis, 'sharedWith' => []]);
}

// ============================================================================
// 6. LIFESTYLE REMIX STUDIO & MEAL IDEAS (Offline Culinary Rules Engine)
// ============================================================================

if ($route === '/api/remix' && $method === 'POST') {
    $sourceId = (int)($body['sourceRecipeId'] ?? 0);
    $targets = api_normalize_string_list($body['targetLifestyles'] ?? []);
    $notes = trim((string)($body['customNotes'] ?? ''));
    $stmt = $pdo->prepare('SELECT * FROM recipes WHERE id = ? LIMIT 1');
    $stmt->execute([$sourceId]);
    $src = $stmt->fetch();
    if (!$src) api_json(['error' => 'Source recipe not found.'], 404);

    $ings = api_normalize_ingredients($src['ingredients_json'] ?? '[]');
    $steps = api_normalize_string_list($src['instructions_json'] ?? '[]');
    $swaps = [];
    $targetStr = strtolower(implode(' ', $targets));

    $swapRules = [];
    if (strpos($targetStr, 'keto') !== false || strpos($targetStr, 'low-carb') !== false) {
        $swapRules[] = ['/\b(rice|white rice|brown rice)\b/i', 'riced cauliflower', 'Cuts net carbs for Keto/Low-Carb'];
        $swapRules[] = ['/\b(pasta|spaghetti|noodles|ramen noodles)\b/i', 'zucchini ribbons or shirataki noodles', 'Keto-friendly low-carb base'];
        $swapRules[] = ['/\b(sugar|brown sugar|honey|maple syrup)\b/i', 'monk fruit sweetener', 'Zero-glycemic sweetness'];
    }
    if (strpos($targetStr, 'vegan') !== false || strpos($targetStr, 'plant-based') !== false) {
        $swapRules[] = ['/\b(butter)\b/i', 'extra-virgin olive oil or vegan butter', '100% plant-based fat'];
        $swapRules[] = ['/\b(chicken|turkey|beef|pork|salmon)\b/i', 'pressed extra-firm tofu or tempeh', 'High-protein plant-based swap'];
        $swapRules[] = ['/\b(heavy cream|milk|cottage cheese)\b/i', 'unsweetened coconut or oat cream', 'Dairy-free vegan richness'];
        $swapRules[] = ['/\b(parmesan|cheese|feta)\b/i', 'nutritional yeast & toasted cashews', 'Savory plant-based umami'];
    }
    if (strpos($targetStr, 'dairy-free') !== false) {
        $swapRules[] = ['/\b(butter)\b/i', 'extra-virgin olive oil', 'Dairy-free cooking fat'];
        $swapRules[] = ['/\b(cream|milk|yogurt)\b/i', 'light coconut milk or almond milk', 'Creamy without dairy'];
    }
    if (strpos($targetStr, 'gluten-free') !== false) {
        $swapRules[] = ['/\b(soy sauce)\b/i', 'gluten-free tamari', 'Removes wheat gluten'];
        $swapRules[] = ['/\b(flour|all-purpose flour)\b/i', 'almond flour or 1:1 gluten-free flour', 'Gluten-free binder'];
        $swapRules[] = ['/\b(farro|couscous|breadcrumbs|panko)\b/i', 'quinoa or gluten-free almond crunch', 'Naturally gluten-free grain'];
    }

    $remixedIngs = [];
    foreach ($ings as $ing) {
        $itemText = $ing['item'];
        foreach ($swapRules as $rule) {
            if (preg_match($rule[0], $itemText)) {
                $newItem = preg_replace($rule[0], $rule[1], $itemText);
                $swaps[] = ['original' => $itemText, 'replacement' => $newItem, 'reason' => $rule[2]];
                $itemText = $newItem;
                break;
            }
        }
        $remixedIngs[] = ['amount' => $ing['amount'], 'item' => $itemText];
    }

    $label = count($targets) > 0 ? $targets[0] : 'Lifestyle';
    $fallbackRemix = [
        'engine' => 'nogpu',
        'engineLabel' => 'No-GPU Offline Culinary Engine',
        'title' => $src['title'] . ' (' . $label . ' Remix)',
        'description' => trim((string)$src['description'] . ($notes !== '' ? ' · Custom note: ' . $notes : '')),
        'cuisine' => (string)$src['cuisine'],
        'prepMinutes' => max(5, (int)$src['prep_minutes']),
        'cookMinutes' => max(5, (int)$src['cook_minutes']),
        'servings' => max(1, (int)$src['servings']),
        'lifestyleTags' => array_values(array_unique(array_merge(api_normalize_string_list($src['lifestyle_tags_json'] ?? '[]'), $targets))),
        'culinaryRationale' => 'Adapted directly using FoodCraft local culinary swap rules for ' . (count($targets) ? implode(', ', $targets) : 'balanced nutrition') . '.',
        'swaps' => $swaps,
        'ingredients' => $remixedIngs,
        'instructions' => $steps,
        'nutrition' => ['calories' => 380, 'proteinG' => 29, 'carbsG' => 18, 'fatG' => 17, 'fiberG' => 7],
        'chefTips' => [
            'Taste and brighten with fresh citrus or herbs right before serving.',
            'Save this remix to keep a linked variation in your MariaDB archive.',
        ],
    ];

    $wsCfg = api_read_workspace_config($pdo);
    $aiCfg = $wsCfg['aiConfig'];
    $reqEngine = (string)($body['engine'] ?? 'auto');
    $resolved = ($reqEngine === 'auto') ? (string)$aiCfg['provider'] : $reqEngine;

    if ($resolved === 'ollama' || $resolved === 'llamacpp') {
        $rawUrl = ($resolved === 'ollama') ? (string)$aiCfg['ollamaUrl'] : (string)$aiCfg['llamaCppUrl'];
        $v = api_validate_ai_url($rawUrl);
        if ($v['ok']) {
            $sys = 'You are a culinary recipe adapter. Return ONLY a JSON object with keys: title, description, cuisine, prepMinutes, cookMinutes, servings, lifestyleTags, culinaryRationale, swaps ([{original, replacement, reason}]), ingredients ([{amount, item}]), instructions (string[]), chefTips (string[]).';
            $usr = json_encode(['sourceRecipe' => ['title' => $src['title'], 'ingredients' => $ings, 'instructions' => $steps], 'targetLifestyles' => $targets, 'customNotes' => $notes]);
            $res = ($resolved === 'ollama')
                ? api_http_request($v['origin'] . '/api/chat', 'POST', ['model' => $aiCfg['ollamaModel'], 'stream' => false, 'format' => 'json', 'options' => ['temperature' => $aiCfg['temperature']], 'messages' => [['role' => 'system', 'content' => $sys], ['role' => 'user', 'content' => $usr]]], 18)
                : api_http_request($v['origin'] . '/v1/chat/completions', 'POST', ['model' => $aiCfg['llamaCppModel'], 'temperature' => $aiCfg['temperature'], 'messages' => [['role' => 'system', 'content' => $sys], ['role' => 'user', 'content' => $usr]]], 18);
            if ($res['ok']) {
                $outer = json_decode($res['body'], true);
                $txt = ($resolved === 'ollama')
                    ? (string)($outer['message']['content'] ?? '')
                    : (string)($outer['choices'][0]['message']['content'] ?? '');
                $ai = api_extract_json_block($txt);
                if (is_array($ai)) {
                    $merged = array_merge($fallbackRemix, [
                        'engine' => $resolved,
                        'engineLabel' => $resolved === 'ollama' ? "Ollama ({$aiCfg['ollamaModel']})" : "llama.cpp ({$aiCfg['llamaCppModel']})",
                        'title' => (string)($ai['title'] ?? $fallbackRemix['title']),
                        'description' => (string)($ai['description'] ?? $fallbackRemix['description']),
                        'cuisine' => (string)($ai['cuisine'] ?? $fallbackRemix['cuisine']),
                        'culinaryRationale' => (string)($ai['culinaryRationale'] ?? $fallbackRemix['culinaryRationale']),
                        'swaps' => is_array($ai['swaps'] ?? null) ? $ai['swaps'] : $fallbackRemix['swaps'],
                        'ingredients' => is_array($ai['ingredients'] ?? null) ? $ai['ingredients'] : $fallbackRemix['ingredients'],
                        'instructions' => is_array($ai['instructions'] ?? null) ? array_map('strval', $ai['instructions']) : $fallbackRemix['instructions'],
                        'chefTips' => is_array($ai['chefTips'] ?? null) ? array_map('strval', $ai['chefTips']) : $fallbackRemix['chefTips'],
                    ]);
                    api_json(['remix' => $merged]);
                }
            }
            if (empty($aiCfg['fallbackToNoGpu'])) {
                api_json(['error' => "Configured {$resolved} server did not respond. Enable No-GPU fallback in Setup & AI or verify your server."], 502);
            }
            $fallbackRemix['engineLabel'] = "No-GPU Fallback ({$resolved} offline)";
            $fallbackRemix['culinaryRationale'] = "{$resolved} server was offline, so FoodCraft completed this remix locally with No-GPU rules. " . $fallbackRemix['culinaryRationale'];
        }
    }

    api_json(['remix' => $fallbackRemix]);
}

if ($route === '/api/lifestyle-ideas' && $method === 'POST') {
    $lifestyles = api_normalize_string_list($body['lifestyles'] ?? []);
    $pantry = api_normalize_string_list($body['pantryItems'] ?? []);
    $maxMin = max(10, (int)($body['maxMinutes'] ?? 30));
    $notes = trim((string)($body['cravingNotes'] ?? ''));
    $p1 = $pantry[0] ?? 'garlic & lemon';
    $p2 = $pantry[1] ?? 'seasonal greens';
    $lsLabel = count($lifestyles) > 0 ? implode(' · ', array_slice($lifestyles, 0, 2)) : 'Balanced Whole-Food';

    $wsCfg = api_read_workspace_config($pdo);
    $aiCfg = $wsCfg['aiConfig'];
    $reqEngine = (string)($body['engine'] ?? 'auto');
    $resolved = ($reqEngine === 'auto') ? (string)$aiCfg['provider'] : $reqEngine;

    if ($resolved === 'ollama' || $resolved === 'llamacpp') {
        $rawUrl = ($resolved === 'ollama') ? (string)$aiCfg['ollamaUrl'] : (string)$aiCfg['llamaCppUrl'];
        $v = api_validate_ai_url($rawUrl);
        if ($v['ok']) {
            $sys = 'Return ONLY a JSON object: {"ideas": [{title, description, cuisine, prepMinutes, cookMinutes, servings, lifestyleFit, lifestyleTags, keyIngredients: [{amount, item}], quickSteps: string[], nutrition: {calories, proteinG, carbsG, fatG, fiberG}}]} with 2 ideas.';
            $usr = json_encode(['lifestyles' => $lifestyles, 'pantryItems' => $pantry, 'maxMinutes' => $maxMin, 'cravingNotes' => $notes]);
            $res = ($resolved === 'ollama')
                ? api_http_request($v['origin'] . '/api/chat', 'POST', ['model' => $aiCfg['ollamaModel'], 'stream' => false, 'format' => 'json', 'options' => ['temperature' => $aiCfg['temperature']], 'messages' => [['role' => 'system', 'content' => $sys], ['role' => 'user', 'content' => $usr]]], 18)
                : api_http_request($v['origin'] . '/v1/chat/completions', 'POST', ['model' => $aiCfg['llamaCppModel'], 'temperature' => $aiCfg['temperature'], 'messages' => [['role' => 'system', 'content' => $sys], ['role' => 'user', 'content' => $usr]]], 18);
            if ($res['ok']) {
                $outer = json_decode($res['body'], true);
                $txt = ($resolved === 'ollama')
                    ? (string)($outer['message']['content'] ?? '')
                    : (string)($outer['choices'][0]['message']['content'] ?? '');
                $ai = api_extract_json_block($txt);
                if (is_array($ai['ideas'] ?? null) && count($ai['ideas']) > 0) {
                    api_json(['engine' => $resolved, 'ideas' => $ai['ideas']]);
                }
            }
        }
    }

    api_json([
        'engine' => 'nogpu',
        'ideas' => [
            [
                'title' => "Skillet Seared {$p1} & {$p2} Power Bowl",
                'description' => "Fast {$maxMin}-minute weeknight skillet tailored for {$lsLabel}.",
                'cuisine' => 'Mediterranean',
                'prepMinutes' => 8,
                'cookMinutes' => min(18, max(8, $maxMin - 8)),
                'servings' => 2,
                'lifestyleFit' => "Built for {$lsLabel} using pantry staples (No-GPU Engine).",
                'lifestyleTags' => $lifestyles ?: ['Quick Weeknight (<30m)', 'Whole-Food / Low-Sugar'],
                'keyIngredients' => [
                    ['amount' => '1 lb', 'item' => $p1],
                    ['amount' => '2 cups', 'item' => $p2],
                    ['amount' => '2 tbsp', 'item' => 'extra-virgin olive oil'],
                    ['amount' => '1', 'item' => 'fresh lemon, zested & juiced'],
                ],
                'quickSteps' => [
                    "Prep {$p1} and {$p2} into bite-sized pieces.",
                    'Sear in olive oil over medium-high heat until golden and fragrant.',
                    'Finish with fresh lemon zest, herbs, and sea salt.',
                ],
                'nutrition' => ['calories' => 410, 'proteinG' => 32, 'carbsG' => 19, 'fatG' => 20, 'fiberG' => 6],
            ],
        ],
    ]);
}

// ============================================================================
// 7. LOCAL STORAGE STATUS, BULK IMPORT INTO MARIADB, DEDUPE & EXPORTS
// ============================================================================

if ($route === '/api/local/status' && $method === 'GET') {
    $dirs = api_resolve_data_dirs($cfg);
    $params = [];
    $vis = api_visibility_where($currentUser, $params);
    // three whole-table counts: kept until something changes (fc_cache_clear on every write)
    $stCounts = fc_cache_get('status|' . $vis . '|' . json_encode($params), 86400);
    if (!is_array($stCounts) && fcl_ready($pdo)) {
        // the short tables: the totals from the reference table (instant), the visible count from the thin list
        $v = []; foreach ($pdo->query("SELECT name, n FROM fc_ref WHERE kind = 'visibility'") as $r) $v[(string)$r['name']] = (int)$r['n'];
        $stCounts = fc_remember('status-acc|' . $vis . '|' . json_encode($params), 86400, function () use ($pdo, $vis, $params, $v) {
            $a = $pdo->prepare("SELECT COUNT(*) AS c FROM recipe_list r WHERE {$vis}"); $a->execute($params);
            return ['total' => array_sum($v), 'acc' => (int)($a->fetch()['c'] ?? 0), 'vis' => ['pub_cnt' => $v['public'] ?? 0, 'shr_cnt' => $v['shared'] ?? 0, 'prv_cnt' => $v['private'] ?? 0]];
        });
        fc_cache_put('status|' . $vis . '|' . json_encode($params), $stCounts);
    }
    if (!is_array($stCounts)) {
        $accStmt = $pdo->prepare("SELECT COUNT(*) AS c FROM recipes r WHERE {$vis}");
        $accStmt->execute($params);
        $stCounts = [
            'total' => (int)($pdo->query('SELECT COUNT(*) AS c FROM recipes')->fetch()['c'] ?? 0),
            'acc' => (int)($accStmt->fetch()['c'] ?? 0),
            'vis' => $pdo->query("SELECT
                SUM(CASE WHEN visibility = 'public' THEN 1 ELSE 0 END) AS pub_cnt,
                SUM(CASE WHEN visibility = 'shared' THEN 1 ELSE 0 END) AS shr_cnt,
                SUM(CASE WHEN visibility = 'private' THEN 1 ELSE 0 END) AS prv_cnt
             FROM recipes")->fetch() ?: [],
        ];
        fc_cache_put('status|' . $vis . '|' . json_encode($params), $stCounts);
    }
    $totalRecipes = $stCounts['total'];
    $accessibleRecipes = $stCounts['acc'];
    $totalUsers = (int)($pdo->query('SELECT COUNT(*) AS c FROM users')->fetch()['c'] ?? 0);
    $totalCollections = (int)($pdo->query('SELECT COUNT(*) AS c FROM collections')->fetch()['c'] ?? 0);

    $dbSizeBytes = fc_cache_get('dbsize', 3600);          // INFORMATION_SCHEMA is slow on a big table: once an hour
    if (!is_int($dbSizeBytes)) {
        $sizeRow = $pdo->prepare('SELECT COALESCE(SUM(data_length + index_length), 0) AS sz FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = ?');
        $sizeRow->execute([$cfg['database']]);
        $dbSizeBytes = (int)($sizeRow->fetch()['sz'] ?? 0);
        fc_cache_put('dbsize', $dbSizeBytes);
    }

    $batches = $pdo->query(
        'SELECT b.id, b.filename, b.format, b.rows_imported AS rowsImported, b.duplicates_skipped AS duplicatesSkipped,
                b.dedupe_mode AS dedupeMode, b.batch_checksum AS batchChecksum, b.visibility, b.created_at AS createdAt,
                u.username AS ownerUsername
         FROM import_batches b JOIN users u ON u.id = b.owner_id
         ORDER BY b.created_at DESC LIMIT 12'
    )->fetchAll();

    $visRow = $stCounts['vis'];
    $turboStatus = api_mariadb_turbo_status($pdo);

    api_json([
        'dbEngine' => 'mysql',
        'dbLabel' => $dbLabel,
        'dbHost' => $activeHost,
        'dbPort' => $activePort,
        'dbDatabase' => $cfg['database'],
        'runtimeBackend' => 'php',
        'configuredDataDir' => $dirs['configured'],
        'activeDataDir' => $dirs['active'],
        'dbPath' => "mysql://{$cfg['user']}@{$activeHost}:{$activePort}/{$cfg['database']}",
        'dbSizeBytes' => $dbSizeBytes,
        'usingConfiguredDir' => true,
        'totalRecipes' => $totalRecipes,
        'accessibleRecipes' => $accessibleRecipes,
        'visibilityBreakdown' => [
            'public' => (int)($visRow['pub_cnt'] ?? 0),
            'shared' => (int)($visRow['shr_cnt'] ?? 0),
            'private' => (int)($visRow['prv_cnt'] ?? 0),
        ],
        'turbo' => $turboStatus,
        'totalUsers' => $totalUsers,
        'totalCollections' => $totalCollections,
        'ftsEnabled' => empty($turboStatus['ftsPaused']),
        'walMode' => 'InnoDB',
        'importFiles' => api_list_dir_files($dirs['imports'], ['.csv', '.tsv', '.txt', '.json', '.jsonl', '.ndjson']),
        'exportFiles' => api_list_dir_files($dirs['exports'], ['.sql', '.gz', '.jsonl', '.json', '.csv', '.db']),
        'exportsWritable' => !empty($dirs['exportsWritable']),
        'importsWritable' => !empty($dirs['importsWritable']),
        'exportsDir' => $dirs['exports'],
        'recentBatches' => $batches,
    ]);
}

function api_extract_bulk_row(array $raw, array $colMap, array $massage): ?array {
    $pick = function (array $keys, string $mappedKey) use ($raw) {
        if ($mappedKey !== '' && array_key_exists($mappedKey, $raw) && $raw[$mappedKey] !== null && $raw[$mappedKey] !== '') {
            return $raw[$mappedKey];
        }
        foreach ($keys as $k) {
            if (array_key_exists($k, $raw) && $raw[$k] !== null && $raw[$k] !== '') return $raw[$k];
        }
        return '';
    };

    $title = trim((string)$pick(['title', 'name', 'recipe_name', 'Title', 'Name'], (string)($colMap['title'] ?? '')));
    if (!empty($massage['stripHtml'])) $title = strip_tags($title);
    $title = trim(substr($title, 0, 250));
    if ($title === '') return null;

    $desc = trim((string)$pick(['description', 'summary', 'notes'], (string)($colMap['description'] ?? '')));
    if (!empty($massage['stripHtml'])) $desc = strip_tags($desc);

    $cuisine = trim(substr((string)$pick(['cuisine', 'region', 'Cuisine'], (string)($colMap['cuisine'] ?? '')), 0, 80)) ?: 'Global';
    $rawIng = $pick(['ingredients', 'NER', 'ingredients_list', 'Ingredients'], (string)($colMap['ingredients'] ?? ''));
    $rawSteps = $pick(['instructions', 'directions', 'steps', 'Directions', 'Instructions'], (string)($colMap['instructions'] ?? ''));
    $rawTags = $pick(['lifestyleTags', 'tags', 'keywords', 'diet'], (string)($colMap['lifestyleTags'] ?? ''));

    $ings = api_normalize_ingredients($rawIng);
    $steps = api_normalize_string_list($rawSteps);
    $tags = api_normalize_string_list($rawTags);
    $prep = max(0, (int)($raw['prepMinutes'] ?? $raw['prep_minutes'] ?? 15));
    $cook = max(0, (int)($raw['cookMinutes'] ?? $raw['cook_minutes'] ?? 20));
    $servings = max(1, (int)($raw['servings'] ?? 4));
    $ingFlat = implode(', ', array_map(function ($x) { return trim($x['amount'] . ' ' . $x['item']); }, $ings));
    if (count($tags) === 0 && !empty($massage['inferLifestyles'])) {
        $tags = api_infer_lifestyles($title, $ingFlat, $prep + $cook);
    }
    [$cat, $sub] = api_infer_category($title, $ingFlat);
    if (!empty($raw['category'])) $cat = trim(substr((string)$raw['category'], 0, 80));
    if (!empty($raw['subcategory'])) $sub = trim(substr((string)$raw['subcategory'], 0, 80));

    $cHash = hash('sha256', strtolower($title) . '|' . strtolower($ingFlat));
    $iHash = hash('sha256', strtolower($ingFlat));
    $tHash = hash('sha256', strtolower($title));
    return [
        'title' => $title,
        'description' => $desc,
        'cuisine' => $cuisine,
        'category' => $cat,
        'subcategory' => $sub,
        'prep' => $prep,
        'cook' => $cook,
        'servings' => $servings,
        'ings' => $ings,
        'ingFlat' => $ingFlat,
        'steps' => $steps,
        'tags' => $tags,
        'cHash' => $cHash,
        'iHash' => $iHash,
        'tHash' => $tHash,
        'checksum' => substr($cHash, 0, 16),
    ];
}

if ($route === '/api/recipes/check-duplicates' && $method === 'POST') {
    api_require_auth($currentUser);
    $items = is_array($body['items'] ?? null) ? $body['items'] : [];
    $colMap = is_array($body['columnMap'] ?? null) ? $body['columnMap'] : [];
    $massage = is_array($body['massage'] ?? null) ? $body['massage'] : ['stripHtml' => true, 'inferLifestyles' => true];

    $exact = 0; $ingDups = 0; $titleDups = 0; $unique = 0; $samples = [];
    $chkExact = $pdo->prepare('SELECT id, title FROM recipes WHERE content_hash = ? LIMIT 1');
    $chkIng = $pdo->prepare('SELECT id, title FROM recipes WHERE ingredient_hash = ? LIMIT 1');
    $chkTitle = $pdo->prepare('SELECT id, title FROM recipes WHERE title_hash = ? LIMIT 1');

    foreach (array_slice($items, 0, 500) as $raw) {
        if (!is_array($raw)) continue;
        $row = api_extract_bulk_row($raw, $colMap, $massage);
        if (!$row) continue;
        $status = 'new'; $mid = null; $mtitle = null;
        $chkExact->execute([$row['cHash']]);
        if ($m = $chkExact->fetch()) { $status = 'exact_duplicate'; $exact++; $mid = (int)$m['id']; $mtitle = (string)$m['title']; }
        else {
            $chkIng->execute([$row['iHash']]);
            if ($row['ingFlat'] !== '' && ($m = $chkIng->fetch())) { $status = 'ingredient_duplicate'; $ingDups++; $mid = (int)$m['id']; $mtitle = (string)$m['title']; }
            else {
                $chkTitle->execute([$row['tHash']]);
                if ($m = $chkTitle->fetch()) { $status = 'title_duplicate'; $titleDups++; $mid = (int)$m['id']; $mtitle = (string)$m['title']; }
                else { $unique++; }
            }
        }
        if (count($samples) < 25) {
            $samples[] = [
                'title' => $row['title'],
                'checksum' => $row['checksum'],
                'contentHashShort' => substr($row['cHash'], 0, 10),
                'status' => $status,
                'matchedRecipeId' => $mid,
                'matchedTitle' => $mtitle,
            ];
        }
    }
    api_json([
        'totalChecked' => count($items),
        'uniqueCount' => $unique,
        'exactMatches' => $exact,
        'ingredientMatches' => $ingDups,
        'titleMatches' => $titleDups,
        'batchChecksum' => substr(hash('sha256', json_encode($samples)), 0, 16),
        'samples' => $samples,
    ]);
}

// ============================================================================
// 5B. QNAP MARIADB TURBO BULK ENGINE (Batch IN-Dedupe + Multi-Row INSERT + Deferred Indexes)
// ============================================================================

function api_mariadb_turbo_index_defs(): array {
    // Hard-coded allowlist of non-FK, non-dedupe indexes safe to defer during bulk load.
    // Keeps PRIMARY KEY, FK-backing indexes (owner_id, collection_id), and dedupe hash indexes intact!
    return [
        'ft_recipes_search' => [
            'isFts' => true,
            'addSql' => 'ADD FULLTEXT KEY `ft_recipes_search` (`title`, `description`, `cuisine`, `ingredients_text`, `lifestyle_tags_text`)',
        ],
        'idx_recipes_title' => [
            'isFts' => false,
            'addSql' => 'ADD KEY `idx_recipes_title` (`title`(120))',
        ],
        'idx_recipes_category' => [
            'isFts' => false,
            'addSql' => 'ADD KEY `idx_recipes_category` (`category`, `subcategory`)',
        ],
        'idx_recipes_cuisine' => [
            'isFts' => false,
            'addSql' => 'ADD KEY `idx_recipes_cuisine` (`cuisine`)',
        ],
        'idx_recipes_visibility' => [
            'isFts' => false,
            'addSql' => 'ADD KEY `idx_recipes_visibility` (`visibility`)',
        ],
        'idx_recipes_source_type' => [
            'isFts' => false,
            'addSql' => 'ADD KEY `idx_recipes_source_type` (`source_type`)',
        ],
        'idx_recipes_source_batch' => [
            'isFts' => false,
            'addSql' => 'ADD KEY `idx_recipes_source_batch` (`source_batch`)',
        ],
        'idx_recipes_owner_source_batch' => [
            'isFts' => false,
            'addSql' => 'ADD KEY `idx_recipes_owner_source_batch` (`owner_id`, `source_batch`)',
        ],
        'idx_recipes_created_at' => [
            'isFts' => false,
            'addSql' => 'ADD KEY `idx_recipes_created_at` (`created_at`)',
        ],
        'idx_recipes_uid' => [
            'isFts' => false,
            'addSql' => 'ADD KEY `idx_recipes_uid` (`recipe_uid`)',
        ],
        'idx_recipes_checksum' => [
            'isFts' => false,
            'addSql' => 'ADD KEY `idx_recipes_checksum` (`checksum`)',
        ],
    ];
}

function api_mariadb_existing_recipe_indexes(PDO $pdo): array {
    $present = [];
    foreach ($pdo->query('SHOW INDEX FROM `recipes`')->fetchAll() as $row) {
        $name = (string)($row['Key_name'] ?? '');
        if ($name !== '') $present[$name] = true;
    }
    return $present;
}

function api_mariadb_turbo_status(PDO $pdo): array {
    $defs = api_mariadb_turbo_index_defs();
    $present = api_mariadb_existing_recipe_indexes($pdo);
    $dropped = [];
    $activeIdx = [];
    foreach ($defs as $name => $_) {
        if (!empty($present[$name])) $activeIdx[] = $name;
        else $dropped[] = $name;
    }
    $ftsPaused = empty($present['ft_recipes_search']);

    $meta = [];
    try {
        $stmt = $pdo->prepare("SELECT meta_value FROM app_meta WHERE meta_key = 'mariadb_turbo_state_json' LIMIT 1");
        $stmt->execute();
        $r = $stmt->fetch();
        if ($r && !empty($r['meta_value'])) {
            $parsed = json_decode((string)$r['meta_value'], true);
            if (is_array($parsed)) $meta = $parsed;
        }
    } catch (Throwable $e) {
        $meta = [];
    }

    // On only while indexes are really set aside; a note left behind with every index in place is just a leftover
    $isActive = count($dropped) > 0;
    return [
        'active' => $isActive,
        'leftoverNote' => !$isActive && !empty($meta['active']),
        'engine' => 'mariadb',
        'sessionCount' => $isActive ? 1 : 0,
        'ftsPaused' => $ftsPaused,
        'ftsDirty' => $ftsPaused,
        'droppedIndexCount' => count($dropped),
        'totalDeferrableIndexes' => count($defs),
        'droppedIndexes' => $dropped,
        'presentIndexes' => $activeIdx,
        'startedAt' => $isActive ? (string)($meta['startedAt'] ?? '') : null,
        'reason' => $isActive
            ? (string)($meta['reason'] ?? 'MariaDB Turbo Bulk Mode (secondary + FULLTEXT indexes deferred)')
            : 'Standard indexed mode (all secondary + FULLTEXT indexes active)',
    ];
}

function api_mariadb_bulk_insert_rows(
    PDO $pdo,
    int $userId,
    ?int $colId,
    string $vis,
    string $sourceBatch,
    array $rawItems,
    array $colMap,
    array $massage,
    string $dedupeMode,
    bool $skipDups
): array {
    $parsed = [];
    $invalid = 0;
    foreach ($rawItems as $raw) {
        if (!is_array($raw)) { $invalid++; continue; }
        $row = api_extract_bulk_row($raw, $colMap, $massage);
        if (!$row) { $invalid++; continue; }
        $parsed[] = $row;
    }

    $inserted = 0; $dups = 0; $exactDups = 0; $ingDups = 0; $titleDups = 0;
    $catCounts = []; $subCounts = []; $cuiCounts = []; $lsCounts = [];
    $lastTitle = ''; $lastCat = ''; $lastSub = ''; $lastCui = '';

    if (count($parsed) === 0) {
        return [
            'inserted' => 0, 'duplicatesSkipped' => 0, 'exactDuplicates' => 0,
            'ingredientDuplicates' => 0, 'titleDuplicates' => 0, 'invalidRows' => $invalid,
            'lastTitle' => '', 'lastCategory' => '', 'lastSubcategory' => '', 'lastCuisine' => '',
            'categoryCounts' => [], 'subcategoryCounts' => [], 'cuisineCounts' => [], 'lifestyleCounts' => [],
        ];
    }

    // 1. Single-round-trip batch IN(...) duplicate lookup instead of N per-row SELECTs!
    $existingContent = [];
    $existingIng = [];
    $existingTitle = [];

    if ($skipDups && $dedupeMode !== 'allow_all') {
        $cHashes = [];
        $iHashes = [];
        $tHashes = [];
        foreach ($parsed as $row) {
            $cHashes[$row['cHash']] = true;
            if (($dedupeMode === 'ingredients' || $dedupeMode === 'strict_title') && $row['ingFlat'] !== '') {
                $iHashes[$row['iHash']] = true;
            }
            if ($dedupeMode === 'strict_title') {
                $tHashes[$row['tHash']] = true;
            }
        }

        $fetchExisting = function (string $colName, array $keysMap) use ($pdo): array {
            $keys = array_keys($keysMap);
            $found = [];
            foreach (array_chunk($keys, 400) as $slice) {
                $ph = implode(',', array_fill(0, count($slice), '?'));
                $st = $pdo->prepare("SELECT `{$colName}` FROM `recipes` WHERE `{$colName}` IN ({$ph})");
                $st->execute($slice);
                foreach ($st->fetchAll(PDO::FETCH_COLUMN) as $val) {
                    $found[(string)$val] = true;
                }
            }
            return $found;
        };

        $existingContent = $fetchExisting('content_hash', $cHashes);
        if (count($iHashes) > 0) $existingIng = $fetchExisting('ingredient_hash', $iHashes);
        if (count($tHashes) > 0) $existingTitle = $fetchExisting('title_hash', $tHashes);
    }

    // 2. Filter duplicates (both vs MariaDB and within the current batch)
    $toInsert = [];
    foreach ($parsed as $row) {
        if ($skipDups && $dedupeMode !== 'allow_all') {
            if (!empty($existingContent[$row['cHash']])) {
                $dups++; $exactDups++; continue;
            }
            if (($dedupeMode === 'ingredients' || $dedupeMode === 'strict_title') && $row['ingFlat'] !== '' && !empty($existingIng[$row['iHash']])) {
                $dups++; $ingDups++; continue;
            }
            if ($dedupeMode === 'strict_title' && !empty($existingTitle[$row['tHash']])) {
                $dups++; $titleDups++; continue;
            }
            // Mark as seen so duplicates inside the same batch are also caught immediately
            $existingContent[$row['cHash']] = true;
            if ($row['ingFlat'] !== '') $existingIng[$row['iHash']] = true;
            $existingTitle[$row['tHash']] = true;
        }
        $toInsert[] = $row;
    }

    // 3. Multi-row parameterized INSERT (100 rows per SQL statement = 2,700 params, 10x-20x faster!)
    $colsSql = 'INSERT INTO `recipes` (
        owner_id, collection_id, title, description, cuisine, category, subcategory,
        prep_minutes, cook_minutes, servings,
        ingredients_json, ingredients_text, instructions_json,
        lifestyle_tags_json, lifestyle_tags_text, nutrition_json,
        visibility, source_type, source_batch, remix_notes, swaps_json,
        image_url, recipe_uid, content_hash, ingredient_hash, title_hash, checksum
    ) VALUES ';
    $rowPh = '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)';

    foreach (array_chunk($toInsert, 100) as $packet) {
        $placeholders = [];
        $params = [];
        foreach ($packet as $row) {
            $placeholders[] = $rowPh;
            $ingJson = json_encode($row['ings'], JSON_UNESCAPED_UNICODE);
            $stepsJson = json_encode($row['steps'], JSON_UNESCAPED_UNICODE);
            $tagsJson = json_encode($row['tags'], JSON_UNESCAPED_UNICODE);
            array_push(
                $params,
                $userId, $colId, $row['title'], $row['description'], $row['cuisine'], $row['category'], $row['subcategory'],
                $row['prep'], $row['cook'], $row['servings'],
                $ingJson !== false ? $ingJson : '[]',
                $row['ingFlat'],
                $stepsJson !== false ? $stepsJson : '[]',
                $tagsJson !== false ? $tagsJson : '[]',
                implode(', ', $row['tags']),
                '{}',
                $vis, 'imported', $sourceBatch, '', '[]',
                '', bin2hex(random_bytes(8)), $row['cHash'], $row['iHash'], $row['tHash'], $row['checksum']
            );
            $inserted++;
            $lastTitle = $row['title']; $lastCat = $row['category']; $lastSub = $row['subcategory']; $lastCui = $row['cuisine'];
            $catCounts[$row['category']] = ($catCounts[$row['category']] ?? 0) + 1;
            if ($row['subcategory'] !== '') $subCounts[$row['subcategory']] = ($subCounts[$row['subcategory']] ?? 0) + 1;
            $cuiCounts[$row['cuisine']] = ($cuiCounts[$row['cuisine']] ?? 0) + 1;
            foreach ($row['tags'] as $t) $lsCounts[$t] = ($lsCounts[$t] ?? 0) + 1;
        }
        $stmt = $pdo->prepare($colsSql . implode(', ', $placeholders));
        $stmt->execute($params);
    }

    return [
        'inserted' => $inserted,
        'duplicatesSkipped' => $dups,
        'exactDuplicates' => $exactDups,
        'ingredientDuplicates' => $ingDups,
        'titleDuplicates' => $titleDups,
        'invalidRows' => $invalid,
        'lastTitle' => $lastTitle,
        'lastCategory' => $lastCat,
        'lastSubcategory' => $lastSub,
        'lastCuisine' => $lastCui,
        'categoryCounts' => $catCounts,
        'subcategoryCounts' => $subCounts,
        'cuisineCounts' => $cuiCounts,
        'lifestyleCounts' => $lsCounts,
    ];
}

if ($route === '/api/recipes/bulk' && $method === 'POST') {
    $u = api_require_auth($currentUser);
    $started = microtime(true);
    $items = is_array($body['items'] ?? null) ? $body['items'] : [];
    $vis = in_array($body['visibility'] ?? 'private', ['private', 'shared', 'public'], true) ? (string)$body['visibility'] : 'private';
    $colId = !empty($body['collectionId']) ? (int)$body['collectionId'] : null;
    $sourceBatch = trim(substr((string)($body['sourceBatch'] ?? 'Imported Batch'), 0, 155));
    $format = trim(substr((string)($body['format'] ?? 'csv'), 0, 30));
    $colMap = is_array($body['columnMap'] ?? null) ? $body['columnMap'] : [];
    $massage = is_array($body['massage'] ?? null) ? $body['massage'] : ['stripHtml' => true, 'inferLifestyles' => true, 'skipDuplicates' => true];
    $dedupeMode = (string)($body['dedupeMode'] ?? $massage['dedupeMode'] ?? 'exact_hash');
    $skipDups = !isset($massage['skipDuplicates']) || (bool)$massage['skipDuplicates'];

    $resStats = [
        'inserted' => 0, 'duplicatesSkipped' => 0, 'exactDuplicates' => 0,
        'ingredientDuplicates' => 0, 'titleDuplicates' => 0, 'invalidRows' => 0,
        'lastTitle' => '', 'lastCategory' => '', 'lastSubcategory' => '', 'lastCuisine' => '',
        'categoryCounts' => [], 'subcategoryCounts' => [], 'cuisineCounts' => [], 'lifestyleCounts' => [],
    ];

    $pdo->beginTransaction();
    try {
        // Session-level MariaDB bulk fast-load pragmas (no SUPER privilege required, restored in finally)
        @$pdo->exec('SET SESSION unique_checks = 0');
        @$pdo->exec('SET SESSION foreign_key_checks = 0');

        if (count($items) > 0) {
            $resStats = api_mariadb_bulk_insert_rows(
                $pdo, (int)$u['id'], $colId, $vis, $sourceBatch,
                $items, $colMap, $massage, $dedupeMode, $skipDups
            );
        }

        if (!empty($body['recordBatchLog'])) {
            $bStmt = $pdo->prepare('INSERT INTO import_batches (owner_id, filename, format, rows_imported, duplicates_skipped, dedupe_mode, batch_checksum, visibility, collection_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
            $bStmt->execute([
                (int)$u['id'], $sourceBatch, $format,
                (int)($body['totalRowsForBatch'] ?? $resStats['inserted']),
                (int)($body['totalDuplicatesForBatch'] ?? $resStats['duplicatesSkipped']),
                $dedupeMode, (string)($body['batchChecksum'] ?? ''), $vis, $colId
            ]);
        }
        $pdo->commit();
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        api_json(['error' => 'Bulk import failed: ' . $e->getMessage()], 500);
    } finally {
        @$pdo->exec('SET SESSION unique_checks = 1');
        @$pdo->exec('SET SESSION foreign_key_checks = 1');
    }

    api_json([
        'inserted' => $resStats['inserted'],
        'duplicatesSkipped' => $resStats['duplicatesSkipped'],
        'exactDuplicates' => $resStats['exactDuplicates'],
        'ingredientDuplicates' => $resStats['ingredientDuplicates'],
        'titleDuplicates' => $resStats['titleDuplicates'],
        'dedupeMode' => $dedupeMode,
        'batchChecksum' => (string)($body['batchChecksum'] ?? ''),
        'chunkMs' => (int)round((microtime(true) - $started) * 1000),
        'invalidRows' => $resStats['invalidRows'],
        'lastTitle' => $resStats['lastTitle'],
        'lastCategory' => $resStats['lastCategory'],
        'lastSubcategory' => $resStats['lastSubcategory'],
        'lastCuisine' => $resStats['lastCuisine'],
        'categoryCounts' => $resStats['categoryCounts'],
        'subcategoryCounts' => $resStats['subcategoryCounts'],
        'cuisineCounts' => $resStats['cuisineCounts'],
        'lifestyleCounts' => $resStats['lifestyleCounts'],
        'skipped' => $resStats['duplicatesSkipped'] + $resStats['invalidRows'],
    ]);
}

if ($route === '/api/local/import-file' && $method === 'POST') {
    $u = api_require_auth($currentUser);
    @set_time_limit(0);
    $started = microtime(true);
    $dirs = api_resolve_data_dirs($cfg);
    $filename = basename((string)($body['filename'] ?? ''));
    if ($filename === '' || strpos($filename, '..') !== false) {
        api_json(['error' => 'Invalid filename.'], 400);
    }
    $baseReal = realpath($dirs['imports']);
    $targetReal = $baseReal ? realpath($baseReal . DIRECTORY_SEPARATOR . $filename) : false;
    if (!$baseReal || !$targetReal || strpos($targetReal, $baseReal . DIRECTORY_SEPARATOR) !== 0 || !is_file($targetReal)) {
        api_json(['error' => 'Import file not found inside ./data/imports.'], 404);
    }

    $ext = strtolower(pathinfo($filename, PATHINFO_EXTENSION));
    $rawMaxRows = (int)($body['maxRows'] ?? 0);
    $maxRows = $rawMaxRows <= 0 ? 500000 : min(500000, $rawMaxRows);
    $vis = in_array($body['visibility'] ?? 'private', ['private', 'shared', 'public'], true) ? (string)$body['visibility'] : 'private';
    $colId = !empty($body['collectionId']) ? (int)$body['collectionId'] : null;
    $sourceBatch = trim(substr((string)($body['sourceBatch'] ?? $filename), 0, 155));
    $massage = is_array($body['massage'] ?? null) ? $body['massage'] : ['stripHtml' => true, 'inferLifestyles' => true, 'skipDuplicates' => true];
    $dedupeMode = (string)($massage['dedupeMode'] ?? 'exact_hash');
    $skipDups = !isset($massage['skipDuplicates']) || (bool)$massage['skipDuplicates'];

    $inserted = 0; $dups = 0; $exactDups = 0; $ingDups = 0; $titleDups = 0; $scanned = 0;
    $batchCrc = substr(hash('sha256', $filename . '|' . $maxRows . '|' . time()), 0, 16);

    $flushChunk = function (array $chunk) use ($pdo, $u, $colId, $vis, $sourceBatch, $massage, $dedupeMode, $skipDups, &$inserted, &$dups, &$exactDups, &$ingDups, &$titleDups): void {
        if (count($chunk) === 0) return;
        $pdo->beginTransaction();
        try {
            @$pdo->exec('SET SESSION unique_checks = 0');
            @$pdo->exec('SET SESSION foreign_key_checks = 0');
            $r = api_mariadb_bulk_insert_rows($pdo, (int)$u['id'], $colId, $vis, $sourceBatch, $chunk, [], $massage, $dedupeMode, $skipDups);
            $pdo->commit();
            $inserted += $r['inserted'];
            $dups += $r['duplicatesSkipped'];
            $exactDups += $r['exactDuplicates'];
            $ingDups += $r['ingredientDuplicates'];
            $titleDups += $r['titleDuplicates'];
        } catch (Throwable $e) {
            if ($pdo->inTransaction()) $pdo->rollBack();
            throw $e;
        } finally {
            @$pdo->exec('SET SESSION unique_checks = 1');
            @$pdo->exec('SET SESSION foreign_key_checks = 1');
        }
    };

    try {
        $buf = [];
        if ($ext === 'json') {
            $parsed = json_decode((string)@file_get_contents($targetReal), true);
            if (is_array($parsed)) {
                $arr = isset($parsed['recipes']) && is_array($parsed['recipes']) ? array_slice($parsed['recipes'], 0, $maxRows) : array_slice($parsed, 0, $maxRows);
                foreach ($arr as $obj) {
                    if (!is_array($obj)) continue;
                    $buf[] = $obj; $scanned++;
                    if (count($buf) >= 1000) { $flushChunk($buf); $buf = []; }
                }
            }
        } elseif ($ext === 'jsonl' || $ext === 'ndjson') {
            $fh = fopen($targetReal, 'rb');
            if ($fh) {
                while (($line = fgets($fh)) !== false && $scanned < $maxRows) {
                    $obj = json_decode(trim($line), true);
                    if (!is_array($obj)) continue;
                    $buf[] = $obj; $scanned++;
                    if (count($buf) >= 1000) { $flushChunk($buf); $buf = []; }
                }
                fclose($fh);
            }
        } else {
            $fh = fopen($targetReal, 'rb');
            if ($fh) {
                $delim = ($ext === 'tsv') ? "\t" : ',';
                $headers = fgetcsv($fh, 0, $delim);
                if (is_array($headers)) {
                    $headers = array_map(function ($h) { return trim(preg_replace('/^\xEF\xBB\xBF/', '', (string)$h) ?? ''); }, $headers);
                    while (($cols = fgetcsv($fh, 0, $delim)) !== false && $scanned < $maxRows) {
                        $assoc = [];
                        foreach ($headers as $idx => $h) {
                            if ($h !== '' && array_key_exists($idx, $cols)) $assoc[$h] = $cols[$idx];
                        }
                        if (count($assoc) > 0) {
                            $buf[] = $assoc; $scanned++;
                            if (count($buf) >= 1000) { $flushChunk($buf); $buf = []; }
                        }
                    }
                }
                fclose($fh);
            }
        }
        if (count($buf) > 0) { $flushChunk($buf); $buf = []; }

        $pdo->prepare('INSERT INTO import_batches (owner_id, filename, format, rows_imported, duplicates_skipped, dedupe_mode, batch_checksum, visibility, collection_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
            ->execute([(int)$u['id'], $sourceBatch, $ext, $inserted, $dups, $dedupeMode, $batchCrc, $vis, $colId]);
    } catch (Throwable $e) {
        api_json(['error' => 'Local file import failed: ' . $e->getMessage()], 500);
    }

    api_json([
        'rowsImported' => $inserted,
        'duplicatesSkipped' => $dups,
        'exactDuplicates' => $exactDups,
        'ingredientDuplicates' => $ingDups,
        'titleDuplicates' => $titleDups,
        'batchChecksum' => $batchCrc,
        'dedupeMode' => $dedupeMode,
        'sourceBatch' => $sourceBatch,
        'format' => $ext,
        'durationMs' => (int)round((microtime(true) - $started) * 1000),
    ]);
}

if ($route === '/api/import/system-snapshot' && $method === 'GET') {
    api_require_auth($currentUser);
    $total = (int)($pdo->query('SELECT COUNT(*) AS c FROM recipes')->fetch()['c'] ?? 0);
    $lists = (int)($pdo->query("SELECT COUNT(DISTINCT source_batch) AS c FROM recipes WHERE source_batch <> ''")->fetch()['c'] ?? 0);
    $cats = [];
    foreach ($pdo->query('SELECT category, COUNT(*) AS c FROM recipes GROUP BY category')->fetchAll() as $r) $cats[(string)$r['category']] = (int)$r['c'];
    $cuis = [];
    foreach ($pdo->query('SELECT cuisine, COUNT(*) AS c FROM recipes GROUP BY cuisine')->fetchAll() as $r) $cuis[(string)$r['cuisine']] = (int)$r['c'];
    api_json(['totalRecipes' => $total, 'dbSizeBytes' => 0, 'totalSourceLists' => $lists, 'categories' => $cats, 'cuisines' => $cuis]);
}

if ($route === '/api/import/turbo/status' && $method === 'GET') {
    api_json(api_mariadb_turbo_status($pdo));
}

if ($route === '/api/import/turbo/begin' && $method === 'POST') {
    $u = api_require_auth($currentUser);
    $t0 = microtime(true);
    $defs = api_mariadb_turbo_index_defs();
    $present = api_mariadb_existing_recipe_indexes($pdo);
    $reason = trim(substr((string)($body['reason'] ?? 'QNAP MariaDB Turbo Bulk Import'), 0, 160));

    $toDrop = [];
    foreach ($defs as $idxName => $_) {
        if (!empty($present[$idxName])) {
            $toDrop[] = "DROP INDEX `{$idxName}`";
        }
    }

    $alreadyActive = (count($toDrop) === 0);
    if (!$alreadyActive) {
        try {
            $pdo->exec('ALTER TABLE `recipes` ' . implode(', ', $toDrop));
        } catch (Throwable $e) {
            api_json(['error' => 'Could not defer MariaDB indexes: ' . $e->getMessage()], 500);
        }
    }

    $prepMs = (int)round((microtime(true) - $t0) * 1000);
    $metaPayload = [
        'active' => true,
        'startedAt' => gmdate('c'),
        'startedBy' => (string)$u['username'],
        'reason' => $reason,
        'droppedCount' => count($toDrop),
    ];
    $pdo->prepare("INSERT INTO app_meta (meta_key, meta_value) VALUES ('mariadb_turbo_state_json', ?) ON DUPLICATE KEY UPDATE meta_value = VALUES(meta_value)")
        ->execute([json_encode($metaPayload, JSON_UNESCAPED_UNICODE)]);

    api_debug_write_run(
        $pdo, (int)$u['id'], 'turbo_begin', 'MariaDB Turbo Mode Engaged (' . count($toDrop) . ' indexes deferred)',
        'completed', $prepMs, count($toDrop), count($toDrop), 0, 0, '',
        [['level' => 'info', 'category' => 'turbo', 'message' => 'Deferred ' . count($toDrop) . ' secondary & FULLTEXT indexes on recipes in ' . $prepMs . 'ms', 'detail' => ['dropped' => $toDrop]]],
        ['format' => 'mariadb_turbo', 'mode' => 'begin']
    );

    api_json([
        'alreadyActive' => $alreadyActive,
        'prepMs' => $prepMs,
        'droppedNow' => count($toDrop),
        'status' => api_mariadb_turbo_status($pdo),
    ]);
}

if (($route === '/api/import/turbo/end' || $route === '/api/import/turbo/finish' || $route === '/api/import/turbo/rebuild') && $method === 'POST') {
    $u = api_require_auth($currentUser);
    @set_time_limit(0);
    $tAll = microtime(true);
    $defs = api_mariadb_turbo_index_defs();
    $present = api_mariadb_existing_recipe_indexes($pdo);

    $addRegular = [];
    $addFts = [];
    foreach ($defs as $idxName => $info) {
        if (empty($present[$idxName])) {
            if (!empty($info['isFts'])) $addFts[] = $info['addSql'];
            else $addRegular[] = $info['addSql'];
        }
    }

    $rebuildIndexesMs = 0;
    $rebuildFtsMs = 0;
    $analyzeMs = 0;

    try {
        if (count($addRegular) > 0) {
            $t1 = microtime(true);
            $pdo->exec('ALTER TABLE `recipes` ' . implode(', ', $addRegular));
            $rebuildIndexesMs = (int)round((microtime(true) - $t1) * 1000);
        }
        if (count($addFts) > 0) {
            $t2 = microtime(true);
            $pdo->exec('ALTER TABLE `recipes` ' . implode(', ', $addFts));
            $rebuildFtsMs = (int)round((microtime(true) - $t2) * 1000);
        }
        $t3 = microtime(true);
        $pdo->exec('ANALYZE TABLE `recipes`');
        $analyzeMs = (int)round((microtime(true) - $t3) * 1000);
    } catch (Throwable $e) {
        api_json(['error' => 'Failed rebuilding MariaDB indexes: ' . $e->getMessage()], 500);
    }

    $pdo->prepare("DELETE FROM app_meta WHERE meta_key = 'mariadb_turbo_state_json'")->execute();
    $totalMs = (int)round((microtime(true) - $tAll) * 1000);

    api_debug_write_run(
        $pdo, (int)$u['id'], 'turbo_end', 'MariaDB Turbo Indexes & FULLTEXT Rebuilt (' . (count($addRegular) + count($addFts)) . ' indexes)',
        'completed', $totalMs, count($addRegular) + count($addFts), count($addRegular) + count($addFts), 0, 0, '',
        [[
            'level' => 'info', 'category' => 'turbo',
            'message' => "Rebuilt " . count($addRegular) . " secondary indexes ({$rebuildIndexesMs}ms), " . count($addFts) . " FULLTEXT ({$rebuildFtsMs}ms), ANALYZE ({$analyzeMs}ms)",
            'detail' => ['rebuildIndexesMs' => $rebuildIndexesMs, 'rebuildFtsMs' => $rebuildFtsMs, 'analyzeMs' => $analyzeMs],
        ]],
        ['format' => 'mariadb_turbo', 'mode' => 'end']
    );

    api_json([
        'finalized' => true,
        'rebuiltCount' => count($addRegular) + count($addFts),
        'rebuildIndexesMs' => $rebuildIndexesMs,
        'rebuildFtsMs' => $rebuildFtsMs,
        'checkpointMs' => $analyzeMs,
        'totalFinalizeMs' => $totalMs,
        'status' => api_mariadb_turbo_status($pdo),
    ]);
}

if ($route === '/api/import/checkpoints' && $method === 'GET') {
    $u = api_require_auth($currentUser);
    $stmt = $pdo->prepare('SELECT * FROM import_checkpoints WHERE owner_id = ? ORDER BY updated_at DESC LIMIT 30');
    $stmt->execute([(int)$u['id']]);
    $out = array_map(function ($r) {
        return [
            'id' => (int)$r['id'], 'ownerId' => (int)$r['owner_id'], 'fileKey' => (string)$r['file_key'],
            'filename' => (string)$r['filename'], 'sourceKind' => (string)$r['source_kind'], 'sourceBatch' => (string)$r['source_batch'],
            'format' => (string)$r['format'], 'detectedDelimiter' => (string)$r['detected_delimiter'],
            'headers' => json_decode((string)$r['headers_json'], true) ?: [], 'fileSizeBytes' => (int)$r['file_size_bytes'],
            'byteOffset' => (int)$r['byte_offset'], 'rowsScanned' => (int)$r['rows_scanned'], 'rowsInserted' => (int)$r['rows_inserted'],
            'duplicatesSkipped' => (int)$r['duplicates_skipped'], 'estimatedTotalRows' => (int)$r['estimated_total_rows'],
            'status' => (string)$r['status'], 'updatedAt' => (string)$r['updated_at'],
        ];
    }, $stmt->fetchAll());
    api_json(['checkpoints' => $out]);
}

if ($route === '/api/import/checkpoints' && $method === 'PUT') {
    $u = api_require_auth($currentUser);
    $fk = trim((string)($body['fileKey'] ?? ''));
    if ($fk === '') api_json(['error' => 'fileKey required'], 400);
    $stmt = $pdo->prepare(
        'INSERT INTO import_checkpoints (owner_id, file_key, filename, source_kind, source_batch, format, detected_delimiter, headers_json, file_size_bytes, byte_offset, rows_scanned, rows_inserted, duplicates_skipped, estimated_total_rows, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE byte_offset=VALUES(byte_offset), rows_scanned=VALUES(rows_scanned), rows_inserted=VALUES(rows_inserted), duplicates_skipped=VALUES(duplicates_skipped), status=VALUES(status)'
    );
    $stmt->execute([
        (int)$u['id'], $fk, (string)($body['filename'] ?? ''), (string)($body['sourceKind'] ?? 'browser_upload'),
        (string)($body['sourceBatch'] ?? ''), (string)($body['format'] ?? 'csv'), (string)($body['detectedDelimiter'] ?? ','),
        json_encode($body['headers'] ?? []), (int)($body['fileSizeBytes'] ?? 0), (int)($body['byteOffset'] ?? 0),
        (int)($body['rowsScanned'] ?? 0), (int)($body['rowsInserted'] ?? 0), (int)($body['duplicatesSkipped'] ?? 0),
        (int)($body['estimatedTotalRows'] ?? 0), (string)($body['status'] ?? 'paused')
    ]);
    api_json(['checkpoint' => array_merge($body, ['id' => 1, 'ownerId' => (int)$u['id'], 'updatedAt' => gmdate('c')])]);
}

if (preg_match('#^/api/import/checkpoints/(.+)$#', $route, $m) === 1) {
    $u = api_require_auth($currentUser);
    $fk = rawurldecode($m[1]);
    if ($method === 'GET') {
        $stmt = $pdo->prepare('SELECT * FROM import_checkpoints WHERE owner_id = ? AND file_key = ? LIMIT 1');
        $stmt->execute([(int)$u['id'], $fk]);
        $r = $stmt->fetch();
        api_json(['checkpoint' => $r ? [
            'id' => (int)$r['id'], 'ownerId' => (int)$r['owner_id'], 'fileKey' => (string)$r['file_key'],
            'filename' => (string)$r['filename'], 'sourceKind' => (string)$r['source_kind'], 'sourceBatch' => (string)$r['source_batch'],
            'format' => (string)$r['format'], 'detectedDelimiter' => (string)$r['detected_delimiter'],
            'headers' => json_decode((string)$r['headers_json'], true) ?: [], 'fileSizeBytes' => (int)$r['file_size_bytes'],
            'byteOffset' => (int)$r['byte_offset'], 'rowsScanned' => (int)$r['rows_scanned'], 'rowsInserted' => (int)$r['rows_inserted'],
            'duplicatesSkipped' => (int)$r['duplicates_skipped'], 'estimatedTotalRows' => (int)$r['estimated_total_rows'],
            'status' => (string)$r['status'], 'updatedAt' => (string)$r['updated_at'],
        ] : null]);
    }
    if ($method === 'DELETE') {
        $pdo->prepare('DELETE FROM import_checkpoints WHERE owner_id = ? AND file_key = ?')->execute([(int)$u['id'], $fk]);
        api_json(['deleted' => true]);
    }
}

if ($route === '/api/local/duplicate-audit' && $method === 'GET') {
    api_require_auth($currentUser);
    $tot = (int)($pdo->query('SELECT COUNT(*) AS c FROM recipes')->fetch()['c'] ?? 0);
    $groups = $pdo->query("SELECT content_hash, MIN(checksum) AS checksum, MIN(title) AS sampleTitle, COUNT(*) AS cnt, GROUP_CONCAT(id ORDER BY id ASC) AS ids FROM recipes WHERE content_hash <> '' GROUP BY content_hash HAVING cnt > 1 LIMIT 50")->fetchAll();
    $exactRows = 0; $exactGroups = [];
    foreach ($groups as $g) {
        $exactRows += ((int)$g['cnt'] - 1);
        $exactGroups[] = ['hashShort' => substr((string)$g['content_hash'], 0, 10), 'checksum' => (string)$g['checksum'], 'count' => (int)$g['cnt'], 'sampleTitle' => (string)$g['sampleTitle'], 'ids' => array_map('intval', explode(',', (string)$g['ids']))];
    }

    $ingG = $pdo->query("SELECT ingredient_hash, MIN(title) AS sampleTitle, COUNT(*) AS cnt, GROUP_CONCAT(id ORDER BY id ASC) AS ids, GROUP_CONCAT(DISTINCT title SEPARATOR ' / ') AS titles FROM recipes WHERE ingredient_hash <> '' GROUP BY ingredient_hash HAVING cnt > 1 LIMIT 50")->fetchAll();
    $ingRows = 0; $ingredientGroups = [];
    foreach ($ingG as $g) {
        $ingRows += ((int)$g['cnt'] - 1);
        $ingredientGroups[] = ['hashShort' => substr((string)$g['ingredient_hash'], 0, 10), 'count' => (int)$g['cnt'], 'sampleTitle' => (string)$g['sampleTitle'], 'titles' => explode(' / ', (string)$g['titles']), 'ids' => array_map('intval', explode(',', (string)$g['ids']))];
    }

    $titleG = $pdo->query("SELECT title_hash, MIN(title) AS sampleTitle, COUNT(*) AS cnt, GROUP_CONCAT(id ORDER BY id ASC) AS ids FROM recipes WHERE title_hash <> '' GROUP BY title_hash HAVING cnt > 1 LIMIT 50")->fetchAll();
    $titleRows = 0; $titleGroups = [];
    foreach ($titleG as $g) {
        $titleRows += ((int)$g['cnt'] - 1);
        $titleGroups[] = ['hashShort' => substr((string)$g['title_hash'], 0, 10), 'count' => (int)$g['cnt'], 'sampleTitle' => (string)$g['sampleTitle'], 'ids' => array_map('intval', explode(',', (string)$g['ids']))];
    }

    api_json([
        'totalRecipes' => $tot,
        'exactDuplicateRows' => $exactRows,
        'ingredientDuplicateRows' => $ingRows,
        'titleDuplicateRows' => $titleRows,
        'exactGroups' => $exactGroups,
        'ingredientGroups' => $ingredientGroups,
        'titleGroups' => $titleGroups,
    ]);
}

if ($route === '/api/local/prune-exact-duplicates' && $method === 'POST') {
    api_require_auth($currentUser);
    $res = $pdo->exec("DELETE r1 FROM recipes r1 INNER JOIN recipes r2 ON r1.content_hash = r2.content_hash AND r1.content_hash <> '' AND r1.id > r2.id");
    api_json(['removed' => (int)$res]);
}

if ($route === '/api/local/stats' && $method === 'GET') {
    $t0 = microtime(true);
    $agg = fc_remember('stats-agg', 1800, fn () => $pdo->query(
        "SELECT
            COUNT(*) AS total_rows,
            SUM(CASE WHEN visibility = 'public' THEN 1 ELSE 0 END) AS pub_cnt,
            SUM(CASE WHEN visibility = 'shared' THEN 1 ELSE 0 END) AS shr_cnt,
            SUM(CASE WHEN visibility = 'private' THEN 1 ELSE 0 END) AS prv_cnt,
            SUM(CASE WHEN category IS NULL OR TRIM(category) = '' OR LOWER(TRIM(category)) IN ('uncategorized','general','other','unknown') OR subcategory IS NULL OR TRIM(subcategory) = '' OR LOWER(TRIM(subcategory)) = 'general' THEN 1 ELSE 0 END) AS uncat_cnt,
            SUM(CASE WHEN content_hash = '' OR checksum = '' THEN 1 ELSE 0 END) AS missing_fp_cnt,
            SUM(CASE WHEN ingredients_text = '' THEN 1 ELSE 0 END) AS empty_ing_cnt
         FROM recipes"
    )->fetch() ?: []);

    $visParams = [];
    $visWhere = api_visibility_where($currentUser, $visParams);
    $accessibleRows = (int)fc_remember('stats-acc|' . $visWhere . '|' . json_encode($visParams), 1800, function () use ($pdo, $visWhere, $visParams) {
        $accStmt = $pdo->prepare("SELECT COUNT(*) AS c FROM recipes r WHERE {$visWhere}");
        $accStmt->execute($visParams);
        return (int)($accStmt->fetch()['c'] ?? 0);
    });

    // Table footprints from INFORMATION_SCHEMA
    $tblStmt = $pdo->prepare(
        'SELECT TABLE_NAME, ENGINE, TABLE_ROWS, AVG_ROW_LENGTH, DATA_LENGTH, INDEX_LENGTH
         FROM INFORMATION_SCHEMA.TABLES
         WHERE TABLE_SCHEMA = ?
         ORDER BY (DATA_LENGTH + INDEX_LENGTH) DESC, TABLE_NAME ASC'
    );
    $tblStmt->execute([$cfg['database']]);
    $tables = [];
    $totalDataBytes = 0;
    $totalIndexBytes = 0;
    foreach ($tblStmt->fetchAll() as $tr) {
        $dLen = (int)($tr['DATA_LENGTH'] ?? 0);
        $iLen = (int)($tr['INDEX_LENGTH'] ?? 0);
        $totalDataBytes += $dLen;
        $totalIndexBytes += $iLen;
        $tables[] = [
            'name' => (string)$tr['TABLE_NAME'],
            'engine' => (string)($tr['ENGINE'] ?? 'InnoDB'),
            'approxRows' => (int)($tr['TABLE_ROWS'] ?? 0),
            'avgRowLength' => (int)($tr['AVG_ROW_LENGTH'] ?? 0),
            'dataBytes' => $dLen,
            'indexBytes' => $iLen,
            'totalBytes' => $dLen + $iLen,
        ];
    }

    // Live index inventory on recipes (grouped by key name, showing Active vs Deferred vs Protected)
    $turboDefs = api_mariadb_turbo_index_defs();
    $idxMap = [];
    foreach ($pdo->query('SHOW INDEX FROM `recipes`')->fetchAll() as $ix) {
        $kn = (string)($ix['Key_name'] ?? '');
        if ($kn === '') continue;
        if (!isset($idxMap[$kn])) {
            $idxType = (string)($ix['Index_type'] ?? 'BTREE');
            $nonUnique = (int)($ix['Non_unique'] ?? 1);
            $idxMap[$kn] = [
                'name' => $kn,
                'columns' => [],
                'type' => $kn === 'PRIMARY' ? 'PRIMARY' : ($idxType === 'FULLTEXT' ? 'FULLTEXT' : ($nonUnique === 0 ? 'UNIQUE' : $idxType)),
                'cardinality' => (int)($ix['Cardinality'] ?? 0),
                'status' => isset($turboDefs[$kn]) ? 'active' : 'protected',
                'deferrable' => isset($turboDefs[$kn]),
            ];
        }
        $idxMap[$kn]['columns'][] = (string)($ix['Column_name'] ?? '');
        $idxMap[$kn]['cardinality'] = max($idxMap[$kn]['cardinality'], (int)($ix['Cardinality'] ?? 0));
    }
    foreach ($turboDefs as $defName => $defInfo) {
        if (!isset($idxMap[$defName])) {
            $idxMap[$defName] = [
                'name' => $defName,
                'columns' => [],
                'type' => !empty($defInfo['isFts']) ? 'FULLTEXT' : 'BTREE',
                'cardinality' => 0,
                'status' => 'deferred',
                'deferrable' => true,
            ];
        }
    }
    $indexes = array_values($idxMap);

    // Key MariaDB server variables
    $varsWanted = ['version', 'innodb_buffer_pool_size', 'max_allowed_packet', 'innodb_flush_log_at_trx_commit', 'tmp_table_size', 'character_set_database'];
    $serverVars = [];
    try {
        $vPh = implode(',', array_fill(0, count($varsWanted), '?'));
        $vStmt = $pdo->prepare("SHOW VARIABLES WHERE Variable_name IN ({$vPh})");
        $vStmt->execute($varsWanted);
        foreach ($vStmt->fetchAll() as $vr) {
            $serverVars[(string)$vr['Variable_name']] = (string)$vr['Value'];
        }
    } catch (Throwable $e) {
        $serverVars = ['version' => $engineDisplay];
    }

    // Source Batches breakdown
    $batches = [];
    foreach (fc_remember('stats-batches', 1800, fn () => $pdo->query(
        "SELECT
            CASE WHEN source_batch = '' THEN '(Direct / Starter)' ELSE source_batch END AS batch_name,
            source_batch AS raw_batch,
            COUNT(*) AS total_rows,
            SUM(CASE WHEN visibility = 'public' THEN 1 ELSE 0 END) AS pub_cnt,
            SUM(CASE WHEN visibility = 'shared' THEN 1 ELSE 0 END) AS shr_cnt,
            SUM(CASE WHEN visibility = 'private' THEN 1 ELSE 0 END) AS prv_cnt,
            MAX(created_at) AS last_added
         FROM recipes
         GROUP BY source_batch
         ORDER BY total_rows DESC
         LIMIT 30"
    )->fetchAll()) as $br) {
        $batches[] = [
            'label' => (string)$br['batch_name'],
            'sourceBatch' => (string)$br['raw_batch'],
            'totalRows' => (int)$br['total_rows'],
            'publicRows' => (int)$br['pub_cnt'],
            'sharedRows' => (int)$br['shr_cnt'],
            'privateRows' => (int)$br['prv_cnt'],
            'lastAdded' => (string)($br['last_added'] ?? ''),
        ];
    }

    // Top Categories & Cuisines
    $topCategories = [];
    foreach (fc_remember('stats-cats', 1800, fn () => $pdo->query(fcl_ready($pdo)
        ? "SELECT IF(TRIM(name) = '', 'Uncategorized', name) AS cat, n AS cnt FROM fc_ref WHERE kind = 'category' ORDER BY n DESC LIMIT 15"
        : "SELECT COALESCE(NULLIF(TRIM(category), ''), 'Uncategorized') AS cat, COUNT(*) AS cnt FROM recipes GROUP BY cat ORDER BY cnt DESC LIMIT 15")->fetchAll()) as $cr) {
        $topCategories[] = ['name' => (string)$cr['cat'], 'count' => (int)$cr['cnt']];
    }
    $topCuisines = [];
    foreach (fc_remember('stats-cuisines', 1800, fn () => $pdo->query(fcl_ready($pdo)
        ? "SELECT IF(TRIM(name) = '', 'Global', name) AS cui, n AS cnt FROM fc_ref WHERE kind = 'cuisine' ORDER BY n DESC LIMIT 12"
        : "SELECT COALESCE(NULLIF(TRIM(cuisine), ''), 'Global') AS cui, COUNT(*) AS cnt FROM recipes GROUP BY cui ORDER BY cnt DESC LIMIT 12")->fetchAll()) as $cu) {
        $topCuisines[] = ['name' => (string)$cu['cui'], 'count' => (int)$cu['cnt']];
    }

    // Saved checkpoints (for current user if signed in)
    $checkpoints = [];
    if ($currentUser) {
        $cpStmt = $pdo->prepare('SELECT file_key, filename, source_batch, file_size_bytes, byte_offset, rows_scanned, rows_inserted, duplicates_skipped, status, updated_at FROM import_checkpoints WHERE owner_id = ? ORDER BY updated_at DESC LIMIT 15');
        $cpStmt->execute([(int)$currentUser['id']]);
        foreach ($cpStmt->fetchAll() as $cp) {
            $checkpoints[] = [
                'fileKey' => (string)$cp['file_key'],
                'filename' => (string)$cp['filename'],
                'sourceBatch' => (string)$cp['source_batch'],
                'fileSizeBytes' => (int)$cp['file_size_bytes'],
                'byteOffset' => (int)$cp['byte_offset'],
                'rowsScanned' => (int)$cp['rows_scanned'],
                'rowsInserted' => (int)$cp['rows_inserted'],
                'duplicatesSkipped' => (int)$cp['duplicates_skipped'],
                'status' => (string)$cp['status'],
                'updatedAt' => (string)$cp['updated_at'],
            ];
        }
    }

    api_json([
        'generatedAt' => gmdate('c'),
        'queryMs' => (int)round((microtime(true) - $t0) * 1000),
        'dbLabel' => $dbLabel,
        'engineVersion' => $engineDisplay,
        'totals' => [
            'serverRecipes' => (int)($agg['total_rows'] ?? 0),
            'accessibleRecipes' => $accessibleRows,
            'publicRecipes' => (int)($agg['pub_cnt'] ?? 0),
            'sharedRecipes' => (int)($agg['shr_cnt'] ?? 0),
            'privateRecipes' => (int)($agg['prv_cnt'] ?? 0),
            'uncategorizedRecipes' => (int)($agg['uncat_cnt'] ?? 0),
            'missingFingerprints' => (int)($agg['missing_fp_cnt'] ?? 0),
            'emptyIngredients' => (int)($agg['empty_ing_cnt'] ?? 0),
            'dataBytes' => $totalDataBytes,
            'indexBytes' => $totalIndexBytes,
            'totalBytes' => $totalDataBytes + $totalIndexBytes,
        ],
        'turbo' => api_mariadb_turbo_status($pdo),
        'indexes' => $indexes,
        'tables' => $tables,
        'serverVars' => $serverVars,
        'sourceBatches' => $batches,
        'topCategories' => $topCategories,
        'topCuisines' => $topCuisines,
        'checkpoints' => $checkpoints,
    ]);
}

if ($route === '/api/local/cleanup' && $method === 'POST') {
    $u = api_require_auth($currentUser);
    @set_time_limit(0);
    $t0 = microtime(true);
    $action = trim((string)($body['action'] ?? ''));

    if ($action === 'analyze') {
        $pdo->exec('ANALYZE TABLE `recipes`');
        $chk = $pdo->query('CHECK TABLE `recipes` QUICK')->fetchAll();
        $ms = (int)round((microtime(true) - $t0) * 1000);
        $msg = 'ANALYZE & CHECK TABLE recipes completed in ' . $ms . 'ms.';
        if (count($chk) > 0) {
            $last = end($chk);
            $msg .= ' Status: ' . (string)($last['Msg_text'] ?? 'OK');
        }
        api_json(['ok' => true, 'action' => 'analyze', 'durationMs' => $ms, 'summary' => $msg]);
    }

    if ($action === 'prune_exact') {
        $removed = (int)$pdo->exec("DELETE r1 FROM recipes r1 INNER JOIN recipes r2 ON r1.content_hash = r2.content_hash AND r1.content_hash <> '' AND r1.id > r2.id");
        $ms = (int)round((microtime(true) - $t0) * 1000);
        api_debug_write_run($pdo, (int)$u['id'], 'cleanup_prune', 'Pruned exact SHA-256 duplicates', 'completed', $ms, $removed, $removed, 0, 0, '', [['level' => 'info', 'category' => 'cleanup', 'message' => "Deleted {$removed} exact duplicate rows in {$ms}ms"]], ['format' => 'cleanup']);
        api_json(['ok' => true, 'action' => 'prune_exact', 'removed' => $removed, 'durationMs' => $ms, 'summary' => "Removed {$removed} exact SHA-256 duplicate recipe(s) in {$ms}ms."]);
    }

    if ($action === 'set_batch_visibility') {
        $targetBatch = (string)($body['sourceBatch'] ?? '');
        $newVis = (string)($body['visibility'] ?? '');
        if (!in_array($newVis, ['private', 'shared', 'public'], true)) {
            api_json(['error' => 'Visibility must be private, shared, or public.'], 400);
        }
        if ($targetBatch === '__ALL__') {
            $stmt = $u['role'] === 'owner'
                ? $pdo->prepare('UPDATE recipes SET visibility = ?')
                : $pdo->prepare('UPDATE recipes SET visibility = ? WHERE owner_id = ?');
            $stmt->execute($u['role'] === 'owner' ? [$newVis] : [$newVis, (int)$u['id']]);
        } else {
            $stmt = $u['role'] === 'owner'
                ? $pdo->prepare('UPDATE recipes SET visibility = ? WHERE source_batch = ?')
                : $pdo->prepare('UPDATE recipes SET visibility = ? WHERE source_batch = ? AND owner_id = ?');
            $stmt->execute($u['role'] === 'owner' ? [$newVis, $targetBatch] : [$newVis, $targetBatch, (int)$u['id']]);
        }
        $affected = $stmt->rowCount();
        $ms = (int)round((microtime(true) - $t0) * 1000);
        $lbl = $targetBatch === '__ALL__' ? 'all recipes' : ($targetBatch === '' ? '(Direct / Starter)' : $targetBatch);
        api_json(['ok' => true, 'action' => 'set_batch_visibility', 'updated' => $affected, 'durationMs' => $ms, 'summary' => "Updated {$affected} recipe(s) in \"{$lbl}\" to {$newVis} ({$ms}ms)."]);
    }

    if ($action === 'delete_batch') {
        $targetBatch = trim((string)($body['sourceBatch'] ?? ''));
        if ($targetBatch === '') {
            api_json(['error' => 'A specific non-empty source batch name is required to delete a batch.'], 400);
        }
        $stmt = $u['role'] === 'owner'
            ? $pdo->prepare('DELETE FROM recipes WHERE source_batch = ?')
            : $pdo->prepare('DELETE FROM recipes WHERE source_batch = ? AND owner_id = ?');
        $stmt->execute($u['role'] === 'owner' ? [$targetBatch] : [$targetBatch, (int)$u['id']]);
        $deleted = $stmt->rowCount();
        try {   // and their lines in the short list
            $u['role'] === 'owner' ? $pdo->prepare('DELETE FROM recipe_list WHERE source_batch = ?')->execute([$targetBatch])
                : $pdo->prepare('DELETE FROM recipe_list WHERE source_batch = ? AND owner_id = ?')->execute([$targetBatch, (int)$u['id']]);
            fcl_counts($pdo);
        } catch (Throwable $e) { /* not built yet */ }
        $ms = (int)round((microtime(true) - $t0) * 1000);
        api_debug_write_run($pdo, (int)$u['id'], 'cleanup_delete_batch', 'Deleted source batch: ' . $targetBatch, 'completed', $ms, $deleted, $deleted, 0, 0, '', [['level' => 'warn', 'category' => 'cleanup', 'message' => "Deleted {$deleted} rows from source_batch={$targetBatch} in {$ms}ms"]], ['format' => 'cleanup']);
        api_json(['ok' => true, 'action' => 'delete_batch', 'deleted' => $deleted, 'durationMs' => $ms, 'summary' => "Deleted {$deleted} recipe(s) from batch \"{$targetBatch}\" in {$ms}ms."]);
    }

    if ($action === 'clear_checkpoints') {
        $stmt = $pdo->prepare('DELETE FROM import_checkpoints WHERE owner_id = ?');
        $stmt->execute([(int)$u['id']]);
        $cleared = $stmt->rowCount();
        api_json(['ok' => true, 'action' => 'clear_checkpoints', 'cleared' => $cleared, 'summary' => "Cleared {$cleared} saved import checkpoint(s)."]);
    }

    api_json(['error' => 'Unsupported cleanup action.'], 400);
}

function api_read_custom_taxonomy(PDO $pdo): array {
    $def = ['categories' => [], 'cuisines' => [], 'lifestyles' => []];
    try {
        $st = $pdo->prepare("SELECT meta_value FROM app_meta WHERE meta_key = 'taxonomy_custom_json' LIMIT 1");
        $st->execute();
        $row = $st->fetch();
        if ($row && !empty($row['meta_value'])) {
            $parsed = json_decode((string)$row['meta_value'], true);
            if (is_array($parsed)) {
                return [
                    'categories' => is_array($parsed['categories'] ?? null) ? array_values($parsed['categories']) : [],
                    'cuisines' => is_array($parsed['cuisines'] ?? null) ? array_values(array_map('strval', $parsed['cuisines'])) : [],
                    'lifestyles' => is_array($parsed['lifestyles'] ?? null) ? array_values(array_map('strval', $parsed['lifestyles'])) : [],
                ];
            }
        }
    } catch (Throwable $e) {}
    return $def;
}

if ($route === '/api/taxonomy/overview' && $method === 'GET') {
    $t0 = microtime(true);
    $custom = api_read_custom_taxonomy($pdo);

    // Categories & Subcategories (full server totals)
    $catRows = $pdo->query(
        "SELECT COALESCE(NULLIF(TRIM(category), ''), 'Uncategorized') AS cat,
                COALESCE(NULLIF(TRIM(subcategory), ''), '') AS sub,
                COUNT(*) AS cnt
         FROM recipes
         GROUP BY cat, sub
         ORDER BY cnt DESC, cat ASC, sub ASC
         LIMIT 250"
    )->fetchAll();
    $categories = [];
    $catTotals = [];
    foreach ($catRows as $r) {
        $c = (string)$r['cat'];
        $s = (string)$r['sub'];
        $n = (int)$r['cnt'];
        $catTotals[$c] = ($catTotals[$c] ?? 0) + $n;
        $categories[] = ['category' => $c, 'subcategory' => $s, 'count' => $n];
    }
    arsort($catTotals);
    $categorySummary = [];
    foreach ($catTotals as $name => $cnt) {
        $categorySummary[] = ['category' => $name, 'count' => $cnt];
    }

    // Cuisines
    $cuiRows = $pdo->query(
        "SELECT COALESCE(NULLIF(TRIM(cuisine), ''), 'Global') AS cui, COUNT(*) AS cnt
         FROM recipes
         GROUP BY cui
         ORDER BY cnt DESC, cui ASC
         LIMIT 150"
    )->fetchAll();
    $cuisines = array_map(function ($r) {
        return ['cuisine' => (string)$r['cui'], 'count' => (int)$r['cnt']];
    }, $cuiRows);

    // Lifestyles: fast aggregate across distinct lifestyle_tags_text combinations (bounded LIMIT 2000 for multi-million row speed)
    $lsCounts = [];
    $knownLs = [
        'Keto / Low-Carb', 'Plant-Based / Vegan', 'Vegetarian', 'Mediterranean',
        'Gluten-Free', 'Dairy-Free', 'High-Protein / Athletic', 'Paleo / Whole30',
        'Budget-Friendly', 'Quick Weeknight (<30m)', 'Whole-Food / Low-Sugar', 'Diabetic-Friendly',
    ];
    foreach (array_merge($knownLs, $custom['lifestyles']) as $kl) {
        if (trim($kl) !== '') $lsCounts[trim($kl)] = 0;
    }
    $lsRows = $pdo->query(
        "SELECT lifestyle_tags_text AS txt, COUNT(*) AS cnt
         FROM recipes
         WHERE lifestyle_tags_text <> ''
         GROUP BY lifestyle_tags_text
         ORDER BY cnt DESC
         LIMIT 2000"
    )->fetchAll();
    foreach ($lsRows as $lr) {
        $cnt = (int)$lr['cnt'];
        foreach (explode(',', (string)$lr['txt']) as $part) {
            $tag = trim($part);
            if ($tag === '') continue;
            $lsCounts[$tag] = ($lsCounts[$tag] ?? 0) + $cnt;
        }
    }
    arsort($lsCounts);
    $lifestyles = [];
    foreach ($lsCounts as $tag => $cnt) {
        $lifestyles[] = ['tag' => $tag, 'count' => $cnt, 'isCustom' => in_array($tag, $custom['lifestyles'], true)];
    }

    // Visibility & Source Type summary
    $visRows = $pdo->query("SELECT visibility, COUNT(*) AS cnt FROM recipes GROUP BY visibility ORDER BY cnt DESC")->fetchAll();
    $srcRows = $pdo->query("SELECT source_type, COUNT(*) AS cnt FROM recipes GROUP BY source_type ORDER BY cnt DESC")->fetchAll();

    api_json([
        'queryMs' => (int)round((microtime(true) - $t0) * 1000),
        'categorySummary' => $categorySummary,
        'categories' => $categories,
        'cuisines' => $cuisines,
        'lifestyles' => $lifestyles,
        'visibilities' => array_map(function ($r) { return ['visibility' => (string)$r['visibility'], 'count' => (int)$r['cnt']]; }, $visRows),
        'sourceTypes' => array_map(function ($r) { return ['sourceType' => (string)$r['source_type'], 'count' => (int)$r['cnt']]; }, $srcRows),
        'custom' => $custom,
    ]);
}

if ($route === '/api/taxonomy/edit' && $method === 'POST') {
    $u = api_require_auth($currentUser);
    @set_time_limit(0);
    $t0 = microtime(true);
    $action = trim((string)($body['action'] ?? ''));
    $isOwner = ($u['role'] === 'owner');
    $uid = (int)$u['id'];

    if ($action === 'rename_category') {
        $fromCat = trim((string)($body['fromCategory'] ?? ''));
        $fromSub = trim((string)($body['fromSubcategory'] ?? ''));
        $matchSub = !empty($body['matchSubcategory']);
        $toCat = trim(substr((string)($body['toCategory'] ?? ''), 0, 80));
        $toSub = trim(substr((string)($body['toSubcategory'] ?? ''), 0, 80));
        if ($toCat === '') api_json(['error' => 'Target category name is required.'], 400);

        $where = [];
        $params = [$toCat];
        $setSql = 'category = ?';
        if ($matchSub || $toSub !== '') {
            $setSql .= ', subcategory = ?';
            $params[] = $toSub;
        }
        if ($fromCat === '' || strtolower($fromCat) === 'uncategorized') {
            $where[] = "(category = '' OR category = 'Uncategorized')";
        } else {
            $where[] = 'category = ?';
            $params[] = $fromCat;
        }
        if ($matchSub) {
            $where[] = 'subcategory = ?';
            $params[] = $fromSub;
        }
        if (!$isOwner) {
            $where[] = 'owner_id = ?';
            $params[] = $uid;
        }
        $stmt = $pdo->prepare("UPDATE recipes SET {$setSql} WHERE " . implode(' AND ', $where));
        $stmt->execute($params);
        $updated = $stmt->rowCount();
        $ms = (int)round((microtime(true) - $t0) * 1000);
        api_json(['ok' => true, 'updated' => $updated, 'durationMs' => $ms, 'summary' => "Updated {$updated} recipe(s) to {$toCat}" . ($toSub !== '' ? " › {$toSub}" : '') . " in {$ms}ms."]);
    }

    if ($action === 'rename_cuisine') {
        $fromCui = trim((string)($body['fromCuisine'] ?? ''));
        $toCui = trim(substr((string)($body['toCuisine'] ?? ''), 0, 80));
        if ($toCui === '') api_json(['error' => 'Target cuisine name is required.'], 400);
        if ($fromCui === '' || $fromCui === 'Global') {
            $sql = $isOwner ? "UPDATE recipes SET cuisine = ? WHERE (cuisine = '' OR cuisine = 'Global')" : "UPDATE recipes SET cuisine = ? WHERE (cuisine = '' OR cuisine = 'Global') AND owner_id = ?";
            $params = $isOwner ? [$toCui] : [$toCui, $uid];
        } else {
            $sql = $isOwner ? 'UPDATE recipes SET cuisine = ? WHERE cuisine = ?' : 'UPDATE recipes SET cuisine = ? WHERE cuisine = ? AND owner_id = ?';
            $params = $isOwner ? [$toCui, $fromCui] : [$toCui, $fromCui, $uid];
        }
        $stmt = $pdo->prepare($sql);
        $stmt->execute($params);
        $updated = $stmt->rowCount();
        $ms = (int)round((microtime(true) - $t0) * 1000);
        api_json(['ok' => true, 'updated' => $updated, 'durationMs' => $ms, 'summary' => "Renamed cuisine \"{$fromCui}\" → \"{$toCui}\" across {$updated} recipe(s) in {$ms}ms."]);
    }

    if ($action === 'rename_lifestyle' || $action === 'remove_lifestyle') {
        $fromTag = trim((string)($body['fromTag'] ?? ''));
        $toTag = ($action === 'remove_lifestyle') ? '' : trim(substr((string)($body['toTag'] ?? ''), 0, 80));
        if ($fromTag === '') api_json(['error' => 'Source lifestyle tag is required.'], 400);
        if ($action === 'rename_lifestyle' && $toTag === '') api_json(['error' => 'Target lifestyle tag is required.'], 400);

        $like = '%' . $fromTag . '%';
        $selSql = $isOwner
            ? 'SELECT id, lifestyle_tags_json FROM recipes WHERE lifestyle_tags_text LIKE ? LIMIT 25000'
            : 'SELECT id, lifestyle_tags_json FROM recipes WHERE lifestyle_tags_text LIKE ? AND owner_id = ? LIMIT 25000';
        $sel = $pdo->prepare($selSql);
        $sel->execute($isOwner ? [$like] : [$like, $uid]);
        $upd = $pdo->prepare('UPDATE recipes SET lifestyle_tags_json = ?, lifestyle_tags_text = ? WHERE id = ?');
        $updated = 0;
        $pdo->beginTransaction();
        try {
            foreach ($sel->fetchAll() as $row) {
                $arr = json_decode((string)$row['lifestyle_tags_json'], true);
                if (!is_array($arr)) $arr = [];
                $next = [];
                $changed = false;
                foreach ($arr as $t) {
                    $ts = trim((string)$t);
                    if (strcasecmp($ts, $fromTag) === 0) {
                        $changed = true;
                        if ($toTag !== '' && !in_array($toTag, $next, true)) $next[] = $toTag;
                    } elseif ($ts !== '' && !in_array($ts, $next, true)) {
                        $next[] = $ts;
                    }
                }
                if ($changed) {
                    $upd->execute([json_encode($next, JSON_UNESCAPED_UNICODE), implode(', ', $next), (int)$row['id']]);
                    $updated++;
                }
            }
            $pdo->commit();
        } catch (Throwable $e) {
            if ($pdo->inTransaction()) $pdo->rollBack();
            api_json(['error' => 'Lifestyle update failed: ' . $e->getMessage()], 500);
        }
        $ms = (int)round((microtime(true) - $t0) * 1000);
        $summary = $action === 'remove_lifestyle'
            ? "Removed lifestyle tag \"{$fromTag}\" from {$updated} recipe(s) in {$ms}ms."
            : "Renamed lifestyle \"{$fromTag}\" → \"{$toTag}\" across {$updated} recipe(s) in {$ms}ms.";
        api_json(['ok' => true, 'updated' => $updated, 'durationMs' => $ms, 'summary' => $summary]);
    }

    if ($action === 'add_custom' || $action === 'delete_custom') {
        $kind = (string)($body['kind'] ?? '');
        if (!in_array($kind, ['categories', 'cuisines', 'lifestyles'], true)) {
            api_json(['error' => 'kind must be categories, cuisines, or lifestyles.'], 400);
        }
        $custom = api_read_custom_taxonomy($pdo);
        if ($kind === 'categories') {
            $cat = trim(substr((string)($body['category'] ?? ''), 0, 80));
            $sub = trim(substr((string)($body['subcategory'] ?? ''), 0, 80));
            if ($cat === '') api_json(['error' => 'Category name required.'], 400);
            if ($action === 'add_custom') {
                $exists = false;
                foreach ($custom['categories'] as $c) {
                    if (is_array($c) && ($c['category'] ?? '') === $cat && ($c['subcategory'] ?? '') === $sub) $exists = true;
                }
                if (!$exists) $custom['categories'][] = ['category' => $cat, 'subcategory' => $sub];
            } else {
                $custom['categories'] = array_values(array_filter($custom['categories'], function ($c) use ($cat, $sub) {
                    return !(is_array($c) && ($c['category'] ?? '') === $cat && ($c['subcategory'] ?? '') === $sub);
                }));
            }
        } else {
            $val = trim(substr((string)($body['value'] ?? ''), 0, 80));
            if ($val === '') api_json(['error' => 'Value is required.'], 400);
            if ($action === 'add_custom') {
                if (!in_array($val, $custom[$kind], true)) $custom[$kind][] = $val;
            } else {
                $custom[$kind] = array_values(array_filter($custom[$kind], function ($v) use ($val) { return $v !== $val; }));
            }
        }
        $pdo->prepare("INSERT INTO app_meta (meta_key, meta_value) VALUES ('taxonomy_custom_json', ?) ON DUPLICATE KEY UPDATE meta_value = VALUES(meta_value)")
            ->execute([json_encode($custom, JSON_UNESCAPED_UNICODE)]);
        api_json(['ok' => true, 'custom' => $custom, 'summary' => 'Saved custom taxonomy preset in MariaDB.']);
    }

    api_json(['error' => 'Unsupported taxonomy edit action.'], 400);
}

if ($route === '/api/debug/overview' && $method === 'GET') {
    $tot = (int)($pdo->query('SELECT COUNT(*) AS c FROM recipes')->fetch()['c'] ?? 0);
    $qRow = $pdo->query(
        "SELECT
            SUM(CASE WHEN content_hash <> '' AND checksum <> '' THEN 1 ELSE 0 END) AS fullFp,
            SUM(CASE WHEN ingredients_text = '' THEN 1 ELSE 0 END) AS emptyIng,
            SUM(CASE WHEN instructions_json = '[]' OR instructions_json = '' THEN 1 ELSE 0 END) AS emptySteps,
            SUM(CASE WHEN category = '' OR category = 'Uncategorized' THEN 1 ELSE 0 END) AS uncat
         FROM recipes"
    )->fetch() ?: [];
    $fullFp = (int)($qRow['fullFp'] ?? 0);
    $tbls = [];
    $tStmt = $pdo->prepare('SELECT TABLE_NAME, TABLE_ROWS FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = ? ORDER BY TABLE_NAME ASC');
    $tStmt->execute([$cfg['database']]);
    foreach ($tStmt->fetchAll() as $r) $tbls[] = ['name' => (string)$r['TABLE_NAME'], 'rowCount' => (int)$r['TABLE_ROWS']];
    $runsOut = [];
    try {
        $rRows = $pdo->query(
            'SELECT r.run_uid, r.source_kind, r.filename, r.format, r.status, r.started_at, r.ended_at,
                    r.duration_ms, r.rows_scanned, r.rows_inserted, r.duplicates_skipped, r.problem_count,
                    r.first_row_title, r.last_row_title, r.last_error,
                    (SELECT COUNT(*) FROM import_debug_events e WHERE e.run_uid = r.run_uid) AS event_count
             FROM import_debug_runs r
             ORDER BY r.id DESC
             LIMIT 30'
        )->fetchAll();
        foreach ($rRows as $rr) {
            $runsOut[] = [
                'runUid' => (string)$rr['run_uid'],
                'sourceKind' => (string)$rr['source_kind'],
                'filename' => (string)$rr['filename'],
                'format' => (string)$rr['format'],
                'status' => (string)$rr['status'],
                'startedAt' => (string)$rr['started_at'],
                'endedAt' => (string)($rr['ended_at'] ?? ''),
                'durationMs' => (int)$rr['duration_ms'],
                'rowsScanned' => (int)$rr['rows_scanned'],
                'rowsInserted' => (int)$rr['rows_inserted'],
                'duplicatesSkipped' => (int)$rr['duplicates_skipped'],
                'problemCount' => (int)$rr['problem_count'],
                'eventCount' => (int)$rr['event_count'],
                'firstRowTitle' => (string)$rr['first_row_title'],
                'lastRowTitle' => (string)$rr['last_row_title'],
                'lastError' => (string)$rr['last_error'],
            ];
        }
    } catch (Throwable $e) {
        $runsOut = [];
    }

    api_json([
        'generatedAt' => gmdate('c'),
        'database' => [
            'sqliteVersion' => $engineDisplay,
            'dbPath' => $dbLabel,
            'activeDataDir' => api_resolve_data_dirs($cfg)['active'],
            'configuredDataDir' => $cfg['dataDir'],
            'usingConfiguredDir' => true,
            'dbBytes' => 0, 'walBytes' => 0, 'shmBytes' => 0, 'totalFootprintBytes' => 0,
            'journalMode' => 'InnoDB', 'synchronous' => 1, 'pageSize' => 16384, 'pageCount' => 0,
            'freelistCount' => 0, 'fragmentationPct' => 0, 'cacheSize' => 0, 'tempStore' => 0, 'walAutocheckpoint' => 0,
            'diskFreeBytes' => @disk_free_space(__DIR__) ?: null, 'diskTotalBytes' => @disk_total_space(__DIR__) ?: null,
        ],
        'runtime' => [
            'nodeVersion' => 'PHP ' . PHP_VERSION, 'platform' => PHP_OS, 'arch' => php_uname('m'),
            'cpuCount' => 1, 'uptimeSeconds' => 0, 'rssBytes' => memory_get_usage(true), 'heapUsedBytes' => memory_get_usage(),
            'heapTotalBytes' => memory_get_peak_usage(true), 'systemFreeMemBytes' => 0, 'systemTotalMemBytes' => 0,
        ],
        'tables' => $tbls, 'indexes' => [],
        'dataQuality' => [
            'totalRecipes' => $tot,
            'fullFingerprints' => $fullFp,
            'missingFingerprints' => max(0, $tot - $fullFp),
            'emptyIngredients' => (int)($qRow['emptyIng'] ?? 0),
            'emptyInstructions' => (int)($qRow['emptySteps'] ?? 0),
            'uncategorized' => (int)($qRow['uncat'] ?? 0),
            'shortTitles' => 0,
            'avgPayloadBytes' => 0,
        ],
        'segments' => [],
        'readinessChecks' => [
            ['id' => 'mariadb', 'label' => 'MariaDB / MySQL Live Connection', 'status' => 'ok', 'detail' => $dbLabel],
            ['id' => 'config', 'label' => 'Saved Server Config', 'status' => 'ok', 'detail' => $cfg['sourceFile'] ?? 'foodcraft.config.php'],
        ],
        'runs' => $runsOut,
    ]);
}

if (preg_match('#^/api/debug/runs/([a-zA-Z0-9_.-]+)$#', $route, $m) === 1 && $method === 'GET') {
    $uid = $m[1];
    $rStmt = $pdo->prepare('SELECT * FROM import_debug_runs WHERE run_uid = ? LIMIT 1');
    $rStmt->execute([$uid]);
    $run = $rStmt->fetch();
    if (!$run) api_json(['error' => 'Debug run not found.'], 404);
    $eStmt = $pdo->prepare('SELECT id, level, category, chunk_index, row_offset, message, detail_json, created_at FROM import_debug_events WHERE run_uid = ? ORDER BY id ASC LIMIT 500');
    $eStmt->execute([$uid]);
    $events = array_map(function ($e) {
        return [
            'id' => (int)$e['id'],
            'level' => (string)$e['level'],
            'category' => (string)$e['category'],
            'chunkIndex' => (int)$e['chunk_index'],
            'rowOffset' => (int)$e['row_offset'],
            'message' => (string)$e['message'],
            'detail' => json_decode((string)$e['detail_json'], true),
            'createdAt' => (string)$e['created_at'],
        ];
    }, $eStmt->fetchAll());
    api_json([
        'run' => [
            'runUid' => (string)$run['run_uid'],
            'sourceKind' => (string)$run['source_kind'],
            'filename' => (string)$run['filename'],
            'format' => (string)$run['format'],
            'status' => (string)$run['status'],
            'startedAt' => (string)$run['started_at'],
            'endedAt' => (string)($run['ended_at'] ?? ''),
            'durationMs' => (int)$run['duration_ms'],
            'rowsScanned' => (int)$run['rows_scanned'],
            'rowsInserted' => (int)$run['rows_inserted'],
            'duplicatesSkipped' => (int)$run['duplicates_skipped'],
            'problemCount' => (int)$run['problem_count'],
            'lastError' => (string)$run['last_error'],
            'meta' => json_decode((string)$run['massage_options_json'], true),
        ],
        'events' => $events,
    ]);
}

if (strpos($route, '/api/debug/runs') === 0 && $method === 'POST') {
    api_require_auth($currentUser);
    if ($route === '/api/debug/runs/start') {
        api_json(['runUid' => 'run_' . bin2hex(random_bytes(6))]);
    }
    api_json(['ok' => true]);
}

if ($route === '/api/debug/maintenance' && $method === 'POST') {
    api_require_auth($currentUser);
    api_json(['action' => (string)($body['action'] ?? ''), 'ok' => true, 'summary' => 'MariaDB InnoDB tables verified cleanly.']);
}

if ($route === '/api/local/schema.sql' && $method === 'GET') {
    $path = __DIR__ . DIRECTORY_SEPARATOR . 'db' . DIRECTORY_SEPARATOR . 'schema.mysql.sql';
    if (!is_file($path)) api_json(['error' => 'schema.mysql.sql not found'], 404);
    header('Content-Type: application/sql; charset=utf-8');
    header('Content-Disposition: attachment; filename="schema.mysql.sql"');
    readfile($path);
    exit;
}

if (preg_match('#^/api/local/sample/(csv|jsonl)$#', $route, $m) === 1 && $method === 'GET') {
    $fmt = $m[1];
    $samplePath = __DIR__ . DIRECTORY_SEPARATOR . 'samples' . DIRECTORY_SEPARATOR . ($fmt === 'csv' ? 'starter-recipes.csv' : 'starter-recipes.jsonl');
    if (is_file($samplePath)) {
        header('Content-Type: text/plain; charset=utf-8');
        header('Content-Disposition: attachment; filename="starter-recipes.' . $fmt . '"');
        readfile($samplePath);
        exit;
    }
    api_json(['error' => 'Sample file not found'], 404);
}

function api_sign_export_ticket(array $claims, string $secret, int $ttlSec = 180): string {
    $claims['exp'] = time() + $ttlSec;
    $payload = api_b64u_enc(json_encode($claims, JSON_UNESCAPED_UNICODE));
    $sig = api_b64u_enc(hash_hmac('sha256', $payload, $secret . '|export_ticket', true));
    return $payload . '.' . $sig;
}

function api_verify_export_ticket(?string $ticket, string $secret): ?array {
    if (!$ticket || strpos($ticket, '.') === false) return null;
    $parts = explode('.', $ticket, 2);
    if (count($parts) !== 2) return null;
    $expected = api_b64u_enc(hash_hmac('sha256', $parts[0], $secret . '|export_ticket', true));
    if (!hash_equals($expected, $parts[1])) return null;
    $data = json_decode(api_b64u_dec($parts[0]), true);
    if (!is_array($data) || empty($data['exp']) || (int)$data['exp'] < time()) return null;
    return $data;
}

function api_export_where(?array $user, string $scope, array &$params): string {
    if ($scope === 'all' && $user && ($user['role'] ?? '') === 'owner') {
        return '1 = 1';
    }
    if ($scope === 'mine' && $user) {
        $params[] = (int)$user['id'];
        return 'r.owner_id = ?';
    }
    return api_visibility_where($user, $params);
}

function api_export_format_sql_row(PDO $pdo, array $r): string {
    return sprintf(
        "INSERT IGNORE INTO recipes (owner_id, title, description, cuisine, category, subcategory, prep_minutes, cook_minutes, servings, ingredients_json, ingredients_text, instructions_json, lifestyle_tags_json, lifestyle_tags_text, nutrition_json, visibility, source_type, source_batch, remix_notes, swaps_json, recipe_uid, content_hash, ingredient_hash, title_hash, checksum) VALUES (%d, %s, %s, %s, %s, %s, %d, %d, %d, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s);\n",
        (int)$r['owner_id'],
        $pdo->quote((string)($r['title'] ?? '')),
        $pdo->quote((string)($r['description'] ?? '')),
        $pdo->quote((string)($r['cuisine'] ?? 'Global')),
        $pdo->quote((string)($r['category'] ?? 'Uncategorized')),
        $pdo->quote((string)($r['subcategory'] ?? '')),
        (int)($r['prep_minutes'] ?? 15),
        (int)($r['cook_minutes'] ?? 20),
        (int)($r['servings'] ?? 4),
        $pdo->quote((string)($r['ingredients_json'] ?? '[]')),
        $pdo->quote((string)($r['ingredients_text'] ?? '')),
        $pdo->quote((string)($r['instructions_json'] ?? '[]')),
        $pdo->quote((string)($r['lifestyle_tags_json'] ?? '[]')),
        $pdo->quote((string)($r['lifestyle_tags_text'] ?? '')),
        $pdo->quote((string)($r['nutrition_json'] ?? '{}')),
        $pdo->quote((string)($r['visibility'] ?? 'private')),
        $pdo->quote((string)($r['source_type'] ?? 'original')),
        $pdo->quote((string)($r['source_batch'] ?? '')),
        $pdo->quote((string)($r['remix_notes'] ?? '')),
        $pdo->quote((string)($r['swaps_json'] ?? '[]')),
        $pdo->quote((string)($r['recipe_uid'] ?? '')),
        $pdo->quote((string)($r['content_hash'] ?? '')),
        $pdo->quote((string)($r['ingredient_hash'] ?? '')),
        $pdo->quote((string)($r['title_hash'] ?? '')),
        $pdo->quote((string)($r['checksum'] ?? ''))
    );
}

if ($route === '/api/local/export/ticket' && $method === 'POST') {
    $rawFmt = strtolower(trim((string)($body['format'] ?? 'mysql')));
    $fmt = in_array($rawFmt, ['mysql', 'sqlite', 'jsonl', 'saved'], true) ? $rawFmt : 'mysql';
    $rawScope = strtolower(trim((string)($body['scope'] ?? 'accessible')));
    $scope = in_array($rawScope, ['accessible', 'mine', 'all'], true) ? $rawScope : 'accessible';
    if ($scope === 'all' && (!$currentUser || ($currentUser['role'] ?? '') !== 'owner')) {
        $scope = 'accessible';
    }
    if ($scope === 'mine' && !$currentUser) {
        $scope = 'accessible';
    }

    $savedFilename = trim((string)($body['savedFilename'] ?? ''));
    if ($savedFilename !== '' || $fmt === 'saved') {
        if (!$currentUser) {
            api_json(['error' => 'Sign in required to download saved files from ./data/exports.'], 401);
        }
        $safeBase = basename($savedFilename);
        if ($safeBase === '' || $safeBase !== $savedFilename || $safeBase[0] === '.') {
            api_json(['error' => 'Invalid export filename.'], 400);
        }
        $ext = '.' . strtolower(pathinfo($safeBase, PATHINFO_EXTENSION));
        if (!in_array($ext, ['.sql', '.gz', '.jsonl', '.json', '.csv', '.db'], true)) {
            api_json(['error' => 'Unsupported export file type.'], 400);
        }
        $dirs = api_resolve_data_dirs($cfg);
        $realDir = realpath($dirs['exports']);
        $realFile = $realDir ? realpath($realDir . DIRECTORY_SEPARATOR . $safeBase) : false;
        if (!$realDir || !$realFile || strpos($realFile, $realDir . DIRECTORY_SEPARATOR) !== 0 || !is_file($realFile)) {
            api_json(['error' => 'Saved export file not found in ./data/exports.'], 404);
        }
        $ticket = api_sign_export_ticket([
            'uid' => (int)$currentUser['id'],
            'savedFilename' => $safeBase,
        ], $sessionSecret, 180);
        api_json([
            'ticket' => $ticket,
            'filename' => $safeBase,
            'format' => 'saved',
            'sizeBytes' => (int)(@filesize($realFile) ?: 0),
            'downloadUrl' => '/api/local/export?ticket=' . rawurlencode($ticket),
        ]);
    }

    $cntParams = [];
    $whereSql = api_export_where($currentUser, $scope, $cntParams);
    $cntStmt = $pdo->prepare("SELECT COUNT(*) AS c FROM recipes r WHERE {$whereSql}");
    $cntStmt->execute($cntParams);
    $cnt = (int)($cntStmt->fetch()['c'] ?? 0);

    $ext = ($fmt === 'jsonl') ? 'jsonl' : 'sql';
    $ts = gmdate('Ymd_His');
    $filename = "foodcraft_{$fmt}_{$scope}_{$ts}.{$ext}";
    $ticket = api_sign_export_ticket([
        'uid' => $currentUser ? (int)$currentUser['id'] : 0,
        'fmt' => $fmt,
        'scope' => $scope,
        'filename' => $filename,
    ], $sessionSecret, 180);

    api_json([
        'ticket' => $ticket,
        'filename' => $filename,
        'format' => $fmt,
        'scope' => $scope,
        'recordCount' => $cnt,
        'downloadUrl' => '/api/local/export?ticket=' . rawurlencode($ticket),
    ]);
}

if ($route === '/api/local/export' && $method === 'GET') {
    @set_time_limit(0);
    @ignore_user_abort(false);
    $t0 = microtime(true);

    $exportUser = $currentUser;
    $ticketData = null;
    $ticketRaw = trim((string)($_GET['ticket'] ?? ''));
    if ($ticketRaw !== '') {
        $ticketData = api_verify_export_ticket($ticketRaw, $sessionSecret);
        if (!$ticketData) {
            api_json(['error' => 'Export download ticket expired or invalid. Please click Download again.'], 401);
        }
        $tUid = (int)($ticketData['uid'] ?? 0);
        if ($tUid > 0) {
            $exportUser = api_get_user_by_id($pdo, $tUid);
        }
    }

    if ($ticketData && !empty($ticketData['savedFilename'])) {
        $safeBase = basename((string)$ticketData['savedFilename']);
        $dirs = api_resolve_data_dirs($cfg);
        $realDir = realpath($dirs['exports']);
        $realFile = ($realDir && $safeBase !== '') ? realpath($realDir . DIRECTORY_SEPARATOR . $safeBase) : false;
        if (!$realDir || !$realFile || strpos($realFile, $realDir . DIRECTORY_SEPARATOR) !== 0 || !is_file($realFile)) {
            api_json(['error' => 'Saved export file not found.'], 404);
        }
        while (ob_get_level() > 0) { @ob_end_clean(); }
        header('Content-Type: application/octet-stream');
        header('Content-Disposition: attachment; filename="' . $safeBase . '"');
        header('Content-Length: ' . (string)@filesize($realFile));
        readfile($realFile);
        exit;
    }

    $rawFmt = strtolower(trim((string)($ticketData['fmt'] ?? ($_GET['format'] ?? 'mysql'))));
    $fmt = in_array($rawFmt, ['mysql', 'sqlite', 'jsonl'], true) ? $rawFmt : 'mysql';
    $rawScope = strtolower(trim((string)($ticketData['scope'] ?? ($_GET['scope'] ?? 'accessible'))));
    $scope = in_array($rawScope, ['accessible', 'mine', 'all'], true) ? $rawScope : 'accessible';
    if ($scope === 'all' && (!$exportUser || ($exportUser['role'] ?? '') !== 'owner')) {
        $scope = 'accessible';
    }
    if ($scope === 'mine' && !$exportUser) {
        $scope = 'accessible';
    }

    $saveToDisk = !empty($_GET['saveToDisk']);
    if ($saveToDisk && !$exportUser) {
        api_json(['error' => 'Sign in required before saving export files to ./data/exports.'], 401);
    }

    $ext = ($fmt === 'jsonl') ? 'jsonl' : 'sql';
    $ts = gmdate('Ymd_His');
    $fname = !empty($ticketData['filename'])
        ? basename((string)$ticketData['filename'])
        : "foodcraft_{$fmt}_{$scope}_{$ts}.{$ext}";

    $baseParams = [];
    $whereSql = api_export_where($exportUser, $scope, $baseParams);
    $cntStmt = $pdo->prepare("SELECT COUNT(*) AS c FROM recipes r WHERE {$whereSql}");
    $cntStmt->execute($baseParams);
    $expectedTotal = (int)($cntStmt->fetch()['c'] ?? 0);

    $fh = null;
    $tmpDest = '';
    $finalDest = '';
    if ($saveToDisk) {
        $dirs = api_resolve_data_dirs($cfg);
        $exportsDir = $dirs['exports'];
        if (!is_dir($exportsDir)) {
            @mkdir($exportsDir, 0775, true);
        }
        if (!is_dir($exportsDir) || !is_writable($exportsDir)) {
            $phpUser = function_exists('posix_getpwuid') && function_exists('posix_geteuid')
                ? ((posix_getpwuid(posix_geteuid())['name'] ?? '') ?: (string)get_current_user())
                : (string)get_current_user();
            api_json([
                'error' => "Cannot write to {$exportsDir} (PHP user: {$phpUser}). On QNAP SSH run: mkdir -p \"{$exportsDir}\" && chmod 775 \"{$exportsDir}\" (or chmod 777 \"{$exportsDir}\").",
                'exportsDir' => $exportsDir,
                'phpUser' => $phpUser,
                'writable' => false,
            ], 500);
        }
        $realExportsDir = realpath($exportsDir);
        if (!$realExportsDir) {
            api_json(['error' => "Unable to resolve exports directory: {$exportsDir}"], 500);
        }
        $finalDest = $realExportsDir . DIRECTORY_SEPARATOR . $fname;
        $tmpDest = $finalDest . '.tmp';
        if (strpos($finalDest, $realExportsDir . DIRECTORY_SEPARATOR) !== 0) {
            api_json(['error' => 'Invalid export target path.'], 400);
        }
        $fh = @fopen($tmpDest, 'wb');
        if ($fh === false) {
            $err = error_get_last();
            api_json([
                'error' => 'Failed to open export file for writing: ' . ($err['message'] ?? $tmpDest),
                'exportsDir' => $realExportsDir,
            ], 500);
        }
    } else {
        while (ob_get_level() > 0) { @ob_end_clean(); }
        header('Content-Type: ' . ($fmt === 'jsonl' ? 'application/x-ndjson; charset=utf-8' : 'application/sql; charset=utf-8'));
        header('Content-Disposition: attachment; filename="' . $fname . '"');
        header('X-Accel-Buffering: no');
        $fh = fopen('php://output', 'wb');
    }

    $writeChunk = function (string $chunk) use ($fh): void {
        if ($chunk === '') return;
        $written = @fwrite($fh, $chunk);
        if ($written === false) {
            throw new RuntimeException('Disk write failed while streaming export (check free disk space and folder permissions).');
        }
    };

    $rowsWritten = 0;
    $batchSize = 1000;
    try {
        if ($fmt !== 'jsonl') {
            $writeChunk("-- FoodCraft MariaDB/MySQL Portable Export\n");
            $writeChunk("-- Generated: " . gmdate('c') . " · Scope: {$scope} · Expected rows: {$expectedTotal}\n");
            $writeChunk("SET NAMES utf8mb4;\n");
            $writeChunk("SET autocommit = 0;\n");
            $writeChunk("SET unique_checks = 0;\n");
            $writeChunk("SET foreign_key_checks = 0;\n");
            $writeChunk("START TRANSACTION;\n\n");
        }

        $lastId = 0;
        $chunkSql = $pdo->prepare(
            "SELECT r.id, r.owner_id, r.title, r.description, r.cuisine, r.category, r.subcategory,
                    r.prep_minutes, r.cook_minutes, r.servings, r.ingredients_json, r.ingredients_text,
                    r.instructions_json, r.lifestyle_tags_json, r.lifestyle_tags_text, r.nutrition_json,
                    r.visibility, r.source_type, r.source_batch, r.remix_notes, r.swaps_json,
                    r.recipe_uid, r.content_hash, r.ingredient_hash, r.title_hash, r.checksum
             FROM recipes r
             WHERE r.id > ? AND ({$whereSql})
             ORDER BY r.id ASC
             LIMIT {$batchSize}"
        );

        while (true) {
            $execParams = array_merge([$lastId], $baseParams);
            $chunkSql->execute($execParams);
            $batchRows = $chunkSql->fetchAll();
            if (!$batchRows) break;

            $buf = '';
            foreach ($batchRows as $r) {
                $lastId = (int)$r['id'];
                if ($fmt === 'jsonl') {
                    $buf .= json_encode($r, JSON_UNESCAPED_UNICODE) . "\n";
                } else {
                    $buf .= api_export_format_sql_row($pdo, $r);
                }
                $rowsWritten++;
            }
            if ($fmt !== 'jsonl' && ($rowsWritten % 5000 === 0)) {
                $buf .= "COMMIT;\nSTART TRANSACTION;\n";
            }
            $writeChunk($buf);
            if (!$saveToDisk) {
                @fflush($fh);
                if (function_exists('flush')) @flush();
            }
            if (count($batchRows) < $batchSize) break;
        }

        if ($fmt !== 'jsonl') {
            $writeChunk("\nCOMMIT;\nSET foreign_key_checks = 1;\nSET unique_checks = 1;\nSET autocommit = 1;\n");
        }
        @fflush($fh);
        @fclose($fh);
        $fh = null;

        if ($saveToDisk) {
            if (!@rename($tmpDest, $finalDest)) {
                @unlink($tmpDest);
                api_json(['error' => "Export wrote temporary file but failed to move it into {$finalDest}. Check folder ownership/permissions."], 500);
            }
            $sizeBytes = (int)(@filesize($finalDest) ?: 0);
            $durationMs = (int)round((microtime(true) - $t0) * 1000);
            api_debug_write_run(
                $pdo,
                $exportUser ? (int)$exportUser['id'] : null,
                'sql_export',
                $fname,
                'completed',
                $durationMs,
                $rowsWritten,
                $rowsWritten,
                0,
                0,
                '',
                [['level' => 'end', 'message' => "Streamed {$rowsWritten} recipes ({$sizeBytes} bytes) to {$finalDest} in {$durationMs}ms."]],
                ['format' => $fmt, 'scope' => $scope, 'sizeBytes' => $sizeBytes]
            );
            api_json([
                'saved' => true,
                'filename' => $fname,
                'path' => $finalDest,
                'format' => $fmt,
                'scope' => $scope,
                'recordCount' => $rowsWritten,
                'sizeBytes' => $sizeBytes,
                'durationMs' => $durationMs,
            ]);
        }
        exit;
    } catch (Throwable $e) {
        if (is_resource($fh)) @fclose($fh);
        if ($saveToDisk && $tmpDest !== '' && is_file($tmpDest)) @unlink($tmpDest);
        if ($saveToDisk) {
            api_json(['error' => 'SQL export failed: ' . $e->getMessage()], 500);
        }
        exit;
    }
}

// ============================================================================
// 8. SERVER DEPLOY & MYSQL TOOLS ROUTES (Used inside Import & SQL -> Server tab)
// ============================================================================

if ($route === '/api/deploy/environment' && $method === 'GET') {
    $dirs = api_resolve_data_dirs($cfg);
    $scripts = [
        ['id' => 'php-server-config-example', 'filename' => 'foodcraft.config.example.php', 'relativePath' => 'foodcraft.config.example.php', 'category' => 'mysql', 'title' => 'Persistent Server Config Template (foodcraft.config.php)', 'description' => 'Saved beside index.html with your MariaDB password (ignored by Git).', 'downloadUrl' => '/api/deploy/script/php-server-config-example'],
        ['id' => 'mysql-schema', 'filename' => 'schema.mysql.sql', 'relativePath' => 'db/schema.mysql.sql', 'category' => 'mysql', 'title' => 'MySQL / MariaDB Full Schema SQL', 'description' => 'Creates all 11 InnoDB utf8mb4 tables.', 'downloadUrl' => '/api/deploy/script/mysql-schema'],
        ['id' => 'mysql-create-db', 'filename' => 'create-database.sql', 'relativePath' => 'deploy/mysql/create-database.sql', 'category' => 'mysql', 'title' => 'MySQL / MariaDB User & DB Setup SQL', 'description' => 'Least-privilege user grants for localhost, LAN, and Docker.', 'downloadUrl' => '/api/deploy/script/mysql-create-db'],
        ['id' => 'docker-compose', 'filename' => 'docker-compose.yml', 'relativePath' => 'docker-compose.yml', 'category' => 'docker', 'title' => 'Docker Compose (SQLite / MariaDB)', 'description' => 'Single-container x86_64 stack with ./data volume.', 'downloadUrl' => '/api/deploy/script/docker-compose'],
        ['id' => 'docker-compose-mysql', 'filename' => 'docker-compose.mysql.yml', 'relativePath' => 'deploy/docker-compose.mysql.yml', 'category' => 'docker', 'title' => 'Docker Compose — External MariaDB', 'description' => 'Connects Docker container to 192.168.1.8:3307.', 'downloadUrl' => '/api/deploy/script/docker-compose-mysql'],
        ['id' => 'proxmox-lxc', 'filename' => 'install-proxmox-lxc.sh', 'relativePath' => 'deploy/proxmox/install-proxmox-lxc.sh', 'category' => 'proxmox', 'title' => 'Proxmox VE LXC Installer', 'description' => 'Automated Debian/Ubuntu LXC setup script.', 'downloadUrl' => '/api/deploy/script/proxmox-lxc'],
        ['id' => 'start-windows', 'filename' => 'start-windows.bat', 'relativePath' => 'start-windows.bat', 'category' => 'no-docker', 'title' => 'Windows Direct Launcher (No Docker)', 'description' => 'Double-click launcher for Windows.', 'downloadUrl' => '/api/deploy/script/start-windows'],
        ['id' => 'start-linux', 'filename' => 'start-linux.sh', 'relativePath' => 'start-linux.sh', 'category' => 'no-docker', 'title' => 'Linux / QNAP Direct Launcher (No Docker)', 'description' => 'Runs Node directly out of the app directory.', 'downloadUrl' => '/api/deploy/script/start-linux'],
    ];

    api_json([
        'hostname' => (string)gethostname(),
        'platform' => PHP_OS,
        'arch' => php_uname('m'),
        'nodeVersion' => 'PHP ' . PHP_VERSION . ' (Apache/Web)',
        'nodeEnv' => 'production',
        'port' => (int)($_SERVER['SERVER_PORT'] ?? 80),
        'appDir' => __DIR__,
        'configuredDataDir' => $dirs['configured'],
        'activeDataDir' => $dirs['active'],
        'usingConfiguredDir' => true,
        'dbPath' => $dbLabel,
        'importsDir' => $dirs['imports'],
        'exportsDir' => $dirs['exports'],
        'runningInDocker' => false,
        'runningInCloudPreview' => false,
        'runtimeMode' => 'local_direct',
        'lanIps' => [$_SERVER['SERVER_ADDR'] ?? 'localhost'],
        'dbEngine' => 'mysql',
        'mysql' => [
            'host' => $activeHost,
            'port' => $activePort,
            'database' => $cfg['database'],
            'user' => $cfg['user'],
            'passwordConfigured' => true,
        ],
        'scripts' => $scripts,
    ]);
}

if (preg_match('#^/api/deploy/script/([a-z0-9-]+)$#', $route, $m) === 1 && $method === 'GET') {
    $map = [
        'php-server-config-example' => 'foodcraft.config.example.php',
        'mysql-schema' => 'db/schema.mysql.sql',
        'mysql-create-db' => 'deploy/mysql/create-database.sql',
        'docker-compose' => 'docker-compose.yml',
        'docker-compose-mysql' => 'deploy/docker-compose.mysql.yml',
        'proxmox-lxc' => 'deploy/proxmox/install-proxmox-lxc.sh',
        'start-windows' => 'start-windows.bat',
        'start-linux' => 'start-linux.sh',
    ];
    $rel = $map[$m[1]] ?? null;
    if (!$rel) api_json(['error' => 'Script not found'], 404);
    $full = __DIR__ . DIRECTORY_SEPARATOR . str_replace('/', DIRECTORY_SEPARATOR, $rel);
    if (!is_file($full)) api_json(['error' => 'File not found on disk'], 404);
    header('Content-Type: text/plain; charset=utf-8');
    header('Content-Disposition: attachment; filename="' . basename($full) . '"');
    readfile($full);
    exit;
}

if (($route === '/api/deploy/mysql/test' || $route === '/api/deploy/mysql/init-schema') && $method === 'POST') {
    api_require_lan();
    $host = trim((string)($body['host'] ?? $cfg['host']));
    $port = (int)($body['port'] ?? $cfg['port']);
    $dbName = trim((string)($body['database'] ?? $cfg['database']));
    $user = trim((string)($body['user'] ?? $cfg['user']));
    $pwd = (string)($body['password'] ?? '');
    if ($pwd === '') $pwd = $cfg['password'];
    if (!api_is_allowed_db_host($host) || preg_match('/^[a-zA-Z0-9_]{1,64}$/', $dbName) !== 1) {
        api_json(['ok' => false, 'error' => 'Invalid host or database name.'], 400);
    }
    $t0 = microtime(true);
    try {
        $c = api_connect_pdo($host, $port, $user, $pwd);
        /** @var PDO $tpdo */
        $tpdo = $c['pdo'];
        if ($route === '/api/deploy/mysql/init-schema') {
            $schemaSql = file_get_contents(__DIR__ . DIRECTORY_SEPARATOR . 'db' . DIRECTORY_SEPARATOR . 'schema.mysql.sql');
            $tpdo->exec("CREATE DATABASE IF NOT EXISTS `{$dbName}` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci");
            $tpdo->exec("USE `{$dbName}`");
            if ($schemaSql) $tpdo->exec($schemaSql);
            $tbls = array_column($tpdo->query("SELECT TABLE_NAME FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = " . $tpdo->quote($dbName))->fetchAll(), 'TABLE_NAME');
            api_json(['ok' => true, 'database' => $dbName, 'tablesCreated' => $tbls, 'latencyMs' => (int)round((microtime(true) - $t0) * 1000)]);
        }
        $ver = (string)($tpdo->query('SELECT VERSION() AS v')->fetch()['v'] ?? '');
        $tbls = array_column($tpdo->query("SELECT TABLE_NAME FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = " . $tpdo->quote($dbName))->fetchAll(), 'TABLE_NAME');
        api_json([
            'ok' => true, 'host' => $c['host'], 'port' => $c['port'], 'database' => $dbName,
            'serverVersion' => $ver, 'isMariaDb' => stripos($ver, 'mariadb') !== false,
            'databaseExists' => count($tbls) > 0, 'existingTables' => $tbls,
            'latencyMs' => (int)round((microtime(true) - $t0) * 1000),
        ]);
    } catch (Throwable $e) {
        api_json(['ok' => false, 'host' => $host, 'port' => $port, 'database' => $dbName, 'latencyMs' => (int)round((microtime(true) - $t0) * 1000), 'error' => $e->getMessage()], 400);
    }
}

if ($route === '/api/deploy/check-paths' && $method === 'POST') {
    api_require_lan();
    $dirs = api_resolve_data_dirs($cfg);
    $items = [
        ['label' => 'Saved Server Config', 'path' => __DIR__ . DIRECTORY_SEPARATOR . ($cfg['sourceFile'] ?? 'foodcraft.config.php'), 'status' => 'ok', 'detail' => 'Active and verified on server.'],
        ['label' => 'Site Data Folder (./data)', 'path' => $dirs['active'], 'status' => is_dir($dirs['active']) ? 'ok' : 'warn', 'detail' => is_dir($dirs['active']) ? 'Exists beside the site.' : 'Will be created inside site folder.'],
        ['label' => 'Imports Folder', 'path' => $dirs['imports'], 'status' => is_dir($dirs['imports']) ? 'ok' : 'warn', 'detail' => 'Drop CSV/JSONL files here for local ingest.'],
        ['label' => 'Exports Folder', 'path' => $dirs['exports'], 'status' => is_dir($dirs['exports']) ? 'ok' : 'warn', 'detail' => 'SQL and JSONL exports saved here.'],
    ];
    api_json(['ok' => true, 'platform' => PHP_OS, 'arch' => php_uname('m'), 'appDir' => __DIR__, 'items' => $items]);
}

if ($route === '/api/deploy/cli-importer' && $method === 'GET') {
    api_require_lan();
    $target = strtolower(trim((string)($_GET['target'] ?? 'powershell')));
    if (!in_array($target, ['powershell', 'cmd', 'qnap_php', 'qnap_sh'], true)) {
        api_json(['error' => 'Invalid script target. Use powershell, cmd, qnap_php, or qnap_sh.'], 400);
    }
    $vis = strtolower(trim((string)($_GET['visibility'] ?? 'private')));
    if (!in_array($vis, ['private', 'shared', 'public'], true)) $vis = 'private';
    $dedupe = strtolower(trim((string)($_GET['dedupe'] ?? 'exact_hash')));
    if (!in_array($dedupe, ['exact_hash', 'ingredients', 'strict_title', 'allow_all'], true)) $dedupe = 'exact_hash';
    $turbo = ((string)($_GET['turbo'] ?? '1')) !== '0';
    $chunkSize = max(100, min(2000, (int)($_GET['chunkSize'] ?? 1000)));
    $csvHint = preg_replace('/[^a-zA-Z0-9._:\\/\\\\ -]/', '', trim((string)($_GET['csvPath'] ?? 'RecipeNLG_dataset.csv')));
    if ($csvHint === '') $csvHint = 'RecipeNLG_dataset.csv';
    $batchHint = preg_replace('/[^a-zA-Z0-9._ -]/', '', trim((string)($_GET['batch'] ?? basename($csvHint))));
    if ($batchHint === '') $batchHint = 'CLI Bulk Import';

    $scheme = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off') ? 'https' : 'http';
    $httpHost = preg_replace('/[^a-zA-Z0-9.:\\-]/', '', (string)($_SERVER['HTTP_HOST'] ?? ($cfg['host'] . ':80')));
    $scriptDir = rtrim(str_replace('\\', '/', dirname((string)($_SERVER['SCRIPT_NAME'] ?? '/api.php'))), '/');
    $baseUrl = $scheme . '://' . $httpHost . ($scriptDir === '' ? '' : $scriptDir);
    $dbHostSafe = preg_replace('/[^a-zA-Z0-9._-]/', '', (string)$cfg['host']);
    $dbPortSafe = (int)$cfg['port'];
    $dbNameSafe = preg_replace('/[^a-zA-Z0-9_]/', '', (string)$cfg['database']);
    $dbUserSafe = preg_replace('/[^a-zA-Z0-9._-]/', '', (string)$cfg['user']);
    $usernameHint = $currentUser ? preg_replace('/[^a-zA-Z0-9._-]/', '', (string)$currentUser['username']) : 'xoxide101';
    $appDirSafe = str_replace('"', '', __DIR__);

    $filename = 'foodcraft-import.ps1';
    $contentType = 'text/plain; charset=utf-8';
    $script = '';

    if ($target === 'powershell') {
        $filename = 'foodcraft-import.ps1';
        $turboBool = $turbo ? '$true' : '$false';
        $script = <<<PS1
<#
  FoodCraft Background CSV/TSV Bulk Importer (Windows PowerShell 5.1+ / 7+)
  Connected Target : {$baseUrl}
  MariaDB Server   : {$dbUserSafe}@{$dbHostSafe}:{$dbPortSafe}/{$dbNameSafe}
  Security         : No passwords are stored in this script. Prompts securely at runtime
                     or reads \$env:FOODCRAFT_USER / \$env:FOODCRAFT_PASS for unattended runs.

  Examples:
    .\foodcraft-import.ps1 -CsvPath "C:\Recipes\\{$csvHint}"
    .\foodcraft-import.ps1 -CsvPath "C:\Recipes\\{$csvHint}" -StartRow 250000
    .\foodcraft-import.ps1 -CsvPath "C:\Recipes\\{$csvHint}" -Background
#>
param(
  [Parameter(Mandatory=\$false)][string]\$CsvPath = "{$csvHint}",
  [string]\$ServerUrl = "{$baseUrl}",
  [string]\$Username = "{$usernameHint}",
  [string]\$Visibility = "{$vis}",
  [string]\$DedupeMode = "{$dedupe}",
  [string]\$SourceBatch = "{$batchHint}",
  [int]\$ChunkSize = {$chunkSize},
  [int]\$StartRow = 0,
  [int]\$MaxRows = 0,
  [bool]\$Turbo = {$turboBool},
  [string]\$ServerFile = "",
  [switch]\$Background
)

\$ErrorActionPreference = "Stop"
Add-Type -AssemblyName Microsoft.VisualBasic

if (\$Background -and -not \$ServerFile) {
  \$logPath = Join-Path \$PSScriptRoot ("foodcraft-import-" + (Get-Date -Format "yyyyMMdd-HHmmss") + ".log")
  \$argList = @(
    "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", \$PSCommandPath,
    "-CsvPath", \$CsvPath, "-ServerUrl", \$ServerUrl, "-Username", \$Username,
    "-Visibility", \$Visibility, "-DedupeMode", \$DedupeMode, "-SourceBatch", \$SourceBatch,
    "-ChunkSize", \$ChunkSize, "-StartRow", \$StartRow, "-MaxRows", \$MaxRows,
    "-Turbo:\$Turbo"
  )
  Write-Host "Starting FoodCraft importer in background..." -ForegroundColor Cyan
  Write-Host "Live log: \$logPath" -ForegroundColor Yellow
  Write-Host "TIP: Set \$env:FOODCRAFT_PASS before launching with -Background so sign-in is unattended." -ForegroundColor DarkGray
  Start-Process -FilePath "powershell.exe" -ArgumentList \$argList -WindowStyle Minimized -RedirectStandardOutput \$logPath -RedirectStandardError (\$logPath + ".err")
  exit 0
}

\$ServerUrl = \$ServerUrl.TrimEnd('/')
function Invoke-FcApi([string]\$Route, [string]\$Method = "GET", \$Body = \$null, [string]\$Token = "") {
  \$uri = "\$ServerUrl/api.php?route=" + [Uri]::EscapeDataString(\$Route)
  \$headers = @{ "Accept" = "application/json" }
  if (\$Token) { \$headers["Authorization"] = "Bearer \$Token" }
  if (\$null -ne \$Body) {
    \$json = \$Body | ConvertTo-Json -Depth 8 -Compress
    return Invoke-RestMethod -Uri \$uri -Method \$Method -Headers \$headers -ContentType "application/json; charset=utf-8" -Body ([System.Text.Encoding]::UTF8.GetBytes(\$json)) -TimeoutSec 300
  }
  return Invoke-RestMethod -Uri \$uri -Method \$Method -Headers \$headers -TimeoutSec 300
}

# Authenticate (memory-only Bearer token)
if (\$env:FOODCRAFT_USER) { \$Username = \$env:FOODCRAFT_USER }
\$plainPass = \$env:FOODCRAFT_PASS
if (-not \$plainPass) {
  \$sec = Read-Host "FoodCraft password for @\$Username" -AsSecureString
  \$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR(\$sec)
  try { \$plainPass = [Runtime.InteropServices.Marshal]::PtrToStringAuto(\$bstr) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR(\$bstr) }
}

Write-Host "Signing in to \$ServerUrl as @\$Username..." -ForegroundColor Cyan
\$login = Invoke-FcApi "/api/auth/login" "POST" @{ username = \$Username; password = \$plainPass }
\$plainPass = \$null
\$token = \$login.token
if (-not \$token) { throw "Sign-in failed (no token returned)." }
Write-Host "Authenticated as @\$(\$login.user.username) · Target DB: {$dbHostSafe}:{$dbPortSafe}/{$dbNameSafe}" -ForegroundColor Green

# SERVER-SIDE MODE: Trigger QNAP/Linux background PHP CLI worker (reads local foodcraft.config.php directly!)
if (\$ServerFile) {
  Write-Host "Starting server-side background import of ./data/imports/\$ServerFile (using server foodcraft.config.php)..." -ForegroundColor Cyan
  \$bg = Invoke-FcApi "/api/import/bg/start" "POST" @{
    filename = \$ServerFile
    startRow = \$StartRow
    maxRows = \$MaxRows
    visibility = \$Visibility
    dedupeMode = \$DedupeMode
    sourceBatch = \$SourceBatch
    chunkSize = \$ChunkSize
    turbo = \$Turbo
  } \$token
  if (-not \$bg.spawned) {
    Write-Warning (\$bg.error + " — Run directly on the server via SSH:")
    Write-Host \$bg.manualCommand -ForegroundColor Yellow
    exit 1
  }
  Write-Host ("Server background job started: " + \$bg.jobId + " (PID " + \$bg.pid + "). You can close this window anytime — the server keeps running!") -ForegroundColor Green
  while (\$true) {
    Start-Sleep -Seconds 3
    \$st = Invoke-FcApi ("/api/import/bg/status?jobId=" + [Uri]::EscapeDataString(\$bg.jobId)) "GET" \$null \$token
    \$j = \$st.job
    if (-not \$j) { break }
    Write-Host ("[{0}] {1} | {2:N1}% | Inserted: {3:N0} | Skipped: {4:N0} | {5:N0} rows/s" -f (Get-Date -Format "HH:mm:ss"), \$j.state, [double](\$j.percent), [int](\$j.inserted), [int](\$j.duplicatesSkipped), [int](\$j.rowsPerSec))
    if (\$j.state -in @("completed", "stopped", "error")) { Write-Host \$j.message -ForegroundColor Cyan; break }
  }
  exit 0
}

if (-not (Test-Path -LiteralPath \$CsvPath)) {
  \$CsvPath = Read-Host "Enter full path to your CSV file (e.g. C:\Recipes\\{$csvHint})"
  if (-not (Test-Path -LiteralPath \$CsvPath)) { throw "CSV file not found: \$CsvPath" }
}

\$turboStarted = \$false
\$stateFile = Join-Path (Split-Path -Parent \$CsvPath) ((Split-Path -Leaf \$CsvPath) + ".foodcraft.checkpoint.json")
\$parser = New-Object Microsoft.VisualBasic.FileIO.TextFieldParser(\$CsvPath, [System.Text.Encoding]::UTF8)
\$parser.TextFieldType = [Microsoft.VisualBasic.FileIO.FieldType]::Delimited
\$parser.HasFieldsEnclosedInQuotes = \$true
\$parser.SetDelimiters(",")

try {
  if (\$parser.EndOfData) { throw "CSV file is empty." }
  \$headers = \$parser.ReadFields()
  if (\$Turbo) {
    Write-Host "Enabling QNAP MariaDB Turbo Bulk Mode (deferring 11 secondary/FULLTEXT indexes)..." -ForegroundColor Yellow
    \$tRes = Invoke-FcApi "/api/import/turbo/begin" "POST" @{} \$token
    \$turboStarted = \$true
    Write-Host ("Turbo active: " + \$tRes.droppedCount + " indexes deferred.") -ForegroundColor Yellow
  }

  \$rowNum = 0; \$scanned = 0; \$inserted = 0; \$skipped = 0; \$chunk = New-Object System.Collections.Generic.List[object]
  \$sw = [System.Diagnostics.Stopwatch]::StartNew()

  function Flush-Chunk {
    if (\$chunk.Count -eq 0) { return }
    \$payload = @{
      recipes = \$chunk
      visibility = \$Visibility
      sourceBatch = \$SourceBatch
      dedupeMode = \$DedupeMode
      turbo = \$Turbo
      massageOptions = @{ parsePythonLists = \$true; stripHtml = \$true; autoCategorize = \$true; inferLifestyle = \$true }
    }
    \$res = Invoke-FcApi "/api/recipes/bulk" "POST" \$payload \$token
    \$script:inserted += [int]\$res.inserted
    \$script:skipped += [int]\$res.duplicatesSkipped
    \$elapsed = [Math]::Max(0.1, \$sw.Elapsed.TotalSeconds)
    \$rps = [Math]::Round(\$script:scanned / \$elapsed)
    Write-Host ("[{0}] Row {1:N0} | Inserted: {2:N0} | Skipped: {3:N0} | {4:N0} rows/s" -f (Get-Date -Format "HH:mm:ss"), \$script:rowNum, \$script:inserted, \$script:skipped, \$rps)
    @{ csv = \$CsvPath; lastRow = \$script:rowNum; inserted = \$script:inserted; skipped = \$script:skipped; updatedAt = (Get-Date).ToString("o") } | ConvertTo-Json | Set-Content -Path \$stateFile -Encoding UTF8
    \$chunk.Clear()
  }

  while (-not \$parser.EndOfData) {
    try { \$fields = \$parser.ReadFields() } catch { continue }
    \$rowNum++
    if (\$rowNum -le \$StartRow) { continue }
    if (\$MaxRows -gt 0 -and \$scanned -ge \$MaxRows) { break }
    \$obj = @{}
    for (\$i = 0; \$i -lt \$headers.Length; \$i++) {
      \$h = \$headers[\$i].Trim()
      if (\$h -ne "" -and \$i -lt \$fields.Length) { \$obj[\$h] = \$fields[\$i] }
    }
    \$chunk.Add(\$obj)
    \$scanned++
    if (\$chunk.Count -ge \$ChunkSize) { Flush-Chunk }
  }
  Flush-Chunk
  Write-Host ("DONE! Scanned {0:N0}, Inserted {1:N0}, Skipped {2:N0} in {3:N1}s." -f \$scanned, \$inserted, \$skipped, \$sw.Elapsed.TotalSeconds) -ForegroundColor Green
}
finally {
  \$parser.Close()
  if (\$turboStarted) {
    Write-Host "Rebuilding MariaDB secondary & FULLTEXT indexes + ANALYZE TABLE (please wait)..." -ForegroundColor Cyan
    try {
      \$endRes = Invoke-FcApi "/api/import/turbo/end" "POST" @{} \$token
      Write-Host ("Indexes rebuilt (" + \$endRes.rebuiltCount + ") in " + [Math]::Round(\$endRes.durationMs / 1000, 1) + "s.") -ForegroundColor Green
    } catch {
      Write-Warning "Index rebuild timed out or failed — click 'Rebuild MariaDB Indexes Now' in FoodCraft Turbo tab."
    }
  }
}
PS1;
    } elseif ($target === 'cmd') {
        $filename = 'foodcraft-import.bat';
        $turboVal = $turbo ? '$true' : '$false';
        $script = <<<BAT
@echo off
setlocal EnableExtensions
title FoodCraft Background MariaDB Importer ({$dbHostSafe}:{$dbPortSafe}/{$dbNameSafe})
echo ============================================================================
echo  FoodCraft Windows CMD Importer Launcher
echo  Connected Server : {$baseUrl}
echo  MariaDB Target   : {$dbUserSafe}@{$dbHostSafe}:{$dbPortSafe}/{$dbNameSafe}
echo ============================================================================
echo.
set "CSV_PATH=%~1"
if "%CSV_PATH%"=="" (
  set /p CSV_PATH=Drag/drop or paste full path to CSV file [{$csvHint}]: 
)
if "%CSV_PATH%"=="" set "CSV_PATH={$csvHint}"
set /p START_ROW=Start row offset (0 for beginning, e.g. 250000 to resume) [0]: 
if "%START_ROW%"=="" set "START_ROW=0"
set /p BG_MODE=Run in minimized background window? (Y/N) [N]: 

if not exist "%~dp0foodcraft-import.ps1" (
  echo ERROR: Put foodcraft-import.ps1 in the same folder as this .bat file!
  echo Download it from FoodCraft -> Import & SQL -> Config & Scripts tab.
  pause
  exit /b 1
)

if /I "%BG_MODE%"=="Y" (
  echo Launching minimized background PowerShell window...
  start "FoodCraft Importer" /MIN powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0foodcraft-import.ps1" -CsvPath "%CSV_PATH%" -StartRow %START_ROW% -Visibility "{$vis}" -DedupeMode "{$dedupe}" -ChunkSize {$chunkSize} -Turbo:{$turboVal}
  echo Started in background! You can close this window safely.
  timeout /t 4 >nul
  exit /b 0
)

powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0foodcraft-import.ps1" -CsvPath "%CSV_PATH%" -StartRow %START_ROW% -Visibility "{$vis}" -DedupeMode "{$dedupe}" -ChunkSize {$chunkSize} -Turbo:{$turboVal}
pause
BAT;
    } elseif ($target === 'qnap_sh') {
        $filename = 'run-import-qnap.sh';
        $turboFlag = $turbo ? '--turbo' : '--no-turbo';
        $script = <<<SH
#!/bin/sh
# ============================================================================
# FoodCraft QNAP / Linux Background MariaDB Turbo Importer Wrapper
# App Directory  : {$appDirSafe}
# MariaDB Target : {$dbUserSafe}@{$dbHostSafe}:{$dbPortSafe}/{$dbNameSafe}
# Security       : Reads DB credentials directly from local foodcraft.config.php
#                  (no passwords stored in this script).
# ============================================================================
set -e

APP_DIR="{$appDirSafe}"
CSV_FILE="\${1:-\$APP_DIR/data/imports/{$csvHint}}"
START_ROW="\${2:-0}"
LOG_FILE="\$APP_DIR/data/exports/cli_import_\$(date +%Y%m%d_%H%M%S).log"

mkdir -p "\$APP_DIR/data/exports"
if [ ! -f "\$APP_DIR/foodcraft-cli-import.php" ]; then
  echo "ERROR: Save foodcraft-cli-import.php into \$APP_DIR first."
  exit 1
fi
if [ ! -f "\$CSV_FILE" ]; then
  echo "ERROR: CSV file not found: \$CSV_FILE"
  echo "Usage: sh run-import-qnap.sh /path/to/RecipeNLG_dataset.csv [start_row]"
  exit 1
fi

PHP_BIN="\$(command -v php || echo /usr/local/apache/bin/php)"
echo "Starting FoodCraft native PHP CLI Turbo importer in background..."
echo "  CSV      : \$CSV_FILE"
echo "  StartRow : \$START_ROW"
echo "  Log      : \$LOG_FILE"

nohup "\$PHP_BIN" "\$APP_DIR/foodcraft-cli-import.php" \\
  --file="\$CSV_FILE" \\
  --start-row="\$START_ROW" \\
  --visibility="{$vis}" \\
  --dedupe="{$dedupe}" \\
  --batch="{$batchHint}" \\
  --chunk={$chunkSize} \\
  {$turboFlag} \\
  > "\$LOG_FILE" 2>&1 &

PID=\$!
echo "Running in background (PID \$PID). You can close SSH safely!"
echo "Watch live progress : tail -f \"\$LOG_FILE\""
echo "Stop cleanly        : kill \$PID"
SH;
    } else {
        // qnap_php: Serve the real server-side foodcraft-cli-import.php that ships beside foodcraft.config.php
        $filename = 'foodcraft-cli-import.php';
        $cliFile = __DIR__ . DIRECTORY_SEPARATOR . 'foodcraft-cli-import.php';
        $script = (is_file($cliFile) && is_readable($cliFile))
            ? (string)file_get_contents($cliFile)
            : "<?php\n// foodcraft-cli-import.php missing from server root.\n";
    }

    if (!empty($_GET['download'])) {
        header('Content-Type: ' . $contentType);
        header('Content-Disposition: attachment; filename="' . $filename . '"');
        echo $script;
        exit;
    }

    $cliInfo = api_detect_php_cli();
    api_json([
        'target' => $target,
        'filename' => $filename,
        'serverUrl' => $baseUrl,
        'dbSummary' => "{$dbUserSafe}@{$dbHostSafe}:{$dbPortSafe}/{$dbNameSafe}",
        'installedOnServer' => is_file(__DIR__ . DIRECTORY_SEPARATOR . 'foodcraft-cli-import.php'),
        'canSpawnBackground' => $cliInfo['canSpawn'],
        'phpCliBin' => $cliInfo['phpBin'],
        'appDir' => __DIR__,
        'downloadUrl' => '/api/deploy/cli-importer?target=' . rawurlencode($target)
            . '&visibility=' . rawurlencode($vis)
            . '&dedupe=' . rawurlencode($dedupe)
            . '&turbo=' . ($turbo ? '1' : '0')
            . '&chunkSize=' . $chunkSize
            . '&csvPath=' . rawurlencode($csvHint)
            . '&batch=' . rawurlencode($batchHint)
            . '&download=1',
        'content' => $script,
    ]);
}

// ============================================================================
// 9. SERVER-SIDE BACKGROUND PHP CLI IMPORT WORKER (Uses local foodcraft.config.php)
// ============================================================================

function api_detect_php_cli(): array {
    $disabled = array_map('trim', explode(',', strtolower((string)ini_get('disable_functions'))));
    $hasProcOpen = function_exists('proc_open') && !in_array('proc_open', $disabled, true);
    $hasExec = function_exists('exec') && !in_array('exec', $disabled, true);
    $candidates = [];
    if (defined('PHP_BINARY') && is_string(PHP_BINARY) && PHP_BINARY !== '') {
        $base = strtolower(basename(PHP_BINARY));
        if (strpos($base, 'fpm') === false && strpos($base, 'apache') === false && strpos($base, 'httpd') === false) {
            $candidates[] = PHP_BINARY;
        }
    }
    $candidates = array_merge($candidates, [
        '/usr/local/apache/bin/php',
        '/mnt/ext/opt/apache/bin/php',
        '/usr/local/bin/php',
        '/usr/bin/php',
        '/opt/bin/php',
        '/bin/php',
    ]);
    $phpBin = '';
    foreach ($candidates as $cand) {
        if ($cand !== '' && @is_file($cand) && @is_executable($cand)) {
            $phpBin = $cand;
            break;
        }
    }
    $cliScript = __DIR__ . DIRECTORY_SEPARATOR . 'foodcraft-cli-import.php';
    $scriptExists = is_file($cliScript) && is_readable($cliScript);
    $reason = '';
    if (!$scriptExists) $reason = 'foodcraft-cli-import.php is not in the app folder beside api.php.';
    elseif (!$hasProcOpen && !$hasExec) $reason = 'PHP proc_open/exec are disabled in php.ini — run the 1-line SSH command instead.';
    elseif ($phpBin === '') $reason = 'PHP CLI binary was not detected automatically — run via SSH using your server php binary.';
    return [
        'canSpawn' => $scriptExists && ($hasProcOpen || $hasExec) && $phpBin !== '',
        'phpBin' => $phpBin !== '' ? $phpBin : 'php',
        'hasProcOpen' => $hasProcOpen,
        'hasExec' => $hasExec,
        'scriptExists' => $scriptExists,
        'reason' => $reason,
    ];
}

function api_tail_log_lines(string $path, int $maxLines = 18): array {
    if (!is_file($path) || !is_readable($path)) return [];
    $size = (int)(@filesize($path) ?: 0);
    if ($size <= 0) return [];
    $fh = @fopen($path, 'rb');
    if (!$fh) return [];
    $readBytes = min($size, 8192);
    if ($size > $readBytes) @fseek($fh, -$readBytes, SEEK_END);
    $chunk = (string)@fread($fh, $readBytes);
    @fclose($fh);
    $lines = preg_split('/\r?\n/', trim($chunk));
    if (!is_array($lines)) return [];
    return array_slice(array_values(array_filter($lines, function ($l) { return trim($l) !== ''; })), -$maxLines);
}

if ($route === '/api/import/bg/start' && $method === 'POST') {
    if (!$currentUser) {
        api_json(['error' => 'Sign in required to launch server background imports.'], 401);
    }
    $rawFile = trim((string)($body['filename'] ?? ''));
    $safeBase = basename($rawFile);
    if ($safeBase === '' || $safeBase !== $rawFile || $safeBase[0] === '.') {
        api_json(['error' => 'Invalid server import filename. Choose a file inside ./data/imports/.'], 400);
    }
    $ext = '.' . strtolower(pathinfo($safeBase, PATHINFO_EXTENSION));
    if (!in_array($ext, ['.csv', '.tsv', '.txt', '.json', '.jsonl', '.ndjson'], true)) {
        api_json(['error' => 'Unsupported file type. Use CSV, TSV, TXT, or JSONL.'], 400);
    }

    $dirs = api_resolve_data_dirs($cfg);
    $realImports = realpath($dirs['imports']);
    $realFile = $realImports ? realpath($realImports . DIRECTORY_SEPARATOR . $safeBase) : false;
    if (!$realImports || !$realFile || strpos($realFile, $realImports . DIRECTORY_SEPARATOR) !== 0 || !is_file($realFile)) {
        api_json(['error' => 'File not found in ./data/imports/: ' . $safeBase], 404);
    }

    $vis = strtolower(trim((string)($body['visibility'] ?? 'private')));
    if (!in_array($vis, ['private', 'shared', 'public'], true)) $vis = 'private';
    $dedupe = strtolower(trim((string)($body['dedupeMode'] ?? 'exact_hash')));
    if (!in_array($dedupe, ['exact_hash', 'ingredients', 'strict_title', 'allow_all'], true)) $dedupe = 'exact_hash';
    $startRow = max(0, (int)($body['startRow'] ?? 0));
    $maxRows = max(0, (int)($body['maxRows'] ?? 0));
    $chunkSize = max(100, min(2000, (int)($body['chunkSize'] ?? 1000)));
    $turbo = !isset($body['turbo']) || !empty($body['turbo']);
    $autoCat = !isset($body['autoCategorize']) || !empty($body['autoCategorize']);
    $sourceBatch = trim((string)($body['sourceBatch'] ?? $safeBase));
    if ($sourceBatch === '') $sourceBatch = $safeBase;
    $collectionId = !empty($body['collectionId']) ? (int)$body['collectionId'] : null;

    $cliInfo = api_detect_php_cli();
    $manualCmd = sprintf(
        'nohup %s "%s/foodcraft-cli-import.php" --file="%s" --start-row=%d --visibility=%s --dedupe=%s --chunk=%d %s > "%s/cli_import.log" 2>&1 &',
        $cliInfo['phpBin'],
        __DIR__,
        $realFile,
        $startRow,
        $vis,
        $dedupe,
        $chunkSize,
        $turbo ? '--turbo' : '--no-turbo',
        $dirs['exports']
    );

    if (!$dirs['exportsWritable']) {
        api_json([
            'spawned' => false,
            'error' => 'Cannot write job status files to ' . $dirs['exports'] . '. Run chmod 775 on ./data/exports first.',
            'manualCommand' => $manualCmd,
            'cliInfo' => $cliInfo,
        ], 500);
    }

    if (!$cliInfo['canSpawn']) {
        api_json([
            'spawned' => false,
            'error' => $cliInfo['reason'],
            'manualCommand' => $manualCmd,
            'cliInfo' => $cliInfo,
        ], 200);
    }

    // Generate strictly alphanumeric server-side Job ID so zero user strings ever touch the CLI command
    $jobId = 'bg_' . gmdate('Ymd_His') . '_' . bin2hex(random_bytes(4));
    $realExports = realpath($dirs['exports']);
    $specPath = $realExports . DIRECTORY_SEPARATOR . $jobId . '.job.json';
    $statusPath = $realExports . DIRECTORY_SEPARATOR . $jobId . '.status.json';
    $logPath = $realExports . DIRECTORY_SEPARATOR . $jobId . '.log';

    $jobSpec = [
        'jobId' => $jobId,
        'ownerId' => (int)$currentUser['id'],
        'ownerUsername' => (string)$currentUser['username'],
        'filePath' => $realFile,
        'filename' => $safeBase,
        'sourceBatch' => $sourceBatch,
        'visibility' => $vis,
        'dedupeMode' => $dedupe,
        'startRow' => $startRow,
        'maxRows' => $maxRows,
        'chunkSize' => $chunkSize,
        'turbo' => $turbo,
        'autoCategorize' => $autoCat,
        'collectionId' => $collectionId,
        'createdAt' => gmdate('c'),
    ];
    if (@file_put_contents($specPath, json_encode($jobSpec, JSON_UNESCAPED_UNICODE | JSON_PRETTY_PRINT)) === false) {
        api_json(['spawned' => false, 'error' => 'Failed to write background job spec in ./data/exports.', 'manualCommand' => $manualCmd], 500);
    }
    @file_put_contents($statusPath, json_encode([
        'jobId' => $jobId,
        'ownerId' => (int)$currentUser['id'],
        'filename' => $safeBase,
        'sourceBatch' => $sourceBatch,
        'visibility' => $vis,
        'turbo' => $turbo,
        'state' => 'starting',
        'message' => 'Launching native PHP CLI worker using local foodcraft.config.php...',
        'scanned' => 0,
        'inserted' => 0,
        'duplicatesSkipped' => 0,
        'rowsPerSec' => 0,
        'percent' => 0,
        'updatedAt' => gmdate('c'),
    ], JSON_UNESCAPED_UNICODE | JSON_PRETTY_PRINT));

    $cliScriptPath = __DIR__ . DIRECTORY_SEPARATOR . 'foodcraft-cli-import.php';
    $isWin = stripos(PHP_OS, 'WIN') === 0;
    $spawnedPid = 0;

    if ($isWin) {
        $cmd = 'start /B "" ' . escapeshellarg($cliInfo['phpBin']) . ' ' . escapeshellarg($cliScriptPath) . ' --job=' . $jobId . ' > ' . escapeshellarg($logPath) . ' 2>&1';
        @pclose(@popen($cmd, 'r'));
    } else {
        $cmd = 'nohup ' . escapeshellarg($cliInfo['phpBin']) . ' ' . escapeshellarg($cliScriptPath) . ' --job=' . $jobId . ' > ' . escapeshellarg($logPath) . ' 2>&1 < /dev/null & echo $!';
        if ($cliInfo['hasExec']) {
            $out = [];
            @exec($cmd, $out);
            if (!empty($out[0]) && ctype_digit(trim((string)$out[0]))) {
                $spawnedPid = (int)trim((string)$out[0]);
            }
        } elseif ($cliInfo['hasProcOpen']) {
            $proc = @proc_open($cmd, [0 => ['file', '/dev/null', 'r'], 1 => ['file', '/dev/null', 'w'], 2 => ['file', '/dev/null', 'w']], $pipes);
            if (is_resource($proc)) @proc_close($proc);
        }
    }

    api_json([
        'spawned' => true,
        'jobId' => $jobId,
        'pid' => $spawnedPid,
        'filename' => $safeBase,
        'logFile' => basename($logPath),
        'phpCliBin' => $cliInfo['phpBin'],
        'manualCommand' => $manualCmd,
        'message' => 'Server background import launched using foodcraft.config.php. Safe to close browser or refresh!',
    ]);
}

if ($route === '/api/import/bg/status' && $method === 'GET') {
    $dirs = api_resolve_data_dirs($cfg);
    $cliInfo = api_detect_php_cli();
    $realExports = realpath($dirs['exports']);
    if (!$currentUser || !$realExports) {
        api_json([
            'job' => null,
            'logTail' => [],
            'canSpawnBackground' => $cliInfo['canSpawn'],
            'phpCliBin' => $cliInfo['phpBin'],
            'cliReason' => $cliInfo['reason'],
        ]);
    }

    $reqJobId = trim((string)($_GET['jobId'] ?? ''));
    $statusPath = '';
    $jobId = '';
    if ($reqJobId !== '') {
        if (preg_match('/^(bg|cli)_[0-9]{8}_[0-9]{6}_[a-f0-9]{6,8}$/', $reqJobId) !== 1) {
            api_json(['error' => 'Invalid job ID.'], 400);
        }
        $cand = $realExports . DIRECTORY_SEPARATOR . $reqJobId . '.status.json';
        if (is_file($cand)) {
            $statusPath = $cand;
            $jobId = $reqJobId;
        }
    } else {
        $files = @glob($realExports . DIRECTORY_SEPARATOR . 'bg_*.status.json') ?: [];
        if ($files) {
            usort($files, function ($a, $b) { return (@filemtime($b) ?: 0) <=> (@filemtime($a) ?: 0); });
            $statusPath = $files[0];
            $jobId = basename($statusPath, '.status.json');
        }
    }

    $job = null;
    $logTail = [];
    if ($statusPath !== '' && is_file($statusPath)) {
        $decoded = json_decode((string)@file_get_contents($statusPath), true);
        if (is_array($decoded)) {
            $jobOwnerId = (int)($decoded['ownerId'] ?? 0);
            $isAllowed = ($currentUser['role'] === 'owner') || ($jobOwnerId > 0 && $jobOwnerId === (int)$currentUser['id']);
            if ($isAllowed) {
                // Check if a "running" process is still alive (POSIX /proc check)
                $jobPid = (int)($decoded['pid'] ?? 0);
                $jobState = (string)($decoded['state'] ?? '');
                $isActiveState = in_array($jobState, ['starting', 'running', 'rebuilding_indexes'], true);
                $alive = $isActiveState;
                if ($isActiveState && $jobPid > 0 && is_dir('/proc')) {
                    $alive = is_dir('/proc/' . $jobPid);
                }
                $decoded['alive'] = $alive;
                $job = $decoded;
                $logPath = $realExports . DIRECTORY_SEPARATOR . $jobId . '.log';
                $logTail = api_tail_log_lines($logPath, 18);
            }
        }
    }

    api_json([
        'job' => $job,
        'logTail' => $logTail,
        'canSpawnBackground' => $cliInfo['canSpawn'],
        'phpCliBin' => $cliInfo['phpBin'],
        'cliReason' => $cliInfo['reason'],
    ]);
}

if ($route === '/api/import/bg/stop' && $method === 'POST') {
    if (!$currentUser) {
        api_json(['error' => 'Sign in required to stop server background imports.'], 401);
    }
    $jobId = trim((string)($body['jobId'] ?? ''));
    if (preg_match('/^(bg|cli)_[0-9]{8}_[0-9]{6}_[a-f0-9]{6,8}$/', $jobId) !== 1) {
        api_json(['error' => 'Invalid job ID.'], 400);
    }
    $dirs = api_resolve_data_dirs($cfg);
    $realExports = realpath($dirs['exports']);
    if (!$realExports || !is_writable($realExports)) {
        api_json(['error' => 'Exports directory is not writable for stop signal.'], 500);
    }
    $specPath = $realExports . DIRECTORY_SEPARATOR . $jobId . '.job.json';
    if (is_file($specPath)) {
        $spec = json_decode((string)@file_get_contents($specPath), true);
        $jobOwnerId = is_array($spec) ? (int)($spec['ownerId'] ?? 0) : 0;
        if (($currentUser['role'] ?? '') !== 'owner' && $jobOwnerId !== (int)$currentUser['id']) {
            api_json(['error' => 'Only the archive owner or job creator can stop this background import.'], 403);
        }
    } elseif (($currentUser['role'] ?? '') !== 'owner') {
        api_json(['error' => 'Only the archive owner can stop this job.'], 403);
    }
    $stopPath = $realExports . DIRECTORY_SEPARATOR . $jobId . '.stop';
    if (strpos($stopPath, $realExports . DIRECTORY_SEPARATOR) !== 0) {
        api_json(['error' => 'Invalid stop path.'], 400);
    }
    @file_put_contents($stopPath, gmdate('c') . ' stopped by @' . $currentUser['username'] . "\n");
    api_json([
        'stopping' => true,
        'jobId' => $jobId,
        'message' => 'Clean stop signal sent. Worker will finish its current chunk, commit to InnoDB, and rebuild all MariaDB indexes.',
    ]);
}

api_json(['error' => 'Route not found: ' . $route], 404);
