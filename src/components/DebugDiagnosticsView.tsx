import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bug,
  CheckCircle2,
  Copy,
  Database,
  Download,
  HardDrive,
  Layers,
  RefreshCw,
  ShieldCheck,
  Terminal,
  Trash2,
  Wrench,
} from 'lucide-react';
import { api } from '../api.ts';
import type { DebugOverviewResponse, DebugRunSummary, UserSummary } from '../types.ts';

interface DebugDiagnosticsViewProps {
  user: UserSummary | null;
  refreshSignal: number;
  onNotify: (msg: string) => void;
  onRequireAuth: () => void;
}

function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes)) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatDuration(ms: number): string {
  if (!ms || ms < 0) return '—';
  if (ms < 1000) return `${ms} ms`;
  if (ms < 60000) return `${(ms / 1000).toFixed(2)} s`;
  const mins = Math.floor(ms / 60000);
  const secs = ((ms % 60000) / 1000).toFixed(1);
  return `${mins}m ${secs}s`;
}

function delimiterDisplay(d: string): string {
  if (d === '\t') return 'TAB (\\t)';
  if (d === ';') return 'Semicolon (;)';
  if (d === ',') return 'Comma (,)';
  return d || 'auto';
}

function buildCopyableReviewReport(data: DebugOverviewResponse, selectedRun: DebugRunSummary | null): string {
  const lines: string[] = [
    '# FoodCraft SQLite & Import Diagnostic Report',
    `Generated: ${data.generatedAt}`,
    '',
    '## 1. Database & 2.5 GB Scale Engine',
    `- SQLite: ${data.database.sqliteVersion} | journal_mode=${data.database.journalMode.toUpperCase()} | sync=${data.database.synchronous} | cache=${data.database.cacheSize} | page_size=${data.database.pageSize}`,
    `- DB Path: ${data.database.dbPath} (usingConfiguredDir=${data.database.usingConfiguredDir})`,
    `- Footprint: DB ${formatBytes(data.database.dbBytes)} + WAL ${formatBytes(data.database.walBytes)} + SHM ${formatBytes(data.database.shmBytes)} = ${formatBytes(data.database.totalFootprintBytes)} (freelist ${data.database.fragmentationPct}%)`,
    `- Disk Free: ${formatBytes(data.database.diskFreeBytes)} / ${formatBytes(data.database.diskTotalBytes)}`,
    `- Runtime: Node ${data.runtime.nodeVersion} (${data.runtime.platform}/${data.runtime.arch}, ${data.runtime.cpuCount} CPUs) | Heap ${formatBytes(data.runtime.heapUsedBytes)}/${formatBytes(data.runtime.heapTotalBytes)} | RSS ${formatBytes(data.runtime.rssBytes)}`,
    '',
    '## 2. Tables, Indexes & Data Quality',
    `- Tables: ${data.tables.map((t) => `${t.name}=${t.rowCount}`).join(', ')}`,
    `- Indexes (${data.indexes.length}): ${data.indexes.map((i) => i.name).join(', ')}`,
    `- Quality: total=${data.dataQuality.totalRecipes}, fullFingerprints=${data.dataQuality.fullFingerprints}, missingFp=${data.dataQuality.missingFingerprints}, emptyIng=${data.dataQuality.emptyIngredients}, emptySteps=${data.dataQuality.emptyInstructions}, uncategorized=${data.dataQuality.uncategorized}, avgRow=${data.dataQuality.avgPayloadBytes}B`,
    '',
    '## 3. Readiness Checks',
    ...data.readinessChecks.map((c) => `- [${c.status.toUpperCase()}] ${c.label}: ${c.detail}`),
    '',
    '## 4. Installed Segments (Start -> End)',
    ...data.segments.slice(0, 12).map(
      (s) =>
        `- ${s.segment}: ${s.rowCount} rows | IDs #${s.firstId}..#${s.lastId} | Start "${s.firstTitle}" [${s.firstChecksum}] -> End "${s.lastTitle}" [${s.lastChecksum}] | Uncategorized=${s.uncategorizedCount}`
    ),
  ];

  if (selectedRun) {
    lines.push(
      '',
      `## 5. Selected Import Run Trace (${selectedRun.runUid})`,
      `- File: ${selectedRun.filename} (${selectedRun.sourceKind}, ${selectedRun.format.toUpperCase()}, ${formatBytes(selectedRun.fileSizeBytes)}, delimiter=${delimiterDisplay(selectedRun.detectedDelimiter)})`,
      `- Status: ${selectedRun.status.toUpperCase()} | Duration: ${formatDuration(selectedRun.durationMs)} | Throughput: ${selectedRun.avgRowsPerSec} rows/s | Peak Chunk: ${selectedRun.peakChunkMs} ms`,
      `- Counts: scanned=${selectedRun.rowsScanned}, inserted=${selectedRun.rowsInserted}, dupes=${selectedRun.duplicatesSkipped} (exact=${selectedRun.exactDuplicates}, ing=${selectedRun.ingredientDuplicates}, title=${selectedRun.titleDuplicates}), invalid=${selectedRun.rowsInvalid}, warnings=${selectedRun.problemCount}`,
      `- Dedupe Mode: ${selectedRun.dedupeMode} | Batch CRC-32: ${selectedRun.batchChecksum || '—'}`,
      `- Detected Columns (${selectedRun.detectedColumns.length}): ${selectedRun.detectedColumns.join(', ') || '—'}`,
      `- Column Map Used: ${JSON.stringify(selectedRun.columnMap)}`,
      `- Start Marker: #${selectedRun.firstRecipeId ?? '?'} "${selectedRun.firstRowTitle || '—'}" [${selectedRun.firstChecksum || '—'}]`,
      `- End Marker: #${selectedRun.lastRecipeId ?? '?'} "${selectedRun.lastRowTitle || '—'}" [${selectedRun.lastChecksum || '—'}]`,
      selectedRun.lastError ? `- Last Error: ${selectedRun.lastError}` : '',
      '### Section & Problem Timeline:',
      ...selectedRun.events.slice(0, 40).map(
        (ev) =>
          `  - [${ev.level.toUpperCase()}][${ev.category}] chunk#${ev.chunkIndex} @row ${ev.rowOffset}: ${ev.message}${
            Object.keys(ev.detail || {}).length > 0 ? ` | ${JSON.stringify(ev.detail)}` : ''
          }`
      )
    );
  }

  return lines.filter((l) => l !== '').join('\n');
}

export function DebugDiagnosticsView({
  user,
  refreshSignal,
  onNotify,
  onRequireAuth,
}: DebugDiagnosticsViewProps) {
  const [data, setData] = useState<DebugOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedRunUid, setSelectedRunUid] = useState<string>('');
  const [eventFilter, setEventFilter] = useState<'all' | 'problems' | 'sections'>('all');
  const [runningMaint, setRunningMaint] = useState<string | null>(null);
  const [maintOutput, setMaintOutput] = useState<{ ok: boolean; summary: string } | null>(null);

  const loadDiagnostics = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getDebugOverview();
      setData(res);
      setSelectedRunUid((prev) => {
        if (prev && res.runs.some((r) => r.runUid === prev)) return prev;
        return res.runs[0]?.runUid || '';
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load SQLite debug diagnostics.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDiagnostics();
  }, [loadDiagnostics, refreshSignal]);

  const selectedRun = useMemo(() => {
    if (!data) return null;
    return data.runs.find((r) => r.runUid === selectedRunUid) || data.runs[0] || null;
  }, [data, selectedRunUid]);

  const filteredEvents = useMemo(() => {
    if (!selectedRun) return [];
    if (eventFilter === 'problems') {
      return selectedRun.events.filter((e) => e.level === 'warn' || e.level === 'error');
    }
    if (eventFilter === 'sections') {
      return selectedRun.events.filter(
        (e) => e.level === 'start' || e.level === 'section' || e.level === 'end'
      );
    }
    return selectedRun.events;
  }, [selectedRun, eventFilter]);

  async function handleCopyReport() {
    if (!data) return;
    const report = buildCopyableReviewReport(data, selectedRun);
    try {
      await navigator.clipboard.writeText(report);
      onNotify('Copied full SQLite & Import Debug Report to clipboard — paste it in chat anytime for review.');
    } catch {
      onNotify('Clipboard copy was blocked by browser permissions.');
    }
  }

  function handleDownloadJson() {
    if (!data) return;
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `foodcraft-debug-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    onNotify('Downloaded JSON diagnostic snapshot.');
  }

  async function handleMaintenance(action: 'checkpoint_wal' | 'integrity_check' | 'clear_debug_logs') {
    if (!user) {
      onRequireAuth();
      return;
    }
    setRunningMaint(action);
    try {
      const res = await api.runDebugMaintenance(action);
      setMaintOutput({ ok: res.ok, summary: res.summary });
      onNotify(res.summary);
      await loadDiagnostics();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Maintenance action failed.');
    } finally {
      setRunningMaint(null);
    }
  }

  return (
    <div className="space-y-4">
      {/* Header Command Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-edge bg-surface px-4 py-3">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold text-accent-text">
            <Bug className="h-3.5 w-3.5" />
            <span>SQLite &amp; 2.5 GB Import Debug Console</span>
          </div>
          <h1 className="mt-0.5 font-editorial text-xl font-semibold text-ink">
            Database Telemetry, Section Traces &amp; Problem Diagnostics
          </h1>
          <p className="mt-0.5 text-xs text-muted">
            Inspect live SQLite pragmas, detected columns, section start/end markers, throughput,
            and row-level parse issues — copy the bundle in one click for review.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadDiagnostics()}
            className="inline-flex items-center gap-1.5 rounded-md border border-edge bg-subtle px-3 py-1.5 text-xs font-medium text-ink hover:bg-hover disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            disabled={!data}
            onClick={() => void handleCopyReport()}
            className="inline-flex items-center gap-1.5 rounded-md bg-accent px-3 py-1.5 text-xs font-medium text-white hover:bg-accent-hover disabled:opacity-50"
          >
            <Copy className="h-3.5 w-3.5" />
            <span>Copy Report for Review</span>
          </button>
          <button
            type="button"
            disabled={!data}
            onClick={handleDownloadJson}
            className="inline-flex items-center gap-1.5 rounded-md border border-edge bg-surface px-3 py-1.5 text-xs font-medium text-ink hover:bg-hover disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5" />
            <span>JSON</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-danger/35 bg-danger-soft px-4 py-2.5 text-xs text-danger">
          {error}
        </div>
      )}

      {maintOutput && (
        <div
          className={`flex items-center justify-between gap-2 rounded-lg border px-4 py-2.5 text-xs ${
            maintOutput.ok
              ? 'border-edge bg-surface text-success'
              : 'border-danger/35 bg-danger-soft text-danger'
          }`}
        >
          <span>{maintOutput.summary}</span>
          <button
            type="button"
            onClick={() => setMaintOutput(null)}
            className="text-muted hover:text-ink"
          >
            Dismiss
          </button>
        </div>
      )}

      {data && (
        <>
          {/* 2.5 GB Scale Readiness & Sorting Behavior Checklist */}
          <div className="rounded-lg border border-edge bg-surface p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-ink">
                <ShieldCheck className="h-4 w-4 text-accent-text" />
                <span>2.5 GB Scale Readiness &amp; On-Import Sorting Pipeline</span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  disabled={runningMaint !== null}
                  onClick={() => void handleMaintenance('integrity_check')}
                  className="inline-flex items-center gap-1 rounded-md border border-edge bg-subtle px-2.5 py-1 text-[11px] font-medium text-ink hover:bg-hover disabled:opacity-50"
                >
                  <Wrench className="h-3 w-3 text-accent-text" />
                  <span>
                    {runningMaint === 'integrity_check' ? 'Checking...' : 'PRAGMA quick_check'}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={runningMaint !== null}
                  onClick={() => void handleMaintenance('checkpoint_wal')}
                  className="inline-flex items-center gap-1 rounded-md border border-edge bg-subtle px-2.5 py-1 text-[11px] font-medium text-ink hover:bg-hover disabled:opacity-50"
                >
                  <HardDrive className="h-3 w-3 text-accent-text" />
                  <span>
                    {runningMaint === 'checkpoint_wal'
                      ? 'Checkpointing...'
                      : 'WAL Checkpoint & Optimize'}
                  </span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-3">
              {data.readinessChecks.map((check) => (
                <div
                  key={check.id}
                  className="flex items-start gap-2.5 rounded-md border border-edge bg-subtle p-3 text-xs"
                >
                  {check.status === 'ok' ? (
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" />
                  ) : (
                    <AlertTriangle
                      className={`mt-0.5 h-4 w-4 shrink-0 ${
                        check.status === 'critical' ? 'text-danger' : 'text-warning'
                      }`}
                    />
                  )}
                  <div className="min-w-0">
                    <div className="font-semibold text-ink">{check.label}</div>
                    <div className="mt-0.5 text-[11px] leading-relaxed text-muted">
                      {check.detail}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* SQLite Engine + Runtime + Data Quality Grid */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            {/* SQLite Engine Specs */}
            <div className="rounded-lg border border-edge bg-surface p-4 space-y-3 lg:col-span-5">
              <div className="flex items-center gap-2 text-xs font-semibold text-ink">
                <Database className="h-4 w-4 text-accent-text" />
                <span>SQLite Engine &amp; Disk Footprint</span>
              </div>
              <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-xs">
                <div>
                  <dt className="text-[11px] text-muted">SQLite / Mode</dt>
                  <dd className="font-mono text-ink">
                    v{data.database.sqliteVersion} · {data.database.journalMode.toUpperCase()}
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] text-muted">Cache / Page Size</dt>
                  <dd className="font-mono text-ink tabular-nums">
                    {data.database.cacheSize < 0
                      ? `${Math.abs(data.database.cacheSize / 1000).toFixed(0)} MB`
                      : `${data.database.cacheSize} pg`}{' '}
                    · {data.database.pageSize}B
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] text-muted">Main DB / WAL / SHM</dt>
                  <dd className="font-mono text-ink tabular-nums">
                    {formatBytes(data.database.dbBytes)} / {formatBytes(data.database.walBytes)} /{' '}
                    {formatBytes(data.database.shmBytes)}
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] text-muted">Free Disk / Fragmentation</dt>
                  <dd className="font-mono text-ink tabular-nums">
                    {formatBytes(data.database.diskFreeBytes)} · {data.database.fragmentationPct}%
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] text-muted">Node Heap / RSS</dt>
                  <dd className="font-mono text-ink tabular-nums">
                    {formatBytes(data.runtime.heapUsedBytes)} / {formatBytes(data.runtime.rssBytes)}
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] text-muted">Host Platform / RAM</dt>
                  <dd className="font-mono text-ink tabular-nums">
                    {data.runtime.platform} {data.runtime.cpuCount}c ·{' '}
                    {formatBytes(data.runtime.systemFreeMemBytes)} free
                  </dd>
                </div>
              </dl>
              <div className="border-t border-edge pt-2 font-mono text-[11px] text-muted truncate" title={data.database.dbPath}>
                File: {data.database.dbPath}
              </div>
            </div>

            {/* Tables, Indexes & Data Quality */}
            <div className="rounded-lg border border-edge bg-surface p-4 space-y-3 lg:col-span-7">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-ink">
                  <Layers className="h-4 w-4 text-accent-text" />
                  <span>Installed Data Quality, Tables &amp; Active Indexes</span>
                </div>
                <span className="font-mono text-[11px] text-muted tabular-nums">
                  Avg row: {formatBytes(data.dataQuality.avgPayloadBytes)}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 font-mono tabular-nums">
                <div className="rounded-md border border-edge bg-subtle px-2.5 py-2">
                  <div className="font-sans text-[10px] text-muted">Fingerprinted</div>
                  <div className="text-sm font-semibold text-success">
                    {data.dataQuality.fullFingerprints.toLocaleString()}/
                    {data.dataQuality.totalRecipes.toLocaleString()}
                  </div>
                </div>
                <div className="rounded-md border border-edge bg-subtle px-2.5 py-2">
                  <div className="font-sans text-[10px] text-muted">Uncategorized</div>
                  <div
                    className={`text-sm font-semibold ${
                      data.dataQuality.uncategorized > 0 ? 'text-warning' : 'text-ink'
                    }`}
                  >
                    {data.dataQuality.uncategorized.toLocaleString()}
                  </div>
                </div>
                <div className="rounded-md border border-edge bg-subtle px-2.5 py-2">
                  <div className="font-sans text-[10px] text-muted">0 Ingredients</div>
                  <div
                    className={`text-sm font-semibold ${
                      data.dataQuality.emptyIngredients > 0 ? 'text-warning' : 'text-ink'
                    }`}
                  >
                    {data.dataQuality.emptyIngredients.toLocaleString()}
                  </div>
                </div>
                <div className="rounded-md border border-edge bg-subtle px-2.5 py-2">
                  <div className="font-sans text-[10px] text-muted">0 Steps</div>
                  <div
                    className={`text-sm font-semibold ${
                      data.dataQuality.emptyInstructions > 0 ? 'text-warning' : 'text-ink'
                    }`}
                  >
                    {data.dataQuality.emptyInstructions.toLocaleString()}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 border-t border-edge pt-2.5 text-[11px]">
                <div>
                  <div className="font-semibold text-muted mb-1">Tables ({data.tables.length})</div>
                  <div className="flex flex-wrap gap-x-3 gap-y-1 font-mono text-ink tabular-nums">
                    {data.tables.map((t) => (
                      <span key={t.name}>
                        {t.name}: <strong>{t.rowCount.toLocaleString()}</strong>
                      </span>
                    ))}
                  </div>
                </div>
                <div>
                  <div className="font-semibold text-muted mb-1">
                    Active SQLite Indexes ({data.indexes.length})
                  </div>
                  <div className="max-h-20 overflow-y-auto font-mono text-[10px] leading-relaxed text-muted">
                    {data.indexes.map((idx) => (
                      <div key={idx.name} className="truncate">
                        {idx.name} ({idx.tableName}
                        {idx.unique ? ', UNIQUE' : ''})
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Installed Segments Breakdown (How Each Imported File Started & Ended in SQLite) */}
          <div className="rounded-lg border border-edge bg-surface p-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-semibold text-ink">
                Installed Archive Segments by Source Batch (Start → End Boundaries in SQLite)
              </h2>
              <span className="font-mono text-[11px] text-muted tabular-nums">
                {data.segments.length} segment{data.segments.length === 1 ? '' : 's'}
              </span>
            </div>
            <div className="overflow-x-auto rounded-md border border-edge">
              <table className="w-full border-collapse text-left text-[11px]">
                <thead>
                  <tr className="border-b border-edge bg-subtle text-muted">
                    <th className="px-2.5 py-1.5">Segment / File</th>
                    <th className="px-2.5 py-1.5 text-right">Rows</th>
                    <th className="px-2.5 py-1.5">DB ID Range</th>
                    <th className="px-2.5 py-1.5">Section Start (First Row)</th>
                    <th className="px-2.5 py-1.5">Section End (Last Row)</th>
                    <th className="px-2.5 py-1.5 text-right">Uncat.</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-edge">
                  {data.segments.map((seg) => (
                    <tr key={seg.segment} className="hover:bg-subtle/60">
                      <td className="max-w-[200px] truncate px-2.5 py-1.5 font-mono font-medium text-ink" title={seg.segment}>
                        {seg.segment}
                      </td>
                      <td className="whitespace-nowrap px-2.5 py-1.5 text-right font-mono text-accent-text tabular-nums">
                        {seg.rowCount.toLocaleString()}
                      </td>
                      <td className="whitespace-nowrap px-2.5 py-1.5 font-mono text-muted tabular-nums">
                        #{seg.firstId} → #{seg.lastId}
                      </td>
                      <td className="max-w-[210px] truncate px-2.5 py-1.5 text-ink" title={`${seg.firstTitle} [${seg.firstChecksum}]`}>
                        <span className="font-mono text-[10px] text-muted mr-1">
                          [{seg.firstChecksum || '—'}]
                        </span>
                        {seg.firstTitle}
                      </td>
                      <td className="max-w-[210px] truncate px-2.5 py-1.5 text-ink" title={`${seg.lastTitle} [${seg.lastChecksum}]`}>
                        <span className="font-mono text-[10px] text-muted mr-1">
                          [{seg.lastChecksum || '—'}]
                        </span>
                        {seg.lastTitle}
                      </td>
                      <td className="whitespace-nowrap px-2.5 py-1.5 text-right font-mono text-muted tabular-nums">
                        {seg.uncategorizedCount}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Import Run & Section Trace Inspector */}
          <div className="rounded-lg border border-edge bg-surface p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-ink">
                <Terminal className="h-4 w-4 text-accent-text" />
                <span>Import Run Traces — Detected Schema, Section Boundaries &amp; Problems</span>
              </div>
              {data.runs.length > 0 && (
                <button
                  type="button"
                  disabled={runningMaint !== null}
                  onClick={() => void handleMaintenance('clear_debug_logs')}
                  className="inline-flex items-center gap-1 rounded-md border border-edge bg-subtle px-2.5 py-1 text-[11px] font-medium text-muted hover:text-danger disabled:opacity-50"
                >
                  <Trash2 className="h-3 w-3" />
                  <span>Clear Trace Logs</span>
                </button>
              )}
            </div>

            {data.runs.length === 0 ? (
              <div className="rounded-md border border-edge bg-subtle px-4 py-6 text-center text-xs text-muted">
                No traced import runs recorded yet. Run any Local Upload, Google Drive stream, or
                Server Folder import — its detected headers, section start/end boundaries, chunk
                speed, and any parse problems will appear here automatically.
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
                {/* Run Selector List */}
                <div className="space-y-1.5 lg:col-span-4">
                  {data.runs.map((run) => {
                    const active = selectedRun?.runUid === run.runUid;
                    return (
                      <button
                        key={run.runUid}
                        type="button"
                        onClick={() => setSelectedRunUid(run.runUid)}
                        className={`w-full rounded-md border p-2.5 text-left text-xs transition-colors ${
                          active
                            ? 'border-accent bg-accent-soft'
                            : 'border-edge bg-subtle hover:bg-hover'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate font-mono font-semibold text-ink">
                            {run.filename}
                          </span>
                          <span
                            className={`shrink-0 font-mono text-[10px] uppercase ${
                              run.status === 'completed'
                                ? 'text-success'
                                : run.status === 'failed'
                                ? 'text-danger'
                                : 'text-warning'
                            }`}
                          >
                            {run.status}
                          </span>
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-x-2 font-mono text-[10px] text-muted tabular-nums">
                          <span>{run.sourceKind}</span>
                          <span>·</span>
                          <span>+{run.rowsInserted.toLocaleString()} ins</span>
                          <span>·</span>
                          <span>{run.duplicatesSkipped.toLocaleString()} dup</span>
                          {run.problemCount > 0 && (
                            <>
                              <span>·</span>
                              <span className="text-warning">{run.problemCount} warn</span>
                            </>
                          )}
                        </div>
                        <div className="mt-0.5 font-mono text-[10px] text-faint">
                          {run.runUid} · {formatDuration(run.durationMs)} ·{' '}
                          {run.avgRowsPerSec.toLocaleString()} r/s
                        </div>
                      </button>
                    );
                  })}
                </div>

                {/* Selected Run Detail */}
                {selectedRun && (
                  <div className="space-y-3 rounded-md border border-edge bg-subtle p-3.5 text-xs lg:col-span-8">
                    <div className="flex flex-wrap items-start justify-between gap-2 border-b border-edge pb-2.5">
                      <div>
                        <div className="font-mono text-xs font-semibold text-ink">
                          {selectedRun.runUid} — {selectedRun.filename}
                        </div>
                        <div className="mt-0.5 font-mono text-[11px] text-muted">
                          {selectedRun.sourceKind} · {selectedRun.format.toUpperCase()} ·{' '}
                          {formatBytes(selectedRun.fileSizeBytes)} · Delimiter:{' '}
                          {delimiterDisplay(selectedRun.detectedDelimiter)} · Guard:{' '}
                          {selectedRun.dedupeMode}
                        </div>
                      </div>
                      <div className="text-right font-mono text-[11px] tabular-nums">
                        <div className="text-ink">
                          {selectedRun.avgRowsPerSec.toLocaleString()} rows/s (peak chunk{' '}
                          {selectedRun.peakChunkMs} ms)
                        </div>
                        <div className="text-muted">
                          {selectedRun.chunksProcessed} sections · CRC {selectedRun.batchChecksum || '—'}
                        </div>
                      </div>
                    </div>

                    {selectedRun.lastError && (
                      <div className="rounded-md border border-danger/35 bg-danger-soft px-3 py-2 font-mono text-[11px] text-danger">
                        ERROR: {selectedRun.lastError}
                      </div>
                    )}

                    {/* Start vs End Section Markers */}
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <div className="rounded-md border border-edge bg-surface p-2.5">
                        <div className="text-[10px] font-semibold uppercase tracking-wider text-muted">
                          Section Started With
                        </div>
                        <div className="mt-1 truncate font-medium text-ink" title={selectedRun.firstRowTitle}>
                          {selectedRun.firstRowTitle || '(No rows inserted)'}
                        </div>
                        <div className="mt-0.5 font-mono text-[10px] text-muted">
                          DB #{selectedRun.firstRecipeId ?? '—'} · CRC{' '}
                          {selectedRun.firstChecksum || '—'} · {selectedRun.startedAt}
                        </div>
                      </div>
                      <div className="rounded-md border border-edge bg-surface p-2.5">
                        <div className="text-[10px] font-semibold uppercase tracking-wider text-muted">
                          Section Ended With
                        </div>
                        <div className="mt-1 truncate font-medium text-ink" title={selectedRun.lastRowTitle}>
                          {selectedRun.lastRowTitle || '(No rows inserted)'}
                        </div>
                        <div className="mt-0.5 font-mono text-[10px] text-muted">
                          DB #{selectedRun.lastRecipeId ?? '—'} · CRC{' '}
                          {selectedRun.lastChecksum || '—'} · {selectedRun.endedAt || 'Running...'}
                        </div>
                      </div>
                    </div>

                    {/* What It Found & Used (Columns & Column Map) */}
                    <div className="rounded-md border border-edge bg-surface p-2.5 space-y-1 text-[11px]">
                      <div>
                        <span className="font-semibold text-muted">Detected Columns ({selectedRun.detectedColumns.length}): </span>
                        <span className="font-mono text-ink">
                          {selectedRun.detectedColumns.join(' · ') || '(auto / none logged)'}
                        </span>
                      </div>
                      <div>
                        <span className="font-semibold text-muted">Active Mapping &amp; Rules: </span>
                        <span className="font-mono text-muted">
                          {JSON.stringify(selectedRun.columnMap)} ·{' '}
                          {JSON.stringify(selectedRun.massageOptions)}
                        </span>
                      </div>
                    </div>

                    {/* Timeline Event Log */}
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-ink">
                          Section Checkpoints &amp; Problem Log ({filteredEvents.length})
                        </span>
                        <div className="inline-flex rounded-md border border-edge bg-surface p-0.5 text-[11px]">
                          {(
                            [
                              ['all', 'All'],
                              ['problems', 'Problems Only'],
                              ['sections', 'Start/End & Sections'],
                            ] as const
                          ).map(([id, label]) => (
                            <button
                              key={id}
                              type="button"
                              onClick={() => setEventFilter(id)}
                              className={`rounded px-2 py-0.5 font-medium ${
                                eventFilter === id
                                  ? 'bg-accent text-white'
                                  : 'text-muted hover:text-ink'
                              }`}
                            >
                              {label}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="max-h-72 overflow-y-auto rounded-md border border-edge bg-surface divide-y divide-edge font-mono text-[11px]">
                        {filteredEvents.length === 0 ? (
                          <div className="p-3 text-center text-muted">
                            No events match this filter.
                          </div>
                        ) : (
                          filteredEvents.map((ev) => (
                            <div key={ev.id} className="px-2.5 py-2 space-y-1">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span
                                  className={`font-semibold uppercase text-[10px] ${
                                    ev.level === 'error'
                                      ? 'text-danger'
                                      : ev.level === 'warn'
                                      ? 'text-warning'
                                      : ev.level === 'start' || ev.level === 'end'
                                      ? 'text-success'
                                      : 'text-accent-text'
                                  }`}
                                >
                                  [{ev.level}] {ev.category} · sec#{ev.chunkIndex} · @row{' '}
                                  {ev.rowOffset.toLocaleString()}
                                </span>
                                <span className="text-[10px] text-faint">{ev.createdAt}</span>
                              </div>
                              <div className="text-ink break-words">{ev.message}</div>
                              {Object.keys(ev.detail || {}).length > 0 && (
                                <div className="text-[10px] text-muted break-all">
                                  {JSON.stringify(ev.detail)}
                                </div>
                              )}
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
