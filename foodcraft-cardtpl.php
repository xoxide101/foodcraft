<?php
/**
 * FoodCraft card templates (the index-card looks). A template is one layout document: the paper and the spots, front
 * and back (see CARD_TEMPLATES in foodcraft-app.js for the format). Kept whole as JSON because it is read and written
 * as one piece and never searched inside; the list of templates itself is a normal table.
 *   GET  /api/cardtpl          every active template (anyone)
 *   POST /api/cardtpl/save     { template }  (owner)  — the built-in ids (classic, simple) are copied, not overwritten
 *   POST /api/cardtpl/delete   { id }        (owner)
 */
function fct_table(PDO $pdo): void {
    static $done = false; if ($done) return; $done = true;
    $pdo->exec("CREATE TABLE IF NOT EXISTS fc_card_template (
        id VARCHAR(40) NOT NULL PRIMARY KEY,
        name VARCHAR(80) NOT NULL,
        layout MEDIUMTEXT NOT NULL,
        sort INT NOT NULL DEFAULT 100,
        active TINYINT(1) NOT NULL DEFAULT 1,
        updated_by VARCHAR(80) NULL,
        updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");
}

function fct_route(PDO $pdo, string $route, string $method, array $body, ?array $user): void {
    if ($route !== '/api/cardtpl' && strpos($route, '/api/cardtpl/') !== 0) return;
    fct_table($pdo);
    $owner = $user && ($user['role'] ?? '') === 'owner';
    if ($route === '/api/cardtpl' && $method === 'GET') {
        $rows = $pdo->query('SELECT id, name, layout, sort FROM fc_card_template WHERE active = 1 ORDER BY sort, name')->fetchAll(PDO::FETCH_ASSOC);
        $out = [];
        foreach ($rows as $r) { $t = json_decode((string)$r['layout'], true); if (is_array($t)) { $t['id'] = $r['id']; $t['name'] = $r['name']; $out[] = $t; } }
        api_json(['templates' => $out, 'owner' => $owner]);
    }
    if (!$owner) api_json(['error' => 'Card templates are changed by the owner (Manage › Card templates).'], 403);
    if ($route === '/api/cardtpl/save' && $method === 'POST') {
        $t = $body['template'] ?? null;
        if (!is_array($t)) api_json(['error' => 'No template sent.'], 400);
        $id = strtolower(trim((string)($t['id'] ?? '')));
        if (!preg_match('/^[a-z0-9][a-z0-9-]{0,39}$/', $id)) api_json(['error' => 'The id is 1–40 small letters, digits or dashes.'], 400);
        if (in_array($id, ['classic', 'simple', 'plain'], true)) api_json(['error' => 'Classic and Simple are built in: save your change as a copy with its own id.'], 400);
        $name = trim((string)($t['name'] ?? $id)); if ($name === '') $name = $id;
        if (!is_array($t['front'] ?? null) || !is_array($t['back'] ?? null)) api_json(['error' => 'A template needs a front and a back.'], 400);
        unset($t['builtIn']);
        $json = json_encode($t, JSON_UNESCAPED_UNICODE);
        if (strlen($json) > 200000) api_json(['error' => 'That template is too big.'], 400);
        $pdo->prepare('INSERT INTO fc_card_template (id, name, layout, sort, active, updated_by) VALUES (?, ?, ?, ?, 1, ?)
            ON DUPLICATE KEY UPDATE name = VALUES(name), layout = VALUES(layout), sort = VALUES(sort), active = 1, updated_by = VALUES(updated_by)')
            ->execute([$id, mb_substr($name, 0, 80), $json, (int)($t['sort'] ?? 100), (string)($user['username'] ?? 'owner')]);
        api_json(['ok' => true, 'id' => $id]);
    }
    if ($route === '/api/cardtpl/delete' && $method === 'POST') {
        $id = strtolower(trim((string)($body['id'] ?? '')));
        $pdo->prepare('UPDATE fc_card_template SET active = 0 WHERE id = ?')->execute([$id]);   // hidden, not erased: can be brought back
        api_json(['ok' => true]);
    }
    api_json(['error' => 'Unknown card template request.'], 404);
}
