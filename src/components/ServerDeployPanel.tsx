import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Container,
  Copy,
  Database,
  Download,
  FileCode2,
  FolderOpen,
  HardDrive,
  Laptop,
  Play,
  RefreshCw,
  Server,
  ShieldCheck,
  Terminal,
  AlertTriangle,
} from 'lucide-react';
import { api, resolveApiUrl } from '../api.ts';
import type { UserSummary } from '../types.ts';

type DeployEnvironment = Awaited<ReturnType<typeof api.getDeployEnvironment>>;
type MysqlTestResult = Awaited<ReturnType<typeof api.testMysqlConnection>>;

interface ServerDeployPanelProps {
  user: UserSummary | null;
  onNotify: (msg: string) => void;
  onRequireAuth: () => void;
}

type TargetPreset = 'local_windows' | 'qnap_docker' | 'proxmox_lxc' | 'mysql_server';
type PreviewTab = 'env' | 'compose' | 'commands';

function downloadTextFile(filename: string, content: string, mime = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const ServerDeployPanel: React.FC<ServerDeployPanelProps> = ({
  user,
  onNotify,
  onRequireAuth,
}) => {
  const [envInfo, setEnvInfo] = useState<DeployEnvironment | null>(null);
  const [loadingEnv, setLoadingEnv] = useState(true);
  const [envError, setEnvError] = useState('');

  // Interactive self-hosting & DB configuration fields
  const [preset, setPreset] = useState<TargetPreset>('local_windows');
  const [serverHost, setServerHost] = useState('192.168.43.8');
  const [httpPort, setHttpPort] = useState('3000');
  const [dataDir, setDataDir] = useState('./data');
  const [hostVolumeDir, setHostVolumeDir] = useState('./data');
  const [dbEngine, setDbEngine] = useState<'sqlite' | 'mysql'>('sqlite');

  // MySQL / MariaDB connection fields
  const [mysqlHost, setMysqlHost] = useState('192.168.43.8');
  const [mysqlPort, setMysqlPort] = useState('3307');
  const [mysqlDatabase, setMysqlDatabase] = useState('foodcraft');
  const [mysqlUser, setMysqlUser] = useState('foodcraft');
  const [mysqlPassword, setMysqlPassword] = useState('');

  // Live actions
  const [testingMysql, setTestingMysql] = useState(false);
  const [mysqlResult, setMysqlResult] = useState<MysqlTestResult | null>(null);
  const [initLoading, setInitLoading] = useState(false);
  const [initSuccess, setInitSuccess] = useState<{ database: string; tables: string[]; latencyMs: number } | null>(
    null
  );
  const [initError, setInitError] = useState('');
  const [exportingMysql, setExportingMysql] = useState(false);
  const [checkingPaths, setCheckingPaths] = useState(false);
  const [pathCheckResult, setPathCheckResult] = useState<Awaited<ReturnType<typeof api.checkDeployPaths>> | null>(
    null
  );
  const [pathCheckError, setPathCheckError] = useState('');
  const [previewTab, setPreviewTab] = useState<PreviewTab>('env');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const loadEnvironment = async () => {
    setLoadingEnv(true);
    setEnvError('');
    try {
      const data = await api.getDeployEnvironment();
      setEnvInfo(data);
      setHttpPort(String(data.port || 3000));
      setDbEngine(data.dbEngine);
      if (data.mysql.host) setMysqlHost(data.mysql.host);
      if (data.mysql.port) setMysqlPort(String(data.mysql.port));
      if (data.mysql.database) setMysqlDatabase(data.mysql.database);
      if (data.mysql.user) setMysqlUser(data.mysql.user);
      if (!data.runningInCloudPreview && data.lanIps.length > 0) {
        setServerHost(data.lanIps[0]);
      }
      if (!data.runningInCloudPreview && data.activeDataDir) {
        setDataDir(data.activeDataDir);
      }
    } catch (err) {
      setEnvError(err instanceof Error ? err.message : 'Unable to detect server environment.');
    } finally {
      setLoadingEnv(false);
    }
  };

  useEffect(() => {
    void loadEnvironment();
  }, []);

  const applyPreset = (next: TargetPreset) => {
    setPreset(next);
    if (next === 'local_windows') {
      setServerHost('localhost');
      setHttpPort('3000');
      setDataDir('./data');
      setDbEngine('sqlite');
    } else if (next === 'qnap_docker') {
      setServerHost('192.168.43.8');
      setHttpPort('3000');
      setHostVolumeDir('/share/Container/foodcraft/data');
      setDataDir('/app/data');
      setDbEngine('sqlite');
    } else if (next === 'proxmox_lxc') {
      setServerHost('192.168.43.8');
      setHttpPort('3000');
      setDataDir('/opt/foodcraft/data');
      setDbEngine('sqlite');
    } else if (next === 'mysql_server') {
      setServerHost('192.168.43.8');
      setHttpPort('3000');
      setHostVolumeDir('/opt/foodcraft/data');
      setDbEngine('mysql');
      setMysqlHost('192.168.43.8');
      setMysqlPort('3306');
      setMysqlDatabase('foodcraft');
      setMysqlUser('foodcraft');
    }
  };

  const safePort = Number(httpPort) > 0 && Number(httpPort) <= 65535 ? Number(httpPort) : 3000;
  const cleanHost = serverHost.trim() || 'localhost';
  const appUrl = `http://${cleanHost}:${safePort}`;

  const generatedEnv = useMemo(() => {
    const lines = [
      '# FoodCraft Runtime Configuration (.env)',
      `# Target Profile: ${preset}`,
      `PORT=${safePort}`,
      `APP_URL="${appUrl}"`,
      '',
      '# Local Storage Directory (SQLite DB + imports/ + exports/)',
      `FOODCRAFT_DATA_DIR="${preset === 'qnap_docker' ? '/app/data' : dataDir.trim() || './data'}"`,
    ];
    if (preset === 'qnap_docker' || dbEngine === 'mysql') {
      lines.push(`HOST_DATA_DIR="${hostVolumeDir.trim() || './data'}"`);
    }
    lines.push(
      '',
      '# Database Engine ("sqlite" for zero-setup built-in DB, or "mysql" for MySQL/MariaDB)',
      `DB_ENGINE="${dbEngine}"`,
      `MYSQL_HOST="${mysqlHost.trim() || '192.168.43.8'}"`,
      `MYSQL_PORT="${Number(mysqlPort) || 3306}"`,
      `MYSQL_DATABASE="${mysqlDatabase.trim() || 'foodcraft'}"`,
      `MYSQL_USER="${mysqlUser.trim() || 'foodcraft'}"`,
      '# Fill in your real password locally — never commit .env to Git',
      'MYSQL_PASSWORD=""',
      '',
      '# Optional AI Chef (leave empty to run 100% offline with Local Rule Engine)',
      'GEMINI_API_KEY=""'
    );
    return lines.join('\n') + '\n';
  }, [preset, safePort, appUrl, dataDir, hostVolumeDir, dbEngine, mysqlHost, mysqlPort, mysqlDatabase, mysqlUser]);

  const generatedCompose = useMemo(() => {
    const mysqlBlock =
      dbEngine === 'mysql'
        ? [
            `      DB_ENGINE: mysql`,
            `      MYSQL_HOST: ${mysqlHost.trim() || '192.168.43.8'}`,
            `      MYSQL_PORT: ${Number(mysqlPort) || 3306}`,
            `      MYSQL_DATABASE: ${mysqlDatabase.trim() || 'foodcraft'}`,
            `      MYSQL_USER: ${mysqlUser.trim() || 'foodcraft'}`,
            '      MYSQL_PASSWORD: ${MYSQL_PASSWORD}',
          ].join('\n')
        : '      DB_ENGINE: sqlite';

    return `services:
  foodcraft:
    build:
      context: .
      dockerfile: Dockerfile
    image: foodcraft:latest
    container_name: foodcraft
    platform: linux/amd64
    restart: unless-stopped
    ports:
      - "${safePort}:3000"
    environment:
      NODE_ENV: production
      PORT: 3000
      APP_URL: "${appUrl}"
      FOODCRAFT_DATA_DIR: /app/data
${mysqlBlock}
      GEMINI_API_KEY: \${GEMINI_API_KEY:-}
    volumes:
      - "${hostVolumeDir.trim() || './data'}:/app/data"
`;
  }, [safePort, appUrl, dbEngine, mysqlHost, mysqlPort, mysqlDatabase, mysqlUser, hostVolumeDir]);

  const generatedCommands = useMemo(() => {
    if (preset === 'local_windows') {
      return `# Windows AMD x64 (NO DOCKER — runs directly out of its own folder)
# 1. Put FoodCraft in any folder (e.g. D:\\foodcraft-app or C:\\foodcraft)
# 2. Save the generated .env into that folder (uses .\\data or D:\\foodcraft)
# 3. Double-click start-windows.bat  (or run in PowerShell):
.\\start-windows.bat

# Linux / QNAP SSH / Proxmox shell (NO DOCKER):
chmod +x start-linux.sh
./start-linux.sh`;
    }
    if (preset === 'qnap_docker') {
      return `# QNAP Container Station or Proxmox Docker Host (${cleanHost}, x86_64)
mkdir -p ${hostVolumeDir.trim() || '/share/Container/foodcraft/data'}
# Place the downloaded .env and docker-compose.yml in the FoodCraft folder:
docker compose up -d --build
docker compose logs -f foodcraft
# Open ${appUrl}`;
    }
    if (preset === 'proxmox_lxc') {
      return `# Proxmox VE LXC (Debian 12 / Ubuntu 22.04+ x86_64 — NO DOCKER)
# Inside your LXC container shell as root:
sudo bash deploy/proxmox/install-proxmox-lxc.sh
sudo systemctl status foodcraft
# Open ${appUrl}`;
    }
    return `# MySQL 8 / MariaDB 10.6+ Setup on ${mysqlHost.trim() || '192.168.43.8'}:${Number(mysqlPort) || 3306}
# 1. Create database & least-privilege user (edit password inside create-database.sql first):
mysql -h ${mysqlHost.trim() || '192.168.43.8'} -P ${Number(mysqlPort) || 3306} -u root -p < deploy/mysql/create-database.sql

# 2. Load FoodCraft schema (or click "Initialize Schema" button above):
mysql -h ${mysqlHost.trim() || '192.168.43.8'} -P ${Number(mysqlPort) || 3306} -u ${mysqlUser.trim() || 'foodcraft'} -p ${mysqlDatabase.trim() || 'foodcraft'} < db/schema.mysql.sql

# 3. Start FoodCraft Docker container pointing to your MySQL/MariaDB server:
docker compose -f deploy/docker-compose.mysql.yml up -d --build`;
  }, [preset, cleanHost, hostVolumeDir, appUrl, mysqlHost, mysqlPort, mysqlUser, mysqlDatabase]);

  const handleCopy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      onNotify('Copied to clipboard.');
      window.setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      onNotify('Copy blocked by browser — select text or click Download.');
    }
  };

  const handleTestMysql = async () => {
    if (!user || user.role !== 'owner') {
      onRequireAuth();
      onNotify('Sign in as the archive owner (xoxide101) to test MySQL/MariaDB connections.');
      return;
    }
    setTestingMysql(true);
    setMysqlResult(null);
    setInitError('');
    try {
      const res = await api.testMysqlConnection({
        host: mysqlHost.trim(),
        port: Number(mysqlPort) || 3307,
        database: mysqlDatabase.trim(),
        user: mysqlUser.trim(),
        password: mysqlPassword,
      });
      if (res.port && String(res.port) !== String(mysqlPort)) {
        setMysqlPort(String(res.port));
      }
      setMysqlResult(res);
      onNotify(
        `Connected to ${res.isMariaDb ? 'MariaDB' : 'MySQL'} ${res.serverVersion || ''} on port ${res.port} in ${res.latencyMs}ms.`
      );
    } catch (err) {
      setMysqlResult({
        ok: false,
        host: mysqlHost.trim(),
        port: Number(mysqlPort) || 3306,
        database: mysqlDatabase.trim(),
        latencyMs: 0,
        error: err instanceof Error ? err.message : 'Connection failed.',
      });
    } finally {
      setTestingMysql(false);
    }
  };

  const handleInitMysqlSchema = async () => {
    if (!user || user.role !== 'owner') {
      onRequireAuth();
      onNotify('Sign in as the archive owner (xoxide101) to initialize the MySQL/MariaDB schema.');
      return;
    }
    setInitLoading(true);
    setInitError('');
    setInitSuccess(null);
    try {
      const res = await api.initMysqlSchema({
        host: mysqlHost.trim(),
        port: Number(mysqlPort) || 3306,
        database: mysqlDatabase.trim(),
        user: mysqlUser.trim(),
        password: mysqlPassword,
      });
      setInitSuccess({
        database: res.database,
        tables: res.tablesCreated,
        latencyMs: res.latencyMs,
      });
      onNotify(`Initialized ${res.tablesCreated.length} tables in MySQL/MariaDB database "${res.database}".`);
    } catch (err) {
      setInitError(err instanceof Error ? err.message : 'Schema initialization failed.');
    } finally {
      setInitLoading(false);
    }
  };

  const handleExportMysqlDump = async () => {
    setExportingMysql(true);
    try {
      const ticket = await api.createExportTicket({
        format: 'mysql',
        scope: user ? 'mine' : 'accessible',
      });
      const link = document.createElement('a');
      link.href = resolveApiUrl(ticket.downloadUrl);
      link.download = ticket.filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      onNotify(`Streaming MySQL/MariaDB dump (${ticket.recordCount.toLocaleString()} recipes) as ${ticket.filename}.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'MySQL SQL export failed.');
    } finally {
      setExportingMysql(false);
    }
  };

  const handleCheckPaths = async () => {
    if (!user || user.role !== 'owner') {
      onRequireAuth();
      onNotify('Sign in as the archive owner (xoxide101) to check server configuration paths.');
      return;
    }
    setCheckingPaths(true);
    setPathCheckError('');
    try {
      const res = await api.checkDeployPaths({
        dataDir: dataDir.trim(),
        hostVolumeDir: hostVolumeDir.trim(),
      });
      setPathCheckResult(res);
      onNotify(
        res.ok
          ? 'All checked configuration paths are ready.'
          : 'Path check completed with warnings or missing directories.'
      );
    } catch (err) {
      setPathCheckError(err instanceof Error ? err.message : 'Unable to check configuration paths.');
    } finally {
      setCheckingPaths(false);
    }
  };

  const groupedScripts = useMemo(() => {
    const scripts = envInfo?.scripts || [];
    return {
      'no-docker': scripts.filter((s) => s.category === 'no-docker'),
      docker: scripts.filter((s) => s.category === 'docker'),
      proxmox: scripts.filter((s) => s.category === 'proxmox'),
      mysql: scripts.filter((s) => s.category === 'mysql'),
    };
  }, [envInfo]);

  return (
    <div className="space-y-6">
      {/* 1. Live Detected Server / Directory Runtime Banner */}
      <div className="rounded-xl border border-edge bg-surface p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Server className="h-4 w-4 text-accent" />
              <h2 className="text-base font-semibold text-ink">
                Live Server &amp; Directory Runtime
              </h2>
              {envInfo && (
                <span className="rounded-md bg-subtle px-2 py-0.5 font-mono text-[11px] font-medium text-ink">
                  {envInfo.runtimeMode === 'cloud_preview'
                    ? 'Cloud Preview Sandbox'
                    : envInfo.runtimeMode === 'docker'
                    ? 'Docker Container'
                    : 'Direct Local Host (No Docker)'}
                </span>
              )}
            </div>
            <p className="mt-1 text-xs text-muted">
              Auto-detected from the running FoodCraft process so you can configure local no-Docker runs,
              QNAP / Proxmox Docker, or MySQL / MariaDB directly from where it runs.
            </p>
          </div>
          <button
            type="button"
            onClick={loadEnvironment}
            disabled={loadingEnv}
            className="inline-flex items-center gap-1.5 rounded-lg border border-edge bg-subtle px-3 py-1.5 text-xs font-medium text-ink transition-colors hover:bg-surface disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingEnv ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>

        {envError && (
          <div className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
            {envError}
          </div>
        )}

        {envInfo && (
          <>
            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-lg border border-edge bg-subtle/60 p-3">
                <div className="text-[11px] font-medium text-muted">Platform &amp; CPU</div>
                <div className="mt-1 font-mono text-xs font-semibold text-ink">
                  {envInfo.platform} / {envInfo.arch} ({envInfo.nodeVersion})
                </div>
              </div>
              <div className="rounded-lg border border-edge bg-subtle/60 p-3">
                <div className="text-[11px] font-medium text-muted">Running App Directory</div>
                <div className="mt-1 truncate font-mono text-xs font-semibold text-ink" title={envInfo.appDir}>
                  {envInfo.appDir}
                </div>
              </div>
              <div className="rounded-lg border border-edge bg-subtle/60 p-3">
                <div className="text-[11px] font-medium text-muted">Active Data Folder</div>
                <div className="mt-1 truncate font-mono text-xs font-semibold text-ink" title={envInfo.activeDataDir}>
                  {envInfo.activeDataDir}
                </div>
              </div>
              <div className="rounded-lg border border-edge bg-subtle/60 p-3">
                <div className="text-[11px] font-medium text-muted">Database &amp; Port</div>
                <div className="mt-1 font-mono text-xs font-semibold text-ink">
                  {envInfo.dbEngine.toUpperCase()} · Port {envInfo.port}
                </div>
              </div>
            </div>

            {envInfo.runningInCloudPreview && (
              <div className="mt-3 flex items-start gap-2.5 rounded-lg border border-amber-300/70 bg-amber-50/70 px-3.5 py-2.5 text-xs text-amber-900">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                <div>
                  <span className="font-semibold">Running inside temporary cloud preview:</span>{' '}
                  This preview resets when idle and cannot reach your private LAN IP (<span className="font-mono">192.168.43.8</span>).
                  Download the ready-to-use scripts below to run FoodCraft persistently on your Windows PC (no Docker)
                  or on your QNAP / Proxmox host where it can directly access local disks and your MySQL/MariaDB server.
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* 2. Target Profile Selector + Interactive Server & DB Fields */}
      <div className="rounded-xl border border-edge bg-surface p-5 space-y-5">
        <div>
          <h3 className="text-sm font-semibold text-ink">1. Choose Deployment Mode &amp; Server Fields</h3>
          <p className="mt-0.5 text-xs text-muted">
            Select a preset to pre-fill paths for Windows no-Docker, QNAP/Proxmox Docker (<span className="font-mono">192.168.43.8</span>),
            Proxmox LXC, or MySQL/MariaDB, then customize any field.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
          {[
            {
              id: 'local_windows' as TargetPreset,
              label: 'Local PC (No Docker)',
              sub: 'Windows AMD x64 / Linux · ./data or D:\\foodcraft',
              icon: Laptop,
            },
            {
              id: 'qnap_docker' as TargetPreset,
              label: 'QNAP / Proxmox Docker',
              sub: 'linux/amd64 container · 192.168.43.8',
              icon: Container,
            },
            {
              id: 'proxmox_lxc' as TargetPreset,
              label: 'Proxmox LXC (No Docker)',
              sub: 'Debian/Ubuntu systemd service',
              icon: Terminal,
            },
            {
              id: 'mysql_server' as TargetPreset,
              label: 'MySQL / MariaDB Server',
              sub: 'Existing DB on 192.168.43.8:3306',
              icon: Database,
            },
          ].map((item) => {
            const Icon = item.icon;
            const active = preset === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => applyPreset(item.id)}
                className={`flex flex-col items-start rounded-lg border p-3 text-left transition-colors ${
                  active
                    ? 'border-accent bg-accent/10 text-ink'
                    : 'border-edge bg-subtle/50 text-ink hover:bg-subtle'
                }`}
              >
                <div className="flex items-center gap-2">
                  <Icon className={`h-4 w-4 ${active ? 'text-accent' : 'text-muted'}`} />
                  <span className="text-xs font-semibold">{item.label}</span>
                </div>
                <span className="mt-1 text-[11px] text-muted">{item.sub}</span>
              </button>
            );
          })}
        </div>

        {/* Core Server & Directory Inputs */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-12">
          <div className="md:col-span-4">
            <label className="block text-xs font-semibold text-ink">Server Host / LAN IP</label>
            <input
              type="text"
              value={serverHost}
              onChange={(e) => setServerHost(e.target.value)}
              placeholder="192.168.43.8 or localhost"
              className="mt-1 w-full rounded-lg border border-edge bg-subtle px-3 py-2 font-mono text-xs text-ink focus:border-accent focus:bg-surface focus:outline-none"
            />
          </div>

          <div className="md:col-span-2">
            <label className="block text-xs font-semibold text-ink">HTTP Port</label>
            <input
              type="number"
              min={1}
              max={65535}
              value={httpPort}
              onChange={(e) => setHttpPort(e.target.value)}
              className="mt-1 w-full rounded-lg border border-edge bg-subtle px-3 py-2 font-mono text-xs text-ink focus:border-accent focus:bg-surface focus:outline-none"
            />
          </div>

          <div className="md:col-span-3">
            <label className="block text-xs font-semibold text-ink">Database Engine</label>
            <select
              value={dbEngine}
              onChange={(e) => setDbEngine(e.target.value === 'mysql' ? 'mysql' : 'sqlite')}
              className="mt-1 w-full rounded-lg border border-edge bg-subtle px-3 py-2 text-xs text-ink focus:border-accent focus:bg-surface focus:outline-none"
            >
              <option value="sqlite">SQLite + FTS5 (Built-in, zero setup)</option>
              <option value="mysql">MySQL 8 / MariaDB 10.6+</option>
            </select>
          </div>

          <div className="md:col-span-3">
            <label className="block text-xs font-semibold text-ink">
              {preset === 'qnap_docker' ? 'Host Volume Folder' : 'Data Directory'}
            </label>
            {preset === 'qnap_docker' ? (
              <input
                type="text"
                value={hostVolumeDir}
                onChange={(e) => setHostVolumeDir(e.target.value)}
                placeholder="/share/Container/foodcraft/data"
                className="mt-1 w-full rounded-lg border border-edge bg-subtle px-3 py-2 font-mono text-xs text-ink focus:border-accent focus:bg-surface focus:outline-none"
              />
            ) : (
              <input
                type="text"
                value={dataDir}
                onChange={(e) => setDataDir(e.target.value)}
                placeholder="./data or D:\\foodcraft"
                className="mt-1 w-full rounded-lg border border-edge bg-subtle px-3 py-2 font-mono text-xs text-ink focus:border-accent focus:bg-surface focus:outline-none"
              />
            )}
          </div>
        </div>

        {/* Quick-fill path shortcuts + Live Path Validator */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted">
          <div className="flex flex-wrap items-center gap-2">
            <FolderOpen className="h-3.5 w-3.5" />
            <span>Quick directory paths:</span>
            {[
              { label: 'App Folder (./data)', val: './data', isVol: false },
              { label: 'Windows D:\\foodcraft', val: 'D:\\foodcraft', isVol: false },
              { label: 'QNAP (/share/Container/foodcraft/data)', val: '/share/Container/foodcraft/data', isVol: true },
              { label: 'Proxmox (/opt/foodcraft/data)', val: '/opt/foodcraft/data', isVol: true },
            ].map((opt) => (
              <button
                key={opt.label}
                type="button"
                onClick={() => {
                  if (preset === 'qnap_docker' && opt.isVol) setHostVolumeDir(opt.val);
                  else setDataDir(opt.val);
                }}
                className="rounded border border-edge bg-subtle px-2 py-0.5 font-mono text-[11px] text-ink hover:border-accent"
              >
                {opt.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={handleCheckPaths}
            disabled={checkingPaths}
            className="inline-flex items-center gap-1.5 rounded-lg border border-edge bg-subtle px-3 py-1.5 text-xs font-medium text-ink transition-colors hover:border-accent hover:bg-surface disabled:opacity-50"
          >
            <FolderOpen className="h-3.5 w-3.5 text-accent" />
            {checkingPaths ? 'Checking Paths...' : 'Check Configuration Paths'}
          </button>
        </div>

        {pathCheckError && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800">
            {pathCheckError}
          </div>
        )}

        {pathCheckResult && (
          <div className="rounded-lg border border-edge bg-subtle/40 p-3.5 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-ink">
                Configuration Path Check ({pathCheckResult.platform} / {pathCheckResult.arch})
              </span>
              <span className="font-mono text-[11px] text-muted">App Root: {pathCheckResult.appDir}</span>
            </div>
            <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
              {pathCheckResult.items.map((item) => (
                <div
                  key={`${item.label}-${item.path}`}
                  className="rounded-md border border-edge bg-surface px-3 py-2 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-ink">{item.label}</span>
                    <span
                      className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                        item.status === 'ok'
                          ? 'bg-emerald-100 text-emerald-800'
                          : item.status === 'auto_create'
                          ? 'bg-sky-100 text-sky-800'
                          : item.status === 'warn'
                          ? 'bg-amber-100 text-amber-800'
                          : 'bg-red-100 text-red-800'
                      }`}
                    >
                      {item.status === 'ok'
                        ? 'OK'
                        : item.status === 'auto_create'
                        ? 'AUTO-CREATE'
                        : item.status === 'warn'
                        ? 'NOTE'
                        : 'CHECK'}
                    </span>
                  </div>
                  <div className="mt-0.5 truncate font-mono text-[11px] text-muted" title={item.path}>
                    {item.path}
                  </div>
                  <div className="mt-1 text-[11px] text-muted">{item.detail}</div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* MySQL / MariaDB Live Connection & Schema Panel */}
        <div className="rounded-lg border border-edge bg-subtle/40 p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="flex items-center gap-1.5 text-xs font-semibold text-ink">
                <Database className="h-3.5 w-3.5 text-accent" />
                MySQL / MariaDB Server Settings &amp; Live Tools
              </h4>
              <p className="mt-0.5 text-[11px] text-muted">
                Test connectivity to your MySQL/MariaDB server on <span className="font-mono">192.168.43.8</span>, initialize all 11
                tables, or stream a MariaDB-compatible <span className="font-mono">.sql</span> export. Passwords are used only for the
                live request and are never written into downloaded <span className="font-mono">.env</span> files.
              </p>
            </div>
            <button
              type="button"
              onClick={handleExportMysqlDump}
              disabled={exportingMysql}
              className="inline-flex items-center gap-1.5 rounded-lg border border-edge bg-surface px-3 py-1.5 text-xs font-medium text-ink transition-colors hover:border-accent disabled:opacity-50"
            >
              <Download className="h-3.5 w-3.5 text-accent" />
              {exportingMysql ? 'Streaming...' : 'Export MySQL / MariaDB .SQL'}
            </button>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <div>
              <label className="block text-[11px] font-medium text-muted">MySQL / MariaDB Host</label>
              <input
                type="text"
                value={mysqlHost}
                onChange={(e) => setMysqlHost(e.target.value)}
                placeholder="192.168.43.8"
                className="mt-1 w-full rounded-lg border border-edge bg-surface px-2.5 py-1.5 font-mono text-xs text-ink focus:border-accent focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-muted">Port (QNAP = 3307)</label>
              <div className="mt-1 flex items-center gap-1">
                <input
                  type="number"
                  value={mysqlPort}
                  onChange={(e) => setMysqlPort(e.target.value)}
                  placeholder="3307"
                  className="w-full rounded-lg border border-edge bg-surface px-2.5 py-1.5 font-mono text-xs text-ink focus:border-accent focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setMysqlPort('3307')}
                  className="rounded border border-edge bg-surface px-1.5 py-1 font-mono text-[10px] text-ink hover:border-accent"
                  title="QNAP MariaDB 10 default port"
                >
                  3307
                </button>
                <button
                  type="button"
                  onClick={() => setMysqlPort('3306')}
                  className="rounded border border-edge bg-surface px-1.5 py-1 font-mono text-[10px] text-ink hover:border-accent"
                  title="Standard MySQL port"
                >
                  3306
                </button>
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-muted">Database Name</label>
              <input
                type="text"
                value={mysqlDatabase}
                onChange={(e) => setMysqlDatabase(e.target.value)}
                placeholder="foodcraft"
                className="mt-1 w-full rounded-lg border border-edge bg-surface px-2.5 py-1.5 font-mono text-xs text-ink focus:border-accent focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-muted">Username</label>
              <input
                type="text"
                value={mysqlUser}
                onChange={(e) => setMysqlUser(e.target.value)}
                placeholder="foodcraft"
                className="mt-1 w-full rounded-lg border border-edge bg-surface px-2.5 py-1.5 font-mono text-xs text-ink focus:border-accent focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-muted">Password (test only)</label>
              <input
                type="password"
                value={mysqlPassword}
                onChange={(e) => setMysqlPassword(e.target.value)}
                placeholder="••••••••"
                autoComplete="off"
                className="mt-1 w-full rounded-lg border border-edge bg-surface px-2.5 py-1.5 font-mono text-xs text-ink focus:border-accent focus:outline-none"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={handleTestMysql}
              disabled={testingMysql}
              className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-3.5 py-2 text-xs font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              <Play className="h-3.5 w-3.5" />
              {testingMysql ? 'Testing Connection...' : 'Test MySQL / MariaDB Connection'}
            </button>
            <button
              type="button"
              onClick={handleInitMysqlSchema}
              disabled={initLoading}
              className="inline-flex items-center gap-1.5 rounded-lg border border-edge bg-surface px-3.5 py-2 text-xs font-medium text-ink transition-colors hover:border-accent disabled:opacity-50"
            >
              <ShieldCheck className="h-3.5 w-3.5 text-accent" />
              {initLoading ? 'Initializing Schema...' : 'Initialize MySQL / MariaDB Schema'}
            </button>
            {(!user || user.role !== 'owner') && (
              <span className="text-[11px] text-muted">
                Owner sign-in (<span className="font-mono">xoxide101</span>) required for live DB tests.
              </span>
            )}
          </div>

          {mysqlResult && (
            <div
              className={`rounded-lg border px-3.5 py-2.5 text-xs ${
                mysqlResult.ok
                  ? 'border-emerald-300 bg-emerald-50/70 text-emerald-900'
                  : 'border-red-200 bg-red-50 text-red-800'
              }`}
            >
              {mysqlResult.ok ? (
                <div className="space-y-1">
                  <div className="flex items-center gap-1.5 font-semibold">
                    <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                    Connected to {mysqlResult.isMariaDb ? 'MariaDB' : 'MySQL'} {mysqlResult.serverVersion} ({mysqlResult.latencyMs}ms)
                  </div>
                  <div className="font-mono text-[11px]">
                    Database "{mysqlResult.database}": {mysqlResult.databaseExists ? 'Exists' : 'Not created yet'} ·{' '}
                    Tables: {mysqlResult.existingTables?.length || 0}
                    {typeof mysqlResult.recipeCount === 'number'
                      ? ` · Recipes: ${mysqlResult.recipeCount.toLocaleString()}`
                      : ''}
                  </div>
                </div>
              ) : (
                <div>
                  <span className="font-semibold">Connection check failed: </span>
                  {mysqlResult.error}
                </div>
              )}
            </div>
          )}

          {initSuccess && (
            <div className="rounded-lg border border-emerald-300 bg-emerald-50/70 px-3.5 py-2.5 text-xs text-emerald-900">
              <div className="flex items-center gap-1.5 font-semibold">
                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                Schema initialized in "{initSuccess.database}" ({initSuccess.tables.length} tables ready in {initSuccess.latencyMs}ms)
              </div>
              <div className="mt-1 font-mono text-[11px]">{initSuccess.tables.join(', ')}</div>
            </div>
          )}

          {initError && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800">
              {initError}
            </div>
          )}
        </div>
      </div>

      {/* 3. Live Generated Configuration Preview (.env, docker-compose.yml, Commands) */}
      <div className="rounded-xl border border-edge bg-surface p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-ink">
              2. Generated Configuration Files (Customized for Your Fields)
            </h3>
            <p className="mt-0.5 text-xs text-muted">
              Drop these directly into your FoodCraft folder on Windows, QNAP, or Proxmox.
            </p>
          </div>
          <div className="flex items-center gap-1 rounded-lg bg-subtle p-1">
            {(
              [
                { id: 'env', label: '.env' },
                { id: 'compose', label: 'docker-compose.yml' },
                { id: 'commands', label: 'Run Commands' },
              ] as Array<{ id: PreviewTab; label: string }>
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setPreviewTab(t.id)}
                className={`rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                  previewTab === t.id ? 'bg-surface text-ink shadow-xs' : 'text-muted hover:text-ink'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        <div className="relative">
          <pre className="max-h-72 overflow-auto rounded-lg border border-edge bg-subtle p-4 font-mono text-xs leading-relaxed text-ink">
            {previewTab === 'env'
              ? generatedEnv
              : previewTab === 'compose'
              ? generatedCompose
              : generatedCommands}
          </pre>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() =>
                handleCopy(
                  previewTab,
                  previewTab === 'env'
                    ? generatedEnv
                    : previewTab === 'compose'
                    ? generatedCompose
                    : generatedCommands
                )
              }
              className="inline-flex items-center gap-1.5 rounded-lg border border-edge bg-subtle px-3 py-1.5 text-xs font-medium text-ink hover:bg-surface"
            >
              <Copy className="h-3.5 w-3.5" />
              {copiedKey === previewTab ? 'Copied!' : 'Copy'}
            </button>
            {previewTab === 'env' && (
              <button
                type="button"
                onClick={() => downloadTextFile('.env', generatedEnv)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-xs font-medium text-white hover:opacity-90"
              >
                <Download className="h-3.5 w-3.5" />
                Download Customized .env
              </button>
            )}
            {previewTab === 'compose' && (
              <button
                type="button"
                onClick={() => downloadTextFile('docker-compose.yml', generatedCompose, 'text/yaml;charset=utf-8')}
                className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-xs font-medium text-white hover:opacity-90"
              >
                <Download className="h-3.5 w-3.5" />
                Download Customized docker-compose.yml
              </button>
            )}
          </div>
        </div>
      </div>

      {/* 4. Clearly Marked Ready-to-Use Application Scripts Grid */}
      <div className="rounded-xl border border-edge bg-surface p-5 space-y-5">
        <div>
          <h3 className="text-sm font-semibold text-ink">
            3. Ready-to-Use Application Scripts (Clearly Marked by Platform)
          </h3>
          <p className="mt-0.5 text-xs text-muted">
            Every script is also stored directly inside this repository so you can try local no-Docker, QNAP/Proxmox Docker,
            Proxmox LXC, and MySQL/MariaDB side by side.
          </p>
        </div>

        {(
          [
            {
              key: 'no-docker' as const,
              heading: 'Local Direct Launchers — NO DOCKER REQUIRED (Windows AMD x64 & Linux)',
              icon: HardDrive,
            },
            {
              key: 'docker' as const,
              heading: 'QNAP Container Station & Proxmox Docker (linux/amd64 · 192.168.43.8)',
              icon: Container,
            },
            {
              key: 'proxmox' as const,
              heading: 'Proxmox VE LXC Bare-Metal Installer (systemd, No Docker)',
              icon: Terminal,
            },
            {
              key: 'mysql' as const,
              heading: 'MySQL 8 / MariaDB 10.6+ Database & Schema SQL Scripts',
              icon: FileCode2,
            },
          ]
        ).map((section) => {
          const items = groupedScripts[section.key];
          if (items.length === 0) return null;
          const SectionIcon = section.icon;
          return (
            <div key={section.key} className="space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-semibold text-ink">
                <SectionIcon className="h-4 w-4 text-accent" />
                {section.heading}
              </div>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {items.map((script) => (
                  <div
                    key={script.id}
                    className="flex flex-col justify-between gap-3 rounded-lg border border-edge bg-subtle/50 p-3.5"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-ink">{script.title}</span>
                        <span className="rounded bg-surface px-1.5 py-0.5 font-mono text-[10px] text-muted">
                          {script.relativePath}
                        </span>
                      </div>
                      <p className="mt-1 text-[11px] leading-relaxed text-muted">{script.description}</p>
                    </div>
                    <div className="flex items-center justify-end">
                      <a
                        href={resolveApiUrl(script.downloadUrl)}
                        download={script.filename}
                        className="inline-flex items-center gap-1.5 rounded-md border border-edge bg-surface px-2.5 py-1 text-[11px] font-medium text-ink transition-colors hover:border-accent hover:text-accent"
                      >
                        <Download className="h-3 w-3" />
                        Download {script.filename}
                      </a>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
