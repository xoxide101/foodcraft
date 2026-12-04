import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ChevronRight,
  Copy,
  FileSpreadsheet,
  FileText,
  Fingerprint,
  Folder,
  HardDriveDownload,
  LogOut,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  X,
  Zap,
} from 'lucide-react';
import type { User as FirebaseUser } from 'firebase/auth';
import { api, ApiHttpError } from '../api.ts';
import {
  cleanRecipeTitle,
  detectCsvDelimiter,
  detectTextDatasetFormat,
  estimateTotalRowsFromBytes,
  inferCookMinutesFromText,
  inferLifestyleTags,
  massageListField,
  parseDurationMinutes,
  StreamingCsvParser,
  type MassageOptions,
} from '../csvMassage.ts';
import {
  DriveAuthError,
  fetchDriveFileChunk,
  findDriveFolderByName,
  getGoogleDriveTokenRemainingSec,
  googleDriveSignIn,
  googleDriveSignOut,
  inferDriveFileExt,
  initGoogleDriveAuth,
  isDriveFolder,
  isGoogleDoc,
  isGoogleSheet,
  listDriveFiles,
  refreshGoogleDriveToken,
  type DriveFileEntry,
} from '../googleDrive.ts';
import { ImportProgressPanel, type RichImportProgress } from './ImportProgressPanel.tsx';
import type { ImportCheckpoint, UserSummary, Visibility } from '../types.ts';

function mergeCounts(target: Record<string, number>, delta?: Record<string, number>) {
  if (!delta) return;
  for (const [k, v] of Object.entries(delta)) {
    if (v > 0) target[k] = (target[k] || 0) + v;
  }
}

async function uploadBulkChunkWithRetry(
  payload: Parameters<typeof api.uploadBulkChunk>[0]
): Promise<Awaited<ReturnType<typeof api.uploadBulkChunk>>> {
  let lastErr: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await api.uploadBulkChunk(payload);
    } catch (err) {
      lastErr = err;
      if (err instanceof ApiHttpError && (err.status === 401 || err.status === 400 || err.status === 403)) {
        throw err;
      }
      if (attempt < 2) {
        await new Promise((r) => setTimeout(r, 1200 * Math.pow(2, attempt)));
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

interface GoogleDriveBrowserProps {
  user: UserSummary | null;
  testRowLimit: number;
  bulkVisibility: Visibility;
  bulkCollectionId: number;
  bulkListIdentifier: string;
  bulkShareUserIds: number[];
  massageOptions: Required<MassageOptions>;
  onDataMutated: () => void;
  onNotify: (msg: string) => void;
  onRequireAuth: () => void;
}

interface FolderCrumb {
  id: string;
  name: string;
}

interface ColumnMapState {
  title: string;
  ingredients: string;
  instructions: string;
  cuisine: string;
  lifestyleTags: string;
}

interface StagedDrivePreview {
  file: DriveFileEntry;
  fileKey: string;
  ext: string;
  detectedDelimiter?: ',' | '\t' | ';';
  detectedColumns: string[];
  sampleRows: Array<Record<string, unknown>>;
  totalBytes: number;
  estimatedTotalRows: number;
  avgBytesPerRow: number;
  savedCheckpoint: ImportCheckpoint | null;
}

function formatBytes(sizeStr?: string | number): string {
  const bytes = typeof sizeStr === 'string' ? Number(sizeStr) : sizeStr ?? 0;
  if (!Number.isFinite(bytes) || bytes <= 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function delimiterLabel(d?: ',' | '\t' | ';'): string {
  if (d === '\t') return 'Tab (TSV)';
  if (d === ';') return 'Semicolon (;)';
  return 'Comma (,)';
}

function autoGuessColumn(columns: string[], candidates: string[]): string {
  const lowerLookup = new Map(columns.map((c) => [c.toLowerCase().trim(), c]));
  for (const cand of candidates) {
    const match = lowerLookup.get(cand);
    if (match) return match;
  }
  return '';
}

export function GoogleDriveBrowser({
  user,
  testRowLimit,
  bulkVisibility,
  bulkCollectionId,
  bulkListIdentifier,
  bulkShareUserIds,
  massageOptions,
  onDataMutated,
  onNotify,
  onRequireAuth,
}: GoogleDriveBrowserProps) {
  const [driveUser, setDriveUser] = useState<FirebaseUser | null>(null);
  const [connected, setConnected] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [loadingFiles, setLoadingFiles] = useState(false);
  const [files, setFiles] = useState<DriveFileEntry[]>([]);
  const [nextPageToken, setNextPageToken] = useState<string | undefined>(undefined);
  const [searchQuery, setSearchQuery] = useState('');
  const [showAllFiles, setShowAllFiles] = useState(true);
  const [crumbs, setCrumbs] = useState<FolderCrumb[]>([{ id: 'root', name: 'My Drive' }]);

  const [inspectingFileId, setInspectingFileId] = useState<string | null>(null);
  const [stagedDrive, setStagedDrive] = useState<StagedDrivePreview | null>(null);
  const [driveListId, setDriveListId] = useState('');
  const [notesPreview, setNotesPreview] = useState<{ filename: string; text: string } | null>(null);
  const [driveError, setDriveError] = useState<string | null>(null);
  const [columnMap, setColumnMap] = useState<ColumnMapState>({
    title: '',
    ingredients: '',
    instructions: '',
    cuisine: '',
    lifestyleTags: '',
  });
  const [preflightReport, setPreflightReport] = useState<
    Awaited<ReturnType<typeof api.checkDuplicates>> | null
  >(null);
  const [checkingPreflight, setCheckingPreflight] = useState(false);
  const [turboMode, setTurboMode] = useState(true);
  const [driveImportProgress, setDriveImportProgress] = useState<RichImportProgress | null>(null);
  const abortRef = useRef(false);

  const currentFolderId = crumbs[crumbs.length - 1]?.id || 'root';

  const loadFiles = useCallback(
    async (opts?: { folderId?: string; query?: string; allFiles?: boolean; pageToken?: string; append?: boolean }) => {
      setLoadingFiles(true);
      setDriveError(null);
      try {
        const res = await listDriveFiles({
          folderId: opts?.folderId ?? currentFolderId,
          searchQuery: opts?.query !== undefined ? opts.query : searchQuery,
          showAllFiles: opts?.allFiles !== undefined ? opts.allFiles : showAllFiles,
          pageToken: opts?.pageToken,
        });
        setFiles((prev) => (opts?.append ? [...prev, ...res.files] : res.files));
        setNextPageToken(res.nextPageToken);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Could not list Google Drive files.';
        setDriveError(msg);
        if (err instanceof DriveAuthError) {
          setConnected(false);
          setDriveUser(null);
        }
        onNotify(msg);
      } finally {
        setLoadingFiles(false);
      }
    },
    [currentFolderId, searchQuery, showAllFiles, onNotify]
  );

  useEffect(() => {
    const unsubscribe = initGoogleDriveAuth(
      (u) => {
        setDriveUser(u);
        setConnected(true);
      },
      () => {
        setDriveUser(null);
        setConnected(false);
      }
    );
    return unsubscribe;
  }, []);

  useEffect(() => {
    if (connected) {
      void loadFiles({ folderId: currentFolderId });
    }
  }, [connected, currentFolderId, showAllFiles]);

  async function handleGoogleSignIn() {
    setSigningIn(true);
    setDriveError(null);
    try {
      const res = await googleDriveSignIn();
      setDriveUser(res.user);
      setConnected(true);
      onNotify(`Connected Google Drive as ${res.user.email || res.user.displayName || 'Google account'}.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google sign-in cancelled.';
      if (!msg.includes('popup-closed-by-user')) {
        setDriveError(msg);
        onNotify(msg);
      }
    } finally {
      setSigningIn(false);
    }
  }

  async function handleDisconnect() {
    await googleDriveSignOut();
    setConnected(false);
    setDriveUser(null);
    setFiles([]);
    setStagedDrive(null);
    setNotesPreview(null);
    setDriveError(null);
    setCrumbs([{ id: 'root', name: 'My Drive' }]);
    onNotify('Disconnected Google Drive.');
  }

  function handleOpenFolder(folder: DriveFileEntry) {
    setSearchQuery('');
    setStagedDrive(null);
    setNotesPreview(null);
    setCrumbs((prev) => [...prev, { id: folder.id, name: folder.name }]);
  }

  async function handleCopyFolderList() {
    if (files.length === 0) {
      onNotify('No files listed in this folder yet.');
      return;
    }
    const pathLabel = crumbs.map((c) => c.name).join(' / ');
    const lines = [
      `Folder: ${pathLabel} (${files.length} items shown)`,
      ...files.map((f) => {
        const kind = isDriveFolder(f)
          ? '[DIR]'
          : isGoogleSheet(f)
          ? '[SHEET]'
          : isGoogleDoc(f)
          ? '[DOC]'
          : `[${formatBytes(f.size)}]`;
        return `- ${f.name} ${kind}`;
      }),
    ];
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      onNotify(`Copied ${files.length} filenames & sizes to clipboard.`);
    } catch {
      onNotify('Could not access clipboard automatically.');
    }
  }

  async function handlePreviewNotesFile(file: DriveFileEntry) {
    setInspectingFileId(file.id);
    setStagedDrive(null);
    try {
      const { text } = await fetchDriveFileChunk(file, 0, 16383);
      setNotesPreview({ filename: file.name, text: text.slice(0, 12000) });
    } catch (err) {
      if (err instanceof DriveAuthError) {
        setConnected(false);
        setDriveUser(null);
      }
      onNotify(err instanceof Error ? err.message : 'Could not preview text file.');
    } finally {
      setInspectingFileId(null);
    }
  }

  async function handleJumpToBackupFolder() {
    const targetName = 'Recipes_Original_CSV_Database_DNW_DNM';
    setLoadingFiles(true);
    try {
      const folder = await findDriveFolderByName(targetName);
      if (!folder) {
        onNotify(`Could not find folder "${targetName}" yet — check spelling or refresh once upload finishes.`);
        return;
      }
      setSearchQuery('');
      setStagedDrive(null);
      setNotesPreview(null);
      setCrumbs([
        { id: 'root', name: 'My Drive' },
        { id: folder.id, name: folder.name },
      ]);
      onNotify(`Opened read-only backup folder "${folder.name}".`);
    } catch (err) {
      if (err instanceof DriveAuthError) {
        setConnected(false);
        setDriveUser(null);
      }
      onNotify(err instanceof Error ? err.message : 'Could not open backup folder.');
    } finally {
      setLoadingFiles(false);
    }
  }

  function handleSearchSubmit(e: React.FormEvent) {
    e.preventDefault();
    void loadFiles({ query: searchQuery });
  }

  async function handleInspectDriveFile(file: DriveFileEntry) {
    setInspectingFileId(file.id);
    try {
      const rawExt = inferDriveFileExt(file);
      const { text: headText, bytesReceived, totalBytes, isEnd } = await fetchDriveFileChunk(
        file,
        0,
        131071
      );
      const ext = rawExt === 'txt' ? detectTextDatasetFormat(headText) : rawExt;
      const effectiveTotalBytes = totalBytes || Number(file.size || 0) || bytesReceived;

      let detectedColumns: string[] = [];
      let detectedDelimiter: ',' | '\t' | ';' | undefined;
      const sampleRows: Array<Record<string, unknown>> = [];
      let estimatedTotalRows = 0;
      let avgBytesPerRow = 0;

      if (ext === 'csv' || ext === 'tsv') {
        detectedDelimiter = ext === 'tsv' ? '\t' : detectCsvDelimiter(headText);
        const parser = new StreamingCsvParser(detectedDelimiter);
        const parsedRows = parser.push(headText);
        const pendingBytes = isEnd ? 0 : parser.getPendingByteLength();
        if (isEnd) {
          parsedRows.push(...parser.flush());
        }
        if (parsedRows.length > 0) {
          detectedColumns = parsedRows[0].map((h) => h.trim()).filter(Boolean);
          const dataRowCount = Math.max(0, parsedRows.length - 1);
          if (isEnd) {
            estimatedTotalRows = dataRowCount;
          } else if (dataRowCount > 0) {
            const consumedBytes = Math.max(1, bytesReceived - pendingBytes);
            avgBytesPerRow = Math.round(consumedBytes / dataRowCount);
            estimatedTotalRows = estimateTotalRowsFromBytes(
              consumedBytes,
              dataRowCount,
              effectiveTotalBytes
            );
          }
          for (let i = 1; i < Math.min(parsedRows.length, 4); i++) {
            const cols = parsedRows[i];
            const obj: Record<string, unknown> = {};
            detectedColumns.forEach((h, idx) => {
              obj[h] = cols[idx] ?? '';
            });
            sampleRows.push(obj);
          }
        }
      } else if (ext === 'jsonl' || ext === 'ndjson') {
        const rawLines = headText.split(/\r?\n/);
        const trailingBytes = isEnd
          ? 0
          : new TextEncoder().encode(rawLines[rawLines.length - 1] || '').length;
        const completeLines = (isEnd ? rawLines : rawLines.slice(0, -1)).filter(
          (l) => l.trim().length > 0
        );
        if (isEnd) {
          estimatedTotalRows = completeLines.length;
        } else if (completeLines.length > 0) {
          const consumedBytes = Math.max(1, bytesReceived - trailingBytes);
          avgBytesPerRow = Math.round(consumedBytes / completeLines.length);
          estimatedTotalRows = estimateTotalRowsFromBytes(
            consumedBytes,
            completeLines.length,
            effectiveTotalBytes
          );
        }
        for (const line of completeLines.slice(0, 3)) {
          try {
            sampleRows.push(JSON.parse(line.replace(/^\uFEFF/, '')) as Record<string, unknown>);
          } catch {
            // partial final line
          }
        }
        if (sampleRows.length > 0) {
          detectedColumns = Object.keys(sampleRows[0]);
        }
      } else if (ext === 'json') {
        const parsed = JSON.parse(headText);
        const arr: Array<Record<string, unknown>> = Array.isArray(parsed)
          ? parsed
          : Array.isArray(parsed?.recipes)
          ? parsed.recipes
          : [parsed];
        estimatedTotalRows = arr.length;
        sampleRows.push(...arr.slice(0, 3));
        if (sampleRows.length > 0) {
          detectedColumns = Object.keys(sampleRows[0]);
        }
      }

      setColumnMap({
        title: autoGuessColumn(detectedColumns, ['title', 'name', 'recipe_name', 'recipename', 'dish']),
        ingredients: autoGuessColumn(detectedColumns, [
          'ingredients',
          'recipeingredientparts',
          'ner',
          'ingredient_list',
        ]),
        instructions: autoGuessColumn(detectedColumns, [
          'instructions',
          'directions',
          'recipeinstructions',
          'steps',
          'method',
        ]),
        cuisine: autoGuessColumn(detectedColumns, ['cuisine', 'category', 'recipecategory', 'region']),
        lifestyleTags: autoGuessColumn(detectedColumns, ['lifestyle_tags', 'lifestyletags', 'tags', 'keywords', 'diet']),
      });

      const fileKey = `gdrive:${file.id}:${effectiveTotalBytes}`;
      let savedCheckpoint: ImportCheckpoint | null = null;
      if (user) {
        try {
          const cpRes = await api.getImportCheckpoint(fileKey);
          if (
            cpRes.checkpoint &&
            cpRes.checkpoint.status !== 'completed' &&
            cpRes.checkpoint.byteOffset > 0 &&
            cpRes.checkpoint.byteOffset < effectiveTotalBytes
          ) {
            savedCheckpoint = cpRes.checkpoint;
          }
        } catch {
          // non-fatal
        }
      }

      setTurboMode(effectiveTotalBytes >= 5 * 1024 * 1024 || estimatedTotalRows >= 5000);
      setPreflightReport(null);
      setDriveListId(savedCheckpoint?.sourceBatch || bulkListIdentifier.trim() || `gdrive:${file.name}`);
      setStagedDrive({
        file,
        fileKey,
        ext,
        detectedDelimiter,
        detectedColumns,
        sampleRows,
        totalBytes: effectiveTotalBytes,
        estimatedTotalRows,
        avgBytesPerRow,
        savedCheckpoint,
      });
    } catch (err) {
      if (err instanceof DriveAuthError) {
        setConnected(false);
        setDriveUser(null);
      }
      onNotify(
        err instanceof Error
          ? err.message
          : 'Could not preview this Drive file. Verify it is a CSV, TSV, JSON, JSONL, or Google Sheet.'
      );
    } finally {
      setInspectingFileId(null);
    }
  }

  async function handleCopySchemaSummary() {
    if (!stagedDrive) return;
    const summary = [
      `File: ${stagedDrive.file.name} (${formatBytes(stagedDrive.totalBytes)})`,
      `Format: ${stagedDrive.ext.toUpperCase()}${stagedDrive.detectedDelimiter ? ` (${delimiterLabel(stagedDrive.detectedDelimiter)})` : ''}`,
      `Columns (${stagedDrive.detectedColumns.length}): ${stagedDrive.detectedColumns.join(', ')}`,
      stagedDrive.sampleRows[0]
        ? `Sample Row #1: ${JSON.stringify(stagedDrive.sampleRows[0]).slice(0, 800)}`
        : '',
    ]
      .filter(Boolean)
      .join('\n');

    try {
      await navigator.clipboard.writeText(summary);
      onNotify('Copied detected CSV headers & sample row summary to clipboard.');
    } catch {
      onNotify('Could not access clipboard automatically.');
    }
  }

  async function handleDrivePreflightCheck() {
    if (!stagedDrive || stagedDrive.sampleRows.length === 0) return;
    if (!user) {
      onRequireAuth();
      return;
    }
    setCheckingPreflight(true);
    try {
      const res = await api.checkDuplicates({
        items: stagedDrive.sampleRows,
        columnMap,
        massage: massageOptions,
      });
      setPreflightReport(res);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Checksum pre-flight check failed.');
    } finally {
      setCheckingPreflight(false);
    }
  }

  async function handleImportFromDrive(resumeFromCheckpoint = false) {
    if (!stagedDrive) return;
    if (!user) {
      onRequireAuth();
      return;
    }

    const {
      file,
      fileKey,
      ext,
      detectedDelimiter,
      detectedColumns,
      totalBytes: stagedTotalBytes,
      estimatedTotalRows: initialEstimatedRows,
      savedCheckpoint,
    } = stagedDrive;
    const resuming = Boolean(
      resumeFromCheckpoint &&
        savedCheckpoint &&
        savedCheckpoint.byteOffset > 0 &&
        savedCheckpoint.byteOffset < stagedTotalBytes
    );
    const resolvedSourceBatch =
      driveListId.trim() || bulkListIdentifier.trim() || `gdrive:${file.name}`;
    const resolvedShareUserIds = bulkVisibility === 'shared' ? bulkShareUserIds : undefined;
    abortRef.current = false;

    const maxRows = testRowLimit > 0 ? testRowLimit : Number.MAX_SAFE_INTEGER;
    const useTurbo = turboMode && (maxRows >= 500 || stagedTotalBytes >= 5 * 1024 * 1024);
    const CHUNK_ROWS = useTurbo ? 3000 : 500;
    const MAX_CHUNK_BYTES = 8 * 1024 * 1024;
    const SLICE_BYTES = useTurbo ? 8 * 1024 * 1024 : 2 * 1024 * 1024;
    const runStartedAt = Date.now();
    let runUid = '';
    let turboStarted = false;

    try {
      const started = await api.startDebugRun({
        sourceKind: 'google_drive',
        filename: resolvedSourceBatch,
        format: ext,
        fileSizeBytes: stagedTotalBytes || Number(file.size || 0),
        detectedDelimiter: detectedDelimiter || '',
        detectedColumns,
        columnMap: { ...columnMap },
        massageOptions: { ...massageOptions, turboMode: useTurbo, resumed: resuming },
        dedupeMode: massageOptions.dedupeMode,
        rowLimit: testRowLimit,
      });
      runUid = started.runUid;
    } catch {
      // Non-fatal
    }

    let chunkIndex = 0;
    let sessionSent = 0;
    let totalProcessed = resuming ? savedCheckpoint!.rowsScanned : 0;
    let totalInserted = resuming ? savedCheckpoint!.rowsInserted : 0;
    let totalDuplicatesSkipped = resuming ? savedCheckpoint!.duplicatesSkipped : 0;
    let totalExactDuplicates = 0;
    let totalIngredientDuplicates = 0;
    let totalTitleDuplicates = 0;
    let totalInvalid = 0;
    let totalSkipped = 0;
    let lastTitle = '';
    let lastCategory = '';
    let lastSubcategory = '';
    let lastCuisine = '';
    let lastBatchChecksum: string | undefined;
    let currentEstTotal =
      maxRows < Number.MAX_SAFE_INTEGER
        ? maxRows
        : resuming && savedCheckpoint!.estimatedTotalRows > 0
        ? savedCheckpoint!.estimatedTotalRows
        : initialEstimatedRows;
    const totalIsExact = maxRows < Number.MAX_SAFE_INTEGER || ext === 'json';
    let lastSavedCheckpointByte = resuming ? savedCheckpoint!.byteOffset : 0;
    let currentBytesRead = resuming ? savedCheckpoint!.byteOffset : 0;
    let knownTotalBytes = stagedTotalBytes || Number(file.size || 0);
    let parsedHeaders: string[] =
      resuming && savedCheckpoint!.headers.length > 0
        ? savedCheckpoint!.headers
        : detectedColumns;

    // Live system-wide baseline & classification accumulators
    let systemTotalRecipes = 0;
    let systemDbSizeBytes = 0;
    let systemSourceLists = 0;
    const sessionCategoryCounts: Record<string, number> = {};
    const systemCategoryCounts: Record<string, number> = {};
    const sessionSubcategoryCounts: Record<string, number> = {};
    const sessionCuisineCounts: Record<string, number> = {};
    const sessionLifestyleCounts: Record<string, number> = {};
    let lastSessionRefreshAt = Date.now();

    const maybeRefreshFoodCraftSession = () => {
      if (Date.now() - lastSessionRefreshAt >= 15 * 60 * 1000) {
        lastSessionRefreshAt = Date.now();
        void api.refreshSession().catch(() => {});
      }
    };

    const recordChunkTelemetry = (res: Awaited<ReturnType<typeof api.uploadBulkChunk>>) => {
      systemTotalRecipes += res.inserted;
      if (res.systemDbSizeBytes) systemDbSizeBytes = res.systemDbSizeBytes;
      if (res.lastTitle) lastTitle = res.lastTitle;
      if (res.lastCategory) lastCategory = res.lastCategory;
      if (res.lastSubcategory !== undefined) lastSubcategory = res.lastSubcategory;
      if (res.lastCuisine) lastCuisine = res.lastCuisine;
      if (res.batchChecksum) lastBatchChecksum = res.batchChecksum;
      mergeCounts(sessionCategoryCounts, res.categoryCounts);
      mergeCounts(systemCategoryCounts, res.categoryCounts);
      mergeCounts(sessionSubcategoryCounts, res.subcategoryCounts);
      mergeCounts(sessionCuisineCounts, res.cuisineCounts);
      mergeCounts(sessionLifestyleCounts, res.lifestyleCounts);
      maybeRefreshFoodCraftSession();
    };

    const pushProgress = (
      phase: RichImportProgress['phase'],
      bytesRead: number,
      phaseDetail?: string,
      authPausedReason: 'drive' | 'foodcraft' | null = null
    ) => {
      currentBytesRead = bytesRead;
      const elapsedSec = Math.max(0.1, (Date.now() - runStartedAt) / 1000);
      const rowsPerSec = sessionSent / elapsedSec;
      if (!totalIsExact && bytesRead > 0 && totalProcessed > 0 && knownTotalBytes > 0) {
        currentEstTotal = estimateTotalRowsFromBytes(bytesRead, totalProcessed, knownTotalBytes);
      }
      const pending =
        currentEstTotal > 0 ? Math.max(0, currentEstTotal - totalProcessed) : 0;
      const etaSec = rowsPerSec > 0 && pending > 0 ? pending / rowsPerSec : 0;
      const pct =
        phase === 'completed'
          ? 100
          : maxRows < Number.MAX_SAFE_INTEGER
          ? Math.min(99, Math.round((sessionSent / Math.max(1, maxRows)) * 100))
          : knownTotalBytes > 0
          ? Math.min(99, Math.round((bytesRead / knownTotalBytes) * 100))
          : 50;

      setDriveImportProgress({
        active: phase === 'preparing' || phase === 'streaming' || phase === 'finalizing',
        phase,
        phaseDetail,
        turboMode: useTurbo,
        filename: file.name,
        sourceLabel: 'Drive',
        sourceBatch: resolvedSourceBatch,
        visibility: bulkVisibility,
        processed: totalProcessed,
        inserted: totalInserted,
        duplicatesSkipped: totalDuplicatesSkipped,
        exactDuplicates: totalExactDuplicates,
        ingredientDuplicates: totalIngredientDuplicates,
        titleDuplicates: totalTitleDuplicates,
        invalidRows: totalInvalid,
        skipped: totalSkipped,
        estimatedTotalRows: currentEstTotal,
        totalIsExact,
        bytesRead,
        totalBytes: knownTotalBytes,
        chunkIndex,
        rowsPerSec,
        elapsedSec,
        etaSec,
        percent: pct,
        lastTitle,
        lastCategory,
        lastSubcategory,
        lastCuisine,
        batchChecksum: lastBatchChecksum,
        checkpointSavedBytes: lastSavedCheckpointByte,
        systemTotalRecipes,
        systemDbSizeBytes,
        systemSourceLists,
        sessionCategoryCounts: { ...sessionCategoryCounts },
        systemCategoryCounts: { ...systemCategoryCounts },
        sessionSubcategoryCounts: { ...sessionSubcategoryCounts },
        sessionCuisineCounts: { ...sessionCuisineCounts },
        sessionLifestyleCounts: { ...sessionLifestyleCounts },
        authPausedReason,
        driveTokenRemainingSec: getGoogleDriveTokenRemainingSec(),
      });
    };

    pushProgress(
      useTurbo ? 'preparing' : 'streaming',
      currentBytesRead,
      useTurbo ? 'Snapshotting archive totals & preparing Turbo engine...' : undefined
    );

    try {
      const snap = await api.getImportSystemSnapshot().catch(() => null);
      if (snap) {
        systemTotalRecipes = snap.totalRecipes;
        systemDbSizeBytes = snap.dbSizeBytes;
        systemSourceLists = snap.totalSourceLists;
        mergeCounts(systemCategoryCounts, snap.categories);
      }

      if (useTurbo) {
        await api.beginTurboBulk(`gdrive:${file.name}`);
        turboStarted = true;
      }

      pushProgress('streaming', currentBytesRead);

      if (ext === 'json') {
        const { text, bytesReceived } = await fetchDriveFileChunk(file, 0, 20 * 1024 * 1024);
        const parsed = JSON.parse(text);
        const rawArr: Array<Record<string, unknown>> = Array.isArray(parsed)
          ? parsed
          : Array.isArray(parsed?.recipes)
          ? parsed.recipes
          : [parsed];
        const arr = rawArr.slice(0, maxRows);
        currentEstTotal = arr.length;
        for (let i = 0; i < arr.length; i += CHUNK_ROWS) {
          if (abortRef.current) break;
          const slice = arr.slice(i, i + CHUNK_ROWS);
          const isLast = i + CHUNK_ROWS >= arr.length;
          chunkIndex++;
          const res = await uploadBulkChunkWithRetry({
            items: slice,
            visibility: bulkVisibility,
            collectionId: bulkCollectionId || null,
            shareWithUserIds: resolvedShareUserIds,
            sourceBatch: resolvedSourceBatch,
            format: 'json',
            recordBatchLog: isLast,
            totalRowsForBatch: totalInserted + slice.length,
            totalDuplicatesForBatch: totalDuplicatesSkipped,
            dedupeMode: massageOptions.dedupeMode,
            runUid: runUid || undefined,
            chunkIndex,
            rowOffset: i,
            columnMap,
            massage: massageOptions,
          });
          sessionSent += slice.length;
          totalProcessed += slice.length;
          totalInserted += res.inserted;
          totalDuplicatesSkipped += res.duplicatesSkipped || 0;
          totalExactDuplicates += res.exactDuplicates || 0;
          totalIngredientDuplicates += res.ingredientDuplicates || 0;
          totalTitleDuplicates += res.titleDuplicates || 0;
          totalInvalid += res.invalidRows || 0;
          totalSkipped += res.skipped;
          recordChunkTelemetry(res);
          pushProgress(
            isLast ? 'completed' : 'streaming',
            Math.round(((i + slice.length) / Math.max(1, arr.length)) * (knownTotalBytes || bytesReceived))
          );
        }
      } else if (ext === 'csv' || ext === 'tsv') {
        let offset = resuming ? savedCheckpoint!.byteOffset : 0;
        let isEnd = false;
        let headers: string[] | null =
          resuming && savedCheckpoint!.headers.length > 0 ? savedCheckpoint!.headers : null;
        let buffer: Array<Record<string, unknown>> = [];
        let approxBufferBytes = 0;
        const csvParser = new StreamingCsvParser(detectedDelimiter || (ext === 'tsv' ? '\t' : ','));

        const flushBuffer = async (isFinal: boolean, bytesAtFlush: number) => {
          if (buffer.length === 0) return;
          chunkIndex++;
          const currentOffset = totalProcessed;
          const itemsToSend = buffer;
          buffer = [];
          approxBufferBytes = 0;

          const res = await uploadBulkChunkWithRetry({
            items: itemsToSend,
            visibility: bulkVisibility,
            collectionId: bulkCollectionId || null,
            shareWithUserIds: resolvedShareUserIds,
            sourceBatch: resolvedSourceBatch,
            format: ext,
            recordBatchLog: isFinal,
            totalRowsForBatch: isFinal ? totalInserted + itemsToSend.length : undefined,
            totalDuplicatesForBatch: isFinal ? totalDuplicatesSkipped : undefined,
            dedupeMode: massageOptions.dedupeMode,
            runUid: runUid || undefined,
            chunkIndex,
            rowOffset: currentOffset,
            columnMap,
            massage: massageOptions,
          });
          sessionSent += itemsToSend.length;
          totalProcessed += itemsToSend.length;
          totalInserted += res.inserted;
          totalDuplicatesSkipped += res.duplicatesSkipped || 0;
          totalExactDuplicates += res.exactDuplicates || 0;
          totalIngredientDuplicates += res.ingredientDuplicates || 0;
          totalTitleDuplicates += res.titleDuplicates || 0;
          totalInvalid += res.invalidRows || 0;
          totalSkipped += res.skipped;
          recordChunkTelemetry(res);
          pushProgress('streaming', bytesAtFlush);
        };

        let nextChunkPromise: ReturnType<typeof fetchDriveFileChunk> | null = fetchDriveFileChunk(
          file,
          offset,
          offset + SLICE_BYTES - 1
        );

        while (!isEnd && sessionSent + buffer.length < maxRows && !abortRef.current && nextChunkPromise) {
          const chunk = await nextChunkPromise;
          nextChunkPromise = null;

          offset += chunk.bytesReceived;
          knownTotalBytes = chunk.totalBytes || knownTotalBytes;
          isEnd = chunk.isEnd || chunk.bytesReceived === 0;

          if (!isEnd && !abortRef.current && sessionSent + buffer.length < maxRows) {
            nextChunkPromise = fetchDriveFileChunk(file, offset, offset + SLICE_BYTES - 1);
          }

          const rows = csvParser.push(chunk.text);
          if (isEnd) {
            rows.push(...csvParser.flush());
          }
          const sliceSafeByteOffset = isEnd
            ? knownTotalBytes || offset
            : Math.max(0, offset - csvParser.getPendingByteLength());

          for (const cols of rows) {
            if (sessionSent + buffer.length >= maxRows || abortRef.current) break;
            if (!headers) {
              headers = cols.map((h) => h.trim());
              parsedHeaders = headers;
              continue;
            }
            const obj: Record<string, unknown> = {};
            let rowChars = 32;
            for (let idx = 0; idx < headers.length; idx++) {
              const h = headers[idx];
              if (h) {
                const v = cols[idx] ?? '';
                obj[h] = v;
                rowChars += h.length + v.length + 6;
              }
            }
            buffer.push(obj);
            approxBufferBytes += rowChars;

            if (buffer.length >= CHUNK_ROWS || approxBufferBytes >= MAX_CHUNK_BYTES) {
              await flushBuffer(false, sliceSafeByteOffset);
            }
          }

          // Flush slice remainder so SQLite committed rows align 100% with sliceSafeByteOffset
          if (buffer.length > 0 && (!isEnd || abortRef.current)) {
            await flushBuffer(false, sliceSafeByteOffset);
          }

          if (abortRef.current) {
            lastSavedCheckpointByte = sliceSafeByteOffset;
            break;
          }

          if (sliceSafeByteOffset > lastSavedCheckpointByte) {
            lastSavedCheckpointByte = sliceSafeByteOffset;
            void api
              .saveImportCheckpoint({
                fileKey,
                filename: file.name,
                sourceKind: 'google_drive',
                sourceBatch: resolvedSourceBatch,
                format: ext,
                detectedDelimiter: detectedDelimiter || ',',
                headers: parsedHeaders,
                fileSizeBytes: knownTotalBytes,
                byteOffset: lastSavedCheckpointByte,
                rowsScanned: totalProcessed,
                rowsInserted: totalInserted,
                duplicatesSkipped: totalDuplicatesSkipped,
                estimatedTotalRows: currentEstTotal,
                status: 'running',
              })
              .catch(() => {});
          }
        }

        if (buffer.length > 0 && !abortRef.current) {
          await flushBuffer(true, knownTotalBytes || offset);
          lastSavedCheckpointByte = knownTotalBytes || offset;
        } else if (abortRef.current) {
          await api
            .saveImportCheckpoint({
              fileKey,
              filename: file.name,
              sourceKind: 'google_drive',
              sourceBatch: resolvedSourceBatch,
              format: ext,
              detectedDelimiter: detectedDelimiter || ',',
              headers: parsedHeaders,
              fileSizeBytes: knownTotalBytes,
              byteOffset: lastSavedCheckpointByte,
              rowsScanned: totalProcessed,
              rowsInserted: totalInserted,
              duplicatesSkipped: totalDuplicatesSkipped,
              estimatedTotalRows: currentEstTotal,
              status: 'paused',
            })
            .catch(() => {});
        }
      } else {
        // JSONL / NDJSON pipelined range streaming
        let offset = resuming ? savedCheckpoint!.byteOffset : 0;
        let isEnd = false;
        let leftover = '';
        let buffer: Array<Record<string, unknown>> = [];
        let approxBufferBytes = 0;
        let malformedJsonLogged = 0;

        const flushJsonlBuffer = async (isFinal: boolean, bytesAtFlush: number) => {
          if (buffer.length === 0) return;
          chunkIndex++;
          const currentOffset = totalProcessed;
          const itemsToSend = buffer;
          buffer = [];
          approxBufferBytes = 0;

          const res = await uploadBulkChunkWithRetry({
            items: itemsToSend,
            visibility: bulkVisibility,
            collectionId: bulkCollectionId || null,
            shareWithUserIds: resolvedShareUserIds,
            sourceBatch: resolvedSourceBatch,
            format: ext,
            recordBatchLog: isFinal,
            totalRowsForBatch: isFinal ? totalInserted + itemsToSend.length : undefined,
            totalDuplicatesForBatch: isFinal ? totalDuplicatesSkipped : undefined,
            dedupeMode: massageOptions.dedupeMode,
            runUid: runUid || undefined,
            chunkIndex,
            rowOffset: currentOffset,
            columnMap,
            massage: massageOptions,
          });
          sessionSent += itemsToSend.length;
          totalProcessed += itemsToSend.length;
          totalInserted += res.inserted;
          totalDuplicatesSkipped += res.duplicatesSkipped || 0;
          totalExactDuplicates += res.exactDuplicates || 0;
          totalIngredientDuplicates += res.ingredientDuplicates || 0;
          totalTitleDuplicates += res.titleDuplicates || 0;
          totalInvalid += res.invalidRows || 0;
          totalSkipped += res.skipped;
          recordChunkTelemetry(res);
          pushProgress('streaming', bytesAtFlush);
        };

        let nextChunkPromise: ReturnType<typeof fetchDriveFileChunk> | null = fetchDriveFileChunk(
          file,
          offset,
          offset + SLICE_BYTES - 1
        );

        while (!isEnd && sessionSent < maxRows && !abortRef.current && nextChunkPromise) {
          const chunk = await nextChunkPromise;
          nextChunkPromise = null;

          offset += chunk.bytesReceived;
          knownTotalBytes = chunk.totalBytes || knownTotalBytes;
          isEnd = chunk.isEnd || chunk.bytesReceived === 0;

          if (!isEnd && !abortRef.current && sessionSent < maxRows) {
            nextChunkPromise = fetchDriveFileChunk(file, offset, offset + SLICE_BYTES - 1);
          }

          const lines = (leftover + chunk.text).split(/\r?\n/);
          leftover = !isEnd ? lines.pop() || '' : '';
          const sliceSafeByteOffset = isEnd
            ? knownTotalBytes || offset
            : Math.max(0, offset - new TextEncoder().encode(leftover).length);

          for (const rawLine of lines) {
            if (sessionSent + buffer.length >= maxRows || abortRef.current) break;
            const trimmed = rawLine.trim().replace(/^\uFEFF/, '');
            if (!trimmed) continue;
            try {
              buffer.push(JSON.parse(trimmed) as Record<string, unknown>);
              approxBufferBytes += trimmed.length + 16;
            } catch {
              totalInvalid++;
              totalSkipped++;
              totalProcessed++;
              if (runUid && malformedJsonLogged < 5) {
                malformedJsonLogged++;
                void api
                  .logDebugEvent(runUid, {
                    level: 'warn',
                    category: 'row_parse',
                    chunkIndex: chunkIndex + 1,
                    rowOffset: totalProcessed,
                    message: 'Skipped malformed JSONL line during Google Drive range stream.',
                    detail: { snippet: trimmed.slice(0, 140) },
                  })
                  .catch(() => {});
              }
            }
            if (buffer.length >= CHUNK_ROWS || approxBufferBytes >= MAX_CHUNK_BYTES) {
              await flushJsonlBuffer(false, sliceSafeByteOffset);
            }
          }

          if (buffer.length > 0 && (!isEnd || abortRef.current)) {
            await flushJsonlBuffer(false, sliceSafeByteOffset);
          }

          if (abortRef.current) {
            lastSavedCheckpointByte = sliceSafeByteOffset;
            break;
          }

          if (sliceSafeByteOffset > lastSavedCheckpointByte) {
            lastSavedCheckpointByte = sliceSafeByteOffset;
            void api
              .saveImportCheckpoint({
                fileKey,
                filename: file.name,
                sourceKind: 'google_drive',
                sourceBatch: resolvedSourceBatch,
                format: ext,
                headers: parsedHeaders,
                fileSizeBytes: knownTotalBytes,
                byteOffset: lastSavedCheckpointByte,
                rowsScanned: totalProcessed,
                rowsInserted: totalInserted,
                duplicatesSkipped: totalDuplicatesSkipped,
                estimatedTotalRows: currentEstTotal,
                status: 'running',
              })
              .catch(() => {});
          }
        }

        if (buffer.length > 0 && !abortRef.current) {
          await flushJsonlBuffer(true, knownTotalBytes || offset);
          lastSavedCheckpointByte = knownTotalBytes || offset;
        } else if (abortRef.current) {
          await api
            .saveImportCheckpoint({
              fileKey,
              filename: file.name,
              sourceKind: 'google_drive',
              sourceBatch: resolvedSourceBatch,
              format: ext,
              headers: parsedHeaders,
              fileSizeBytes: knownTotalBytes,
              byteOffset: lastSavedCheckpointByte,
              rowsScanned: totalProcessed,
              rowsInserted: totalInserted,
              duplicatesSkipped: totalDuplicatesSkipped,
              estimatedTotalRows: currentEstTotal,
              status: 'paused',
            })
            .catch(() => {});
        }
      }

      const wasPaused = abortRef.current;

      if (!wasPaused && maxRows === Number.MAX_SAFE_INTEGER) {
        await api.deleteImportCheckpoint(fileKey).catch(() => {});
      }

      if (turboStarted) {
        pushProgress(
          'finalizing',
          currentBytesRead,
          'Rebuilding SQLite secondary indexes & FTS5 search index in one pass...'
        );
        const fin = await api.endTurboBulk();
        turboStarted = false;
        if (fin.totalFinalizeMs > 0 && runUid) {
          void api
            .logDebugEvent(runUid, {
              level: 'info',
              category: 'turbo',
              message: `Turbo Bulk finalize completed in ${(fin.totalFinalizeMs / 1000).toFixed(1)}s (indexes ${(fin.rebuildIndexesMs / 1000).toFixed(1)}s · FTS5 ${(fin.rebuildFtsMs / 1000).toFixed(1)}s · WAL ${(fin.checkpointMs / 1000).toFixed(1)}s).`,
            })
            .catch(() => {});
        }
      }

      if (runUid) {
        await api
          .finishDebugRun(runUid, {
            status: wasPaused ? 'aborted' : 'completed',
            durationMs: Date.now() - runStartedAt,
            batchChecksum: lastBatchChecksum || '',
          })
          .catch(() => {});
      }

      pushProgress(
        wasPaused ? 'paused' : 'completed',
        wasPaused ? lastSavedCheckpointByte : knownTotalBytes || currentBytesRead,
        wasPaused
          ? `Resume checkpoint saved at ${formatBytes(lastSavedCheckpointByte)} — click Resume From Checkpoint anytime.`
          : undefined
      );

      if (!wasPaused) {
        setStagedDrive(null);
        setPreflightReport(null);
      } else {
        const cpRes = await api.getImportCheckpoint(fileKey).catch(() => ({ checkpoint: null }));
        setStagedDrive((prev) =>
          prev ? { ...prev, savedCheckpoint: cpRes.checkpoint } : prev
        );
      }

      onDataMutated();
      const dupNote =
        totalDuplicatesSkipped > 0
          ? ` (${totalDuplicatesSkipped.toLocaleString()} repeats skipped: ${totalExactDuplicates} exact, ${totalIngredientDuplicates} same-ingredients, ${totalTitleDuplicates} title)`
          : '';
      const crcNote = lastBatchChecksum ? ` · CRC-32 ${lastBatchChecksum}` : '';
      onNotify(
        wasPaused
          ? `Paused ${file.name} at ${formatBytes(lastSavedCheckpointByte)} (${totalProcessed.toLocaleString()} processed, ${totalInserted.toLocaleString()} inserted). Checkpoint saved for 1-click resume.`
          : `Imported ${totalInserted.toLocaleString()} recipes from Google Drive (${file.name})${dupNote}${crcNote}.`
      );
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Google Drive import failed.';
      const isDriveAuth = err instanceof DriveAuthError;
      const isFoodCraftAuth = err instanceof ApiHttpError && err.status === 401;
      const authReason: 'drive' | 'foodcraft' | null = isDriveAuth
        ? 'drive'
        : isFoodCraftAuth
        ? 'foodcraft'
        : null;

      const fallbackCheckpoint: ImportCheckpoint = {
        id: savedCheckpoint?.id ?? 0,
        ownerId: user.id,
        fileKey,
        filename: file.name,
        sourceKind: 'google_drive',
        sourceBatch: resolvedSourceBatch,
        format: ext,
        detectedDelimiter: detectedDelimiter || ',',
        headers: parsedHeaders,
        fileSizeBytes: knownTotalBytes,
        byteOffset: lastSavedCheckpointByte,
        rowsScanned: totalProcessed,
        rowsInserted: totalInserted,
        duplicatesSkipped: totalDuplicatesSkipped,
        estimatedTotalRows: currentEstTotal,
        status: 'paused',
        updatedAt: new Date().toISOString(),
      };

      if (lastSavedCheckpointByte > 0) {
        if (!isFoodCraftAuth) {
          await api
            .saveImportCheckpoint({
              fileKey,
              filename: file.name,
              sourceKind: 'google_drive',
              sourceBatch: resolvedSourceBatch,
              format: ext,
              detectedDelimiter: detectedDelimiter || ',',
              headers: parsedHeaders,
              fileSizeBytes: knownTotalBytes,
              byteOffset: lastSavedCheckpointByte,
              rowsScanned: totalProcessed,
              rowsInserted: totalInserted,
              duplicatesSkipped: totalDuplicatesSkipped,
              estimatedTotalRows: currentEstTotal,
              status: 'paused',
            })
            .catch(() => {});
        }
        setStagedDrive((prev) => (prev ? { ...prev, savedCheckpoint: fallbackCheckpoint } : prev));
      }
      if (runUid && !isFoodCraftAuth) {
        await api
          .finishDebugRun(runUid, {
            status: authReason ? 'aborted' : 'failed',
            durationMs: Date.now() - runStartedAt,
            lastError: errMsg,
          })
          .catch(() => {});
      }

      if (authReason) {
        if (isDriveAuth) {
          setConnected(false);
          setDriveUser(null);
        }
        pushProgress(
          'paused',
          lastSavedCheckpointByte,
          isDriveAuth
            ? `Google Drive 60-min token expired at ${formatBytes(lastSavedCheckpointByte)}. Click "Reconnect Google Drive & Resume".`
            : `FoodCraft session timed out at ${formatBytes(lastSavedCheckpointByte)}. Click "Sign In & Resume Import".`,
          authReason
        );
        onNotify(
          isDriveAuth
            ? `Google Drive login timed out — paused safely at ${formatBytes(lastSavedCheckpointByte)}. Click "Reconnect Google Drive & Resume" to continue.`
            : `FoodCraft login timed out — paused safely at ${formatBytes(lastSavedCheckpointByte)}. Sign back in and click Resume.`
        );
      } else {
        pushProgress('paused', lastSavedCheckpointByte, `Stopped on error: ${errMsg}`, null);
        onNotify(errMsg);
      }
    } finally {
      if (turboStarted) {
        await api.endTurboBulk().catch(() => {});
      }
    }
  }

  async function handleMidImportDriveRefresh() {
    try {
      const { user: refreshedUser } = await refreshGoogleDriveToken();
      setDriveUser(refreshedUser);
      setConnected(true);
      setDriveImportProgress((prev) =>
        prev ? { ...prev, driveTokenRemainingSec: getGoogleDriveTokenRemainingSec() } : prev
      );
      onNotify('Google Drive session renewed for another 60 minutes without stopping your import.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not renew Google Drive session.');
    }
  }

  async function handleReconnectAndResume(reason: 'drive' | 'foodcraft') {
    if (reason === 'foodcraft') {
      try {
        await api.refreshSession();
        void handleImportFromDrive(true);
      } catch {
        onRequireAuth();
        onNotify('Sign in to FoodCraft, then click "Sign In & Resume Import" to continue right where it paused.');
      }
      return;
    }
    try {
      const { user: refreshedUser } = await refreshGoogleDriveToken();
      setDriveUser(refreshedUser);
      setConnected(true);
      setDriveError(null);
      onNotify('Google Drive reconnected — resuming right from your saved checkpoint.');
      void handleImportFromDrive(true);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not reconnect Google Drive.');
    }
  }

  return (
    <div className="space-y-4 rounded-xl border border-edge bg-surface p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold text-accent-text">
            <HardDriveDownload className="h-4 w-4" />
            <span>Read-Only Google Drive Inspector &amp; Streamer</span>
          </div>
          <h3 className="mt-1 font-editorial text-lg font-semibold text-ink">
            Inspect &amp; Import Recipe Files from Google Drive
          </h3>
          <p className="mt-1 text-xs text-muted">
            Browse your Google Drive folders, peek at the first 128 KB of any CSV/JSON/Sheet to see
            its exact columns, and stream a test slice straight into your local SQLite database.
          </p>
        </div>

        {connected && (
          <div className="flex items-center gap-2">
            <span className="font-mono text-xs text-muted">
              {driveUser?.email || driveUser?.displayName || 'Connected'}
            </span>
            <button
              type="button"
              onClick={() => void loadFiles()}
              disabled={loadingFiles}
              className="inline-flex items-center gap-1 rounded-lg border border-edge bg-subtle px-2.5 py-1.5 text-xs font-medium text-ink hover:bg-hover"
              title="Refresh Drive folder"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingFiles ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
            <button
              type="button"
              onClick={() => void handleDisconnect()}
              className="inline-flex items-center gap-1 rounded-lg border border-edge bg-surface px-2.5 py-1.5 text-xs font-medium text-muted hover:text-ink"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>Disconnect</span>
            </button>
          </div>
        )}
      </div>

      {driveError && (
        <div className="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-danger/35 bg-danger-soft px-3.5 py-2.5 text-xs text-danger">
          <div className="min-w-0 flex-1 break-words leading-relaxed">{driveError}</div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(driveError);
                  onNotify('Copied error message to clipboard.');
                } catch {
                  onNotify('Could not copy automatically.');
                }
              }}
              className="rounded border border-danger/35 bg-surface px-2 py-1 text-[11px] font-medium text-danger hover:bg-danger-soft"
            >
              Copy Error
            </button>
            <button
              type="button"
              onClick={() => setDriveError(null)}
              className="rounded p-1 text-danger hover:bg-danger-soft"
              aria-label="Dismiss error"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {!connected ? (
        <div className="flex flex-col items-start justify-between gap-4 rounded-xl border border-edge bg-subtle p-5 sm:flex-row sm:items-center">
          <div className="text-xs leading-relaxed text-muted">
            Sign in with Google to browse your uploaded recipe CSVs on Google Drive. Access is{' '}
            <strong className="text-ink">read-only</strong> and never modifies or deletes your
            Drive files.
          </div>

          <button
            type="button"
            disabled={signingIn}
            onClick={() => void handleGoogleSignIn()}
            className="inline-flex shrink-0 items-center gap-2.5 rounded-lg border border-edge bg-surface px-4 py-2.5 text-sm font-medium text-ink shadow-2xs transition-colors hover:bg-hover disabled:opacity-60"
          >
            <svg
              version="1.1"
              xmlns="http://www.w3.org/2000/svg"
              viewBox="0 0 48 48"
              className="h-4 w-4 shrink-0"
              aria-hidden="true"
            >
              <path
                fill="#EA4335"
                d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
              />
              <path
                fill="#4285F4"
                d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
              />
              <path
                fill="#FBBC05"
                d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
              />
              <path
                fill="#34A853"
                d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
              />
              <path fill="none" d="M0 0h48v48H0z" />
            </svg>
            <span>{signingIn ? 'Connecting...' : 'Sign in with Google'}</span>
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          {/* Search + Breadcrumbs + Filter Toggle */}
          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
            <form onSubmit={handleSearchSubmit} className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search Google Drive by filename (e.g. recipes, csv, food)..."
                className="w-full rounded-lg border border-edge bg-subtle py-2 pl-9 pr-20 text-xs focus:border-accent focus:bg-surface focus:outline-none"
              />
              <button
                type="submit"
                className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-md bg-accent px-2.5 py-1 text-[11px] font-medium text-white hover:bg-accent-hover"
              >
                Search
              </button>
            </form>

            <label className="flex shrink-0 cursor-pointer items-center gap-2 text-xs text-muted">
              <input
                type="checkbox"
                checked={showAllFiles}
                onChange={(e) => setShowAllFiles(e.target.checked)}
                className="h-3.5 w-3.5 accent-accent"
              />
              <span>Show all file types</span>
            </label>
          </div>

          {/* Folder Breadcrumbs + Quick Jump to Backup Folder */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            {!searchQuery.trim() ? (
              <div className="flex flex-wrap items-center gap-1 text-xs text-muted">
                {crumbs.map((c, idx) => (
                  <React.Fragment key={c.id}>
                    {idx > 0 && <ChevronRight className="h-3.5 w-3.5 text-faint" />}
                    <button
                      type="button"
                      onClick={() => setCrumbs((prev) => prev.slice(0, idx + 1))}
                      className={`rounded px-1.5 py-0.5 hover:bg-hover ${
                        idx === crumbs.length - 1 ? 'font-semibold text-ink' : ''
                      }`}
                    >
                      {c.name}
                    </button>
                  </React.Fragment>
                ))}
              </div>
            ) : (
              <div className="text-xs text-muted">
                Searching all Drive files for <span className="font-mono text-ink">&ldquo;{searchQuery}&rdquo;</span>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2">
              {files.length > 0 && (
                <button
                  type="button"
                  onClick={() => void handleCopyFolderList()}
                  className="inline-flex items-center gap-1 rounded-lg border border-edge bg-surface px-2.5 py-1 text-[11px] font-medium text-ink hover:bg-hover"
                >
                  <Copy className="h-3 w-3" />
                  <span>Copy File List</span>
                </button>
              )}
              <button
                type="button"
                disabled={loadingFiles}
                onClick={() => void handleJumpToBackupFolder()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-accent/45 bg-subtle px-2.5 py-1 font-mono text-[11px] font-medium text-accent-text hover:bg-hover disabled:opacity-60"
              >
                <Folder className="h-3.5 w-3.5" />
                <span>Open Recipes_Original_CSV_Database_DNW_DNM</span>
              </button>
            </div>
          </div>

          {/* File List */}
          <div className="max-h-64 overflow-y-auto rounded-lg border border-edge bg-surface">
            {loadingFiles && files.length === 0 ? (
              <div className="px-4 py-6 text-center text-xs text-muted">
                Loading Google Drive files...
              </div>
            ) : files.length === 0 ? (
              <div className="px-4 py-6 text-center text-xs text-muted">
                No matching files found here yet. Refresh once your upload finishes.
              </div>
            ) : (
              <ul className="divide-y divide-edge">
                {files.map((f) => {
                  const folder = isDriveFolder(f);
                  const sheet = isGoogleSheet(f);
                  const gdoc = isGoogleDoc(f);
                  const lowerName = f.name.toLowerCase();
                  const isTxtDataset =
                    /\.txt$/.test(lowerName) || f.mimeType === 'text/plain';
                  const isTabular =
                    sheet ||
                    /\.(csv|tsv|json|jsonl|ndjson)$/.test(lowerName) ||
                    f.mimeType === 'text/csv' ||
                    f.mimeType === 'text/tab-separated-values' ||
                    f.mimeType === 'application/json';
                  const isNotes =
                    !isTabular &&
                    (gdoc ||
                      isTxtDataset ||
                      /\.(md|markdown|log|sql)$/.test(lowerName));
                  const extLabel = (lowerName.split('.').pop() || 'file').toUpperCase();

                  return (
                    <li
                      key={f.id}
                      className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs hover:bg-subtle"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        {folder ? (
                          <Folder className="h-4 w-4 shrink-0 text-warning" />
                        ) : sheet ? (
                          <FileSpreadsheet className="h-4 w-4 shrink-0 text-accent-text" />
                        ) : (
                          <FileText className="h-4 w-4 shrink-0 text-muted" />
                        )}
                        <div className="min-w-0">
                          {folder ? (
                            <button
                              type="button"
                              onClick={() => handleOpenFolder(f)}
                              className="truncate font-medium text-ink hover:text-accent-text hover:underline"
                            >
                              {f.name}
                            </button>
                          ) : (
                            <div className="truncate font-mono font-medium text-ink" title={f.name}>
                              {f.name}
                            </div>
                          )}
                          <div className="text-[11px] text-muted tabular-nums">
                            {folder
                              ? 'Folder'
                              : sheet
                              ? 'Google Sheet (exports as CSV)'
                              : gdoc
                              ? 'Google Doc (text preview)'
                              : formatBytes(f.size)}
                            {f.modifiedTime
                              ? ` · Updated ${new Date(f.modifiedTime).toLocaleDateString()}`
                              : ''}
                          </div>
                        </div>
                      </div>

                      {folder ? (
                        <button
                          type="button"
                          onClick={() => handleOpenFolder(f)}
                          className="shrink-0 rounded-lg border border-edge bg-surface px-2.5 py-1 text-xs font-medium text-ink hover:bg-hover"
                        >
                          Open
                        </button>
                      ) : isTabular ? (
                        <button
                          type="button"
                          disabled={inspectingFileId === f.id}
                          onClick={() => void handleInspectDriveFile(f)}
                          className="shrink-0 rounded-lg bg-accent px-3 py-1.5 text-xs font-medium text-white hover:bg-accent-hover disabled:opacity-60"
                        >
                          {inspectingFileId === f.id ? 'Peeking...' : 'Inspect & Massage'}
                        </button>
                      ) : isTxtDataset ? (
                        <div className="flex shrink-0 items-center gap-1.5">
                          <button
                            type="button"
                            disabled={inspectingFileId === f.id}
                            onClick={() => void handlePreviewNotesFile(f)}
                            className="rounded-lg border border-edge bg-surface px-2.5 py-1.5 text-xs font-medium text-muted hover:bg-hover hover:text-ink disabled:opacity-60"
                          >
                            Text
                          </button>
                          <button
                            type="button"
                            disabled={inspectingFileId === f.id}
                            onClick={() => void handleInspectDriveFile(f)}
                            className="rounded-lg bg-accent px-3 py-1.5 text-xs font-medium text-white hover:bg-accent-hover disabled:opacity-60"
                          >
                            {inspectingFileId === f.id ? 'Peeking...' : 'Inspect & Massage'}
                          </button>
                        </div>
                      ) : isNotes ? (
                        <button
                          type="button"
                          disabled={inspectingFileId === f.id}
                          onClick={() => void handlePreviewNotesFile(f)}
                          className="shrink-0 rounded-lg border border-edge bg-surface px-3 py-1.5 text-xs font-medium text-ink hover:bg-hover disabled:opacity-60"
                        >
                          {inspectingFileId === f.id ? 'Reading...' : 'Preview Text'}
                        </button>
                      ) : (
                        <span className="shrink-0 font-mono text-[11px] text-muted">
                          {extLabel} file
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {notesPreview && (
            <div className="space-y-2 rounded-xl border border-edge bg-subtle p-4">
              <div className="flex items-center justify-between gap-2">
                <div className="truncate font-mono text-xs font-semibold text-ink">
                  Read-Only Preview: {notesPreview.filename}
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(notesPreview.text);
                        onNotify('Copied text excerpt to clipboard.');
                      } catch {
                        onNotify('Could not copy automatically.');
                      }
                    }}
                    className="inline-flex items-center gap-1 rounded border border-edge bg-surface px-2 py-1 text-[11px] font-medium text-ink hover:bg-hover"
                  >
                    <Copy className="h-3 w-3" />
                    <span>Copy Text</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setNotesPreview(null)}
                    className="rounded p-1 text-muted hover:bg-hover"
                    aria-label="Close text preview"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>
              <pre className="max-h-56 overflow-auto whitespace-pre-wrap rounded-lg border border-edge bg-surface p-3 font-mono text-[11px] leading-relaxed text-ink">
                {notesPreview.text}
              </pre>
            </div>
          )}

          {nextPageToken && (
            <div className="flex justify-center">
              <button
                type="button"
                disabled={loadingFiles}
                onClick={() => void loadFiles({ pageToken: nextPageToken, append: true })}
                className="rounded-lg border border-edge bg-subtle px-3 py-1.5 text-xs font-medium text-ink hover:bg-hover"
              >
                Load More Files
              </button>
            </div>
          )}

          {/* Staged Drive File Inspector & Massaged Preview */}
          {stagedDrive && (
            <div className="space-y-4 rounded-xl border border-accent/45 bg-subtle p-4">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="truncate font-mono text-xs font-semibold text-ink">
                    Drive File: {stagedDrive.file.name} ({formatBytes(stagedDrive.totalBytes)})
                  </div>
                  <div className="mt-0.5 text-[11px] text-muted">
                    Detected {stagedDrive.detectedColumns.length} columns
                    {stagedDrive.detectedDelimiter
                      ? ` · Delimiter: ${delimiterLabel(stagedDrive.detectedDelimiter)}`
                      : ''}{' '}
                    · Test Cap:{' '}
                    {testRowLimit > 0 ? `First ${testRowLimit.toLocaleString()} rows` : 'All rows'}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void handleCopySchemaSummary()}
                    className="inline-flex items-center gap-1 rounded border border-edge bg-surface px-2 py-1 text-[11px] font-medium text-ink hover:bg-hover"
                  >
                    <Copy className="h-3 w-3" />
                    <span>Copy Headers</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setStagedDrive(null)}
                    className="rounded p-1 text-muted hover:bg-hover"
                    aria-label="Close Drive inspector"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>

              {/* Auto-Prep Plan, Estimated Total & Turbo Bulk Toggle */}
              <div className="rounded-lg border border-edge bg-surface p-3 space-y-2.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 font-semibold text-ink">
                    <Zap className="h-3.5 w-3.5 text-accent-text" />
                    <span>Auto-Prep Plan &amp; Throughput Engine</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-3 font-mono text-[11px] tabular-nums text-muted">
                    <span>
                      Est. Total:{' '}
                      <strong className="text-ink">
                        {stagedDrive.estimatedTotalRows > 0
                          ? `~${stagedDrive.estimatedTotalRows.toLocaleString()} rows`
                          : 'Calculating on start'}
                      </strong>
                    </span>
                    {stagedDrive.avgBytesPerRow > 0 && (
                      <span>Avg ~{formatBytes(stagedDrive.avgBytesPerRow)}/row</span>
                    )}
                    {stagedDrive.estimatedTotalRows > 0 && (
                      <span>
                        ~{Math.max(1, Math.ceil(stagedDrive.estimatedTotalRows / (turboMode ? 3000 : 500))).toLocaleString()}{' '}
                        chunks × {turboMode ? '3,000' : '500'}
                      </span>
                    )}
                  </div>
                </div>

                <label className="flex cursor-pointer items-start gap-2 rounded-md border border-edge bg-subtle px-2.5 py-2 text-[11px]">
                  <input
                    type="checkbox"
                    checked={turboMode}
                    onChange={(e) => setTurboMode(e.target.checked)}
                    className="mt-0.5 rounded border-edge accent-accent"
                  />
                  <span className="text-muted leading-relaxed">
                    <strong className="text-ink">Turbo Bulk Mode (Recommended for 100k+ rows):</strong>{' '}
                    Streams 8 MB prefetched slices in 3,000-row pipelined transactions, pauses FTS5 &amp;
                    secondary sort indexes during load (keeping SHA-256 duplicate protection active), then
                    rebuilds search indexes cleanly in one pass at the end. Saves exact byte checkpoints
                    every slice.
                  </span>
                </label>

                {stagedDrive.savedCheckpoint && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-accent/40 bg-accent-soft/40 px-3 py-2 text-[11px]">
                    <div className="text-ink">
                      <strong>Saved Resume Checkpoint Found:</strong>{' '}
                      <span className="font-mono tabular-nums">
                        {formatBytes(stagedDrive.savedCheckpoint.byteOffset)} /{' '}
                        {formatBytes(stagedDrive.savedCheckpoint.fileSizeBytes)} (
                        {Math.round(
                          (stagedDrive.savedCheckpoint.byteOffset /
                            Math.max(1, stagedDrive.savedCheckpoint.fileSizeBytes)) *
                            100
                        )}
                        % · {stagedDrive.savedCheckpoint.rowsScanned.toLocaleString()} processed ·{' '}
                        {stagedDrive.savedCheckpoint.rowsInserted.toLocaleString()} inserted)
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void handleImportFromDrive(true)}
                        className="inline-flex items-center gap-1 rounded bg-accent px-2.5 py-1 text-[11px] font-medium text-white hover:bg-accent-hover"
                      >
                        <RotateCcw className="h-3 w-3" />
                        <span>Resume From Checkpoint</span>
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await api.deleteImportCheckpoint(stagedDrive.fileKey).catch(() => {});
                          setStagedDrive((prev) =>
                            prev ? { ...prev, savedCheckpoint: null } : prev
                          );
                        }}
                        className="rounded border border-edge bg-surface px-2 py-1 text-[11px] text-muted hover:text-ink"
                      >
                        Clear
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Source List Identifier (Bulk Permission Tag) */}
              <div className="rounded-lg border border-edge bg-surface p-3 space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label
                    htmlFor="drive-source-list-id"
                    className="text-[11px] font-semibold text-ink"
                  >
                    Import List Identifier (Source Tag for Bulk Private / Group / Public Switching)
                  </label>
                  <span className="font-mono text-[10px] text-muted">
                    Initial Access:{' '}
                    <strong className="text-ink uppercase">
                      {bulkVisibility === 'public'
                        ? 'LIST ALL (PUBLIC)'
                        : bulkVisibility === 'shared'
                        ? `LIST GROUP (${bulkShareUserIds.length} users)`
                        : 'LIST PRIVATE'}
                    </strong>
                  </span>
                </div>
                <input
                  id="drive-source-list-id"
                  type="text"
                  maxLength={120}
                  value={driveListId}
                  onChange={(e) => setDriveListId(e.target.value)}
                  placeholder={`gdrive:${stagedDrive.file.name}`}
                  className="w-full rounded-md border border-edge bg-subtle px-2.5 py-1.5 font-mono text-xs text-ink focus:border-accent focus:bg-surface focus:outline-none"
                />
              </div>

              {/* Detected Column Names Strip */}
              {stagedDrive.detectedColumns.length > 0 && (
                <div className="rounded-lg border border-edge bg-surface px-3 py-2 text-[11px]">
                  <span className="font-semibold text-muted">Detected Columns: </span>
                  <span className="font-mono text-ink">
                    {stagedDrive.detectedColumns.join(' · ')}
                  </span>
                </div>
              )}

              {/* Column Mapper */}
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                {(
                  [
                    ['title', 'Title Column'],
                    ['ingredients', 'Ingredients Column'],
                    ['instructions', 'Steps / Directions'],
                    ['cuisine', 'Cuisine / Category'],
                    ['lifestyleTags', 'Tags / Diet'],
                  ] as const
                ).map(([field, label]) => (
                  <div key={field}>
                    <label className="block text-[11px] font-medium text-muted">{label}</label>
                    <select
                      value={columnMap[field]}
                      onChange={(e) =>
                        setColumnMap((prev) => ({ ...prev, [field]: e.target.value }))
                      }
                      className="mt-1 w-full rounded border border-edge bg-surface px-2 py-1.5 font-mono text-xs"
                    >
                      <option value="">(Auto-detect)</option>
                      {stagedDrive.detectedColumns.map((col) => (
                        <option key={col} value={col}>
                          {col}
                        </option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>

              {/* Cleaned Preview Table */}
              {stagedDrive.sampleRows.length > 0 && (
                <div className="overflow-x-auto rounded-lg border border-edge bg-surface">
                  <div className="border-b border-edge bg-subtle px-2.5 py-1.5 text-[11px] font-medium text-muted">
                    Cleaned &amp; Massaged Output Preview (First {stagedDrive.sampleRows.length}{' '}
                    Rows)
                  </div>
                  <table className="w-full text-left text-[11px]">
                    <thead>
                      <tr className="border-b border-edge bg-subtle/60 text-muted">
                        <th className="px-2.5 py-1.5">Row</th>
                        <th className="px-2.5 py-1.5">Cleaned Title</th>
                        <th className="px-2.5 py-1.5">Parsed Ingredients &amp; Steps</th>
                        <th className="px-2.5 py-1.5">Time &amp; Tags</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-edge">
                      {stagedDrive.sampleRows.map((row, idx) => {
                        const rawTitle =
                          (columnMap.title ? row[columnMap.title] : undefined) ??
                          row.title ??
                          row.Title ??
                          row.name ??
                          row.Name ??
                          row.recipe_name ??
                          '';
                        const cleanedTitle =
                          cleanRecipeTitle(rawTitle, massageOptions.stripHtml) || '(missing title)';

                        const rawIng =
                          (columnMap.ingredients ? row[columnMap.ingredients] : undefined) ??
                          row.ingredients ??
                          row.Ingredients ??
                          row.RecipeIngredientParts ??
                          row.NER ??
                          '';
                        const qtyList = massageListField(
                          row.RecipeIngredientQuantities ?? row.ingredient_quantities,
                          massageOptions
                        );
                        const ingList = massageListField(rawIng, massageOptions).map((part, i) =>
                          qtyList[i] && qtyList[i].toUpperCase() !== 'NA'
                            ? `${qtyList[i]} ${part}`
                            : part
                        );

                        const rawSteps =
                          (columnMap.instructions ? row[columnMap.instructions] : undefined) ??
                          row.instructions ??
                          row.directions ??
                          row.Directions ??
                          row.RecipeInstructions ??
                          row.steps ??
                          '';
                        const stepList = massageListField(rawSteps, massageOptions);

                        const rawCookVal =
                          row.cook_minutes ?? row.cookMinutes ?? row.CookTime ?? row.cook_time;
                        const prepM = parseDurationMinutes(
                          row.prep_minutes ?? row.prepMinutes ?? row.PrepTime ?? row.prep_time,
                          15
                        );
                        const cookM =
                          rawCookVal !== undefined
                            ? parseDurationMinutes(rawCookVal, 20)
                            : inferCookMinutesFromText(stepList) ?? 20;
                        const totalM = prepM + cookM;

                        const rawTags =
                          (columnMap.lifestyleTags ? row[columnMap.lifestyleTags] : undefined) ??
                          row.lifestyle_tags ??
                          row.lifestyleTags ??
                          row.tags ??
                          row.Keywords ??
                          '';
                        let tags = massageListField(rawTags, massageOptions);
                        if (tags.length === 0 && massageOptions.inferLifestyles) {
                          tags = inferLifestyleTags(
                            [cleanedTitle, ...ingList, ...stepList].join(' '),
                            totalM
                          );
                        }

                        return (
                          <tr key={idx}>
                            <td className="px-2.5 py-2 align-top font-mono text-muted">
                              #{idx + 1}
                            </td>
                            <td className="max-w-[160px] px-2.5 py-2 align-top font-medium text-ink">
                              <div className="truncate" title={cleanedTitle}>
                                {cleanedTitle}
                              </div>
                            </td>
                            <td className="max-w-[230px] px-2.5 py-2 align-top text-muted">
                              <div className="font-mono text-accent-text tabular-nums">
                                {ingList.length} ing · {stepList.length} steps
                              </div>
                              {ingList.length > 0 && (
                                <div className="mt-0.5 truncate" title={ingList.join(', ')}>
                                  {ingList.slice(0, 2).join(', ')}
                                </div>
                              )}
                            </td>
                            <td className="max-w-[160px] px-2.5 py-2 align-top text-muted">
                              <div className="font-mono tabular-nums text-ink">
                                {totalM}m total
                              </div>
                              <div className="mt-0.5 truncate" title={tags.join(' · ')}>
                                {tags.slice(0, 2).join(' · ') || 'No tags'}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Pre-Import Checksum & Hash Dry-Run Report */}
              {preflightReport && (
                <div className="space-y-2 rounded-lg border border-edge bg-surface p-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 font-semibold text-ink">
                      <Fingerprint className="h-3.5 w-3.5 text-accent-text" />
                      <span>
                        Sample Checksum Dry-Run ({preflightReport.totalChecked} rows · Guard:{' '}
                        <span className="font-mono">{massageOptions.dedupeMode}</span>)
                      </span>
                    </div>
                    <span className="font-mono text-[11px] text-muted">
                      Batch CRC-32:{' '}
                      <strong className="text-ink">{preflightReport.batchChecksum}</strong>
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-x-3 gap-y-1 font-mono text-[11px] tabular-nums">
                    <span className="text-success">New: {preflightReport.uniqueCount}</span>
                    <span className="text-danger">
                      Exact SHA-256: {preflightReport.exactMatches}
                    </span>
                    <span className="text-warning">
                      Same Ingredients: {preflightReport.ingredientMatches}
                    </span>
                    <span className="text-muted">
                      Repeat Title: {preflightReport.titleMatches}
                    </span>
                  </div>
                  <ul className="divide-y divide-edge border-t border-edge pt-1.5">
                    {preflightReport.samples.map((s, idx) => (
                      <li
                        key={idx}
                        className="flex flex-wrap items-center justify-between gap-2 py-1 text-[11px]"
                      >
                        <div className="min-w-0 flex-1 truncate text-ink">
                          <span className="mr-1.5 font-mono text-muted">[{s.checksum}]</span>
                          <span>{s.title}</span>
                        </div>
                        <span
                          className={`shrink-0 font-mono text-[10px] ${
                            s.status === 'new'
                              ? 'text-success'
                              : s.status === 'exact_duplicate'
                              ? 'text-danger'
                              : 'text-warning'
                          }`}
                        >
                          {s.status === 'new'
                            ? `NEW · ${s.contentHashShort}`
                            : `${s.status.replace('_', ' ').toUpperCase()} (matches #${s.matchedRecipeId ?? '?'})`}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  disabled={checkingPreflight || stagedDrive.sampleRows.length === 0}
                  onClick={() => void handleDrivePreflightCheck()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-edge bg-surface px-3 py-2 text-xs font-medium text-accent-text hover:bg-hover disabled:opacity-50"
                >
                  <ShieldCheck className="h-3.5 w-3.5" />
                  <span>
                    {checkingPreflight ? 'Checking DB Hashes...' : 'Check Sample vs. DB Checksums'}
                  </span>
                </button>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setStagedDrive(null);
                      setPreflightReport(null);
                    }}
                    className="rounded-lg border border-edge bg-surface px-3 py-2 text-xs font-medium text-ink"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleImportFromDrive(false)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-4 py-2 text-xs font-medium text-white hover:bg-accent-hover"
                  >
                    <Play className="h-3.5 w-3.5" />
                    <span>
                      {turboMode ? 'Turbo Import' : 'Import'} from Drive (
                      {testRowLimit > 0
                        ? `Up to ${testRowLimit.toLocaleString()} Rows`
                        : stagedDrive.estimatedTotalRows > 0
                        ? `~${stagedDrive.estimatedTotalRows.toLocaleString()} Rows`
                        : 'All Rows'}
                      )
                    </span>
                  </button>
                </div>
              </div>
            </div>
          )}

        </div>
      )}

      {/* Drive Stream Progress — stays mounted even if Google Drive 60m token expires so 1-click Reconnect & Resume is always visible */}
      {driveImportProgress && (
        <ImportProgressPanel
          progress={driveImportProgress}
          onStop={() => {
            abortRef.current = true;
          }}
          onRefreshDriveToken={() => void handleMidImportDriveRefresh()}
          onReconnectAndResume={(reason) => void handleReconnectAndResume(reason)}
        />
      )}
    </div>
  );
}
