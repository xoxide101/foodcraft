import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Database,
  Layers,
  PauseCircle,
  RefreshCw,
  ShieldAlert,
  Zap,
} from 'lucide-react';
import { formatEtaSeconds } from '../csvMassage.ts';

export interface RichImportProgress {
  active: boolean;
  phase: 'preparing' | 'streaming' | 'finalizing' | 'paused' | 'completed';
  phaseDetail?: string;
  turboMode: boolean;
  filename: string;
  sourceLabel?: string;
  sourceBatch?: string;
  visibility?: string;
  processed: number;
  inserted: number;
  duplicatesSkipped: number;
  exactDuplicates: number;
  ingredientDuplicates: number;
  titleDuplicates: number;
  invalidRows: number;
  skipped: number;
  estimatedTotalRows: number;
  totalIsExact: boolean;
  bytesRead: number;
  totalBytes: number;
  chunkIndex: number;
  rowsPerSec: number;
  elapsedSec: number;
  etaSec: number;
  percent: number;
  lastTitle?: string;
  lastCategory?: string;
  lastSubcategory?: string;
  lastCuisine?: string;
  batchChecksum?: string;
  checkpointSavedBytes?: number;
  // Live system-wide archive telemetry
  systemTotalRecipes?: number;
  systemDbSizeBytes?: number;
  systemSourceLists?: number;
  sessionCategoryCounts?: Record<string, number>;
  systemCategoryCounts?: Record<string, number>;
  sessionSubcategoryCounts?: Record<string, number>;
  sessionCuisineCounts?: Record<string, number>;
  sessionLifestyleCounts?: Record<string, number>;
  // Auth / session protection
  authPausedReason?: 'drive' | 'foodcraft' | null;
  driveTokenRemainingSec?: number | null;
}

function formatBytesCompact(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function topEntries(map?: Record<string, number>, limit = 12): Array<[string, number]> {
  if (!map) return [];
  return Object.entries(map)
    .filter(([, count]) => count > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit);
}

interface ImportProgressPanelProps {
  progress: RichImportProgress;
  onStop?: () => void;
  onRefreshDriveToken?: () => void;
  onReconnectAndResume?: (reason: 'drive' | 'foodcraft') => void;
}

export function ImportProgressPanel({
  progress,
  onStop,
  onRefreshDriveToken,
  onReconnectAndResume,
}: ImportProgressPanelProps) {
  const [categoryScope, setCategoryScope] = useState<'session' | 'system'>('session');
  const [showCategoryDetails, setShowCategoryDetails] = useState(true);

  const pendingRows =
    progress.estimatedTotalRows > 0
      ? Math.max(0, progress.estimatedTotalRows - progress.processed)
      : 0;

  const phaseLabel =
    progress.authPausedReason === 'drive'
      ? 'Paused · Drive Login Expired'
      : progress.authPausedReason === 'foodcraft'
      ? 'Paused · FoodCraft Login Expired'
      : progress.phase === 'preparing'
      ? 'Preparing Turbo Engine...'
      : progress.phase === 'finalizing'
      ? 'Finalizing Indexes & FTS5...'
      : progress.phase === 'paused'
      ? 'Paused · Checkpoint Saved'
      : progress.phase === 'completed'
      ? 'Completed'
      : progress.turboMode
      ? 'Turbo Streaming'
      : 'Streaming';

  const phaseTone =
    progress.authPausedReason
      ? 'text-danger'
      : progress.phase === 'completed'
      ? 'text-success'
      : progress.phase === 'paused'
      ? 'text-warning'
      : 'text-accent-text';

  const activeCategoryMap =
    categoryScope === 'system' &&
    progress.systemCategoryCounts &&
    Object.keys(progress.systemCategoryCounts).length > 0
      ? progress.systemCategoryCounts
      : progress.sessionCategoryCounts || progress.systemCategoryCounts;

  const categoryRows = topEntries(activeCategoryMap, 12);
  const categorySum = categoryRows.reduce((acc, [, c]) => acc + c, 0);
  const totalCategoryEntries = activeCategoryMap
    ? Object.values(activeCategoryMap).reduce((acc, c) => acc + c, 0)
    : 0;
  const distinctSystemCategories = progress.systemCategoryCounts
    ? Object.values(progress.systemCategoryCounts).filter((c) => c > 0).length
    : progress.sessionCategoryCounts
    ? Object.values(progress.sessionCategoryCounts).filter((c) => c > 0).length
    : 0;

  const topSubcategories = topEntries(progress.sessionSubcategoryCounts, 6);
  const topCuisines = topEntries(progress.sessionCuisineCounts, 6);
  const topLifestyles = topEntries(progress.sessionLifestyleCounts, 5);

  const driveMinsLeft =
    typeof progress.driveTokenRemainingSec === 'number'
      ? Math.ceil(progress.driveTokenRemainingSec / 60)
      : null;
  const driveTokenLow = driveMinsLeft !== null && driveMinsLeft <= 12;

  return (
    <div className="space-y-3 rounded-lg border border-edge bg-subtle p-4">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex min-w-0 items-center gap-2">
          {progress.authPausedReason ? (
            <ShieldAlert className="h-4 w-4 shrink-0 text-danger" />
          ) : progress.phase === 'completed' ? (
            <CheckCircle2 className="h-4 w-4 shrink-0 text-success" />
          ) : progress.phase === 'paused' ? (
            <PauseCircle className="h-4 w-4 shrink-0 text-warning" />
          ) : (
            <Zap
              className={`h-4 w-4 shrink-0 ${
                progress.turboMode ? 'text-accent-text' : 'text-muted'
              }`}
            />
          )}
          <span className="truncate font-semibold text-ink">
            {progress.sourceLabel ? `${progress.sourceLabel}: ` : ''}
            {progress.filename}
          </span>
          <span className={`shrink-0 font-mono text-[11px] font-medium ${phaseTone}`}>
            [{phaseLabel}]
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 font-mono text-[11px] tabular-nums">
          {progress.active && driveMinsLeft !== null && onRefreshDriveToken && (
            <button
              type="button"
              onClick={onRefreshDriveToken}
              className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 font-sans text-[11px] font-medium transition-colors ${
                driveTokenLow
                  ? 'border-warning bg-surface text-warning hover:bg-hover'
                  : 'border-edge bg-surface text-muted hover:text-ink'
              }`}
              title="Google Drive access tokens expire after 60 minutes. Click anytime to renew without stopping your import."
            >
              <RefreshCw className="h-3 w-3" />
              <span>
                Drive token: ~{driveMinsLeft}m left · Renew
              </span>
            </button>
          )}
          {progress.totalBytes > 0 && (
            <span className="text-muted">
              {formatBytesCompact(progress.bytesRead)} / {formatBytesCompact(progress.totalBytes)}
            </span>
          )}
          {progress.chunkIndex > 0 && (
            <span className="text-muted">Chunk #{progress.chunkIndex.toLocaleString()}</span>
          )}
          {progress.batchChecksum && (
            <span className="text-muted">CRC {progress.batchChecksum}</span>
          )}
          <span className="text-xs font-semibold text-accent-text">{progress.percent}%</span>
        </div>
      </div>

      {/* Auth Timeout Safe-Pause & 1-Click Resume Banner */}
      {progress.authPausedReason && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-danger/40 bg-danger-soft px-3.5 py-2.5 text-xs">
          <div className="flex items-start gap-2 text-danger">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <div className="font-semibold">
                {progress.authPausedReason === 'drive'
                  ? 'Google Drive 60-minute login timed out — progress safely saved.'
                  : 'Your FoodCraft login session timed out — progress safely saved.'}
              </div>
              <div className="mt-0.5 text-[11px] opacity-90">
                Checkpoint locked at Row #{progress.processed.toLocaleString()}
                {progress.checkpointSavedBytes
                  ? ` (${formatBytesCompact(progress.checkpointSavedBytes)})`
                  : ''}
                . Nothing was lost — reconnect below to resume right where it stopped.
              </div>
            </div>
          </div>
          {onReconnectAndResume && (
            <button
              type="button"
              onClick={() => onReconnectAndResume(progress.authPausedReason!)}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-xs font-medium text-white hover:bg-accent-hover"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>
                {progress.authPausedReason === 'drive'
                  ? 'Reconnect Google Drive & Resume'
                  : 'Sign In & Resume Import'}
              </span>
            </button>
          )}
        </div>
      )}

      {/* Progress Bar */}
      <div className="h-2.5 w-full overflow-hidden rounded-full bg-edge">
        <div
          className={`h-full transition-all duration-200 ${
            progress.authPausedReason
              ? 'bg-danger'
              : progress.phase === 'paused'
              ? 'bg-warning'
              : progress.phase === 'completed'
              ? 'bg-success'
              : 'bg-accent'
          }`}
          style={{ width: `${Math.min(100, Math.max(0, progress.percent))}%` }}
        />
      </div>

      {/* System Archive Overview Strip (Total in System · DB Footprint · List ID · Categories) */}
      {(progress.systemTotalRecipes !== undefined || progress.systemDbSizeBytes !== undefined) && (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <div className="rounded-md border border-edge bg-surface px-2.5 py-2">
            <div className="flex items-center gap-1 text-[10px] font-medium uppercase tracking-wide text-muted">
              <Database className="h-3 w-3 text-accent-text" />
              <span>Total in System</span>
            </div>
            <div className="mt-0.5 flex items-baseline gap-1.5 font-mono tabular-nums">
              <span className="text-sm font-semibold text-ink">
                {(progress.systemTotalRecipes ?? 0).toLocaleString()}
              </span>
              {progress.inserted > 0 && (
                <span className="text-[10px] font-medium text-success">
                  +{progress.inserted.toLocaleString()} run
                </span>
              )}
            </div>
          </div>

          <div className="rounded-md border border-edge bg-surface px-2.5 py-2">
            <div className="text-[10px] font-medium uppercase tracking-wide text-muted">
              SQLite DB Size
            </div>
            <div className="mt-0.5 font-mono text-sm font-semibold text-ink tabular-nums">
              {progress.systemDbSizeBytes ? formatBytesCompact(progress.systemDbSizeBytes) : '—'}
            </div>
          </div>

          <div className="rounded-md border border-edge bg-surface px-2.5 py-2">
            <div className="text-[10px] font-medium uppercase tracking-wide text-muted">
              Target List / Access
            </div>
            <div className="mt-0.5 truncate font-mono text-xs font-semibold text-ink" title={progress.sourceBatch}>
              {progress.sourceBatch || progress.filename}
              {progress.visibility ? (
                <span className="ml-1.5 font-sans text-[10px] font-normal uppercase text-muted">
                  ({progress.visibility})
                </span>
              ) : null}
            </div>
          </div>

          <div className="rounded-md border border-edge bg-surface px-2.5 py-2">
            <div className="flex items-center gap-1 text-[10px] font-medium uppercase tracking-wide text-muted">
              <Layers className="h-3 w-3 text-accent-text" />
              <span>Categories Populated</span>
            </div>
            <div className="mt-0.5 font-mono text-sm font-semibold text-ink tabular-nums">
              {distinctSystemCategories > 0 ? `${distinctSystemCategories} active` : 'Classifying...'}
              {progress.systemSourceLists !== undefined && progress.systemSourceLists > 0 && (
                <span className="ml-1.5 text-[10px] font-normal text-muted">
                  · {progress.systemSourceLists} lists
                </span>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 6 Core Run Telemetry Tiles: Total · Processed · Pending · Inserted · Repeats · Invalid */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        <div className="rounded-md border border-edge bg-surface px-2.5 py-2">
          <div className="text-[10px] font-medium uppercase tracking-wide text-muted">
            {progress.totalIsExact ? 'Total Target' : 'Est. File Rows'}
          </div>
          <div className="mt-0.5 font-mono text-sm font-semibold text-ink tabular-nums">
            {progress.estimatedTotalRows > 0
              ? `${progress.totalIsExact ? '' : '~'}${progress.estimatedTotalRows.toLocaleString()}`
              : 'Calculating...'}
          </div>
        </div>

        <div className="rounded-md border border-edge bg-surface px-2.5 py-2">
          <div className="text-[10px] font-medium uppercase tracking-wide text-muted">
            Processed
          </div>
          <div className="mt-0.5 font-mono text-sm font-semibold text-accent-text tabular-nums">
            {progress.processed.toLocaleString()}
          </div>
        </div>

        <div className="rounded-md border border-edge bg-surface px-2.5 py-2">
          <div className="text-[10px] font-medium uppercase tracking-wide text-muted">
            Pending
          </div>
          <div className="mt-0.5 font-mono text-sm font-semibold text-ink tabular-nums">
            {progress.estimatedTotalRows > 0
              ? `${progress.totalIsExact ? '' : '~'}${pendingRows.toLocaleString()}`
              : '—'}
          </div>
        </div>

        <div className="rounded-md border border-edge bg-surface px-2.5 py-2">
          <div className="text-[10px] font-medium uppercase tracking-wide text-muted">
            Inserted New
          </div>
          <div className="mt-0.5 font-mono text-sm font-semibold text-success tabular-nums">
            {progress.inserted.toLocaleString()}
          </div>
        </div>

        <div
          className="rounded-md border border-edge bg-surface px-2.5 py-2"
          title={`Exact SHA-256: ${progress.exactDuplicates.toLocaleString()} · Same Ingredients: ${progress.ingredientDuplicates.toLocaleString()} · Repeat Title: ${progress.titleDuplicates.toLocaleString()}`}
        >
          <div className="text-[10px] font-medium uppercase tracking-wide text-muted">
            Repeats Skipped
          </div>
          <div className="mt-0.5 font-mono text-sm font-semibold text-warning tabular-nums">
            {progress.duplicatesSkipped.toLocaleString()}
          </div>
        </div>

        <div className="rounded-md border border-edge bg-surface px-2.5 py-2">
          <div className="text-[10px] font-medium uppercase tracking-wide text-muted">
            Invalid / Bad
          </div>
          <div className="mt-0.5 font-mono text-sm font-semibold text-muted tabular-nums">
            {progress.invalidRows.toLocaleString()}
          </div>
        </div>
      </div>

      {/* Live Category, Subcategory, Cuisine & Lifestyle Classification Details */}
      {(categoryRows.length > 0 || topCuisines.length > 0) && (
        <div className="rounded-md border border-edge bg-surface p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setShowCategoryDetails((v) => !v)}
              className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-ink hover:text-accent-text"
            >
              <Layers className="h-3.5 w-3.5 text-accent-text" />
              <span>Live Category &amp; Classification Breakdown</span>
              {showCategoryDetails ? (
                <ChevronUp className="h-3.5 w-3.5 text-muted" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5 text-muted" />
              )}
            </button>

            {showCategoryDetails && (
              <div className="flex items-center gap-1 rounded bg-subtle p-0.5 text-[10px]">
                <button
                  type="button"
                  onClick={() => setCategoryScope('session')}
                  className={`rounded px-2 py-0.5 font-medium transition-colors ${
                    categoryScope === 'session'
                      ? 'bg-surface text-ink shadow-xs'
                      : 'text-muted hover:text-ink'
                  }`}
                >
                  This Import ({progress.inserted.toLocaleString()})
                </button>
                <button
                  type="button"
                  onClick={() => setCategoryScope('system')}
                  className={`rounded px-2 py-0.5 font-medium transition-colors ${
                    categoryScope === 'system'
                      ? 'bg-surface text-ink shadow-xs'
                      : 'text-muted hover:text-ink'
                  }`}
                >
                  All in System ({(progress.systemTotalRecipes ?? totalCategoryEntries).toLocaleString()})
                </button>
              </div>
            )}
          </div>

          {showCategoryDetails && (
            <div className="mt-2.5 space-y-2.5">
              {categoryRows.length > 0 && (
                <div className="grid grid-cols-1 gap-x-4 gap-y-1.5 sm:grid-cols-2 lg:grid-cols-3">
                  {categoryRows.map(([cat, count]) => {
                    const denom = Math.max(1, totalCategoryEntries || categorySum);
                    const share = Math.round((count / denom) * 100);
                    return (
                      <div key={cat} className="space-y-0.5 text-[11px]">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate font-medium text-ink" title={cat}>
                            {cat}
                          </span>
                          <span className="shrink-0 font-mono text-[10px] text-muted tabular-nums">
                            {count.toLocaleString()} ({share}%)
                          </span>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-subtle">
                          <div
                            className="h-full rounded-full bg-accent/80 transition-all duration-200"
                            style={{ width: `${Math.max(2, Math.min(100, share))}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {(topSubcategories.length > 0 || topCuisines.length > 0 || topLifestyles.length > 0) && (
                <div className="grid grid-cols-1 gap-2 border-t border-edge pt-2 text-[10px] text-muted sm:grid-cols-3">
                  {topSubcategories.length > 0 && (
                    <div>
                      <div className="font-semibold uppercase tracking-wide text-ink">
                        Top Subcategories (Run)
                      </div>
                      <div className="mt-1 space-y-0.5 font-mono tabular-nums">
                        {topSubcategories.map(([sub, c]) => (
                          <div key={sub} className="flex justify-between gap-2">
                            <span className="truncate" title={sub}>
                              {sub}
                            </span>
                            <span className="shrink-0 text-ink">{c.toLocaleString()}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {topCuisines.length > 0 && (
                    <div>
                      <div className="font-semibold uppercase tracking-wide text-ink">
                        Top Cuisines (Run)
                      </div>
                      <div className="mt-1 space-y-0.5 font-mono tabular-nums">
                        {topCuisines.map(([cui, c]) => (
                          <div key={cui} className="flex justify-between gap-2">
                            <span className="truncate">{cui}</span>
                            <span className="shrink-0 text-ink">{c.toLocaleString()}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {topLifestyles.length > 0 && (
                    <div>
                      <div className="font-semibold uppercase tracking-wide text-ink">
                        Auto-Tagged Lifestyles (Run)
                      </div>
                      <div className="mt-1 space-y-0.5 font-mono tabular-nums">
                        {topLifestyles.map(([tag, c]) => (
                          <div key={tag} className="flex justify-between gap-2">
                            <span className="truncate">{tag}</span>
                            <span className="shrink-0 text-ink">{c.toLocaleString()}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Where At + Speed + ETA + Stop Control */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-edge pt-2 text-[11px] text-muted">
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 font-mono tabular-nums">
          <span>
            <strong className="font-sans text-ink">Where at:</strong> Row #
            {progress.processed.toLocaleString()}
            {progress.lastTitle ? ` · "${progress.lastTitle.slice(0, 42)}"` : ''}
            {progress.lastCategory ? (
              <span className="ml-1.5 font-sans text-accent-text">
                → {progress.lastCategory}
                {progress.lastSubcategory ? ` › ${progress.lastSubcategory}` : ''}
              </span>
            ) : null}
          </span>
          {progress.phaseDetail && (
            <span className="font-sans font-medium text-accent-text">{progress.phaseDetail}</span>
          )}
        </div>

        <div className="flex items-center gap-3 font-mono tabular-nums">
          <span>
            Speed:{' '}
            <strong className="text-ink">
              {progress.rowsPerSec > 0 ? `${Math.round(progress.rowsPerSec).toLocaleString()} r/s` : '—'}
            </strong>
          </span>
          <span>
            Elapsed: <strong className="text-ink">{formatEtaSeconds(progress.elapsedSec)}</strong>
          </span>
          {progress.active && progress.phase === 'streaming' && (
            <span>
              ETA: <strong className="text-accent-text">{formatEtaSeconds(progress.etaSec)}</strong>
            </span>
          )}
          {progress.active && progress.phase === 'streaming' && onStop && (
            <button
              type="button"
              onClick={onStop}
              className="rounded border border-danger/40 bg-surface px-2 py-0.5 font-sans text-xs font-medium text-danger hover:bg-hover"
            >
              Pause &amp; Save Checkpoint
            </button>
          )}
        </div>
      </div>

      {/* Duplicate & Checkpoint Footer */}
      {(progress.duplicatesSkipped > 0 ||
        (progress.checkpointSavedBytes && progress.checkpointSavedBytes > 0)) && (
        <div className="font-mono text-[10px] text-muted tabular-nums">
          {progress.duplicatesSkipped > 0 && (
            <span>
              Duplicate breakdown: {progress.exactDuplicates.toLocaleString()} exact SHA-256 ·{' '}
              {progress.ingredientDuplicates.toLocaleString()} same-ingredients ·{' '}
              {progress.titleDuplicates.toLocaleString()} repeat-title
            </span>
          )}
          {progress.checkpointSavedBytes && progress.checkpointSavedBytes > 0 ? (
            <span>
              {progress.duplicatesSkipped > 0 ? ' · ' : ''}
              Resume checkpoint saved at {formatBytesCompact(progress.checkpointSavedBytes)}
            </span>
          ) : null}
        </div>
      )}
    </div>
  );
}
