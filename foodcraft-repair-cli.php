<?php
/**
 * FoodCraft repair job (command line only). Two parts, each resumable (progress in fc_jobs) and safe to run again:
 *
 *  1. shift   Part of the RecipeNLG import went in one column off: the title holds the CSV's row number, the ingredients
 *             hold the real title, the steps hold the real ingredients, and the real steps were lost. This reads those
 *             rows again from the original CSV (only reads it: DNW_DNM) by that row number and writes them back right:
 *             title, ingredients, steps, diet tags, category, hashes. A row is only written when the CSV's title is the
 *             same as what sits in its ingredients now, so nothing is ever matched to the wrong recipe.
 *  2. titles  Every title tidied: "Carrot Cake #1" → "Carrot Cake (Number One)", spacers (--- === ... ***) out,
 *             "Can'T" → "Can't", a space before "(", no double spaces.
 * Afterwards the short tables (recipe_list, fc_ref) are brought up to date.
 *
 *   php foodcraft-repair-cli.php [--csv=PATH] [--part=shift|titles|all] [--dry] [--limit=N]
 * --dry shows what would change (first 15) and writes nothing. The password stays in foodcraft.config.php (never printed).
 */
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
$_SERVER['SCRIPT_FILENAME'] = __FILE__;
require_once __DIR__ . '/foodcraft-lists.php';
ini_set('memory_limit', '1024M');

$opts = getopt('', ['csv:', 'part:', 'dry', 'limit:', 'config:']);
$dry = isset($opts['dry']); $limit = (int)($opts['limit'] ?? 0); $part = $opts['part'] ?? 'all';
$csvPath = $opts['csv'] ?? (__DIR__ . '/Recipes_Original_CSV_Database_DNW_DNM/RecipeNLG_dataset.csv');
function say(string $m): void { echo '[' . date('H:i:s') . "] $m\n"; @flush(); }

$cfg = @include ($opts['config'] ?? __DIR__ . '/foodcraft.config.php');
if (!is_array($cfg)) { say('cannot read the settings'); exit(1); }
$pdo = new PDO(sprintf('mysql:host=%s;port=%d;dbname=%s;charset=utf8mb4', (string)($cfg['host'] ?? '127.0.0.1'), (int)($cfg['port'] ?? 3307), (string)($cfg['database'] ?? 'foodcraft')),
    (string)($cfg['user'] ?? 'foodcraft'), is_string($cfg['password'] ?? null) ? $cfg['password'] : '',
    [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC, PDO::ATTR_TIMEOUT => 10]);
$pdo->exec('SET SESSION net_read_timeout = 3600, net_write_timeout = 3600, wait_timeout = 28800');
fcl_tables($pdo);
$status = function (array $s) { $f = __DIR__ . '/data/repair-status-' . gethostname() . '.json'; $s['updated'] = date('c'); @file_put_contents($f, json_encode($s, JSON_PRETTY_PRINT)); @chmod($f, 0666); };

// ------------------------------------------------------------------------------------------------ title tidying
function rp_words(int $n): string {
    $one = ['Zero', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
    $ten = [2 => 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
    if ($n < 20) return $one[$n];
    if ($n < 100) return $ten[intdiv($n, 10)] . ($n % 10 ? '-' . $one[$n % 10] : '');
    return (string)$n;
}
function rp_title(string $t): string {
    $t = trim(preg_replace('/\s+/u', ' ', strip_tags($t)));
    // numbered versions: "#1", "# 2", "No. 3", "No 4", "Number 5" → "(Number Five)" at the end
    $num = null;
    $t = preg_replace_callback('/\s*(?:#\s*|\bno\.?\s*(?=\d)|\bnumber\s+)(\d{1,3})\b\s*/iu', function ($m) use (&$num) { $num ??= (int)$m[1]; return ' '; }, $t);
    // spacers and runs of dots/marks: --- === ___ *** ~~~ ... +++ ###
    $t = preg_replace('/\s*(?:[-=_*~+#.•·]\s*){3,}\s*/u', ' ', $t);
    $t = preg_replace('/^[\s\-=_*~+#.:,;!|\/\\\\]+|[\s\-=_*~+#:,;|\/\\\\]+$/u', '', $t);
    // capitals after an apostrophe from a bad title-case: Can'T Don'T Eld'S I'Ll We'Re I'Ve I'D I'M
    $t = preg_replace_callback("/(?<=\p{L})['’](S|T|Ll|Re|Ve|D|M)\b/u", fn ($m) => "'" . strtolower($m[1]), $t);
    // brackets: a space before "(", none just inside, no empty ones
    $t = preg_replace('/(?<=[^\s(\[])\(/u', ' (', $t);
    $t = preg_replace('/\)(?=[\p{L}\p{N}])/u', ') ', $t);
    $t = preg_replace(['/\(\s+/u', '/\s+\)/u', '/\(\s*\)/u', '/\s+(["”])(?=\)|$)/u', '/(?<=\(|^)(["“])\s+/u'], ['(', ')', '', '$1', '$1'], $t);
    $t = trim(preg_replace('/\s+/u', ' ', $t));
    if ($num !== null) $t = ($t === '' ? 'Recipe' : $t) . ' (Number ' . rp_words($num) . ')';
    return mb_substr($t, 0, 250);
}
const RP_TITLE_RX = '#|\bno\.? ?[0-9]|number [0-9]|[-=_*~+.]{3,}|[a-z]\'[A-Z]|[^ (\[]\(|\)[A-Za-z0-9]|  |^ | $';   // a first sieve in MariaDB; rp_title decides

// a title from the main ingredients, for a recipe whose source title was only spacers (34 RecipeNLG rows, 2026-12-06)
const RP_STAPLES = ['salt', 'pepper', 'black pepper', 'water', 'flour', 'all-purpose flour', 'oil', 'vegetable oil', 'cooking oil', 'olive oil',
    'butter', 'margarine', 'sugar', 'egg', 'eggs', 'baking soda', 'baking powder', 'vanilla', 'vanilla extract', 'cooking spray', 'salt and pepper', 'milk', 'shortening', 'ice'];
function rp_title_from_ner(array $ner): string {
    $seen = [];
    foreach ($ner as $n) { $n = mb_strtolower(trim(preg_replace('/\s+/u', ' ', (string)$n))); if ($n !== '' && !in_array($n, $seen, true)) $seen[] = $n; }
    $main = array_values(array_filter($seen, fn ($n) => !in_array($n, RP_STAPLES, true))) ?: $seen;
    $pick = array_slice($main, 0, 3);
    if (!$pick) return 'Untitled Recipe';
    $t = count($pick) === 1 ? $pick[0] : implode(', ', array_slice($pick, 0, -1)) . ' and ' . end($pick);
    $small = ['and', 'or', 'with', 'of', 'in', 'a', 'the'];
    return implode(' ', array_map(fn ($w, $i) => $i && in_array($w, $small, true) ? $w : mb_strtoupper(mb_substr($w, 0, 1)) . mb_substr($w, 1), $ws = explode(' ', $t), array_keys($ws)));
}
// made-up titles are listed in fc_title_auto (recipe id + what it was made from) so the card can say so
function rp_mark_made_title(PDO $pdo, int $id, string $from): void {
    static $ready = false;
    if (!$ready) {
        $type = $pdo->query("SELECT COLUMN_TYPE FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'recipes' AND column_name = 'id'")->fetchColumn();
        $pdo->exec("CREATE TABLE IF NOT EXISTS fc_title_auto (recipe_id $type NOT NULL PRIMARY KEY, made_from VARCHAR(255) NOT NULL, made_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci");
        $ready = true;
    }
    $pdo->prepare('INSERT INTO fc_title_auto (recipe_id, made_from) VALUES (?, ?) ON DUPLICATE KEY UPDATE made_from = VALUES(made_from)')->execute([$id, $from]);
}

// ------------------------------------------------------------------------------------------------ the importer's own rules
function rp_list($raw): array {   // = cli_parse_list in foodcraft-cli-import.php
    $s = trim((string)$raw); if ($s === '') return [];
    if ($s[0] === '[') {
        $dec = json_decode($s, true);
        if (is_array($dec)) return array_values(array_filter(array_map(fn ($x) => trim(strip_tags((string)$x)), $dec), 'strlen'));
    }
    return array_values(array_filter(array_map(fn ($x) => trim(strip_tags((string)$x)), preg_split('/\r?\n|\|/', $s) ?: []), 'strlen'));
}
function rp_category(string $title, string $ingText): array {   // = cli_infer_category (the old two-level list, until the trees take over)
    $t = strtolower($title); $all = $t . ' ' . strtolower($ingText);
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
    foreach ($rules as [$cat, $sub, $rx, $titleOnly]) if (preg_match($rx, $titleOnly ? $t : $all) === 1) return [$cat, $sub];
    return ['Main Dishes', 'General'];
}
function rp_lifestyles(string $ingText): array {   // = cli_infer_lifestyles
    $low = strtolower($ingText); $tags = [];
    $meat = preg_match('/\b(chicken|beef|pork|turkey|bacon|ham|sausage|lamb|steak|veal|duck|salmon|shrimp|tuna|cod|fish|crab|lobster|anchovy|gelatin)\b/', $low) === 1;
    $dairy = preg_match('/\b(milk|cream|butter|cheese|cheddar|mozzarella|parmesan|yogurt|ricotta|feta|sour cream|whey|ghee)\b/', $low) === 1;
    $egg = preg_match('/\b(egg|eggs|mayonnaise|mayo)\b/', $low) === 1;
    $gluten = preg_match('/\b(flour|wheat|bread|pasta|spaghetti|noodle|soy sauce|barley|rye|couscous|tortilla|breadcrumbs|panko)\b/', $low) === 1;
    if (!$meat) $tags[] = (!$dairy && !$egg) ? 'Plant-Based / Vegan' : 'Vegetarian';
    if (!$dairy) $tags[] = 'Dairy-Free';
    if (!$gluten) $tags[] = 'Gluten-Free';
    return $tags;
}
function rp_norm(string $s): string { return mb_strtolower(trim(preg_replace('/\s+/u', ' ', strip_tags($s)))); }

// ------------------------------------------------------------------------------------------------ 1. the shifted rows
function rp_shift(PDO $pdo, string $csvPath, bool $dry, int $limit, callable $status): void {
    if (!is_file($csvPath)) { say("no CSV at $csvPath"); return; }
    $job = fcl_cursor($pdo, 'repair-shift'); $info = json_decode((string)$job['info'], true) ?: [];
    if (!empty($job['done']) && !$dry) { say('shift: already done'); return; }
    $cursor = (int)$job['cursor_id'];
    $total = (int)$pdo->query("SELECT COUNT(*) FROM recipes WHERE id > {$cursor} AND title REGEXP '^[0-9]+\$' AND source_batch = 'RecipeNLG_dataset.csv'")->fetchColumn();
    say("shift: {$total} rows to repair (from id {$cursor})");
    $fh = fopen($csvPath, 'rb'); $head = fgetcsv($fh);   // ,title,ingredients,directions,link,source,NER
    $col = array_flip(array_map('strtolower', $head));
    if (!empty($info['byte']) && !$dry) fseek($fh, (int)$info['byte']);
    $upd = $pdo->prepare('UPDATE recipes SET title = ?, ingredients_json = ?, ingredients_text = ?, instructions_json = ?, lifestyle_tags_json = ?, lifestyle_tags_text = ?,
        category = ?, subcategory = ?, title_hash = ?, ingredient_hash = ?, content_hash = ?, checksum = ?, recipe_uid = ? WHERE id = ? AND title = ?');
    $done = 0; $miss = 0; $shown = 0; $t0 = microtime(true); $csvIdx = -1; $row = null;
    // the garbage line where the shift began (its title is the end of a NER list): take it with the shifted ones
    $edge = $pdo->query("SELECT MIN(id) FROM recipes WHERE title REGEXP '^[0-9]+\$' AND source_batch = 'RecipeNLG_dataset.csv'")->fetchColumn();
    while (true) {
        $batch = $pdo->query("SELECT id, title, ingredients_text FROM recipes WHERE id > {$cursor} AND source_batch = 'RecipeNLG_dataset.csv'
            AND (title REGEXP '^[0-9]+\$' OR (id < " . (int)$edge . " AND id > " . ((int)$edge - 5) . " AND title LIKE '%\"]')) ORDER BY id LIMIT 1000")->fetchAll();
        if (!$batch) break;
        if ($pdo->inTransaction() === false && !$dry) $pdo->beginTransaction();
        foreach ($batch as $b) {
            $cursor = (int)$b['id'];
            $isEdge = !ctype_digit((string)$b['title']);
            $want = $isEdge ? null : (int)$b['title'];
            if ($isEdge) { // its row number: the next shifted row's number, less the distance between them
                $nx = $pdo->query("SELECT id, title FROM recipes WHERE id > {$cursor} AND title REGEXP '^[0-9]+\$' ORDER BY id LIMIT 1")->fetch();
                $want = (int)$nx['title'] - ((int)$nx['id'] - $cursor);
            }
            while ($csvIdx < $want) { $pos = ftell($fh); $row = fgetcsv($fh); if ($row === false) break 3; $csvIdx = (int)$row[0]; $info['byte'] = $pos; }
            if ($csvIdx !== $want) { $miss++; continue; }
            $title = trim(strip_tags((string)$row[$col['title']]));
            $ok = $isEdge ? (strpos(rp_norm((string)$row[$col['ner']]), rp_norm(trim((string)$b['title'], ' "]'))) !== false)
                          : (rp_norm(mb_substr($title, 0, 250)) === rp_norm((string)$b['ingredients_text']));
            if (!$ok || $title === '') { $miss++; if ($miss <= 20) say("  skip #{$b['id']}: CSV row {$want} is \"" . mb_substr($title, 0, 60) . '", the recipe has "' . mb_substr((string)$b['ingredients_text'], 0, 60) . '"'); continue; }
            $clean = rp_title($title);
            $madeFrom = null;
            if ($clean === '') {   // the source title was only spacers ("---------"): name it from its main ingredients
                $ner = json_decode((string)($row[$col['ner']] ?? '[]'), true) ?: [];
                $clean = rp_title_from_ner($ner); $madeFrom = mb_substr(implode(', ', array_slice($ner, 0, 8)), 0, 255);
            }
            $ings = rp_list($row[$col['ingredients']]); $steps = rp_list($row[$col['directions']]);
            $ingText = implode(' ', $ings);
            [$cat, $sub] = rp_category($clean, $ingText); $tags = rp_lifestyles($ingText);
            $cHash = hash('sha256', strtolower($title) . '|' . strtolower($ingText) . '|' . strtolower(implode(' ', $steps)));
            if ($dry) {
                if ($shown++ < 15) say("  #{$b['id']} \"{$b['title']}\" → \"{$clean}\" · " . count($ings) . ' ingredients, ' . count($steps) . " steps · {$cat} › {$sub}");
            } else {
                $upd->execute([$clean, json_encode(array_map(fn ($l) => ['amount' => '', 'item' => $l], $ings), JSON_UNESCAPED_UNICODE), $ingText,
                    json_encode($steps, JSON_UNESCAPED_UNICODE), json_encode($tags, JSON_UNESCAPED_UNICODE), implode(', ', $tags), $cat, $sub,
                    hash('sha256', strtolower($clean)), hash('sha256', strtolower($ingText)), $cHash, substr($cHash, 0, 12), 'rcp_' . substr($cHash, 0, 16), $b['id'], $b['title']]);
                if ($madeFrom !== null) rp_mark_made_title($pdo, (int)$b['id'], $madeFrom);
            }
            $done++;
            if ($limit && $done >= $limit) break 2;
        }
        if (!$dry) { fcl_set($pdo, 'repair-shift', $cursor, json_encode($info)); $pdo->commit(); }
        if ($dry && $shown >= 15) break;
        $rate = $done / max(1, microtime(true) - $t0);
        $msg = sprintf('shift: %s of %s repaired, %s skipped · %d/s · about %d min left', number_format($done), number_format($total), number_format($miss), $rate, ($total - $done) / max(1, $rate) / 60);
        say($msg); $status(['part' => 'shift', 'done' => $done, 'total' => $total, 'skipped' => $miss, 'cursor' => $cursor, 'text' => $msg]);
    }
    if ($pdo->inTransaction()) { fcl_set($pdo, 'repair-shift', $cursor, json_encode($info)); $pdo->commit(); }
    fclose($fh);
    if (!$dry && !$limit) fcl_set($pdo, 'repair-shift', $cursor, json_encode($info + ['repaired' => $done, 'skipped' => $miss]), true);
    say("shift: finished · {$done} repaired, {$miss} skipped");
}

// ------------------------------------------------------------------------------------------------ 2. every title tidied
function rp_titles(PDO $pdo, bool $dry, int $limit, callable $status): void {
    $job = fcl_cursor($pdo, 'repair-titles');
    if (!empty($job['done']) && !$dry) { say('titles: already done'); return; }
    $from = (int)$job['cursor_id']; $max = (int)$pdo->query('SELECT MAX(id) FROM recipes')->fetchColumn();
    $sel = $pdo->prepare("SELECT id, title FROM recipes WHERE id > ? AND id <= ? AND title REGEXP ?");
    $upd = $pdo->prepare('UPDATE recipes SET title = ?, title_hash = ? WHERE id = ? AND title = ?');
    $changed = 0; $shown = 0;
    while ($from < $max) {
        $to = $from + 20000; $sel->execute([$from, $to, RP_TITLE_RX]);
        if (!$dry) $pdo->beginTransaction();
        foreach ($sel->fetchAll() as $r) {
            if (ctype_digit((string)$r['title'])) continue;   // a shifted row the first part could not match: left for a look by hand
            $new = rp_title((string)$r['title']);
            if ($new === $r['title'] || $new === '') continue;
            if ($dry) { if ($shown++ < 25) say("  #{$r['id']} \"{$r['title']}\" → \"{$new}\""); }
            else $upd->execute([$new, hash('sha256', strtolower($new)), $r['id'], $r['title']]);
            $changed++;
        }
        $from = $to;
        if (!$dry) { fcl_set($pdo, 'repair-titles', $from, "tidied {$changed} up to id {$from}"); $pdo->commit(); }
        if ($dry && $shown >= 25) break;
        if ($limit && $changed >= $limit) break;
        $msg = sprintf('titles: %d%% · %s tidied', 100 * min($from, $max) / $max, number_format($changed));
        say($msg); $status(['part' => 'titles', 'done' => $changed, 'cursor' => $from, 'max' => $max, 'text' => $msg]);
    }
    if (!$dry && !$limit && $from >= $max) fcl_set($pdo, 'repair-titles', $from, "tidied {$changed}", true);
    say("titles: finished · {$changed} tidied");
}

if (in_array($part, ['shift', 'all'], true)) rp_shift($pdo, $csvPath, $dry, $limit, $status);
if (in_array($part, ['titles', 'all'], true)) rp_titles($pdo, $dry, $limit, $status);
if (!$dry) {
    say('short tables: copying the changed recipes in…');
    $r = fcl_sync($pdo, 5000000, 5000);
    say("short tables: {$r['changed']} changed lines, counts rebuilt");
    $status(['part' => 'finished', 'text' => 'Repair finished', 'sync' => $r]);
}
say('done');
