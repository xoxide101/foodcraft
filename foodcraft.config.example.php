<?php
/**
 * ============================================================================
 * FoodCraft — Server Database Configuration Template
 * ============================================================================
 * 1. Copy or save this file as `foodcraft.config.php` in the SAME folder as
 *    `index.html` and `mysql-check.php` on your server.
 * 2. Replace `PASTE_YOUR_PASSWORD_HERE` with your real MariaDB/MySQL password.
 * 3. `foodcraft.config.php` is listed in `.gitignore` so it is NEVER uploaded
 *    to GitHub, and the guard below blocks anyone from reading it via a browser.
 * ============================================================================
 */
if (basename(__FILE__) === basename($_SERVER['SCRIPT_FILENAME'] ?? '')) {
    http_response_code(403);
    exit('Forbidden');
}

return [
    'dbEngine' => 'mysql',
    'host'     => '192.168.43.8',
    'port'     => 3307,           // QNAP MariaDB 10 default is 3307 (standard MySQL is 3306)
    'database' => 'foodcraft',
    'user'     => 'foodcraft',
    'password' => 'PASTE_YOUR_PASSWORD_HERE',
    'dataDir'  => './data',
];
