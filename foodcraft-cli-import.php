<?php
/**
 * ============================================================================
 * FoodCraft — Server-Side Native PHP CLI MariaDB Turbo Bulk Importer
 * ============================================================================
 * Ships directly beside `api.php` and `foodcraft.config.php` on your QNAP /
 * Linux / Windows server. Reads MariaDB connection info straight from local
 * `foodcraft.config.php` (never embeds or exposes passwords), streams CSV /
 * TSV / JSONL archives in 1,000-row InnoDB commits with MariaDB Turbo index
 * acceleration, auto-categorization, lifestyle inference, and clean stop/resume.
 *
 * Modes:
 *   1. Launched in background by FoodCraft UI (`api.php`):
 *        php foodcraft-cli-import.php --job=bg_20261201_213000_a1b2c3d4
 *   2. Run directly via SSH / Terminal / Windows CMD:
 *        php foodcraft-cli-import.php --file=./data/imports/RecipeNLG_dataset.csv --turbo
 *        php foodcraft-cli-import.php --file=./data/imports/RecipeNLG_dataset.csv --start-row=250000 --visibility=private --turbo
 *        php foodcraft-cli-import.php --file=C:\Recipes\recipes.csv --config=\\192.168.43.8\Web\craft\foodcraft\foodcraft.config.php --turbo
 * ============================================================================
 */

declare(strict_types=1);

if (PHP_SAPI !== 'cli') {
    http_response_code(403);
    header('Content-Type: text/plain; charset=utf-8');
    exit("FoodCraft CLI Importer can only run from the command line or server background worker.\n");
}

@set_time_limit(0);
@ini_set('memory_limit', '512M');

$appDir = __DIR__;

// ----------------------------------------------------------------------------
// 1. Parse CLI Options & Optional Server-Generated Job Spec (--job=...)
// ----------------------------------------------------------------------------
$opts = getopt('', [
    'job::',
    'file::',
    'config::',
    'start-row::',
    'max-rows::',
    'visibility::',
    'dedupe::',
    'batch::',
    'chunk::',
    'owner::',
    'owner-id::',
    'collection-id::',
    'turbo',
    'no-turbo',
    'auto-cat',
    'no-auto-cat',
    'help',
]);

if (isset($opts['help'])) {
    echo "FoodCraft Server-Side MariaDB Turbo Importer (reads local foodcraft.config.php)\n\n";
    echo "Usage:\n";
    echo "  php foodcraft-cli-import.php --file=./data/imports/RecipeNLG_dataset.csv [options]\n";
    echo "  php foodcraft-cli-import.php --job=<jobId>\n\n";
    echo "Options:\n";
    echo "  --file=PATH          Path to CSV, TSV, or JSONL archive\n";
    echo "  --config=PATH        Optional path to foodcraft.config.php (default: ./foodcraft.config.php)\n";
    echo "  --start-row=N        Skip first N data rows to resume (default: 0)\n";
    echo "  --max-rows=N         Stop after N rows (0 = all rows, default: 0)\n";
    echo "  --visibility=MODE    private | shared | public (default: private)\n";
    echo "  --dedupe=MODE        exact_hash | ingredients | strict_title | allow_all (default: exact_hash)\n";
    echo "  --batch=LABEL        Source batch label (default: CSV filename)\n";
    echo "  --chunk=N            Rows per InnoDB commit, 100..2000 (default: 1000)\n";
    echo "  --owner=USERNAME     Owner username in MariaDB users table (default: archive owner)\n";
    echo "  --turbo / --no-turbo Defer & rebuild 11 secondary/FULLTEXT indexes (default: --turbo)\n";
    echo "  --no-auto-cat        Skip heuristic category/lifestyle tagging during import\n";
    exit(0);
}

// Load foodcraft.config.php (or --config=PATH)
$cfgPath = isset($opts['config']) && is_string($opts['config']) && trim($opts['config']) !== ''
    ? trim($opts['config'])
    : ($appDir . DIRECTORY_SEPARATOR . 'foodcraft.config.php');

if (!is_file($cfgPath) || !is_readable($cfgPath)) {
    fwrite(STDERR, "[ERROR] foodcraft.config.php not found or unreadable at: {$cfgPath}\n");
    fwrite(STDERR, "        Save your MariaDB config from FoodCraft Setup first, or pass --config=/path/to/foodcraft.config.php\n");
    exit(1);
}

$cfgLoaded = include $cfgPath;
if (!is_array($cfgLoaded)) {
    fwrite(STDERR, "[ERROR] Invalid foodcraft.config.php format at: {$cfgPath}\n");
    exit(1);
}

$dbHost = trim((string)($cfgLoaded['host'] ?? '192.168.43.8'));
$dbPort = (int)($cfgLoaded['port'] ?? 3307);
$dbName = trim((string)($cfgLoaded['database'] ?? 'foodcraft'));
$dbUser = trim((string)($cfgLoaded['user'] ?? 'foodcraft'));
$dbPass = is_string($cfgLoaded['password'] ?? null) ? $cfgLoaded['password'] : '';
$dataDirCfg = trim((string)($cfgLoaded['dataDir'] ?? './data'));

$activeDataDir = ($dataDirCfg === './data' || $dataDirCfg === 'data' || $dataDirCfg === '.\\data')
    ? ($appDir . DIRECTORY_SEPARATOR . 'data')
    : (($dataDirCfg[0] === '/' || preg_match('/^[a-zA-Z]:[\\\\\\/]/', $dataDirCfg) === 1)
        ? $dataDirCfg
        : ($appDir . DIRECTORY_SEPARATOR . ltrim($dataDirCfg, './\\')));
$exportsDir = $activeDataDir . DIRECTORY_SEPARATOR . 'exports';
$importsDir = $activeDataDir . DIRECTORY_SEPARATOR . 'imports';
if (!is_dir($exportsDir)) @mkdir($exportsDir, 0775, true);

// Resolve job spec if launched via --job=<jobId>
$jobId = '';
$jobSpec = null;
$statusFile = '';
$stopFile = '';
if (isset($opts['job']) && is_string($opts['job']) && trim($opts['job']) !== '') {
    $jobId = trim($opts['job']);
    if (preg_match('/^bg_[0-9]{8}_[0-9]{6}_[a-f0-9]{8}$/', $jobId) !== 1) {
        fwrite(STDERR, "[ERROR] Invalid job ID format.\n");
        exit(1);
    }
    $realExports = realpath($exportsDir);
    $specPath = $realExports ? ($realExports . DIRECTORY_SEPARATOR . $jobId . '.job.json') : '';
    if (!$specPath || !is_file($specPath)) {
        fwrite(STDERR, "[ERROR] Job spec not found: {$specPath}\n");
        exit(1);
    }
    $decodedSpec = json_decode((string)file_get_contents($specPath), true);
    if (!is_array($decodedSpec)) {
        fwrite(STDERR, "[ERROR] Invalid job spec JSON.\n");
        exit(1);
    }
    $jobSpec = $decodedSpec;
    $statusFile = $realExports . DIRECTORY_SEPARATOR . $jobId . '.status.json';
    $stopFile = $realExports . DIRECTORY_SEPARATOR . $jobId . '.stop';
} else {
    $jobId = 'cli_' . gmdate('Ymd_His') . '_' . bin2hex(random_bytes(3));
    $realExports = realpath($exportsDir);
    if ($realExports && is_writable($realExports)) {
        $statusFile = $realExports . DIRECTORY_SEPARATOR . $jobId . '.status.json';
        $stopFile = $realExports . DIRECTORY_SEPARATOR . $jobId . '.stop';
    }
}

$csvFile = $jobSpec
    ? (string)($jobSpec['filePath'] ?? '')
    : trim((string)($opts['file'] ?? ($argv[1] ?? '')));

if ($csvFile === '' || !is_file($csvFile) || !is_readable($csvFile)) {
    fwrite(STDERR, "[ERROR] Input file not found or unreadable: {$csvFile}\n");
    fwrite(STDERR, "        Example: php foodcraft-cli-import.php --file=./data/imports/RecipeNLG_dataset.csv --turbo\n");
    exit(1);
}

$startRow = $jobSpec ? max(0, (int)($jobSpec['startRow'] ?? 0)) : max(0, (int)($opts['start-row'] ?? 0));
$maxRows = $jobSpec ? max(0, (int)($jobSpec['maxRows'] ?? 0)) : max(0, (int)($opts['max-rows'] ?? 0));
$rawVis = $jobSpec ? (string)($jobSpec['visibility'] ?? 'private') : (string)($opts['visibility'] ?? 'private');
$visibility = in_array($rawVis, ['private', 'shared', 'public'], true) ? $rawVis : 'private';
$rawDedupe = $jobSpec ? (string)($jobSpec['dedupeMode'] ?? 'exact_hash') : (string)($opts['dedupe'] ?? 'exact_hash');
$dedupeMode = in_array($rawDedupe, ['exact_hash', 'ingredients', 'strict_title', 'allow_all'], true) ? $rawDedupe : 'exact_hash';
$sourceBatch = $jobSpec
    ? trim((string)($jobSpec['sourceBatch'] ?? basename($csvFile)))
    : trim((string)($opts['batch'] ?? basename($csvFile)));
if ($sourceBatch === '') $sourceBatch = basename($csvFile);
$chunkSize = $jobSpec
    ? max(100, min(2000, (int)($jobSpec['chunkSize'] ?? 1000)))
    : max(100, min(2000, (int)($opts['chunk'] ?? 1000)));
$useTurbo = $jobSpec
    ? !empty($jobSpec['turbo'])
    : !isset($opts['no-turbo']);
$useAutoCat = $jobSpec
    ? (($jobSpec['autoCategorize'] ?? true) !== false)
    : !isset($opts['no-auto-cat']);
$ownerIdOverride = $jobSpec ? (int)($jobSpec['ownerId'] ?? 0) : (int)($opts['owner-id'] ?? 0);
$ownerUsername = $jobSpec ? trim((string)($jobSpec['ownerUsername'] ?? '')) : trim((string)($opts['owner'] ?? ''));
$collectionId = $jobSpec && !empty($jobSpec['collectionId'])
    ? (int)$jobSpec['collectionId']
    : (!empty($opts['collection-id']) ? (int)$opts['collection-id'] : null);

$fileSizeBytes = (int)(@filesize($csvFile) ?: 0);
$fileExt = strtolower(pathinfo($csvFile, PATHINFO_EXTENSION));
$isJsonl = in_array($fileExt, ['jsonl', 'ndjson'], true);
$pid = function_exists('getmypid') ? (int)getmypid() : 0;

$writeStatus = function (array $payload) use ($statusFile, $jobId, $pid, $csvFile, $sourceBatch, $visibility, $dedupeMode, $useTurbo, $fileSizeBytes): void {
    if ($statusFile === '') return;
    $full = array_merge([
        'jobId' => $jobId,
        'pid' => $pid,
        'filename' => basename($csvFile),
        'sourceBatch' => $sourceBatch,
        'visibility' => $visibility,
        'dedupeMode' => $dedupeMode,
        'turbo' => $useTurbo,
        'fileSizeBytes' => $fileSizeBytes,
        'updatedAt' => gmdate('c'),
    ], $payload);
    $tmp = $statusFile . '.tmp';
    if (@file_put_contents($tmp, json_encode($full, JSON_UNESCAPED_UNICODE | JSON_PRETTY_PRINT)) !== false) {
        @rename($tmp, $statusFile);
    }
};

$logLine = function (string $msg): void {
    echo '[' . date('Y-m-d H:i:s') . '] ' . $msg . "\n";
    if (function_exists('flush')) @flush();
};

$writeStatus([
    'state' => 'starting',
    'message' => 'Connecting to MariaDB using foodcraft.config.php...',
    'scanned' => 0,
    'inserted' => 0,
    'duplicatesSkipped' => 0,
    'rowsPerSec' => 0,
    'percent' => 0,
]);

// ----------------------------------------------------------------------------
// 2. Connect to MariaDB via Local foodcraft.config.php
// ----------------------------------------------------------------------------
function cli_connect_mariadb(string $host, int $port, string $dbName, string $user, string $pass): array {
    $tcpHost = strtolower($host) === 'localhost' ? '127.0.0.1' : $host;
    $attempts = [[$tcpHost, $port]];
    if ($tcpHost !== '127.0.0.1') $attempts[] = ['127.0.0.1', $port];
    if ($port === 3306) $attempts[] = [$tcpHost, 3307];
    elseif ($port === 3307) $attempts[] = [$tcpHost, 3306];

    $opts = [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        PDO::ATTR_TIMEOUT => 8,
    ];
    $lastErr = null;
    foreach ($attempts as [$h, $p]) {
        try {
            $dsn = sprintf('mysql:host=%s;port=%d;dbname=%s;charset=utf8mb4', $h, $p, $dbName);
            $pdo = new PDO($dsn, $user, $pass, $opts);
            return ['pdo' => $pdo, 'host' => $h, 'port' => $p];
        } catch (Throwable $e) {
            $lastErr = $e;
            if (stripos($e->getMessage(), 'Access denied') !== false) throw $e;
        }
    }
    throw $lastErr ?: new RuntimeException('Unable to connect to MariaDB.');
}

try {
    $conn = cli_connect_mariadb($dbHost, $dbPort, $dbName, $dbUser, $dbPass);
    /** @var PDO $pdo */
    $pdo = $conn['pdo'];
    $activeHost = $conn['host'];
    $activePort = $conn['port'];
} catch (Throwable $e) {
    $errMsg = 'MariaDB connection failed: ' . $e->getMessage();
    $logLine('[ERROR] ' . $errMsg);
    $writeStatus(['state' => 'error', 'message' => $errMsg, 'error' => $errMsg]);
    exit(1);
}

// Resolve Owner Account
if ($ownerIdOverride > 0) {
    $uStmt = $pdo->prepare('SELECT id, username FROM users WHERE id = ? LIMIT 1');
    $uStmt->execute([$ownerIdOverride]);
    $owner = $uStmt->fetch();
} else {
    $uStmt = $pdo->prepare('SELECT id, username FROM users WHERE username = ? OR role = "owner" ORDER BY (username = ?) DESC, id ASC LIMIT 1');
    $uStmt->execute([$ownerUsername !== '' ? $ownerUsername : 'xoxide101', $ownerUsername !== '' ? $ownerUsername : 'xoxide101']);
    $owner = $uStmt->fetch();
}
if (!$owner) {
    $errMsg = 'No user/owner account found in MariaDB users table.';
    $logLine('[ERROR] ' . $errMsg);
    $writeStatus(['state' => 'error', 'message' => $errMsg, 'error' => $errMsg]);
    exit(1);
}
$ownerId = (int)$owner['id'];

// Hard-coded allowlist of 11 non-FK, non-dedupe Turbo indexes (identical to api.php)
$turboIndexDefs = [
    'ft_recipes_search' => 'ADD FULLTEXT KEY `ft_recipes_search` (`title`, `description`, `ingredients_text`, `cuisine`, `lifestyle_tags_text`)',
    'idx_recipes_title' => 'ADD KEY `idx_recipes_title` (`title`)',
    'idx_recipes_category' => 'ADD KEY `idx_recipes_category` (`category`)',
    'idx_recipes_cuisine' => 'ADD KEY `idx_recipes_cuisine` (`cuisine`)',
    'idx_recipes_visibility' => 'ADD KEY `idx_recipes_visibility` (`visibility`)',
    'idx_recipes_source_type' => 'ADD KEY `idx_recipes_source_type` (`source_type`)',
    'idx_recipes_source_batch' => 'ADD KEY `idx_recipes_source_batch` (`source_batch`)',
    'idx_recipes_owner_source_batch' => 'ADD KEY `idx_recipes_owner_source_batch` (`owner_id`, `source_batch`)',
    'idx_recipes_created_at' => 'ADD KEY `idx_recipes_created_at` (`created_at`)',
    'idx_recipes_uid' => 'ADD KEY `idx_recipes_uid` (`recipe_uid`)',
    'idx_recipes_checksum' => 'ADD KEY `idx_recipes_checksum` (`checksum`)',
];

// ----------------------------------------------------------------------------
// 3. Parsing, Auto-Categorization & Lifestyle Helpers
// ----------------------------------------------------------------------------
function cli_parse_list($raw): array {
    if (is_array($raw)) {
        $out = [];
        foreach ($raw as $item) {
            if (is_array($item)) {
                $s = trim(((string)($item['amount'] ?? '')) . ' ' . ((string)($item['item'] ?? '')));
                if ($s !== '') $out[] = $s;
            } else {
                $s = trim(strip_tags((string)$item));
                if ($s !== '') $out[] = $s;
            }
        }
        return $out;
    }
    $s = trim((string)$raw);
    if ($s === '') return [];
    if ($s[0] === '[') {
        $dec = json_decode($s, true);
        if (is_array($dec)) return array_values(array_filter(array_map(function ($x) { return trim(strip_tags((string)$x)); }, $dec)));
        $fixed = preg_replace('/(?<=\\s|\\[|,)\'([^\']*)\'(?=\\s|\\]|,)/', '"$1"', $s);
        $dec2 = json_decode((string)$fixed, true);
        if (is_array($dec2)) return array_values(array_filter(array_map(function ($x) { return trim(strip_tags((string)$x)); }, $dec2)));
    }
    if (stripos($s, 'c(') === 0 && substr($s, -1) === ')') {
        $inner = substr($s, 2, -1);
        if (preg_match_all('/"((?:[^"\\\\]|\\\\.)*)"/', $inner, $m)) {
            return array_values(array_filter(array_map(function ($x) { return trim(strip_tags(stripslashes($x))); }, $m[1])));
        }
    }
    $parts = preg_split('/\r?\n|\|/', $s);
    return array_values(array_filter(array_map(function ($x) { return trim(strip_tags((string)$x)); }, $parts ?: [])));
}

function cli_infer_category(string $title, string $ingText): array {
    $t = strtolower($title);
    $all = $t . ' ' . strtolower($ingText);
    static $rules = [
        ['Soups, Stews & Chili', 'Broth & Noodle Soups', '/\b(ramen|pho|udon|miso soup|noodle soup|wonton soup|broth|minestrone)\b/', true],
        ['Soups, Stews & Chili', 'Chili & Stews', '/\b(chili|stew|gumbo|goulash|dal|chowder|bisque|soup|gazpacho|pozole)\b/', true],
        ['Salads & Bowls', 'Grain & Power Bowls', '/\b(grain bowl|buddha bowl|poke bowl|power bowl|burrito bowl|bibimbap|rice bowl)\b/', true],
        ['Salads & Bowls', 'Fresh Salads', '/\b(salad|slaw|coleslaw|tabbouleh|caprese)\b/', true],
        ['Desserts & Baking', 'Cookies & Bars', '/\b(cookie|cookies|brownie|blondie|biscotti|shortbread|macaron|fudge)\b/', true],
        ['Desserts & Baking', 'Cakes & Pastries', '/\b(cake|cupcake|cheesecake|pie|tart|cobbler|crisp|crumble|pudding|mousse|tiramisu|ice cream|sorbet|custard|dessert|baklava|donut|scone)\b/', true],
        ['Breakfast & Brunch', 'Pancakes & Waffles', '/\b(pancake|waffle|french toast|crepe|crepes)\b/', true],
        ['Breakfast & Brunch', 'Eggs & Bakes', '/\b(omelette|omelet|frittata|shakshuka|quiche|breakfast|granola|oatmeal|porridge|muffin|bagel|hash brown)\b/', true],
        ['Breads & Dough', 'Artisan & Quick Breads', '/\b(sourdough|focaccia|brioche|banana bread|cornbread|biscuit|biscuits|naan|pita|flatbread|tortilla|loaf|bread)\b/', true],
        ['Appetizers & Snacks', 'Dips & Starters', '/\b(dip|hummus|guacamole|salsa|bruschetta|crostini|appetizer|nachos|wings|spring roll|dumpling|gyoza|empanada|deviled egg|snack)\b/', true],
        ['Sauces & Condiments', 'Sauces & Dressings', '/\b(sauce|pesto|marinade|glaze|gravy|dressing|aioli|chutney|jam|jelly|marmalade|pickled|kimchi|relish|spice rub)\b/', true],
        ['Beverages', 'Drinks & Smoothies', '/\b(smoothie|milkshake|shake|latte|coffee|cocktail|mocktail|margarita|mojito|sangria|punch|tea|lemonade|juice|cider|drink)\b/', true],
        ['Main Dishes', 'Pizza & Flatbreads', '/\b(pizza|calzone|stromboli)\b/', true],
        ['Main Dishes', 'Sandwiches, Wraps & Tacos', '/\b(sandwich|burger|slider|panini|wrap|taco|burrito|quesadilla|enchilada|fajita|gyro|shawarma|banh mi|hot dog)\b/', true],
        ['Main Dishes', 'Pasta & Noodles', '/\b(pasta|spaghetti|penne|rigatoni|fettuccine|linguine|lasagna|ravioli|tortellini|gnocchi|macaroni|pad thai|lo mein|carbonara|bolognese|alfredo|orzo|noodle)\b/', true],
        ['Main Dishes', 'Seafood', '/\b(salmon|shrimp|prawn|cod|halibut|tilapia|tuna|trout|fish|seafood|scallop|crab|lobster|clam|mussel|oyster)\b/', false],
        ['Main Dishes', 'Poultry', '/\b(chicken|turkey|duck|poultry)\b/', false],
        ['Main Dishes', 'Beef & Pork', '/\b(beef|steak|sirloin|ribeye|roast|brisket|pork|bacon|ham|sausage|chorizo|lamb|meatball|meatloaf|ribs)\b/', false],
        ['Main Dishes', 'Casseroles & Bakes', '/\b(casserole|gratin|bake|pot pie|skillet|stir fry|stir-fry|curry|risotto|paella|jambalaya|tofu|tempeh)\b/', true],
        ['Side Dishes', 'Potatoes & Grains', '/\b(rice|quinoa|farro|potato|potatoes|mashed|fries|couscous|polenta|grits|pilaf|stuffing)\b/', false],
    ];
    foreach ($rules as [$cat, $sub, $rx, $titleOnly]) {
        $hay = $titleOnly ? $t : $all;
        if (preg_match($rx, $hay) === 1) return [$cat, $sub];
    }
    return ['Main Dishes', 'General'];
}

function cli_infer_lifestyles(string $ingText): array {
    $low = strtolower($ingText);
    $tags = [];
    $hasMeat = preg_match('/\b(chicken|beef|pork|turkey|bacon|ham|sausage|lamb|steak|veal|duck|salmon|shrimp|tuna|cod|fish|crab|lobster|anchovy|gelatin)\b/', $low) === 1;
    $hasDairy = preg_match('/\b(milk|cream|butter|cheese|cheddar|mozzarella|parmesan|yogurt|ricotta|feta|sour cream|whey|ghee)\b/', $low) === 1;
    $hasEgg = preg_match('/\b(egg|eggs|mayonnaise|mayo)\b/', $low) === 1;
    $hasGluten = preg_match('/\b(flour|wheat|bread|pasta|spaghetti|noodle|soy sauce|barley|rye|couscous|tortilla|breadcrumbs|panko)\b/', $low) === 1;
    if (!$hasMeat) {
        $tags[] = (!$hasDairy && !$hasEgg) ? 'Plant-Based / Vegan' : 'Vegetarian';
    }
    if (!$hasDairy) $tags[] = 'Dairy-Free';
    if (!$hasGluten) $tags[] = 'Gluten-Free';
    return $tags;
}

// ----------------------------------------------------------------------------
// 4. Enable MariaDB Turbo Mode (Defer 11 Non-FK, Non-Dedupe Indexes)
// ----------------------------------------------------------------------------
$turboDropped = false;
if ($useTurbo) {
    $existingIdx = [];
    foreach ($pdo->query('SHOW INDEX FROM recipes')->fetchAll() as $ix) {
        $existingIdx[(string)$ix['Key_name']] = true;
    }
    $drops = [];
    foreach ($turboIndexDefs as $idxName => $addSql) {
        if (isset($existingIdx[$idxName])) $drops[] = "DROP INDEX `{$idxName}`";
    }
    if ($drops) {
        $logLine('[TURBO] Dropping ' . count($drops) . ' secondary & FULLTEXT indexes for high-speed MariaDB bulk load...');
        $writeStatus([
            'state' => 'running',
            'message' => 'Enabling MariaDB Turbo Mode (deferring ' . count($drops) . ' secondary/FULLTEXT indexes)...',
            'scanned' => 0, 'inserted' => 0, 'duplicatesSkipped' => 0, 'rowsPerSec' => 0, 'percent' => 0,
        ]);
        $pdo->exec('ALTER TABLE recipes ' . implode(', ', $drops));
        $turboDropped = true;
        $logLine('[TURBO] Deferred ' . count($drops) . ' indexes.');
    }
}

$logLine(sprintf(
    '[START] Job %s | File: %s (%s MB) | DB: %s@%s:%d/%s | Owner: @%s | StartRow: %d | Chunk: %d | Vis: %s | Dedupe: %s | Turbo: %s',
    $jobId,
    basename($csvFile),
    number_format($fileSizeBytes / 1048576, 1),
    $dbUser,
    $activeHost,
    $activePort,
    $dbName,
    $owner['username'],
    $startRow,
    $chunkSize,
    $visibility,
    $dedupeMode,
    $useTurbo ? 'ON' : 'OFF'
));

$fh = fopen($csvFile, 'rb');
if (!$fh) {
    $errMsg = 'Cannot open file: ' . $csvFile;
    $logLine('[ERROR] ' . $errMsg);
    $writeStatus(['state' => 'error', 'message' => $errMsg, 'error' => $errMsg]);
    exit(1);
}

$delimiter = ',';
$header = [];
if (!$isJsonl) {
    $firstLine = fgets($fh);
    if ($firstLine === false) {
        fclose($fh);
        $writeStatus(['state' => 'error', 'message' => 'File is empty.', 'error' => 'File is empty.']);
        exit(1);
    }
    $tabs = substr_count($firstLine, "\t");
    $commas = substr_count($firstLine, ',');
    $semis = substr_count($firstLine, ';');
    if ($tabs > $commas && $tabs > $semis) $delimiter = "\t";
    elseif ($semis > $commas && $semis > $tabs) $delimiter = ';';
    rewind($fh);
    $rawHeader = fgetcsv($fh, 0, $delimiter);
    if (!is_array($rawHeader)) {
        fclose($fh);
        $writeStatus(['state' => 'error', 'message' => 'Missing CSV header row.', 'error' => 'Missing CSV header row.']);
        exit(1);
    }
    $header = array_map(function ($h) {
        return strtolower(trim((string)preg_replace('/^\xEF\xBB\xBF/', '', (string)$h)));
    }, $rawHeader);
}

$t0 = microtime(true);
$rowNum = 0;
$scanned = 0;
$inserted = 0;
$skipped = 0;
$exactDupes = 0;
$ingDupes = 0;
$titleDupes = 0;
$chunksProcessed = 0;
$lastTitle = '';
$firstTitle = '';
$stoppedByUser = false;
$fatalError = '';
$buffer = [];

$flushChunk = function () use (
    &$buffer, &$inserted, &$skipped, &$exactDupes, &$ingDupes, &$titleDupes, &$chunksProcessed,
    &$rowNum, &$scanned, &$lastTitle, $pdo, $ownerId, $collectionId, $visibility, $sourceBatch,
    $dedupeMode, $useTurbo, $t0, $fh, $fileSizeBytes, $logLine, $writeStatus
): void {
    if (!$buffer) return;
    $c0 = microtime(true);

    $existingContent = [];
    $existingIng = [];
    $existingTitle = [];

    if ($dedupeMode !== 'allow_all') {
        $cHashes = array_values(array_unique(array_column($buffer, 'content_hash')));
        foreach (array_chunk($cHashes, 400) as $sl) {
            $ph = implode(',', array_fill(0, count($sl), '?'));
            $st = $pdo->prepare("SELECT content_hash FROM recipes WHERE owner_id = ? AND content_hash IN ({$ph})");
            $st->execute(array_merge([$ownerId], $sl));
            foreach ($st->fetchAll() as $r) $existingContent[(string)$r['content_hash']] = true;
        }
        if ($dedupeMode === 'ingredients' || $dedupeMode === 'strict_title') {
            $iHashes = array_values(array_unique(array_column($buffer, 'ing_hash')));
            foreach (array_chunk($iHashes, 400) as $sl) {
                $ph = implode(',', array_fill(0, count($sl), '?'));
                $st = $pdo->prepare("SELECT ingredient_hash FROM recipes WHERE owner_id = ? AND ingredient_hash IN ({$ph})");
                $st->execute(array_merge([$ownerId], $sl));
                foreach ($st->fetchAll() as $r) $existingIng[(string)$r['ingredient_hash']] = true;
            }
        }
        if ($dedupeMode === 'strict_title') {
            $tHashes = array_values(array_unique(array_column($buffer, 'title_hash')));
            foreach (array_chunk($tHashes, 400) as $sl) {
                $ph = implode(',', array_fill(0, count($sl), '?'));
                $st = $pdo->prepare("SELECT title_hash FROM recipes WHERE owner_id = ? AND title_hash IN ({$ph})");
                $st->execute(array_merge([$ownerId], $sl));
                foreach ($st->fetchAll() as $r) $existingTitle[(string)$r['title_hash']] = true;
            }
        }
    }

    $toInsert = [];
    foreach ($buffer as $row) {
        if ($dedupeMode !== 'allow_all') {
            if (isset($existingContent[$row['content_hash']])) {
                $skipped++; $exactDupes++; continue;
            }
            if (($dedupeMode === 'ingredients' || $dedupeMode === 'strict_title') && isset($existingIng[$row['ing_hash']])) {
                $skipped++; $ingDupes++; continue;
            }
            if ($dedupeMode === 'strict_title' && isset($existingTitle[$row['title_hash']])) {
                $skipped++; $titleDupes++; continue;
            }
            $existingContent[$row['content_hash']] = true;
            $existingIng[$row['ing_hash']] = true;
            $existingTitle[$row['title_hash']] = true;
        }
        $toInsert[] = $row;
    }

    if ($toInsert) {
        if ($useTurbo) {
            $pdo->exec('SET SESSION unique_checks = 0');
            $pdo->exec('SET SESSION foreign_key_checks = 0');
        }
        $pdo->beginTransaction();
        try {
            $cols = '(owner_id, collection_id, title, description, cuisine, category, subcategory, prep_minutes, cook_minutes, servings, ingredients_json, ingredients_text, instructions_json, lifestyle_tags_json, lifestyle_tags_text, nutrition_json, visibility, source_type, source_batch, remix_notes, swaps_json, recipe_uid, content_hash, ingredient_hash, title_hash, checksum)';
            $rowPh = '(' . implode(',', array_fill(0, 26, '?')) . ')';
            foreach (array_chunk($toInsert, 100) as $group) {
                $sql = 'INSERT INTO recipes ' . $cols . ' VALUES ' . implode(',', array_fill(0, count($group), $rowPh));
                $params = [];
                foreach ($group as $g) {
                    array_push(
                        $params,
                        $ownerId,
                        $collectionId,
                        $g['title'],
                        $g['desc'],
                        $g['cuisine'],
                        $g['category'],
                        $g['subcategory'],
                        15,
                        20,
                        4,
                        $g['ing_json'],
                        $g['ing_text'],
                        $g['steps_json'],
                        $g['tags_json'],
                        $g['tags_text'],
                        '{}',
                        $visibility,
                        'imported',
                        $sourceBatch,
                        '',
                        '[]',
                        $g['uid'],
                        $g['content_hash'],
                        $g['ing_hash'],
                        $g['title_hash'],
                        $g['checksum']
                    );
                }
                $pdo->prepare($sql)->execute($params);
                $inserted += count($group);
            }
            $pdo->commit();
        } catch (Throwable $e) {
            if ($pdo->inTransaction()) $pdo->rollBack();
            throw $e;
        } finally {
            if ($useTurbo) {
                try { $pdo->exec('SET SESSION foreign_key_checks = 1'); } catch (Throwable $ignore) {}
                try { $pdo->exec('SET SESSION unique_checks = 1'); } catch (Throwable $ignore) {}
            }
        }
    }

    $chunksProcessed++;
    $chunkMs = (int)round((microtime(true) - $c0) * 1000);
    $elapsedSec = max(0.1, microtime(true) - $t0);
    $rps = (int)round($scanned / $elapsedSec);
    $bytePos = (int)(@ftell($fh) ?: 0);
    $pct = $fileSizeBytes > 0 ? min(99.9, round(($bytePos / $fileSizeBytes) * 100, 1)) : 0;
    $etaSec = ($pct > 0.2 && $pct < 100) ? (int)round(($elapsedSec / ($pct / 100)) - $elapsedSec) : null;

    $logLine(sprintf(
        'Row %s | Inserted: %s | Skipped: %s | %s rows/s | chunk %dms | %.1f%%%s',
        number_format($rowNum),
        number_format($inserted),
        number_format($skipped),
        number_format($rps),
        $chunkMs,
        $pct,
        $etaSec !== null ? (' | ETA ~' . gmdate($etaSec >= 3600 ? 'H:i:s' : 'i:s', $etaSec)) : ''
    ));

    $writeStatus([
        'state' => 'running',
        'message' => sprintf('Committed row %s (%s inserted, %s skipped · %s rows/s)', number_format($rowNum), number_format($inserted), number_format($skipped), number_format($rps)),
        'rowNum' => $rowNum,
        'scanned' => $scanned,
        'inserted' => $inserted,
        'duplicatesSkipped' => $skipped,
        'exactDuplicates' => $exactDupes,
        'ingredientDuplicates' => $ingDupes,
        'titleDuplicates' => $titleDupes,
        'chunksProcessed' => $chunksProcessed,
        'chunkMs' => $chunkMs,
        'rowsPerSec' => $rps,
        'elapsedSec' => round($elapsedSec, 1),
        'bytePos' => $bytePos,
        'percent' => $pct,
        'etaSec' => $etaSec,
        'lastTitle' => $lastTitle,
    ]);

    $buffer = [];
};

// ----------------------------------------------------------------------------
// 5. Stream Archive Rows -> MariaDB InnoDB Commits
// ----------------------------------------------------------------------------
try {
    while (true) {
        if ($isJsonl) {
            $line = fgets($fh);
            if ($line === false) break;
            $line = trim($line);
            if ($line === '') continue;
            $assoc = json_decode($line, true);
            if (!is_array($assoc)) continue;
            $assoc = array_change_key_case($assoc, CASE_LOWER);
        } else {
            $cols = fgetcsv($fh, 0, $delimiter);
            if ($cols === false) break;
            if (count($cols) === 1 && trim((string)$cols[0]) === '') continue;
            $assoc = [];
            foreach ($header as $i => $h) {
                if ($h !== '' && isset($cols[$i])) $assoc[$h] = $cols[$i];
            }
        }

        $rowNum++;
        if ($rowNum <= $startRow) continue;
        if ($maxRows > 0 && $scanned >= $maxRows) break;

        $title = trim(strip_tags((string)($assoc['title'] ?? $assoc['name'] ?? $assoc['recipe_name'] ?? '')));
        if ($title === '') continue;
        $title = substr($title, 0, 250);
        if ($firstTitle === '') $firstTitle = $title;
        $lastTitle = $title;

        $desc = trim(strip_tags((string)($assoc['description'] ?? $assoc['summary'] ?? '')));
        if (strlen($desc) > 2000) $desc = substr($desc, 0, 2000);
        $cuisine = trim(strip_tags((string)($assoc['cuisine'] ?? 'Global')));
        if ($cuisine === '') $cuisine = 'Global';
        $cuisine = substr($cuisine, 0, 80);

        $ingsRaw = cli_parse_list($assoc['ingredients'] ?? $assoc['ner'] ?? $assoc['recipeingredientparts'] ?? '');
        $steps = cli_parse_list($assoc['directions'] ?? $assoc['instructions'] ?? $assoc['recipeinstructions'] ?? $assoc['steps'] ?? '');
        $ings = array_map(function ($line) { return ['amount' => '', 'item' => $line]; }, $ingsRaw);
        $ingText = implode(' ', $ingsRaw);

        $cat = trim(strip_tags((string)($assoc['category'] ?? $assoc['recipecategory'] ?? '')));
        $sub = trim(strip_tags((string)($assoc['subcategory'] ?? '')));
        if ($cat === '' && $useAutoCat) {
            [$cat, $sub] = cli_infer_category($title, $ingText);
        } elseif ($cat === '') {
            $cat = 'Uncategorized';
        }
        $tags = cli_parse_list($assoc['lifestyle_tags'] ?? $assoc['lifestyletags'] ?? $assoc['tags'] ?? '');
        if (!$tags && $useAutoCat) {
            $tags = cli_infer_lifestyles($ingText);
        }

        $tHash = hash('sha256', strtolower($title));
        $iHash = hash('sha256', strtolower($ingText));
        $cHash = hash('sha256', strtolower($title) . '|' . strtolower($ingText) . '|' . strtolower(implode(' ', $steps)));

        $buffer[] = [
            'title' => $title,
            'desc' => $desc,
            'cuisine' => $cuisine,
            'category' => substr($cat, 0, 120),
            'subcategory' => substr($sub, 0, 120),
            'ing_json' => json_encode($ings, JSON_UNESCAPED_UNICODE),
            'ing_text' => $ingText,
            'steps_json' => json_encode($steps, JSON_UNESCAPED_UNICODE),
            'tags_json' => json_encode($tags, JSON_UNESCAPED_UNICODE),
            'tags_text' => implode(' ', $tags),
            'uid' => 'rcp_' . substr($cHash, 0, 16),
            'content_hash' => $cHash,
            'ing_hash' => $iHash,
            'title_hash' => $tHash,
            'checksum' => substr($cHash, 0, 12),
        ];
        $scanned++;

        if (count($buffer) >= $chunkSize) {
            $flushChunk();
            if ($stopFile !== '' && is_file($stopFile)) {
                $stoppedByUser = true;
                @unlink($stopFile);
                $logLine('[STOP] Clean stop requested via FoodCraft UI at row ' . number_format($rowNum) . '.');
                break;
            }
        }
    }

    if (!$stoppedByUser) {
        $flushChunk();
    }
} catch (Throwable $e) {
    $fatalError = $e->getMessage();
    $logLine('[ERROR] ' . $fatalError);
} finally {
    fclose($fh);

    // ALWAYS rebuild any deferred MariaDB Turbo indexes before exiting
    $rebuiltCount = 0;
    $rebuildSec = 0.0;
    if ($turboDropped || $useTurbo) {
        try {
            $nowIdx = [];
            foreach ($pdo->query('SHOW INDEX FROM recipes')->fetchAll() as $ix) {
                $nowIdx[(string)$ix['Key_name']] = true;
            }
            $adds = [];
            foreach ($turboIndexDefs as $idxName => $addSql) {
                if (!isset($nowIdx[$idxName])) $adds[] = $addSql;
            }
            if ($adds) {
                $logLine('[TURBO] Rebuilding ' . count($adds) . ' MariaDB indexes + ANALYZE TABLE...');
                $writeStatus([
                    'state' => 'rebuilding_indexes',
                    'message' => 'Rebuilding ' . count($adds) . ' MariaDB secondary & FULLTEXT indexes + ANALYZE TABLE...',
                    'rowNum' => $rowNum,
                    'scanned' => $scanned,
                    'inserted' => $inserted,
                    'duplicatesSkipped' => $skipped,
                    'percent' => 99.9,
                ]);
                $tIdx = microtime(true);
                $pdo->exec('ALTER TABLE recipes ' . implode(', ', $adds));
                $pdo->exec('ANALYZE TABLE recipes');
                $rebuiltCount = count($adds);
                $rebuildSec = round(microtime(true) - $tIdx, 1);
                $logLine("[TURBO] Rebuilt {$rebuiltCount} indexes in {$rebuildSec}s.");
            }
        } catch (Throwable $ie) {
            $logLine('[WARN] Index rebuild error: ' . $ie->getMessage());
        }
    }

    $totalSec = max(0.1, microtime(true) - $t0);
    $avgRps = (int)round($scanned / $totalSec);
    $finalState = $fatalError !== '' ? 'error' : ($stoppedByUser ? 'stopped' : 'completed');
    $finalMsg = $fatalError !== ''
        ? ('Import error: ' . $fatalError)
        : sprintf(
            '%s! Scanned %s · Inserted %s · Skipped %s in %.1fs (%s rows/s)%s',
            $stoppedByUser ? 'Stopped cleanly (resume from row ' . number_format($rowNum) . ')' : 'Completed',
            number_format($scanned),
            number_format($inserted),
            number_format($skipped),
            $totalSec,
            number_format($avgRps),
            $rebuiltCount > 0 ? " · Rebuilt {$rebuiltCount} indexes in {$rebuildSec}s" : ''
        );

    $logLine('[DONE] ' . $finalMsg);
    $writeStatus([
        'state' => $finalState,
        'message' => $finalMsg,
        'error' => $fatalError,
        'rowNum' => $rowNum,
        'scanned' => $scanned,
        'inserted' => $inserted,
        'duplicatesSkipped' => $skipped,
        'exactDuplicates' => $exactDupes,
        'ingredientDuplicates' => $ingDupes,
        'titleDuplicates' => $titleDupes,
        'chunksProcessed' => $chunksProcessed,
        'rowsPerSec' => $avgRps,
        'elapsedSec' => round($totalSec, 1),
        'rebuiltIndexes' => $rebuiltCount,
        'rebuildSec' => $rebuildSec,
        'percent' => $finalState === 'completed' ? 100 : ($fileSizeBytes > 0 ? round(($rowNum > 0 ? min(99.9, $scanned / max(1, $scanned)) : 0), 1) : 0),
        'lastTitle' => $lastTitle,
        'finishedAt' => gmdate('c'),
    ]);

    // Persist summary run into MariaDB import_debug_runs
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
                ?, ?, "server_bg_cli", ?, ?, ?,
                ?, ?, "{}", ?,
                ?, ?, ?, NOW(), NOW(), ?,
                ?, ?, ?, ?,
                ?, ?, ?,
                0, ?, ?, ?,
                NULL, NULL, "", "",
                "", ?, 0, ?
            )'
        );
        $insRun->execute([
            $jobId,
            $ownerId,
            substr(basename($csvFile), 0, 255),
            $isJsonl ? 'jsonl' : 'csv',
            $fileSizeBytes,
            $delimiter,
            json_encode($header, JSON_UNESCAPED_UNICODE),
            json_encode(['turbo' => $useTurbo, 'autoCategorize' => $useAutoCat, 'startRow' => $startRow, 'rebuiltIndexes' => $rebuiltCount]),
            $dedupeMode,
            $maxRows,
            $finalState,
            (int)round($totalSec * 1000),
            $chunksProcessed,
            $scanned,
            $inserted,
            $skipped,
            $exactDupes,
            $ingDupes,
            $titleDupes,
            $fatalError !== '' ? 1 : 0,
            substr($firstTitle, 0, 255),
            substr($lastTitle, 0, 255),
            (float)$avgRps,
            substr($fatalError, 0, 1000),
        ]);
    } catch (Throwable $ignore) {
        // non-fatal
    }
}

exit($fatalError !== '' ? 1 : 0);
