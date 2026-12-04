import fs from 'fs';
import os from 'os';
import path from 'path';
import mysql from 'mysql2/promise';
import type { ResolvedStoragePaths } from './db.ts';

export interface MysqlConnectionInput {
  host: string;
  port: number;
  database: string;
  user: string;
  password: string;
}

export interface MysqlTestResult {
  ok: boolean;
  host: string;
  port: number;
  database: string;
  serverVersion?: string;
  isMariaDb?: boolean;
  databaseExists?: boolean;
  existingTables?: string[];
  recipeCount?: number;
  latencyMs: number;
  error?: string;
}

export interface DeployScriptDescriptor {
  id: string;
  filename: string;
  relativePath: string;
  category: 'no-docker' | 'docker' | 'proxmox' | 'mysql';
  title: string;
  description: string;
  contentType: string;
}

export const DEPLOY_SCRIPTS: DeployScriptDescriptor[] = [
  {
    id: 'start-windows',
    filename: 'start-windows.bat',
    relativePath: 'start-windows.bat',
    category: 'no-docker',
    title: 'Windows AMD x64 Launcher (No Docker)',
    description: 'Double-click launcher that runs FoodCraft directly from its own directory or D:\\foodcraft without Docker.',
    contentType: 'text/plain; charset=utf-8',
  },
  {
    id: 'start-linux',
    filename: 'start-linux.sh',
    relativePath: 'start-linux.sh',
    category: 'no-docker',
    title: 'Linux / QNAP SSH Direct Launcher (No Docker)',
    description: 'Runs FoodCraft directly out of the app directory on any x86_64 Linux box, Proxmox shell, or QNAP SSH.',
    contentType: 'text/x-shellscript; charset=utf-8',
  },
  {
    id: 'dockerfile',
    filename: 'Dockerfile',
    relativePath: 'Dockerfile',
    category: 'docker',
    title: 'Dockerfile (linux/amd64)',
    description: 'Production Node 22 x86_64 image with native SQLite + MySQL client support and /api/health checks.',
    contentType: 'text/plain; charset=utf-8',
  },
  {
    id: 'docker-compose',
    filename: 'docker-compose.yml',
    relativePath: 'docker-compose.yml',
    category: 'docker',
    title: 'Docker Compose — SQLite (QNAP & Proxmox)',
    description: 'Single-container x86_64 stack pre-configured for 192.168.43.8 with persistent volume mapping.',
    contentType: 'text/yaml; charset=utf-8',
  },
  {
    id: 'docker-compose-mysql',
    filename: 'docker-compose.mysql.yml',
    relativePath: path.join('deploy', 'docker-compose.mysql.yml'),
    category: 'docker',
    title: 'Docker Compose — External MySQL / MariaDB',
    description: 'Connects FoodCraft Docker container to your existing MySQL/MariaDB server on 192.168.43.8:3306.',
    contentType: 'text/yaml; charset=utf-8',
  },
  {
    id: 'proxmox-lxc',
    filename: 'install-proxmox-lxc.sh',
    relativePath: path.join('deploy', 'proxmox', 'install-proxmox-lxc.sh'),
    category: 'proxmox',
    title: 'Proxmox VE LXC Installer (No Docker, systemd)',
    description: 'Automated Debian/Ubuntu x86_64 LXC setup script that installs Node 22 and configures foodcraft.service.',
    contentType: 'text/x-shellscript; charset=utf-8',
  },
  {
    id: 'mysql-create-db',
    filename: 'create-database.sql',
    relativePath: path.join('deploy', 'mysql', 'create-database.sql'),
    category: 'mysql',
    title: 'MySQL / MariaDB Database & User Setup SQL',
    description: 'Creates the `foodcraft` utf8mb4 database and least-privilege user grants for localhost, LAN, and Docker.',
    contentType: 'application/sql; charset=utf-8',
  },
  {
    id: 'mysql-schema',
    filename: 'schema.mysql.sql',
    relativePath: path.join('db', 'schema.mysql.sql'),
    category: 'mysql',
    title: 'MySQL 8 / MariaDB 10.6+ Full Schema SQL',
    description: 'Creates all 11 InnoDB utf8mb4 tables, dedupe hash indexes, and FULLTEXT recipe search index.',
    contentType: 'application/sql; charset=utf-8',
  },
  {
    id: 'www-reverse-proxy',
    filename: 'reverse-proxy-192.168.43.8.conf',
    relativePath: path.join('deploy', 'www', 'reverse-proxy-192.168.43.8.conf'),
    category: 'docker',
    title: 'Apache / Nginx WWW Reverse Proxy (192.168.43.8)',
    description: 'Proxies your existing www web server (port 80/443) to FoodCraft on port 3000 instead of serving raw .tsx source.',
    contentType: 'text/plain; charset=utf-8',
  },
  {
    id: 'php-mysql-validator',
    filename: 'mysql-check.php',
    relativePath: 'mysql-check.php',
    category: 'mysql',
    title: 'Zero-Token LAN PHP MySQL / MariaDB Helper (WWW Server)',
    description: 'Already placed beside index.html — LAN-only PHP helper with persistent foodcraft.config.php support and automatic 3306/3307 detection.',
    contentType: 'application/x-httpd-php; charset=utf-8',
  },
  {
    id: 'php-server-config-example',
    filename: 'foodcraft.config.example.php',
    relativePath: 'foodcraft.config.example.php',
    category: 'mysql',
    title: 'Persistent Server Config Template (foodcraft.config.php)',
    description: 'Save as foodcraft.config.php beside index.html with your MariaDB password (ignored by Git and blocked from browser downloads).',
    contentType: 'application/x-httpd-php; charset=utf-8',
  },
  {
    id: 'env-example',
    filename: '.env.example',
    relativePath: '.env.example',
    category: 'no-docker',
    title: 'Environment Configuration Template (.env.example)',
    description: 'Annotated configuration template for local folder storage, Docker volume paths, and MySQL/MariaDB.',
    contentType: 'text/plain; charset=utf-8',
  },
];

const BLOCKED_METADATA_HOSTS = new Set([
  '169.254.169.254',
  '169.254.170.2',
  'metadata.google.internal',
  'metadata.goog',
  'metadata',
  '::ffff:169.254.169.254',
]);

export function validateMysqlInput(raw: Partial<MysqlConnectionInput>): MysqlConnectionInput {
  const host = String(raw.host || '').trim();
  const port = Number(raw.port || 3306);
  const database = String(raw.database || 'foodcraft').trim();
  const user = String(raw.user || '').trim();
  const password = typeof raw.password === 'string' ? raw.password : '';

  if (!host || host.length > 253) {
    throw new Error('MySQL/MariaDB host is required (e.g. 192.168.43.8 or localhost).');
  }
  const lowerHost = host.toLowerCase();
  if (
    BLOCKED_METADATA_HOSTS.has(lowerHost) ||
    lowerHost.startsWith('169.254.') ||
    lowerHost.startsWith('fe80:')
  ) {
    throw new Error('Link-local and cloud metadata hosts are blocked for security.');
  }
  if (!/^[a-zA-Z0-9._:-]+$/.test(host)) {
    throw new Error('Host contains invalid characters. Use an IP address or hostname.');
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Port must be a valid integer between 1 and 65535 (default 3306).');
  }
  if (!/^[a-zA-Z0-9_]{1,64}$/.test(database)) {
    throw new Error('Database name may only contain letters, numbers, and underscores (max 64 chars).');
  }
  if (!user || user.length > 80) {
    throw new Error('MySQL/MariaDB username is required.');
  }

  return { host, port, database, user, password };
}

export async function testMysqlConnection(raw: Partial<MysqlConnectionInput>): Promise<MysqlTestResult & { autoAdjusted?: boolean }> {
  const cfg = validateMysqlInput(raw);
  const started = Date.now();
  let conn: mysql.Connection | null = null;
  let usedPort = cfg.port;
  let autoAdjusted = false;

  try {
    try {
      conn = await mysql.createConnection({
        host: cfg.host,
        port: cfg.port,
        user: cfg.user,
        password: cfg.password,
        connectTimeout: 5000,
      });
    } catch (firstErr) {
      const firstCode = (firstErr as { code?: string })?.code;
      const altPort = cfg.port === 3306 ? 3307 : cfg.port === 3307 ? 3306 : null;
      if (firstCode === 'ECONNREFUSED' && altPort) {
        conn = await mysql.createConnection({
          host: cfg.host,
          port: altPort,
          user: cfg.user,
          password: cfg.password,
          connectTimeout: 5000,
        });
        usedPort = altPort;
        autoAdjusted = true;
      } else {
        throw firstErr;
      }
    }

    const [versionRows] = await conn.query('SELECT VERSION() AS version');
    const serverVersion = String(
      Array.isArray(versionRows) && versionRows[0] ? (versionRows[0] as { version?: string }).version || '' : ''
    );
    const isMariaDb = /mariadb/i.test(serverVersion);

    const [dbRows] = await conn.query(
      'SELECT SCHEMA_NAME FROM INFORMATION_SCHEMA.SCHEMATA WHERE SCHEMA_NAME = ? LIMIT 1',
      [cfg.database]
    );
    const databaseExists = Array.isArray(dbRows) && dbRows.length > 0;

    let existingTables: string[] = [];
    let recipeCount: number | undefined;

    if (databaseExists) {
      const [tableRows] = await conn.query(
        'SELECT TABLE_NAME FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = ? ORDER BY TABLE_NAME ASC',
        [cfg.database]
      );
      if (Array.isArray(tableRows)) {
        existingTables = tableRows.map((r) => String((r as { TABLE_NAME?: string }).TABLE_NAME || ''));
      }
      if (existingTables.includes('recipes')) {
        await conn.query(`USE \`${cfg.database}\``);
        const [countRows] = await conn.query('SELECT COUNT(*) AS c FROM recipes');
        if (Array.isArray(countRows) && countRows[0]) {
          recipeCount = Number((countRows[0] as { c?: number }).c || 0);
        }
      }
    }

    return {
      ok: true,
      host: cfg.host,
      port: usedPort,
      autoAdjusted,
      database: cfg.database,
      serverVersion,
      isMariaDb,
      databaseExists,
      existingTables,
      recipeCount,
      latencyMs: Date.now() - started,
    };
  } catch (err) {
    const code = (err as { code?: string })?.code;
    let friendly = err instanceof Error ? err.message : 'Unable to connect to MySQL/MariaDB server.';
    if (code === 'ETIMEDOUT' || code === 'EHOSTUNREACH' || code === 'ENETUNREACH') {
      friendly = `Timed out reaching ${cfg.host}:${cfg.port}. If FoodCraft is running inside the cloud preview, run FoodCraft locally on your Windows PC, QNAP, or Proxmox host to connect to private LAN IP ${cfg.host}.`;
    } else if (code === 'ECONNREFUSED') {
      friendly = `Connection refused by ${cfg.host}:${cfg.port}. Confirm MySQL/MariaDB is running (QNAP MariaDB 10 uses port 3307; standard MySQL uses 3306).`;
    } else if (code === 'ER_ACCESS_DENIED_ERROR') {
      friendly = `Access denied for user "${cfg.user}" on ${cfg.host}. Verify credentials and host grants in phpMyAdmin.`;
    }
    return {
      ok: false,
      host: cfg.host,
      port: cfg.port,
      database: cfg.database,
      latencyMs: Date.now() - started,
      error: friendly,
    };
  } finally {
    if (conn) {
      try {
        await conn.end();
      } catch {
        // ignore close error
      }
    }
  }
}

export async function initMysqlSchema(raw: Partial<MysqlConnectionInput>): Promise<{
  ok: boolean;
  database: string;
  tablesCreated: string[];
  latencyMs: number;
}> {
  const cfg = validateMysqlInput(raw);
  const started = Date.now();
  const schemaFile = path.resolve(process.cwd(), 'db', 'schema.mysql.sql');
  const schemaSql = fs.readFileSync(schemaFile, 'utf-8');

  let conn: mysql.Connection | null = null;
  try {
    conn = await mysql.createConnection({
      host: cfg.host,
      port: cfg.port,
      user: cfg.user,
      password: cfg.password,
      connectTimeout: 5000,
      multipleStatements: true,
    });

    // Create DB if permitted, then select it and apply schema
    try {
      await conn.query(
        `CREATE DATABASE IF NOT EXISTS \`${cfg.database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
      );
    } catch {
      // Non-fatal if user only has grants on an already-created database
    }

    await conn.query(`USE \`${cfg.database}\``);
    try {
      await conn.query(schemaSql);
    } catch (sqlErr) {
      const msg = sqlErr instanceof Error ? sqlErr.message : String(sqlErr);
      if (/REFERENCES command denied/i.test(msg)) {
        throw new Error(
          `MariaDB/MySQL user "${cfg.user}" needs the REFERENCES privilege for foreign keys. In phpMyAdmin -> User accounts -> Edit privileges for "${cfg.user}" -> check REFERENCES under Administration -> click Go, then try again.`
        );
      }
      throw sqlErr;
    }

    const [tableRows] = await conn.query(
      'SELECT TABLE_NAME FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = ? ORDER BY TABLE_NAME ASC',
      [cfg.database]
    );
    const tablesCreated = Array.isArray(tableRows)
      ? tableRows.map((r) => String((r as { TABLE_NAME?: string }).TABLE_NAME || ''))
      : [];

    return {
      ok: true,
      database: cfg.database,
      tablesCreated,
      latencyMs: Date.now() - started,
    };
  } finally {
    if (conn) {
      try {
        await conn.end();
      } catch {
        // ignore close error
      }
    }
  }
}

function mysqlLiteral(val: string | number | null): string {
  if (val === null || val === undefined) return 'NULL';
  if (typeof val === 'number') return Number.isFinite(val) ? String(val) : '0';
  const escaped = val
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/\0/g, '\\0')
    .replace(/\r/g, '\\r')
    .replace(/\n/g, '\\n');
  return `'${escaped}'`;
}

export function formatMysqlInsertRow(r: Record<string, unknown>): string {
  return `INSERT IGNORE INTO recipes (owner_id, title, description, cuisine, category, subcategory, prep_minutes, cook_minutes, servings, ingredients_json, ingredients_text, instructions_json, lifestyle_tags_json, lifestyle_tags_text, nutrition_json, visibility, source_type, source_batch, remix_notes, swaps_json, image_url, recipe_uid, content_hash, ingredient_hash, title_hash, checksum) VALUES (${mysqlLiteral(
    Number(r.owner_id || 1)
  )}, ${mysqlLiteral(String(r.title || ''))}, ${mysqlLiteral(String(r.description || ''))}, ${mysqlLiteral(
    String(r.cuisine || 'Global')
  )}, ${mysqlLiteral(String(r.category || 'Uncategorized'))}, ${mysqlLiteral(
    String(r.subcategory || '')
  )}, ${mysqlLiteral(Number(r.prep_minutes || 15))}, ${mysqlLiteral(
    Number(r.cook_minutes || 20)
  )}, ${mysqlLiteral(Number(r.servings || 4))}, ${mysqlLiteral(
    String(r.ingredients_json || '[]')
  )}, ${mysqlLiteral(String(r.ingredients_text || ''))}, ${mysqlLiteral(
    String(r.instructions_json || '[]')
  )}, ${mysqlLiteral(String(r.lifestyle_tags_json || '[]'))}, ${mysqlLiteral(
    String(r.lifestyle_tags_text || '')
  )}, ${mysqlLiteral(String(r.nutrition_json || '{}'))}, ${mysqlLiteral(
    String(r.visibility || 'private')
  )}, ${mysqlLiteral(String(r.source_type || 'original'))}, ${mysqlLiteral(
    String(r.source_batch || '')
  )}, ${mysqlLiteral(String(r.remix_notes || ''))}, ${mysqlLiteral(
    String(r.swaps_json || '[]')
  )}, ${mysqlLiteral(String(r.image_url || ''))}, ${mysqlLiteral(
    String(r.recipe_uid || '')
  )}, ${mysqlLiteral(String(r.content_hash || ''))}, ${mysqlLiteral(
    String(r.ingredient_hash || '')
  )}, ${mysqlLiteral(String(r.title_hash || ''))}, ${mysqlLiteral(
    String(r.checksum || '')
  )});`;
}

export function getDeployScriptById(id: string): { descriptor: DeployScriptDescriptor; fullPath: string } | null {
  const descriptor = DEPLOY_SCRIPTS.find((s) => s.id === id);
  if (!descriptor) return null;
  const root = path.resolve(process.cwd());
  const fullPath = path.resolve(root, descriptor.relativePath);
  if (!fullPath.startsWith(root + path.sep) || !fs.existsSync(fullPath)) {
    return null;
  }
  return { descriptor, fullPath };
}

function detectRunningInDocker(): boolean {
  try {
    if (fs.existsSync('/.dockerenv')) return true;
    if (fs.existsSync('/proc/1/cgroup')) {
      const cgroup = fs.readFileSync('/proc/1/cgroup', 'utf-8');
      if (/docker|containerd|kubepods|lxc/i.test(cgroup)) return true;
    }
  } catch {
    // ignore on non-Linux
  }
  return false;
}

function detectLanIps(): string[] {
  const ips: string[] = [];
  try {
    const nets = os.networkInterfaces();
    for (const entries of Object.values(nets)) {
      if (!entries) continue;
      for (const info of entries) {
        if (info.family === 'IPv4' && !info.internal && info.address) {
          ips.push(info.address);
        }
      }
    }
  } catch {
    // ignore
  }
  return Array.from(new Set(ips));
}

export function detectRuntimeEnvironment(storagePaths: ResolvedStoragePaths, port: number) {
  const runningInCloudPreview = Boolean(
    process.env.K_SERVICE || process.env.CLOUD_RUN_JOB || process.cwd().startsWith('/app/applet')
  );
  const runningInDocker = detectRunningInDocker();
  const lanIps = detectLanIps();
  const dbEngine = (process.env.DB_ENGINE || 'sqlite').toLowerCase() === 'mysql' ? 'mysql' : 'sqlite';

  return {
    hostname: os.hostname(),
    platform: process.platform,
    arch: process.arch,
    nodeVersion: process.version,
    nodeEnv: process.env.NODE_ENV || 'development',
    port,
    appDir: process.cwd(),
    configuredDataDir: storagePaths.configuredDataDir,
    activeDataDir: storagePaths.activeDataDir,
    usingConfiguredDir: storagePaths.usingConfiguredDir,
    dbPath: storagePaths.dbPath,
    importsDir: storagePaths.importsDir,
    exportsDir: storagePaths.exportsDir,
    runningInDocker,
    runningInCloudPreview,
    runtimeMode: runningInCloudPreview
      ? 'cloud_preview'
      : runningInDocker
      ? 'docker'
      : 'local_direct',
    lanIps,
    dbEngine,
    mysql: {
      host: process.env.MYSQL_HOST || '192.168.43.8',
      port: Number(process.env.MYSQL_PORT || 3306),
      database: process.env.MYSQL_DATABASE || 'foodcraft',
      user: process.env.MYSQL_USER || 'foodcraft',
      passwordConfigured: Boolean(process.env.MYSQL_PASSWORD),
    },
    scripts: DEPLOY_SCRIPTS.map(({ id, filename, relativePath, category, title, description }) => ({
      id,
      filename,
      relativePath,
      category,
      title,
      description,
      downloadUrl: `/api/deploy/script/${encodeURIComponent(id)}`,
    })),
  };
}

export interface PathCheckItem {
  label: string;
  path: string;
  status: 'ok' | 'auto_create' | 'warn' | 'missing';
  detail: string;
}

function inspectDirectoryCandidate(label: string, rawPath: string): PathCheckItem {
  const trimmed = rawPath.trim();
  if (!trimmed) {
    return {
      label,
      path: '(empty)',
      status: 'warn',
      detail: 'No path specified — defaults to ./data inside the FoodCraft app folder.',
    };
  }
  if (trimmed.length > 400 || trimmed.includes('\0')) {
    return {
      label,
      path: trimmed.slice(0, 80),
      status: 'missing',
      detail: 'Path contains invalid characters or exceeds maximum length.',
    };
  }
  const isWinDrive = /^[a-zA-Z]:[\\/]/.test(trimmed);
  if (process.platform !== 'win32' && isWinDrive) {
    return {
      label,
      path: trimmed,
      status: 'warn',
      detail: `Windows drive path detected on ${process.platform} host. Works natively on Windows (start-windows.bat); on Linux/Docker use ./data or /share/Container/foodcraft/data.`,
    };
  }
  if (process.platform === 'win32' && trimmed.startsWith('/')) {
    return {
      label,
      path: trimmed,
      status: 'warn',
      detail: 'Linux/POSIX path detected on Windows. Use .\\data or D:\\foodcraft on Windows, or keep this path for QNAP/Proxmox Docker.',
    };
  }

  const resolved = path.resolve(trimmed);
  try {
    if (fs.existsSync(resolved)) {
      const stat = fs.statSync(resolved);
      if (!stat.isDirectory()) {
        return {
          label,
          path: resolved,
          status: 'missing',
          detail: 'Path exists but is a file rather than a directory.',
        };
      }
      let readable = false;
      let writable = false;
      try {
        fs.accessSync(resolved, fs.constants.R_OK);
        readable = true;
      } catch {
        readable = false;
      }
      try {
        fs.accessSync(resolved, fs.constants.W_OK);
        writable = true;
      } catch {
        writable = false;
      }
      if (readable && writable) {
        const hasDb = fs.existsSync(path.join(resolved, 'foodcraft.db'));
        return {
          label,
          path: resolved,
          status: 'ok',
          detail: hasDb
            ? 'Directory exists, readable & writable (existing foodcraft.db detected).'
            : 'Directory exists, readable & writable (ready for foodcraft.db, imports/, exports/).',
        };
      }
      return {
        label,
        path: resolved,
        status: 'missing',
        detail: `Directory exists but lacks permissions (readable: ${readable ? 'yes' : 'no'}, writable: ${writable ? 'yes' : 'no'}).`,
      };
    }

    // Does not exist yet — walk up to nearest existing parent to check if FoodCraft can auto-create it
    let parent = path.dirname(resolved);
    let depth = 0;
    while (parent && !fs.existsSync(parent) && parent !== path.dirname(parent) && depth < 6) {
      parent = path.dirname(parent);
      depth++;
    }
    if (parent && fs.existsSync(parent)) {
      try {
        fs.accessSync(parent, fs.constants.W_OK);
        return {
          label,
          path: resolved,
          status: 'auto_create',
          detail: `Directory does not exist yet, but parent (${parent}) is writable — FoodCraft will create it automatically on startup.`,
        };
      } catch {
        return {
          label,
          path: resolved,
          status: 'missing',
          detail: `Directory does not exist and parent (${parent}) is not writable by the current user.`,
        };
      }
    }
    return {
      label,
      path: resolved,
      status: 'missing',
      detail: 'Path and parent folders were not found on this host.',
    };
  } catch (err) {
    return {
      label,
      path: resolved,
      status: 'missing',
      detail: err instanceof Error ? err.message : 'Unable to inspect path.',
    };
  }
}

export function checkConfigurationPaths(input: {
  dataDir?: string;
  hostVolumeDir?: string;
}) {
  const appDir = process.cwd();
  const items: PathCheckItem[] = [];

  if (typeof input.dataDir === 'string' && input.dataDir.trim()) {
    items.push(inspectDirectoryCandidate('Configured Data Directory', input.dataDir));
  }
  if (
    typeof input.hostVolumeDir === 'string' &&
    input.hostVolumeDir.trim() &&
    input.hostVolumeDir.trim() !== (input.dataDir || '').trim()
  ) {
    items.push(inspectDirectoryCandidate('Docker Host Volume Path', input.hostVolumeDir));
  }

  const projectFiles: Array<{ label: string; rel: string; optional?: boolean }> = [
    { label: 'SQLite Schema', rel: path.join('db', 'schema.sql') },
    { label: 'MySQL / MariaDB Schema', rel: path.join('db', 'schema.mysql.sql') },
    { label: 'Production Web Bundle (dist)', rel: path.join('dist', 'index.html'), optional: true },
    { label: 'Local .env File', rel: '.env', optional: true },
    { label: 'Windows No-Docker Launcher', rel: 'start-windows.bat' },
    { label: 'Linux No-Docker Launcher', rel: 'start-linux.sh' },
    { label: 'Docker Compose File', rel: 'docker-compose.yml' },
  ];

  for (const pf of projectFiles) {
    const full = path.resolve(appDir, pf.rel);
    const exists = fs.existsSync(full);
    items.push({
      label: pf.label,
      path: full,
      status: exists ? 'ok' : pf.optional ? 'warn' : 'missing',
      detail: exists
        ? 'Present and readable.'
        : pf.rel === path.join('dist', 'index.html')
        ? 'Not built yet — run "npm run build" (start-windows.bat & start-linux.sh do this automatically).'
        : pf.rel === '.env'
        ? 'Not created yet — download your customized .env below or copy .env.example to .env.'
        : 'Missing from app directory.',
    });
  }

  return {
    ok: items.every((i) => i.status !== 'missing'),
    platform: process.platform,
    arch: process.arch,
    appDir,
    items,
  };
}

