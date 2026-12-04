import React, { useRef, useState } from 'react';
import {
  Database,
  Download,
  FileCode2,
  Fingerprint,
  FolderDown,
  FolderOpen,
  HardDrive,
  Play,
  PlusCircle,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Trash2,
  Upload,
  X,
  Zap,
} from 'lucide-react';
import { api, ApiHttpError, resolveApiUrl } from '../api.ts';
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
  CUISINE_OPTIONS,
  LIFESTYLE_PROFILES,
  type DedupeMode,
  type ImportCheckpoint,
  type RecipeCollection,
  type StorageStatus,
  type UserSummary,
  type Visibility,
} from '../types.ts';
import { GoogleDriveBrowser } from './GoogleDriveBrowser.tsx';
import { ImportProgressPanel, type RichImportProgress } from './ImportProgressPanel.tsx';
import { ServerDeployPanel } from './ServerDeployPanel.tsx';

interface DirectoryUser {
  id: number;
  username: string;
  displayName: string;
  email: string;
}

interface LocalImportUploadViewProps {
  initialMode?: 'author' | 'bulk' | 'deploy';
  user: UserSummary | null;
  storage: StorageStatus | null;
  collections: RecipeCollection[];
  directoryUsers: DirectoryUser[];
  onDataMutated: () => void;
  onNotify: (msg: string) => void;
  onRequireAuth: () => void;
}

interface ColumnMappingState {
  title: string;
  ingredients: string;
  instructions: string;
  cuisine: string;
  lifestyleTags: string;
}

interface StagedFilePreview {
  file: File;
  fileKey: string;
  ext: string;
  detectedDelimiter?: ',' | '\t' | ';';
  detectedColumns: string[];
  sampleRows: Array<Record<string, unknown>>;
  estimatedTotalRows: number;
  avgBytesPerRow: number;
  savedCheckpoint: ImportCheckpoint | null;
}

function formatBytes(bytes: number): string {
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

export function LocalImportUploadView({
  initialMode = 'bulk',
  user,
  storage,
  collections,
  directoryUsers,
  onDataMutated,
  onNotify,
  onRequireAuth,
}: LocalImportUploadViewProps) {
  const [subTab, setSubTab] = useState<'author' | 'bulk' | 'deploy'>(initialMode);

  // Single recipe author state
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [cuisine, setCuisine] = useState<string>('Mediterranean');
  const [prepMinutes, setPrepMinutes] = useState(15);
  const [cookMinutes, setCookMinutes] = useState(20);
  const [servings, setServings] = useState(4);
  const [ingredientsText, setIngredientsText] = useState(
    '1 lb | wild shrimp, peeled\n2 tbsp | extra-virgin olive oil\n3 cloves | garlic, minced\n1 | lemon, zested and juiced'
  );
  const [instructionsText, setInstructionsText] = useState(
    'Pat shrimp dry and season with sea salt and black pepper.\nSear in hot olive oil with minced garlic for 2 minutes per side.\nFinish off-heat with fresh lemon zest and juice.'
  );
  const [selectedTags, setSelectedTags] = useState<string[]>([
    'Quick Weeknight (<30m)',
    'Gluten-Free',
  ]);
  const [visibility, setVisibility] = useState<Visibility>('private');
  const [collectionId, setCollectionId] = useState<number>(0);
  const [shareUserIds, setShareUserIds] = useState<number[]>([]);
  const [submittingRecipe, setSubmittingRecipe] = useState(false);

  // Bulk streaming import + dry-run preview state
  const [bulkVisibility, setBulkVisibility] = useState<Visibility>('private');
  const [bulkCollectionId, setBulkCollectionId] = useState<number>(0);
  const [bulkListIdentifier, setBulkListIdentifier] = useState<string>('');
  const [bulkShareUserIds, setBulkShareUserIds] = useState<number[]>([]);
  const [testRowLimit, setTestRowLimit] = useState<number>(25); // Safe default for first-round testing
  const [stagedPreview, setStagedPreview] = useState<StagedFilePreview | null>(null);
  const [columnMap, setColumnMap] = useState<ColumnMappingState>({
    title: '',
    ingredients: '',
    instructions: '',
    cuisine: '',
    lifestyleTags: '',
  });
  const [massageOptions, setMassageOptions] = useState<Required<MassageOptions>>({
    stripHtml: true,
    parseArrays: true,
    inferLifestyles: true,
    skipDuplicates: true,
    dedupeMode: 'exact_hash',
  });
  const [preflightReport, setPreflightReport] = useState<
    Awaited<ReturnType<typeof api.checkDuplicates>> | null
  >(null);
  const [checkingPreflight, setCheckingPreflight] = useState(false);
  const [auditReport, setAuditReport] = useState<
    Awaited<ReturnType<typeof api.getDuplicateAudit>> | null
  >(null);
  const [loadingAudit, setLoadingAudit] = useState(false);
  const [pruningAudit, setPruningAudit] = useState(false);
  const [turboMode, setTurboMode] = useState(true);
  const [importProgress, setImportProgress] = useState<RichImportProgress | null>(null);
  const abortImportRef = useRef(false);
  const [serverImportingFile, setServerImportingFile] = useState<string | null>(null);
  const [writingTestPack, setWritingTestPack] = useState(false);
  const [exportScope, setExportScope] = useState<'accessible' | 'mine'>('accessible');
  const [exportStatus, setExportStatus] = useState<{
    active: boolean;
    mode: 'download' | 'picker' | 'server_disk';
    filename: string;
    destination: string;
    bytesTransferred: number;
    recordCount?: number;
    startedAt: number;
    error?: string;
    doneMessage?: string;
    savedFilename?: string;
  } | null>(null);

  const ownedCollections = collections.filter((c) => c.canEdit);
  const otherUsers = directoryUsers.filter((u) => u.id !== user?.id);

  async function handleCreateRecipe(e: React.FormEvent) {
    e.preventDefault();
    if (!user) {
      onRequireAuth();
      return;
    }
    setSubmittingRecipe(true);
    try {
      const ingredients = ingredientsText
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => {
          const [a, b, c] = line.split('|').map((s) => s.trim());
          if (b) return { amount: a, item: b, notes: c || undefined };
          return { amount: '', item: a };
        });

      const instructions = instructionsText
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean);

      await api.createRecipe({
        title: title.trim(),
        description: description.trim(),
        cuisine,
        prepMinutes,
        cookMinutes,
        servings,
        ingredients,
        instructions,
        lifestyleTags: selectedTags,
        visibility,
        collectionId: collectionId || null,
        shareWithUserIds: visibility === 'shared' ? shareUserIds : [],
      });

      setTitle('');
      setDescription('');
      onDataMutated();
      onNotify(`Saved "${title.trim()}" into local SQLite (${visibility}).`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save recipe.');
    } finally {
      setSubmittingRecipe(false);
    }
  }

  // Write sample test files straight into D:\foodcraft via File System Access API (or download fallback)
  async function handleSaveTestPackToFolder() {
    setWritingTestPack(true);
    try {
      const [csvRes, jsonlRes, schemaRes] = await Promise.all([
        fetch(resolveApiUrl('/api/local/sample/csv')),
        fetch(resolveApiUrl('/api/local/sample/jsonl')),
        fetch(resolveApiUrl('/api/local/schema.sql')),
      ]);
      const [csvText, jsonlText, schemaText] = await Promise.all([
        csvRes.text(),
        jsonlRes.text(),
        schemaRes.text(),
      ]);

      const picker = (
        window as unknown as {
          showDirectoryPicker?: (opts?: { mode?: 'read' | 'readwrite' }) => Promise<{
            name: string;
            getDirectoryHandle: (
              name: string,
              opts?: { create?: boolean }
            ) => Promise<{
              getFileHandle: (
                name: string,
                opts?: { create?: boolean }
              ) => Promise<{
                createWritable: () => Promise<{
                  write: (data: string) => Promise<void>;
                  close: () => Promise<void>;
                }>;
              }>;
            }>;
            getFileHandle: (
              name: string,
              opts?: { create?: boolean }
            ) => Promise<{
              createWritable: () => Promise<{
                write: (data: string) => Promise<void>;
                close: () => Promise<void>;
              }>;
            }>;
          }>;
        }
      ).showDirectoryPicker;

      if (picker) {
        try {
          const rootDir = await picker({ mode: 'readwrite' });
          const importsDir = await rootDir.getDirectoryHandle('imports', { create: true });

          const writeFile = async (
            dir: { getFileHandle: typeof rootDir.getFileHandle },
            name: string,
            content: string
          ) => {
            const handle = await dir.getFileHandle(name, { create: true });
            const writable = await handle.createWritable();
            await writable.write(content);
            await writable.close();
          };

          await writeFile(importsDir, 'sample_recipenlg_test.csv', csvText);
          await writeFile(importsDir, 'sample_foodcraft_test.jsonl', jsonlText);
          await writeFile(rootDir, 'schema.sql', schemaText);
          onNotify(
            `Saved sample_recipenlg_test.csv, sample_foodcraft_test.jsonl (in imports/), and schema.sql into "${rootDir.name}".`
          );
          return;
        } catch (err) {
          if (err instanceof DOMException && err.name === 'AbortError') {
            return;
          }
          // Fall through to standard file downloads if iframe blocks showDirectoryPicker
        }
      }

      // Iframe-safe fallback: download both sample test files so user can drop them into D:\foodcraft\imports\
      const triggerDownload = (filename: string, content: string, mime: string) => {
        const blob = new Blob([content], { type: mime });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
      };

      triggerDownload('sample_recipenlg_test.csv', csvText, 'text/csv');
      setTimeout(() => {
        triggerDownload('sample_foodcraft_test.jsonl', jsonlText, 'application/x-ndjson');
      }, 250);
      onNotify(
        'Downloaded sample_recipenlg_test.csv & sample_foodcraft_test.jsonl — save them into D:\\foodcraft\\imports\\ or upload directly below.'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to prepare test files.');
    } finally {
      setWritingTestPack(false);
    }
  }

  // Instant dry-run peek of the first 128KB of ANY file (even a 4GB 4M-row multi-line CSV!)
  async function handleStageFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const rawExt = file.name.split('.').pop()?.toLowerCase() || '';
    if (!['csv', 'tsv', 'txt', 'json', 'jsonl', 'ndjson'].includes(rawExt)) {
      onNotify('Unsupported format. Please select a .csv, .tsv, .txt, .json, or .jsonl recipe file.');
      return;
    }

    try {
      const headSlice = file.slice(0, 131072);
      const headText = await headSlice.text();
      const headBytes = Math.min(file.size, 131072);
      const isEnd = file.size <= 131072;
      const ext = rawExt === 'txt' ? detectTextDatasetFormat(headText) : rawExt;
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
            const consumedBytes = Math.max(1, headBytes - pendingBytes);
            avgBytesPerRow = Math.round(consumedBytes / dataRowCount);
            estimatedTotalRows = estimateTotalRowsFromBytes(consumedBytes, dataRowCount, file.size);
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
          const consumedBytes = Math.max(1, headBytes - trailingBytes);
          avgBytesPerRow = Math.round(consumedBytes / completeLines.length);
          estimatedTotalRows = estimateTotalRowsFromBytes(
            consumedBytes,
            completeLines.length,
            file.size
          );
        }
        for (const line of completeLines.slice(0, 3)) {
          try {
            const obj = JSON.parse(line.replace(/^\uFEFF/, '')) as Record<string, unknown>;
            sampleRows.push(obj);
          } catch {
            // ignore partial final line inside 128KB slice
          }
        }
        if (sampleRows.length > 0) {
          detectedColumns = Object.keys(sampleRows[0]);
        }
      } else if (ext === 'json') {
        const fullText = file.size <= 5 * 1024 * 1024 ? await file.text() : headText;
        const parsed = JSON.parse(fullText);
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

      const fileKey = `file:${file.name}:${file.size}`;
      let savedCheckpoint: ImportCheckpoint | null = null;
      if (user) {
        try {
          const cpRes = await api.getImportCheckpoint(fileKey);
          if (
            cpRes.checkpoint &&
            cpRes.checkpoint.status !== 'completed' &&
            cpRes.checkpoint.byteOffset > 0 &&
            cpRes.checkpoint.byteOffset < file.size
          ) {
            savedCheckpoint = cpRes.checkpoint;
          }
        } catch {
          // non-fatal
        }
      }

      setTurboMode(file.size >= 5 * 1024 * 1024 || estimatedTotalRows >= 5000);
      setPreflightReport(null);
      setStagedPreview({
        file,
        fileKey,
        ext,
        detectedDelimiter,
        detectedColumns,
        sampleRows,
        estimatedTotalRows,
        avgBytesPerRow,
        savedCheckpoint,
      });
    } catch {
      onNotify('Could not preview file headers. Make sure it is valid CSV, TSV, TXT, JSON, or JSONL.');
    }
  }

  async function handlePreflightCheck() {
    if (!stagedPreview || stagedPreview.sampleRows.length === 0) return;
    if (!user) {
      onRequireAuth();
      return;
    }
    setCheckingPreflight(true);
    try {
      const res = await api.checkDuplicates({
        items: stagedPreview.sampleRows,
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

  async function handleRunDuplicateAudit() {
    if (!user) {
      onRequireAuth();
      return;
    }
    setLoadingAudit(true);
    try {
      const res = await api.getDuplicateAudit();
      setAuditReport(res);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to audit local database.');
    } finally {
      setLoadingAudit(false);
    }
  }

  async function handlePruneExactDuplicates() {
    if (!user) {
      onRequireAuth();
      return;
    }
    setPruningAudit(true);
    try {
      const res = await api.pruneExactDuplicates();
      onDataMutated();
      const refreshed = await api.getDuplicateAudit();
      setAuditReport(refreshed);
      onNotify(
        res.removed > 0
          ? `Removed ${res.removed.toLocaleString()} exact SHA-256 duplicate rows while preserving the earliest record of each recipe.`
          : 'No exact duplicate rows found to remove.'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not prune duplicate rows.');
    } finally {
      setPruningAudit(false);
    }
  }

  // Execute chunked streaming import of the staged file with Turbo Bulk Mode, pipelining & checkpoints
  async function handleRunStagedImport(resumeFromCheckpoint = false) {
    if (!stagedPreview) return;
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
      estimatedTotalRows: initialEstimatedRows,
      savedCheckpoint,
    } = stagedPreview;
    const resuming = Boolean(
      resumeFromCheckpoint &&
        savedCheckpoint &&
        savedCheckpoint.byteOffset > 0 &&
        savedCheckpoint.byteOffset < file.size
    );
    const resolvedSourceBatch =
      (resuming ? savedCheckpoint!.sourceBatch : '') || bulkListIdentifier.trim() || file.name;
    const resolvedShareUserIds = bulkVisibility === 'shared' ? bulkShareUserIds : undefined;
    abortImportRef.current = false;

    const maxRows = testRowLimit > 0 ? testRowLimit : Number.MAX_SAFE_INTEGER;
    const useTurbo = turboMode && (maxRows >= 500 || file.size >= 5 * 1024 * 1024);
    const CHUNK_ROWS = useTurbo ? 3000 : 500;
    const MAX_CHUNK_BYTES = 8 * 1024 * 1024;
    const SLICE_BYTES = useTurbo ? 8 * 1024 * 1024 : 2 * 1024 * 1024;
    const runStartedAt = Date.now();
    let runUid = '';
    let turboStarted = false;

    try {
      const started = await api.startDebugRun({
        sourceKind: 'browser_upload',
        filename: resolvedSourceBatch,
        format: ext,
        fileSizeBytes: file.size,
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
    let parsedHeaders: string[] =
      resuming && savedCheckpoint!.headers.length > 0
        ? savedCheckpoint!.headers
        : detectedColumns;

    let lastCategory = '';
    let lastSubcategory = '';
    let lastCuisine = '';
    let systemTotalRecipes = storage?.totalRecipes ?? 0;
    let systemDbSizeBytes = storage?.dbSizeBytes ?? 0;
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
      if (!totalIsExact && bytesRead > 0 && totalProcessed > 0 && file.size > 0) {
        currentEstTotal = estimateTotalRowsFromBytes(bytesRead, totalProcessed, file.size);
      }
      const pending =
        currentEstTotal > 0 ? Math.max(0, currentEstTotal - totalProcessed) : 0;
      const etaSec = rowsPerSec > 0 && pending > 0 ? pending / rowsPerSec : 0;
      const pct =
        phase === 'completed'
          ? 100
          : maxRows < Number.MAX_SAFE_INTEGER
          ? Math.min(99, Math.round((sessionSent / Math.max(1, maxRows)) * 100))
          : file.size > 0
          ? Math.min(99, Math.round((bytesRead / file.size) * 100))
          : 50;

      setImportProgress({
        active: phase === 'preparing' || phase === 'streaming' || phase === 'finalizing',
        phase,
        phaseDetail,
        turboMode: useTurbo,
        filename: file.name,
        sourceLabel: 'File',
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
        totalBytes: file.size,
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
        await api.beginTurboBulk(`file:${file.name}`);
        turboStarted = true;
      }

      pushProgress('streaming', currentBytesRead);

      if (ext === 'json') {
        const text = await file.text();
        const parsed = JSON.parse(text);
        const rawArr: Array<Record<string, unknown>> = Array.isArray(parsed)
          ? parsed
          : Array.isArray(parsed?.recipes)
          ? parsed.recipes
          : [parsed];
        const arr = rawArr.slice(0, maxRows);
        currentEstTotal = arr.length;
        for (let i = 0; i < arr.length; i += CHUNK_ROWS) {
          if (abortImportRef.current) break;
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
            Math.round(((i + slice.length) / Math.max(1, arr.length)) * file.size)
          );
        }
      } else if (ext === 'csv' || ext === 'tsv') {
        let offset = resuming ? savedCheckpoint!.byteOffset : 0;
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

        let nextSlicePromise: Promise<string> | null =
          offset < file.size ? file.slice(offset, Math.min(file.size, offset + SLICE_BYTES)).text() : null;

        while (offset < file.size && sessionSent + buffer.length < maxRows && !abortImportRef.current && nextSlicePromise) {
          const sliceText = await nextSlicePromise;
          nextSlicePromise = null;
          const sliceEnd = Math.min(file.size, offset + SLICE_BYTES);
          offset = sliceEnd;
          const isEnd = offset >= file.size;

          if (!isEnd && !abortImportRef.current && sessionSent + buffer.length < maxRows) {
            nextSlicePromise = file.slice(offset, Math.min(file.size, offset + SLICE_BYTES)).text();
          }

          const rows = csvParser.push(sliceText);
          if (isEnd) {
            rows.push(...csvParser.flush());
          }
          const sliceSafeByteOffset = isEnd
            ? file.size
            : Math.max(0, offset - csvParser.getPendingByteLength());

          for (const cols of rows) {
            if (sessionSent + buffer.length >= maxRows || abortImportRef.current) break;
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

          if (buffer.length > 0 && (!isEnd || abortImportRef.current)) {
            await flushBuffer(false, sliceSafeByteOffset);
          }

          if (abortImportRef.current) {
            lastSavedCheckpointByte = sliceSafeByteOffset;
            break;
          }

          if (sliceSafeByteOffset > lastSavedCheckpointByte) {
            lastSavedCheckpointByte = sliceSafeByteOffset;
            void api
              .saveImportCheckpoint({
                fileKey,
                filename: file.name,
                sourceKind: 'browser_upload',
                sourceBatch: resolvedSourceBatch,
                format: ext,
                detectedDelimiter: detectedDelimiter || ',',
                headers: parsedHeaders,
                fileSizeBytes: file.size,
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

        if (buffer.length > 0 && !abortImportRef.current) {
          await flushBuffer(true, file.size);
          lastSavedCheckpointByte = file.size;
        } else if (abortImportRef.current) {
          await api
            .saveImportCheckpoint({
              fileKey,
              filename: file.name,
              sourceKind: 'browser_upload',
              sourceBatch: resolvedSourceBatch,
              format: ext,
              detectedDelimiter: detectedDelimiter || ',',
              headers: parsedHeaders,
              fileSizeBytes: file.size,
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
        // JSONL / NDJSON pipelined streaming
        let offset = resuming ? savedCheckpoint!.byteOffset : 0;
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

        let nextSlicePromise: Promise<string> | null =
          offset < file.size ? file.slice(offset, Math.min(file.size, offset + SLICE_BYTES)).text() : null;

        while (offset < file.size && sessionSent < maxRows && !abortImportRef.current && nextSlicePromise) {
          const sliceText = await nextSlicePromise;
          nextSlicePromise = null;
          const sliceEnd = Math.min(file.size, offset + SLICE_BYTES);
          offset = sliceEnd;
          const isEnd = offset >= file.size;

          if (!isEnd && !abortImportRef.current && sessionSent < maxRows) {
            nextSlicePromise = file.slice(offset, Math.min(file.size, offset + SLICE_BYTES)).text();
          }

          const lines = (leftover + sliceText).split(/\r?\n/);
          leftover = !isEnd ? lines.pop() || '' : '';
          const sliceSafeByteOffset = isEnd
            ? file.size
            : Math.max(0, offset - new TextEncoder().encode(leftover).length);

          for (const rawLine of lines) {
            if (sessionSent + buffer.length >= maxRows || abortImportRef.current) break;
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
                    message: 'Skipped malformed JSONL line during browser stream.',
                    detail: { snippet: trimmed.slice(0, 140) },
                  })
                  .catch(() => {});
              }
            }

            if (buffer.length >= CHUNK_ROWS || approxBufferBytes >= MAX_CHUNK_BYTES) {
              await flushJsonlBuffer(false, sliceSafeByteOffset);
            }
          }

          if (buffer.length > 0 && (!isEnd || abortImportRef.current)) {
            await flushJsonlBuffer(false, sliceSafeByteOffset);
          }

          if (abortImportRef.current) {
            lastSavedCheckpointByte = sliceSafeByteOffset;
            break;
          }

          if (sliceSafeByteOffset > lastSavedCheckpointByte) {
            lastSavedCheckpointByte = sliceSafeByteOffset;
            void api
              .saveImportCheckpoint({
                fileKey,
                filename: file.name,
                sourceKind: 'browser_upload',
                sourceBatch: resolvedSourceBatch,
                format: ext,
                headers: parsedHeaders,
                fileSizeBytes: file.size,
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

        if (buffer.length > 0 && !abortImportRef.current) {
          await flushJsonlBuffer(true, file.size);
          lastSavedCheckpointByte = file.size;
        } else if (abortImportRef.current) {
          await api
            .saveImportCheckpoint({
              fileKey,
              filename: file.name,
              sourceKind: 'browser_upload',
              sourceBatch: resolvedSourceBatch,
              format: ext,
              headers: parsedHeaders,
              fileSizeBytes: file.size,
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

      const wasPaused = abortImportRef.current;

      if (!wasPaused && maxRows === Number.MAX_SAFE_INTEGER) {
        await api.deleteImportCheckpoint(fileKey).catch(() => {});
      }

      if (turboStarted) {
        pushProgress(
          'finalizing',
          currentBytesRead,
          'Rebuilding SQLite secondary indexes & FTS5 search index in one pass...'
        );
        await api.endTurboBulk();
        turboStarted = false;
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
        wasPaused ? lastSavedCheckpointByte : file.size,
        wasPaused
          ? `Resume checkpoint saved at ${formatBytes(lastSavedCheckpointByte)} — click Resume From Checkpoint anytime.`
          : undefined
      );

      if (!wasPaused) {
        setStagedPreview(null);
        setPreflightReport(null);
      } else {
        const cpRes = await api.getImportCheckpoint(fileKey).catch(() => ({ checkpoint: null }));
        setStagedPreview((prev) =>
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
          : `Imported ${totalInserted.toLocaleString()} massaged recipes from ${file.name}${dupNote}${crcNote}.`
      );
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Bulk import failed.';
      const isFoodCraftAuth = err instanceof ApiHttpError && err.status === 401;
      const fallbackCheckpoint: ImportCheckpoint = {
        id: savedCheckpoint?.id ?? 0,
        ownerId: user.id,
        fileKey,
        filename: file.name,
        sourceKind: 'browser_upload',
        sourceBatch: resolvedSourceBatch,
        format: ext,
        detectedDelimiter: detectedDelimiter || ',',
        headers: parsedHeaders,
        fileSizeBytes: file.size,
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
              sourceKind: 'browser_upload',
              sourceBatch: resolvedSourceBatch,
              format: ext,
              detectedDelimiter: detectedDelimiter || ',',
              headers: parsedHeaders,
              fileSizeBytes: file.size,
              byteOffset: lastSavedCheckpointByte,
              rowsScanned: totalProcessed,
              rowsInserted: totalInserted,
              duplicatesSkipped: totalDuplicatesSkipped,
              estimatedTotalRows: currentEstTotal,
              status: 'paused',
            })
            .catch(() => {});
        }
        setStagedPreview((prev) => (prev ? { ...prev, savedCheckpoint: fallbackCheckpoint } : prev));
      }
      if (runUid && !isFoodCraftAuth) {
        await api
          .finishDebugRun(runUid, {
            status: isFoodCraftAuth ? 'aborted' : 'failed',
            durationMs: Date.now() - runStartedAt,
            lastError: errMsg,
          })
          .catch(() => {});
      }
      if (isFoodCraftAuth) {
        pushProgress(
          'paused',
          lastSavedCheckpointByte,
          `FoodCraft session timed out at ${formatBytes(lastSavedCheckpointByte)}. Sign back in and click Resume.`,
          'foodcraft'
        );
        onNotify(
          `FoodCraft login timed out — paused safely at ${formatBytes(lastSavedCheckpointByte)}. Sign back in and click Resume Import.`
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

  async function handleServerFileIngest(filename: string) {
    if (!user) {
      onRequireAuth();
      return;
    }
    setServerImportingFile(filename);
    try {
      const res = await api.importLocalFile({
        filename,
        sourceBatch: bulkListIdentifier.trim() || undefined,
        visibility: bulkVisibility,
        collectionId: bulkCollectionId || null,
        shareWithUserIds: bulkVisibility === 'shared' ? bulkShareUserIds : undefined,
        maxRows: testRowLimit > 0 ? testRowLimit : 0,
        massage: massageOptions,
      });
      onDataMutated();
      const dupNote =
        res.duplicatesSkipped && res.duplicatesSkipped > 0
          ? ` (${res.duplicatesSkipped.toLocaleString()} repeats skipped: ${res.exactDuplicates ?? 0} exact, ${res.ingredientDuplicates ?? 0} ingredients, ${res.titleDuplicates ?? 0} title)`
          : '';
      const crcNote = res.batchChecksum ? ` · CRC-32 ${res.batchChecksum}` : '';
      const listNote = res.sourceBatch ? ` [List: ${res.sourceBatch}]` : '';
      onNotify(
        `Streamed ${res.rowsImported.toLocaleString()} massaged recipes from ${filename}${listNote} into SQLite${dupNote}${crcNote}.`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Server local import failed.');
    } finally {
      setServerImportingFile(null);
    }
  }

  function triggerNativeDownload(downloadUrl: string, filename: string) {
    const a = document.createElement('a');
    a.href = resolveApiUrl(downloadUrl);
    a.download = filename;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  async function handleExportDownload(
    format: 'sql' | 'sql.gz' | 'jsonl' | 'db',
    options?: { useFolderPicker?: boolean }
  ) {
    if (format === 'db' && !user) {
      onRequireAuth();
      return;
    }

    const startedAt = Date.now();
    setExportStatus({
      active: true,
      mode: options?.useFolderPicker ? 'picker' : 'download',
      filename: format === 'db' ? 'foodcraft_snapshot.db' : `foodcraft_export.${format}`,
      destination:
        format === 'db'
          ? 'Preparing hot SQLite backup snapshot...'
          : 'Opening streaming export...',
      bytesTransferred: 0,
      startedAt,
    });

    try {
      const ticket = await api.createExportTicket({ format, scope: exportScope });

      // Try native Save As folder picker when requested & supported (outside cross-origin iframes)
      if (
        options?.useFolderPicker &&
        typeof window !== 'undefined' &&
        'showSaveFilePicker' in window
      ) {
        const picker = (
          window as unknown as {
            showSaveFilePicker: (opts?: {
              suggestedName?: string;
              types?: Array<{ description: string; accept: Record<string, string[]> }>;
            }) => Promise<{
              name: string;
              createWritable: () => Promise<{
                write: (data: Uint8Array) => Promise<void>;
                close: () => Promise<void>;
                abort?: () => Promise<void>;
              }>;
            }>;
          }
        ).showSaveFilePicker;

        let handle: Awaited<ReturnType<typeof picker>> | null = null;
        try {
          const acceptMap: Record<string, Record<string, string[]>> = {
            sql: { 'application/sql': ['.sql'] },
            'sql.gz': { 'application/gzip': ['.gz'] },
            jsonl: { 'application/x-ndjson': ['.jsonl'] },
            db: { 'application/vnd.sqlite3': ['.db'] },
          };
          handle = await picker({
            suggestedName: ticket.filename,
            types: [
              {
                description: `FoodCraft ${format.toUpperCase()} Export`,
                accept: acceptMap[format],
              },
            ],
          });
        } catch (pickerErr) {
          const errName =
            pickerErr && typeof pickerErr === 'object' && 'name' in pickerErr
              ? String((pickerErr as { name?: unknown }).name)
              : '';
          if (errName === 'AbortError') {
            setExportStatus(null);
            return;
          }
          // SecurityError in iframe or unsupported -> fall back cleanly to browser Downloads stream
          handle = null;
        }

        if (handle) {
          setExportStatus({
            active: true,
            mode: 'picker',
            filename: handle.name,
            destination: 'Streaming directly into your selected local folder',
            bytesTransferred: 0,
            recordCount: ticket.recordCount,
            startedAt,
          });
          const writable = await handle.createWritable();
          try {
            const res = await fetch(resolveApiUrl(ticket.downloadUrl));
            if (!res.ok || !res.body) {
              throw new Error(`Export stream failed (HTTP ${res.status}).`);
            }
            const reader = res.body.getReader();
            let totalBytes = 0;
            let lastUiUpdate = 0;
            while (true) {
              const { done, value } = await reader.read();
              if (done) break;
              if (value && value.byteLength > 0) {
                await writable.write(value);
                totalBytes += value.byteLength;
                const now = Date.now();
                if (now - lastUiUpdate >= 250) {
                  lastUiUpdate = now;
                  setExportStatus((prev) =>
                    prev ? { ...prev, bytesTransferred: totalBytes } : prev
                  );
                }
              }
            }
            await writable.close();
            setExportStatus({
              active: false,
              mode: 'picker',
              filename: handle.name,
              destination: 'Saved directly to your chosen local folder',
              bytesTransferred: totalBytes,
              recordCount: ticket.recordCount,
              startedAt,
              doneMessage: `Saved ${handle.name} (${formatBytes(totalBytes)}, ${ticket.recordCount.toLocaleString()} recipes) directly into your local folder.`,
            });
            onNotify(`Saved ${handle.name} (${formatBytes(totalBytes)}) to your local folder.`);
            return;
          } catch (streamErr) {
            if (writable.abort) await writable.abort().catch(() => {});
            throw streamErr;
          }
        }
      }

      // Direct native browser streaming download (zero JS RAM buffering, shows Chrome/Edge Downloads bar)
      triggerNativeDownload(ticket.downloadUrl, ticket.filename);
      const isDb = format === 'db';
      setExportStatus({
        active: false,
        mode: 'download',
        filename: ticket.filename,
        destination: 'Your PC Downloads folder (press Ctrl+J in browser to view)',
        bytesTransferred: 0,
        recordCount: ticket.recordCount,
        startedAt,
        doneMessage: isDb
          ? `Download started for ${ticket.filename} (${ticket.recordCount.toLocaleString()} recipes). Watch your browser Downloads bar (Ctrl+J), then copy into D:\\foodcraft\\foodcraft.db.`
          : `Streaming ${ticket.recordCount.toLocaleString()} recipes straight to your PC Downloads folder as ${ticket.filename}. Watch your browser Downloads bar (Ctrl+J) — move it into D:\\foodcraft\\ when finished.`,
      });
      onNotify(`Download started: ${ticket.filename} (check browser Downloads / Ctrl+J).`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Export failed.';
      setExportStatus({
        active: false,
        mode: 'download',
        filename: `foodcraft_export.${format}`,
        destination: 'Export interrupted',
        bytesTransferred: 0,
        startedAt,
        error: msg,
      });
      onNotify(msg);
    }
  }

  async function handleDownloadSavedExport(filename: string) {
    if (!user) {
      onRequireAuth();
      return;
    }
    const startedAt = Date.now();
    try {
      const ticket = await api.createExportTicket({
        format: 'saved_file',
        savedFilename: filename,
      });
      triggerNativeDownload(ticket.downloadUrl, ticket.filename);
      setExportStatus({
        active: false,
        mode: 'download',
        filename: ticket.filename,
        destination: 'Your PC Downloads folder (press Ctrl+J in browser to view)',
        bytesTransferred: 0,
        startedAt,
        doneMessage: `Download started for ${ticket.filename} to your PC Downloads folder (press Ctrl+J to open folder).`,
      });
      onNotify(`Downloading ${ticket.filename} to your PC Downloads folder.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not download saved export.');
    }
  }

  async function handleSaveToDisk(format: 'sql' | 'sql.gz' | 'jsonl') {
    if (!user) {
      onRequireAuth();
      return;
    }
    const startedAt = Date.now();
    const targetFolder = storage ? `${storage.activeDataDir}/exports` : 'data/exports';
    setExportStatus({
      active: true,
      mode: 'server_disk',
      filename: `foodcraft_export.${format}`,
      destination: targetFolder,
      bytesTransferred: 0,
      startedAt,
    });
    try {
      const res = await api.saveExportToLocalDisk(format, exportScope);
      onDataMutated();
      const sizeNote = res.sizeBytes ? ` (${formatBytes(res.sizeBytes)})` : '';
      setExportStatus({
        active: false,
        mode: 'server_disk',
        filename: res.filename,
        destination: res.path,
        bytesTransferred: res.sizeBytes ?? 0,
        recordCount: res.recordCount,
        startedAt,
        savedFilename: res.filename,
        doneMessage: `Wrote ${res.recordCount.toLocaleString()} recipes${sizeNote} to ${res.path}. Click "Download to My PC" below to copy it to your Windows folder.`,
      });
      onNotify(`Wrote ${res.recordCount.toLocaleString()} recipes to ${res.filename}${sizeNote}.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not write export to server folder.';
      setExportStatus({
        active: false,
        mode: 'server_disk',
        filename: `foodcraft_export.${format}`,
        destination: targetFolder,
        bytesTransferred: 0,
        startedAt,
        error: msg,
      });
      onNotify(msg);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight text-ink">
            Local SQL Storage &amp; Uploads
          </h1>
          <p className="mt-1.5 text-sm text-muted">
            Preview &amp; test-import slices of your recipe archive, stream files from{' '}
            <span className="font-mono">D:\foodcraft</span>, or export portable SQL files.
          </p>
        </div>

        <div className="flex items-center gap-1 rounded-lg bg-subtle p-1">
          <button
            type="button"
            onClick={() => setSubTab('bulk')}
            className={`whitespace-nowrap rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors ${
              subTab === 'bulk'
                ? 'bg-surface text-ink shadow-xs'
                : 'text-muted hover:text-ink'
            }`}
          >
            Local SQL &amp; Bulk Importer
          </button>
          <button
            type="button"
            onClick={() => setSubTab('author')}
            className={`whitespace-nowrap rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors ${
              subTab === 'author'
                ? 'bg-surface text-ink shadow-xs'
                : 'text-muted hover:text-ink'
            }`}
          >
            Author Single Recipe
          </button>
          <button
            type="button"
            onClick={() => setSubTab('deploy')}
            className={`whitespace-nowrap rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors ${
              subTab === 'deploy'
                ? 'bg-surface text-ink shadow-xs'
                : 'text-muted hover:text-ink'
            }`}
          >
            Server, Docker &amp; MySQL
          </button>
        </div>
      </div>

      {/* Clear Active Database Destination Banner (so you always know what DB you are importing into) */}
      {storage && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-accent/35 bg-accent/10 px-4 py-3 text-xs">
          <div className="flex items-center gap-2.5 min-w-0">
            <Database className="h-4 w-4 text-accent-text shrink-0" />
            <div className="min-w-0">
              <span className="font-semibold text-ink">Active Import Destination: </span>
              <span className="font-mono font-semibold text-accent-text break-all">
                {storage.dbLabel ||
                  (storage.dbEngine === 'mysql'
                    ? `MariaDB / MySQL · ${storage.dbDatabase || 'foodcraft'} (${storage.dbHost || '192.168.43.8'}:${storage.dbPort || 3307})`
                    : `SQLite (${storage.walMode.toUpperCase()} + FTS5) · ${storage.dbPath}`)}
              </span>
            </div>
          </div>
          <div className="flex items-center gap-3 font-mono text-[11px] text-muted shrink-0">
            <span>{storage.totalRecipes.toLocaleString()} recipes stored</span>
            <span>·</span>
            <span>{storage.totalUsers} users</span>
          </div>
        </div>
      )}

      {subTab === 'deploy' ? (
        <ServerDeployPanel
          user={user}
          onNotify={onNotify}
          onRequireAuth={onRequireAuth}
        />
      ) : subTab === 'author' ? (
        <form
          onSubmit={handleCreateRecipe}
          className="space-y-5 rounded-xl border border-edge bg-surface p-6"
        >
          <div className="grid grid-cols-1 gap-4 md:grid-cols-12">
            <div className="md:col-span-6">
              <label className="block text-xs font-semibold text-ink">Recipe Title</label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Lemon Garlic Seared Wild Shrimp"
                className="mt-1.5 w-full rounded-lg border border-edge bg-subtle px-3.5 py-2.5 text-sm focus:border-accent focus:bg-surface focus:outline-none"
              />
            </div>

            <div className="md:col-span-2">
              <label className="block text-xs font-semibold text-ink">Cuisine</label>
              <select
                value={cuisine}
                onChange={(e) => setCuisine(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-edge bg-subtle px-3 py-2.5 text-sm"
              >
                {CUISINE_OPTIONS.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-3 gap-2 md:col-span-4">
              <div>
                <label className="block text-xs font-semibold text-ink">Prep (m)</label>
                <input
                  type="number"
                  min={0}
                  value={prepMinutes}
                  onChange={(e) => setPrepMinutes(Number(e.target.value))}
                  className="mt-1.5 w-full rounded-lg border border-edge bg-subtle px-3 py-2.5 font-mono text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-ink">Cook (m)</label>
                <input
                  type="number"
                  min={0}
                  value={cookMinutes}
                  onChange={(e) => setCookMinutes(Number(e.target.value))}
                  className="mt-1.5 w-full rounded-lg border border-edge bg-subtle px-3 py-2.5 font-mono text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-ink">Serves</label>
                <input
                  type="number"
                  min={1}
                  value={servings}
                  onChange={(e) => setServings(Number(e.target.value))}
                  className="mt-1.5 w-full rounded-lg border border-edge bg-subtle px-3 py-2.5 font-mono text-sm tabular-nums"
                />
              </div>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-ink">Short Summary</label>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="One-sentence culinary summary..."
              className="mt-1.5 w-full rounded-lg border border-edge bg-subtle px-3.5 py-2.5 text-sm focus:border-accent focus:bg-surface focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold text-ink">
                Ingredients (one per line — format:{' '}
                <span className="font-mono">amount | item | notes</span>)
              </label>
              <textarea
                rows={6}
                value={ingredientsText}
                onChange={(e) => setIngredientsText(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-edge bg-subtle px-3.5 py-2.5 font-mono text-xs leading-relaxed focus:border-accent focus:bg-surface focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-ink">
                Instructions (one step per line)
              </label>
              <textarea
                rows={6}
                value={instructionsText}
                onChange={(e) => setInstructionsText(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-edge bg-subtle px-3.5 py-2.5 text-sm leading-relaxed focus:border-accent focus:bg-surface focus:outline-none"
              />
            </div>
          </div>

          <div>
            <div className="text-xs font-semibold text-ink">Lifestyle Compatibility Tags</div>
            <div className="mt-2 flex flex-wrap gap-2">
              {LIFESTYLE_PROFILES.map((tag) => {
                const active = selectedTags.includes(tag);
                return (
                  <button
                    key={tag}
                    type="button"
                    onClick={() =>
                      setSelectedTags((prev) =>
                        prev.includes(tag) ? prev.filter((x) => x !== tag) : [...prev, tag]
                      )
                    }
                    className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                      active
                        ? 'border-accent bg-accent text-white'
                        : 'border-edge bg-surface text-ink hover:bg-hover'
                    }`}
                  >
                    {tag}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 border-t border-edge pt-4 md:grid-cols-2">
            <div>
              <div className="text-xs font-semibold text-ink">Visibility</div>
              <div className="mt-1.5 grid grid-cols-3 gap-2">
                {(['private', 'shared', 'public'] as const).map((v) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => setVisibility(v)}
                    className={`rounded-lg border px-3 py-2 text-xs font-medium capitalize ${
                      visibility === v
                        ? 'border-accent bg-accent text-white'
                        : 'border-edge bg-surface text-ink'
                    }`}
                  >
                    {v}
                  </button>
                ))}
              </div>
              {visibility === 'shared' && otherUsers.length > 0 && (
                <div className="mt-3 divide-y divide-edge rounded-lg border border-edge bg-subtle">
                  {otherUsers.map((m) => (
                    <label
                      key={m.id}
                      className="flex cursor-pointer items-center gap-2 px-3 py-2 text-xs"
                    >
                      <input
                        type="checkbox"
                        checked={shareUserIds.includes(m.id)}
                        onChange={() =>
                          setShareUserIds((prev) =>
                            prev.includes(m.id)
                              ? prev.filter((id) => id !== m.id)
                              : [...prev, m.id]
                          )
                        }
                        className="h-4 w-4 accent-accent"
                      />
                      <span>
                        {m.displayName} (@{m.username})
                      </span>
                    </label>
                  ))}
                </div>
              )}
            </div>

            <div>
              <label className="block text-xs font-semibold text-ink">
                Assign to Collection (optional)
              </label>
              <select
                value={collectionId}
                onChange={(e) => setCollectionId(Number(e.target.value))}
                className="mt-1.5 w-full rounded-lg border border-edge bg-subtle px-3 py-2 text-sm"
              >
                <option value={0}>No Collection</option>
                {ownedCollections.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={submittingRecipe}
              className="inline-flex items-center gap-2 rounded-lg bg-accent px-5 py-2.5 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-60"
            >
              <PlusCircle className="h-4 w-4" />
              <span>{submittingRecipe ? 'Saving...' : 'Save Recipe to Local SQLite'}</span>
            </button>
          </div>
        </form>
      ) : (
        <div className="space-y-6">
          {/* Local SQLite Status Card + D:\foodcraft Test Pack Writer */}
          {storage && (
            <div className="rounded-xl border border-edge bg-surface p-6">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2 text-xs font-semibold text-accent-text">
                    <HardDrive className="h-4 w-4" />
                    <span>Zero Cloud Hosting · 100% Local SQLite File Storage</span>
                  </div>
                  <h2 className="mt-1 font-editorial text-xl font-semibold text-ink">
                    Active Database &amp; D:\foodcraft Test Pack
                  </h2>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={writingTestPack}
                    onClick={handleSaveTestPackToFolder}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-3.5 py-2 text-xs font-medium text-white hover:bg-accent-hover disabled:opacity-60"
                  >
                    <FolderDown className="h-3.5 w-3.5" />
                    <span>
                      {writingTestPack ? 'Preparing...' : 'Save Test Files to D:\\foodcraft'}
                    </span>
                  </button>
                  <a
                    href={resolveApiUrl('/api/local/schema.sql')}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-edge bg-subtle px-3 py-2 text-xs font-medium text-ink hover:bg-hover"
                  >
                    <FileCode2 className="h-3.5 w-3.5" />
                    <span>{storage.dbEngine === 'mysql' ? 'db/schema.mysql.sql' : 'db/schema.sql'}</span>
                  </a>
                </div>
              </div>

              <div className="mt-4 grid grid-cols-1 gap-4 border-t border-edge pt-4 sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <div className="text-xs text-muted">Configured Data Folder</div>
                  <div className="mt-1 font-mono text-xs font-medium text-ink break-all">
                    {storage.configuredDataDir}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-muted">
                    {storage.dbEngine === 'mysql' ? 'Active MariaDB / MySQL Target' : 'Active Runtime SQLite File'}
                  </div>
                  <div
                    className="mt-1 truncate font-mono text-xs font-medium text-ink"
                    title={storage.dbLabel || storage.dbPath}
                  >
                    {storage.dbEngine === 'mysql'
                      ? `${storage.dbHost || '192.168.43.8'}:${storage.dbPort || 3307}/${storage.dbDatabase || 'foodcraft'}`
                      : storage.dbPath}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-muted">Indexed Recipes / Size</div>
                  <div className="mt-1 font-mono text-xs font-medium text-ink tabular-nums">
                    {storage.totalRecipes.toLocaleString()} rows
                    {storage.dbSizeBytes > 0 ? ` · ${formatBytes(storage.dbSizeBytes)}` : ''}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-muted">Engine Mode</div>
                  <div className="mt-1 font-mono text-xs font-medium text-accent-text">
                    {storage.dbEngine === 'mysql'
                      ? `MariaDB / MySQL (${storage.runtimeBackend === 'php' ? 'PHP PDO' : 'Node'})`
                      : `SQLite ${storage.walMode.toUpperCase()} + FTS5`}
                  </div>
                </div>
              </div>

              {!storage.usingConfiguredDir && (
                <p className="mt-4 rounded-lg border border-edge bg-subtle px-3.5 py-2.5 text-xs text-muted">
                  Preview runs in a remote Linux sandbox (cannot write directly to your local{' '}
                  <span className="font-mono text-ink">D:\</span> drive automatically). Click{' '}
                  <strong className="text-ink">Save Test Files to D:\foodcraft</strong> above
                  to write or download the starter CSV/JSONL test pack straight into your PC folder,
                  or test-ingest the pre-seeded sample files in the{' '}
                  <strong className="text-ink">Direct Local Folder Scanner</strong> below right
                  now.
                </p>
              )}
            </div>
          )}

          {/* Read-Only Google Drive Browser & CSV Inspector */}
          <GoogleDriveBrowser
            user={user}
            testRowLimit={testRowLimit}
            bulkVisibility={bulkVisibility}
            bulkCollectionId={bulkCollectionId}
            bulkListIdentifier={bulkListIdentifier}
            bulkShareUserIds={bulkShareUserIds}
            massageOptions={massageOptions}
            onDataMutated={onDataMutated}
            onNotify={onNotify}
            onRequireAuth={onRequireAuth}
          />

          {/* Two-Column Bulk Streaming Importer + Portable Exports */}
          <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
            {/* Streaming Browser Upload with Dry-Run Preview & Column Mapper */}
            <div className="space-y-4 rounded-xl border border-edge bg-surface p-6 xl:col-span-7">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Upload className="h-4 w-4 text-accent-text" />
                  <h3 className="font-editorial text-lg font-semibold text-ink">
                    First-Round Test &amp; Bulk Dataset Importer
                  </h3>
                </div>
                <div className="flex items-center gap-2 text-xs">
                  <a
                    href={resolveApiUrl('/api/local/sample/csv')}
                    className="font-medium text-accent-text hover:underline"
                  >
                    Sample CSV
                  </a>
                  <span className="text-edge">|</span>
                  <a
                    href={resolveApiUrl('/api/local/sample/jsonl')}
                    className="font-medium text-accent-text hover:underline"
                  >
                    Sample JSONL
                  </a>
                </div>
              </div>

              <p className="text-xs leading-relaxed text-muted">
                Built-in CSV massager handles multi-line quoted cells, comma/tab/semicolon
                delimiters, Food.com R-vectors (<span className="font-mono">c(&quot;...&quot;)</span>),
                Kaggle Python lists (<span className="font-mono">[&apos;flour&apos;]</span>), ISO
                durations (<span className="font-mono">PT1H30M</span>), and HTML entity cleanup.
              </p>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="block text-xs font-medium text-ink">
                    Test Row Cap
                  </label>
                  <select
                    value={testRowLimit}
                    onChange={(e) => setTestRowLimit(Number(e.target.value))}
                    className="mt-1 w-full rounded-lg border border-edge bg-subtle px-3 py-2 text-xs font-medium"
                  >
                    <option value={10}>First 10 rows (Quick Test)</option>
                    <option value={25}>First 25 rows (Round 1)</option>
                    <option value={100}>First 100 rows</option>
                    <option value={1000}>First 1,000 rows</option>
                    <option value={10000}>First 10,000 rows</option>
                    <option value={0}>All rows (Full Import)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-ink">
                    List Permission Set
                  </label>
                  <select
                    value={bulkVisibility}
                    onChange={(e) => setBulkVisibility(e.target.value as Visibility)}
                    className="mt-1 w-full rounded-lg border border-edge bg-subtle px-3 py-2 text-xs font-medium"
                  >
                    <option value="private">LIST PRIVATE (Owner Only)</option>
                    <option value="shared">LIST GROUP (Specific Users / Collection)</option>
                    <option value="public">LIST ALL (Public Catalog)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-ink">
                    Target Collection
                  </label>
                  <select
                    value={bulkCollectionId}
                    onChange={(e) => setBulkCollectionId(Number(e.target.value))}
                    className="mt-1 w-full rounded-lg border border-edge bg-subtle px-3 py-2 text-xs font-medium"
                  >
                    <option value={0}>No Collection</option>
                    {ownedCollections.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Source / Import List Identifier & Group Member Picker */}
              <div className="space-y-2.5 rounded-lg border border-edge bg-subtle px-3.5 py-3">
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label
                      htmlFor="bulk-source-list-id"
                      className="text-xs font-semibold text-ink"
                    >
                      Source / List Identifier (Optional Custom Name)
                    </label>
                    <span className="text-[11px] text-muted">
                      Defaults to document filename if left blank
                    </span>
                  </div>
                  <input
                    id="bulk-source-list-id"
                    type="text"
                    maxLength={120}
                    value={bulkListIdentifier}
                    onChange={(e) => setBulkListIdentifier(e.target.value)}
                    placeholder="e.g. RecipeNLG_2.5GB_Master, Family_Private_Batch, Keto_Vol_1"
                    className="mt-1.5 w-full rounded-md border border-edge bg-surface px-3 py-1.5 font-mono text-xs text-ink focus:border-accent focus:outline-none"
                  />
                  <p className="mt-1 text-[11px] text-muted">
                    Every row in this import is tagged with this identifier so you can flip the whole
                    list between <strong className="text-ink">LIST PRIVATE</strong>,{' '}
                    <strong className="text-ink">LIST GROUP</strong>, or{' '}
                    <strong className="text-ink">LIST ALL</strong> in one click from{' '}
                    <strong className="text-ink">Collections</strong>.
                  </p>
                </div>

                {bulkVisibility === 'shared' && otherUsers.length > 0 && (
                  <div className="border-t border-edge pt-2.5">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                      Grant Group Access for This List On Import
                    </div>
                    <div className="mt-1.5 flex flex-wrap gap-3">
                      {otherUsers.map((m) => (
                        <label
                          key={m.id}
                          className="flex cursor-pointer items-center gap-1.5 text-xs text-ink"
                        >
                          <input
                            type="checkbox"
                            checked={bulkShareUserIds.includes(m.id)}
                            onChange={() =>
                              setBulkShareUserIds((prev) =>
                                prev.includes(m.id)
                                  ? prev.filter((id) => id !== m.id)
                                  : [...prev, m.id]
                              )
                            }
                            className="h-3.5 w-3.5 accent-accent"
                          />
                          <span>
                            {m.displayName} <span className="text-muted">(@{m.username})</span>
                          </span>
                        </label>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* CSV Massage, Hash & Checksum Duplicate Guard Controls */}
              <div className="space-y-3 rounded-lg border border-edge bg-subtle px-3.5 py-3">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                  CSV Massage &amp; Hash / Checksum Duplicate Guard
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  {(
                    [
                      ['parseArrays', 'Unpack R c("...") / Python [...] / JSON'],
                      ['stripHtml', 'Strip HTML & decode entities'],
                      ['inferLifestyles', 'Auto-tag lifestyles if empty'],
                    ] as const
                  ).map(([key, label]) => (
                    <label
                      key={key}
                      className="flex cursor-pointer items-center gap-2 text-xs text-ink"
                    >
                      <input
                        type="checkbox"
                        checked={massageOptions[key]}
                        onChange={(e) =>
                          setMassageOptions((prev) => ({ ...prev, [key]: e.target.checked }))
                        }
                        className="h-3.5 w-3.5 accent-accent"
                      />
                      <span>{label}</span>
                    </label>
                  ))}
                </div>

                <div className="border-t border-edge pt-2.5">
                  <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:justify-between">
                    <label
                      htmlFor="foodcraft-dedupe-mode"
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-ink"
                    >
                      <ShieldCheck className="h-3.5 w-3.5 text-accent-text" />
                      <span>Duplicate Detection Mode (Applies to Local &amp; Google Drive)</span>
                    </label>
                    <select
                      id="foodcraft-dedupe-mode"
                      value={massageOptions.dedupeMode}
                      onChange={(e) => {
                        const mode = e.target.value as DedupeMode;
                        setMassageOptions((prev) => ({
                          ...prev,
                          dedupeMode: mode,
                          skipDuplicates: mode !== 'allow_all',
                        }));
                      }}
                      className="rounded-md border border-edge bg-surface px-2.5 py-1.5 text-xs font-medium text-ink focus:border-accent focus:outline-none"
                    >
                      <option value="exact_hash">
                        Identical Content (SHA-256 + CRC-32) — Recommended
                      </option>
                      <option value="ingredients">
                        Same Ingredients Fingerprint (Skip Exact + Core Ingredients)
                      </option>
                      <option value="strict_title">
                        Strict (Skip Exact + Same Ingredients + Repeat Title)
                      </option>
                      <option value="allow_all">
                        Keep All Rows (Still Assign UID, Hashes &amp; Checksum)
                      </option>
                    </select>
                  </div>
                  <p className="mt-1 text-[11px] text-muted">
                    Every imported recipe gets a unique portable <span className="font-mono text-ink">FC-UID</span>, full{' '}
                    <span className="font-mono text-ink">SHA-256</span> content hash, ingredient fingerprint, title hash, and{' '}
                    <span className="font-mono text-ink">CRC-32</span> checksum indexed in SQLite.
                  </p>
                </div>
              </div>

              {!stagedPreview ? (
                <label className="flex cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed border-accent/40 bg-subtle px-6 py-7 text-center hover:bg-hover transition-colors">
                  <Database className="h-6 w-6 text-accent-text" />
                  <span className="mt-2 text-sm font-medium text-ink">
                    Select CSV, TSV, TXT, JSON, or JSONL File to Preview &amp; Massage
                  </span>
                  <span className="mt-1 text-xs text-muted">
                    Peeks only the first 128 KB instantly — safe even on multi-GB files
                  </span>
                  <input
                    type="file"
                    accept=".csv,.tsv,.txt,.json,.jsonl,.ndjson"
                    onChange={handleStageFile}
                    className="hidden"
                  />
                </label>
              ) : (
                <div className="space-y-4 rounded-xl border border-accent/45 bg-subtle p-4">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="font-mono text-xs font-semibold text-ink">
                        {stagedPreview.file.name} ({formatBytes(stagedPreview.file.size)})
                      </div>
                      <div className="text-[11px] text-muted">
                        Detected {stagedPreview.detectedColumns.length} columns
                        {stagedPreview.detectedDelimiter
                          ? ` · Delimiter: ${delimiterLabel(stagedPreview.detectedDelimiter)}`
                          : ''}{' '}
                        · Ready to import{' '}
                        {testRowLimit > 0 ? `up to ${testRowLimit.toLocaleString()} rows` : 'all rows'}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setStagedPreview(null)}
                      className="rounded p-1 text-muted hover:bg-hover"
                      aria-label="Cancel file preview"
                    >
                      <X className="h-4 w-4" />
                    </button>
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
                            {stagedPreview.estimatedTotalRows > 0
                              ? `~${stagedPreview.estimatedTotalRows.toLocaleString()} rows`
                              : 'Calculating on start'}
                          </strong>
                        </span>
                        {stagedPreview.avgBytesPerRow > 0 && (
                          <span>Avg ~{formatBytes(stagedPreview.avgBytesPerRow)}/row</span>
                        )}
                        {stagedPreview.estimatedTotalRows > 0 && (
                          <span>
                            ~{Math.max(1, Math.ceil(stagedPreview.estimatedTotalRows / (turboMode ? 3000 : 500))).toLocaleString()}{' '}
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

                    {stagedPreview.savedCheckpoint && (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-accent/40 bg-accent-soft/40 px-3 py-2 text-[11px]">
                        <div className="text-ink">
                          <strong>Saved Resume Checkpoint Found:</strong>{' '}
                          <span className="font-mono tabular-nums">
                            {formatBytes(stagedPreview.savedCheckpoint.byteOffset)} /{' '}
                            {formatBytes(stagedPreview.savedCheckpoint.fileSizeBytes)} (
                            {Math.round(
                              (stagedPreview.savedCheckpoint.byteOffset /
                                Math.max(1, stagedPreview.savedCheckpoint.fileSizeBytes)) *
                                100
                            )}
                            % · {stagedPreview.savedCheckpoint.rowsScanned.toLocaleString()} processed ·{' '}
                            {stagedPreview.savedCheckpoint.rowsInserted.toLocaleString()} inserted)
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void handleRunStagedImport(true)}
                            className="inline-flex items-center gap-1 rounded bg-accent px-2.5 py-1 text-[11px] font-medium text-white hover:bg-accent-hover"
                          >
                            <RotateCcw className="h-3 w-3" />
                            <span>Resume From Checkpoint</span>
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              await api.deleteImportCheckpoint(stagedPreview.fileKey).catch(() => {});
                              setStagedPreview((prev) =>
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

                  {/* Column Mapping Selectors */}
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
                        <label className="block text-[11px] font-medium text-muted">
                          {label}
                        </label>
                        <select
                          value={columnMap[field]}
                          onChange={(e) =>
                            setColumnMap((prev) => ({ ...prev, [field]: e.target.value }))
                          }
                          className="mt-1 w-full rounded border border-edge bg-surface px-2 py-1.5 font-mono text-xs"
                        >
                          <option value="">(Auto-detect)</option>
                          {stagedPreview.detectedColumns.map((col) => (
                            <option key={col} value={col}>
                              {col}
                            </option>
                          ))}
                        </select>
                      </div>
                    ))}
                  </div>

                  {/* Live Massaged 3-row Preview */}
                  {stagedPreview.sampleRows.length > 0 && (
                    <div className="overflow-x-auto rounded-lg border border-edge bg-surface">
                      <div className="border-b border-edge bg-subtle px-2.5 py-1.5 text-[11px] font-medium text-muted">
                        Cleaned &amp; Massaged Output Preview (First {stagedPreview.sampleRows.length}{' '}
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
                          {stagedPreview.sampleRows.map((row, idx) => {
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
                            Sample Checksum Dry-Run ({preflightReport.totalChecked} rows)
                          </span>
                        </div>
                        <span className="font-mono text-[11px] text-muted">
                          Batch CRC-32:{' '}
                          <strong className="text-ink">{preflightReport.batchChecksum}</strong>
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-x-3 gap-y-1 font-mono text-[11px] tabular-nums">
                        <span className="text-success">
                          New: {preflightReport.uniqueCount}
                        </span>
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
                              <span className="font-mono text-muted mr-1.5">
                                [{s.checksum}]
                              </span>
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
                      disabled={checkingPreflight || stagedPreview.sampleRows.length === 0}
                      onClick={() => void handlePreflightCheck()}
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
                          setStagedPreview(null);
                          setPreflightReport(null);
                        }}
                        className="rounded-lg border border-edge bg-surface px-3 py-2 text-xs font-medium text-ink"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleRunStagedImport(false)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-4 py-2 text-xs font-medium text-white hover:bg-accent-hover"
                      >
                        <Play className="h-3.5 w-3.5" />
                        <span>
                          {turboMode ? 'Turbo Import' : 'Import'}{' '}
                          {testRowLimit > 0
                            ? `Up to ${testRowLimit.toLocaleString()} Rows`
                            : stagedPreview.estimatedTotalRows > 0
                            ? `~${stagedPreview.estimatedTotalRows.toLocaleString()} Rows`
                            : 'All Rows'}
                        </span>
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {importProgress && (
                <ImportProgressPanel
                  progress={importProgress}
                  onStop={() => {
                    abortImportRef.current = true;
                  }}
                  onReconnectAndResume={() => {
                    void (async () => {
                      try {
                        await api.refreshSession();
                        void handleRunStagedImport(true);
                      } catch {
                        onRequireAuth();
                        onNotify('Sign in to FoodCraft, then click "Sign In & Resume Import" to continue right where it paused.');
                      }
                    })();
                  }}
                />
              )}

              {/* Direct Server-Side Local Imports Folder */}
              {storage && (
                <div className="border-t border-edge pt-4">
                  <div className="flex items-center justify-between gap-2 text-xs font-semibold text-ink">
                    <div className="flex items-center gap-2">
                      <FolderOpen className="h-4 w-4 text-muted" />
                      <span>Direct Local Folder Scanner ({storage.activeDataDir}/imports)</span>
                    </div>
                    <span className="font-mono text-[11px] font-normal text-muted">
                      Cap: {testRowLimit > 0 ? `${testRowLimit} rows` : '50,000 rows'}
                    </span>
                  </div>
                  {storage.importFiles.length === 0 ? (
                    <p className="mt-1.5 text-xs text-muted">
                      Drop massive <span className="font-mono">.csv</span> or{' '}
                      <span className="font-mono">.jsonl</span> datasets into{' '}
                      <span className="font-mono">D:\foodcraft\imports\</span> on your PC to
                      stream-ingest them server-side at full disk speed.
                    </p>
                  ) : (
                    <ul className="mt-2 divide-y divide-edge rounded-lg border border-edge">
                      {storage.importFiles.map((f) => (
                        <li
                          key={f.name}
                          className="flex items-center justify-between px-3 py-2.5 text-xs"
                        >
                          <div>
                            <div className="font-mono font-medium text-ink">{f.name}</div>
                            <div className="text-muted tabular-nums">
                              {formatBytes(f.sizeBytes)}
                            </div>
                          </div>
                          <button
                            type="button"
                            disabled={serverImportingFile === f.name}
                            onClick={() => handleServerFileIngest(f.name)}
                            className="rounded-lg bg-accent px-3 py-1.5 text-xs font-medium text-white hover:bg-accent-hover disabled:opacity-60"
                          >
                            {serverImportingFile === f.name ? 'Streaming...' : 'Run Test Import'}
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>

            {/* Portable SQL & JSONL Export + Batch History */}
            <div className="space-y-6 xl:col-span-5">
              <div className="space-y-4 rounded-xl border border-edge bg-surface p-6">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Download className="h-4 w-4 text-accent-text" />
                    <h3 className="font-editorial text-lg font-semibold text-ink">
                      Streaming SQL &amp; Database Exports
                    </h3>
                  </div>
                  <div className="flex items-center gap-1 rounded-md bg-subtle p-0.5 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setExportScope('accessible')}
                      className={`rounded px-2 py-1 font-medium transition-colors ${
                        exportScope === 'accessible'
                          ? 'bg-surface text-ink shadow-xs'
                          : 'text-muted hover:text-ink'
                      }`}
                    >
                      All Accessible
                    </button>
                    <button
                      type="button"
                      onClick={() => setExportScope('mine')}
                      className={`rounded px-2 py-1 font-medium transition-colors ${
                        exportScope === 'mine'
                          ? 'bg-surface text-ink shadow-xs'
                          : 'text-muted hover:text-ink'
                      }`}
                    >
                      My Recipes
                    </button>
                  </div>
                </div>

                <p className="text-xs leading-relaxed text-muted">
                  Streams row-by-row with constant memory (built for{' '}
                  <span className="font-mono font-medium text-ink">
                    {storage ? storage.totalRecipes.toLocaleString() : '668k+'}
                  </span>{' '}
                  recipes
                  {storage ? ` · ${formatBytes(storage.dbSizeBytes)} DB` : ''}). Downloads go
                  straight to your PC&apos;s{' '}
                  <span className="font-medium text-ink">Downloads</span> folder (or your chosen
                  local folder) with your browser&apos;s native progress bar.
                </p>

                {/* Direct PC Downloads */}
                <div className="space-y-2">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-muted">
                    Save to Your PC (Direct Stream)
                  </div>
                  <button
                    type="button"
                    disabled={exportStatus?.active}
                    onClick={() => void handleExportDownload('sql', { useFolderPicker: true })}
                    className="flex w-full items-center justify-center gap-2 rounded-lg bg-accent px-3.5 py-2.5 text-xs font-medium text-white hover:bg-accent-hover disabled:opacity-60"
                  >
                    <FolderDown className="h-4 w-4" />
                    <span>Save .SQL File to Local Folder / Downloads</span>
                  </button>

                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    <button
                      type="button"
                      disabled={exportStatus?.active}
                      onClick={() => void handleExportDownload('sql.gz')}
                      className="rounded-lg border border-edge bg-subtle px-2.5 py-2 text-center text-xs font-medium text-ink hover:bg-hover disabled:opacity-60"
                      title="Gzip-compressed portable SQL (~5x smaller and faster to download)"
                    >
                      <div>Download .SQL.GZ</div>
                      <div className="text-[10px] font-normal text-muted">~5× smaller SQL</div>
                    </button>
                    <button
                      type="button"
                      disabled={exportStatus?.active}
                      onClick={() => void handleExportDownload('db')}
                      className="rounded-lg border border-edge bg-subtle px-2.5 py-2 text-center text-xs font-medium text-ink hover:bg-hover disabled:opacity-60"
                      title="Ready-to-use SQLite database snapshot for D:\foodcraft\foodcraft.db"
                    >
                      <div>Download SQLite .DB</div>
                      <div className="text-[10px] font-normal text-muted">Drop into D:\foodcraft</div>
                    </button>
                    <button
                      type="button"
                      disabled={exportStatus?.active}
                      onClick={() => void handleExportDownload('jsonl')}
                      className="rounded-lg border border-edge bg-subtle px-2.5 py-2 text-center text-xs font-medium text-ink hover:bg-hover disabled:opacity-60"
                    >
                      <div>Download .JSONL</div>
                      <div className="text-[10px] font-normal text-muted">Line-per-recipe JSON</div>
                    </button>
                  </div>
                </div>

                {/* Live Destination & Progress Banner */}
                {exportStatus && (
                  <div
                    className={`space-y-2 rounded-lg border p-3 text-xs ${
                      exportStatus.error
                        ? 'border-danger/40 bg-danger-soft text-danger'
                        : 'border-accent/35 bg-subtle text-ink'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2 font-medium">
                        {exportStatus.active ? (
                          <RefreshCw className="h-3.5 w-3.5 shrink-0 animate-spin text-accent-text" />
                        ) : (
                          <FileCode2 className="h-3.5 w-3.5 shrink-0 text-accent-text" />
                        )}
                        <span className="break-all font-mono">{exportStatus.filename}</span>
                      </div>
                      {!exportStatus.active && (
                        <button
                          type="button"
                          onClick={() => setExportStatus(null)}
                          className="rounded p-0.5 text-muted hover:bg-hover hover:text-ink"
                          aria-label="Dismiss export status"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>

                    <div className="space-y-1 text-[11px] text-muted">
                      <div>
                        <span className="font-medium text-ink">Destination:</span>{' '}
                        <span className="break-all font-mono">{exportStatus.destination}</span>
                      </div>
                      {(exportStatus.recordCount !== undefined ||
                        exportStatus.bytesTransferred > 0) && (
                        <div className="flex flex-wrap gap-3 font-mono tabular-nums">
                          {exportStatus.recordCount !== undefined && (
                            <span>{exportStatus.recordCount.toLocaleString()} recipes</span>
                          )}
                          {exportStatus.bytesTransferred > 0 && (
                            <span>{formatBytes(exportStatus.bytesTransferred)} written</span>
                          )}
                        </div>
                      )}
                      {exportStatus.active && exportStatus.mode === 'server_disk' && (
                        <div className="text-accent-text">
                          Streaming all rows to server exports folder — please wait...
                        </div>
                      )}
                      {exportStatus.doneMessage && (
                        <div className="text-ink">{exportStatus.doneMessage}</div>
                      )}
                      {exportStatus.error && (
                        <div className="font-medium text-danger">{exportStatus.error}</div>
                      )}
                    </div>

                    {exportStatus.savedFilename && !exportStatus.active && (
                      <button
                        type="button"
                        onClick={() => void handleDownloadSavedExport(exportStatus.savedFilename!)}
                        className="inline-flex items-center gap-1.5 rounded-md bg-accent px-2.5 py-1.5 text-[11px] font-medium text-white hover:bg-accent-hover"
                      >
                        <Download className="h-3 w-3" />
                        <span>Download {exportStatus.savedFilename} to My PC</span>
                      </button>
                    )}
                  </div>
                )}

                {/* Server Exports Folder Write */}
                <div className="space-y-2 border-t border-edge pt-3">
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="font-semibold uppercase tracking-wide text-muted">
                      Server Exports Folder
                    </span>
                    <span className="truncate font-mono text-muted">
                      {storage ? `${storage.activeDataDir}/exports` : 'data/exports'}
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <button
                      type="button"
                      disabled={exportStatus?.active}
                      onClick={() => void handleSaveToDisk('sql')}
                      className="rounded-lg border border-edge bg-surface px-2.5 py-1.5 text-xs font-medium text-ink hover:bg-hover disabled:opacity-60"
                    >
                      Write .SQL
                    </button>
                    <button
                      type="button"
                      disabled={exportStatus?.active}
                      onClick={() => void handleSaveToDisk('sql.gz')}
                      className="rounded-lg border border-edge bg-surface px-2.5 py-1.5 text-xs font-medium text-ink hover:bg-hover disabled:opacity-60"
                    >
                      Write .SQL.GZ
                    </button>
                    <button
                      type="button"
                      disabled={exportStatus?.active}
                      onClick={() => void handleSaveToDisk('jsonl')}
                      className="rounded-lg border border-edge bg-surface px-2.5 py-1.5 text-xs font-medium text-ink hover:bg-hover disabled:opacity-60"
                    >
                      Write .JSONL
                    </button>
                  </div>
                </div>

                {storage && storage.exportFiles.length > 0 && (
                  <div className="border-t border-edge pt-3">
                    <div className="flex items-center justify-between text-xs font-medium text-ink">
                      <span>Saved in Server Exports Folder</span>
                      <span className="font-mono text-[11px] font-normal text-muted">
                        {storage.exportFiles.length} file
                        {storage.exportFiles.length === 1 ? '' : 's'}
                      </span>
                    </div>
                    <ul className="mt-2 divide-y divide-edge rounded-lg border border-edge bg-subtle">
                      {storage.exportFiles.slice(0, 10).map((f) => (
                        <li
                          key={f.name}
                          className="flex items-center justify-between gap-2 px-2.5 py-2 text-xs"
                        >
                          <div className="min-w-0">
                            <div className="truncate font-mono text-ink" title={f.name}>
                              {f.name}
                            </div>
                            <div className="font-mono text-[11px] text-muted tabular-nums">
                              {formatBytes(f.sizeBytes)}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => void handleDownloadSavedExport(f.name)}
                            className="inline-flex shrink-0 items-center gap-1 rounded-md border border-edge bg-surface px-2 py-1 text-[11px] font-medium text-ink hover:bg-hover"
                          >
                            <Download className="h-3 w-3" />
                            <span>Download</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>

              {/* Installed Archive Integrity & Duplicate Audit */}
              <div className="space-y-3 rounded-xl border border-edge bg-surface p-6">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Fingerprint className="h-4 w-4 text-accent-text" />
                    <h3 className="font-editorial text-base font-semibold text-ink">
                      Archive Checksum &amp; Duplicate Audit
                    </h3>
                  </div>
                  <button
                    type="button"
                    disabled={loadingAudit}
                    onClick={() => void handleRunDuplicateAudit()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-edge bg-subtle px-2.5 py-1.5 text-xs font-medium text-ink hover:bg-hover disabled:opacity-60"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${loadingAudit ? 'animate-spin' : ''}`} />
                    <span>{loadingAudit ? 'Scanning...' : 'Scan Installed DB'}</span>
                  </button>
                </div>

                <p className="text-xs leading-relaxed text-muted">
                  Inspect your SQLite indexes for identical SHA-256 copies, same-ingredient
                  overlaps, or repeat titles across already imported segments.
                </p>

                {auditReport && (
                  <div className="space-y-3 border-t border-edge pt-3 text-xs">
                    <div className="grid grid-cols-3 gap-2 font-mono tabular-nums">
                      <div className="rounded-lg border border-edge bg-subtle p-2.5">
                        <div className="font-sans text-[11px] text-muted">Exact SHA-256</div>
                        <div
                          className={`mt-0.5 text-sm font-semibold ${
                            auditReport.exactDuplicateRows > 0 ? 'text-danger' : 'text-success'
                          }`}
                        >
                          {auditReport.exactDuplicateRows.toLocaleString()} extra
                        </div>
                      </div>
                      <div className="rounded-lg border border-edge bg-subtle p-2.5">
                        <div className="font-sans text-[11px] text-muted">Same Ingredients</div>
                        <div className="mt-0.5 text-sm font-semibold text-warning">
                          {auditReport.ingredientDuplicateRows.toLocaleString()} overlap
                        </div>
                      </div>
                      <div className="rounded-lg border border-edge bg-subtle p-2.5">
                        <div className="font-sans text-[11px] text-muted">Repeat Titles</div>
                        <div className="mt-0.5 text-sm font-semibold text-ink">
                          {auditReport.titleDuplicateRows.toLocaleString()} variants
                        </div>
                      </div>
                    </div>

                    {auditReport.exactDuplicateRows > 0 && (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-danger/35 bg-danger-soft px-3 py-2">
                        <span className="text-danger">
                          Found {auditReport.exactDuplicateRows} identical copy rows across{' '}
                          {auditReport.exactGroups.length} group(s).
                        </span>
                        <button
                          type="button"
                          disabled={pruningAudit}
                          onClick={() => void handlePruneExactDuplicates()}
                          className="inline-flex items-center gap-1 rounded-md bg-danger px-2.5 py-1 text-[11px] font-medium text-white hover:opacity-90 disabled:opacity-60"
                        >
                          <Trash2 className="h-3 w-3" />
                          <span>{pruningAudit ? 'Pruning...' : 'Prune Exact Repeats'}</span>
                        </button>
                      </div>
                    )}

                    {auditReport.exactDuplicateRows === 0 &&
                      auditReport.ingredientDuplicateRows === 0 &&
                      auditReport.titleDuplicateRows === 0 && (
                        <div className="rounded-lg border border-edge bg-subtle px-3 py-2 text-success">
                          Clean archive — all {auditReport.totalRecipes.toLocaleString()} installed
                          recipes have distinct SHA-256, ingredient, and title fingerprints.
                        </div>
                      )}

                    {auditReport.ingredientGroups.length > 0 && (
                      <div className="space-y-1">
                        <div className="text-[11px] font-medium text-muted">
                          Same-Ingredient Overlaps (Top {Math.min(5, auditReport.ingredientGroups.length)})
                        </div>
                        <ul className="divide-y divide-edge rounded-lg border border-edge bg-subtle">
                          {auditReport.ingredientGroups.slice(0, 5).map((g) => (
                            <li
                              key={g.hashShort}
                              className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-[11px]"
                            >
                              <span className="truncate text-ink" title={g.titles.join(' / ')}>
                                {g.sampleTitle}
                              </span>
                              <span className="shrink-0 font-mono text-muted tabular-nums">
                                {g.count}× (#{g.ids.slice(0, 3).join(', #')})
                              </span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Recent Import Batches */}
              {storage && storage.recentBatches.length > 0 && (
                <div className="rounded-xl border border-edge bg-surface p-6">
                  <h3 className="font-editorial text-base font-semibold text-ink">
                    Recent Bulk Import Batches
                  </h3>
                  <ul className="mt-3 divide-y divide-edge">
                    {storage.recentBatches.map((b) => (
                      <li key={b.id} className="flex items-center justify-between gap-2 py-2 text-xs">
                        <div className="min-w-0">
                          <div className="truncate font-medium text-ink">{b.filename}</div>
                          <div className="flex flex-wrap items-center gap-x-1.5 text-[11px] text-muted">
                            <span>@{b.ownerUsername}</span>
                            <span>·</span>
                            <span>{b.visibility}</span>
                            {b.dedupeMode && (
                              <>
                                <span>·</span>
                                <span className="font-mono">{b.dedupeMode}</span>
                              </>
                            )}
                            {b.batchChecksum && (
                              <>
                                <span>·</span>
                                <span className="font-mono text-ink">CRC {b.batchChecksum}</span>
                              </>
                            )}
                          </div>
                        </div>
                        <div className="shrink-0 text-right font-mono tabular-nums">
                          <div className="font-medium text-accent-text">
                            +{b.rowsImported.toLocaleString()}
                          </div>
                          {(b.duplicatesSkipped ?? 0) > 0 && (
                            <div className="text-[10px] text-muted">
                              {(b.duplicatesSkipped ?? 0).toLocaleString()} skipped
                            </div>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
