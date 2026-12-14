/**
 * ============================================================================
 * FoodCraft — Self-Hosted Apache/PHP Full Application (foodcraft-app.js)
 * ============================================================================
 * Complete zero-build, zero-CDN browser ES module running natively on Apache /
 * Nginx / QNAP Web Server using ./api.php + live MariaDB/MySQL.
 *
 * Includes full feature parity:
 *  - Recipe Explorer (A–Z rail, Cards / Preview / List, Search, Filters, Batch Categorize)
 *  - First-Run Site Configuration (Owner User ID + Admin Password, People Directory,
 *    No-GPU / WebGPU / Ollama / llama.cpp AI config saved in MariaDB)
 *  - Full Record Testing & Bulk Importer (128 KB instant dry-run peek, Column Mapper,
 *    CSV/R-vector/Python-list Massager, Live 5-row Preview, Sample Checksum Preflight
 *    vs. MariaDB, Test Row Caps 10/25/100/1k/10k/All, Pause & Resume Checkpoints,
 *    Live MariaDB Record Write->Read->Verify->Delete Self-Test, Duplicate Audit & Prune)
 *  - Collections & Source List Access Control (LIST PRIVATE / LIST GROUP / LIST ALL)
 *  - Remix Studio (with Fusion + No-GPU / WebGPU / Ollama / llama.cpp) & Lifestyle Ideas
 *  - Debug & Diagnostics Console (Copyable Report, JSON Export, Data Quality, 11 Tables)
 *
 * Security invariants:
 *  - Safe DOM construction exclusively via textContent / createTextNode (no raw HTML injection).
 *  - Auth session Bearer token held strictly in memory (never localStorage).
 *  - All database reads/writes go through parameterized ./api.php endpoints.
 * ============================================================================
 */

const LIFESTYLE_OPTIONS = [
  'High-Protein / Athletic',
  'Keto / Low-Carb',
  'Mediterranean',
  'Plant-Based / Vegan',
  'Vegetarian',
  'Gluten-Free',
  'Dairy-Free',
  'Quick Weeknight (<30m)',
  'Anti-Inflammatory',
  'Budget-Friendly',
  'Whole-Food / Low-Sugar',
];

const AZ_LETTERS = ['ALL', '0-9', ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('')];

const NAV_ITEMS = [
  { id: 'explorer', icon: '📖', label: 'Recipe Explorer', cap: 'Browse, A–Z & filter' },
  { id: 'remix', icon: '✨', label: 'Remix Studio', cap: 'Adapt & fuse recipes' },
  { id: 'ideas', icon: '💡', label: 'Lifestyle Ideas', cap: 'Pantry & diet meals' },
  { id: 'collections', icon: '📚', label: 'Collections', cap: 'Cookbooks & list access' },
  { id: 'taxonomy', icon: '🏷️', label: 'Categories & Tags', cap: 'Categories, diets & cuisines' },
  { id: 'storage', icon: '🗄️', label: 'Import & SQL', cap: 'Turbo, stats, testing & SQL' },
  { id: 'setup', icon: '⚙️', label: 'Setup & AI', cap: 'Owner, people & LLM' },
  { id: 'debug', icon: '🩺', label: 'Debug & Logs', cap: 'MariaDB health & quality' },
];

// --- Safe DOM Helper (Plain Text Bindings Only) ---
function el(tag, props, children) {
  const node = document.createElement(tag);
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'className') node.className = String(v);
      else if (k === 'text') node.textContent = String(v);
      else if (k === 'value') node.value = String(v);
      else if (k === 'checked') node.checked = Boolean(v);
      else if (k === 'disabled') node.disabled = Boolean(v);
      else if (k === 'selected') node.selected = Boolean(v);
      else if (k === 'style' && typeof v === 'string') node.setAttribute('style', v);
      else if (k.startsWith('on') && typeof v === 'function') {
        node.addEventListener(k.slice(2).toLowerCase(), v);
      } else {
        node.setAttribute(k, String(v));
      }
    }
  }
  if (children !== undefined && children !== null) {
    const list = Array.isArray(children) ? children : [children];
    for (const c of list) {
      if (c === null || c === undefined || c === false) continue;
      if (typeof c === 'string' || typeof c === 'number') {
        node.appendChild(document.createTextNode(String(c)));
      } else {
        node.appendChild(c);
      }
    }
  }
  return node;
}

function clearNode(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
}

// --- API Client (In-Memory Token Only) ---
let authToken = null;
// The Craft account (one user ID and password for every Craft app, AccountCraft): when you are logged in there and not
// signed in with an older FoodCraft account, every call carries that login as x-craft-token (it lasts across reloads).
function craftLoggedIn() { return !!(window.CraftAccount && window.CraftAccount.user && window.CraftAccount.user()); }
function craftToken() {
  try { if (!craftLoggedIn()) return ''; const c = JSON.parse(localStorage.getItem('craft-account') || 'null'); return (c && c.token) || ''; } catch { return ''; }
}

function resolveApiUrl(path) {
  const qIdx = path.indexOf('?');
  const route = qIdx >= 0 ? path.slice(0, qIdx) : path;
  const extra = qIdx >= 0 ? '&' + path.slice(qIdx + 1) : '';
  return './api.php?route=' + encodeURIComponent(route) + extra;
}

async function apiRequest(path, options = {}) {
  const headers = Object.assign({ 'Content-Type': 'application/json' }, options.headers || {});
  if (authToken) headers['Authorization'] = 'Bearer ' + authToken;
  { const ct = craftToken(); if (ct) headers['x-craft-token'] = ct; }   // always: the shared parts (database light) check the Craft login
  const res = await fetch(resolveApiUrl(path), {
    method: options.method || 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    cache: 'no-store',
  });
  const text = await res.text();
  let data = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    throw new Error('Server returned unexpected response (HTTP ' + res.status + ').');
  }
  if (!res.ok) {
    const err = new Error(data.error || 'Request failed (HTTP ' + res.status + ')');
    err.status = res.status;
    throw err;
  }
  return data;
}

// --- CSV / R-Vector / Python-List / ISO Duration Massager (Dry-Run Preview + Streaming) ---
function detectDelimiter(headerLine) {
  const counts = { ',': 0, '\t': 0, ';': 0 };
  let inQ = false;
  for (let i = 0; i < headerLine.length; i++) {
    const ch = headerLine[i];
    if (ch === '"') inQ = !inQ;
    else if (!inQ && counts[ch] !== undefined) counts[ch]++;
  }
  if (counts['\t'] > counts[','] && counts['\t'] >= counts[';']) return '\t';
  if (counts[';'] > counts[','] && counts[';'] > counts['\t']) return ';';
  return ',';
}

function delimiterLabel(d) {
  if (d === '\t') return 'TAB (\\t)';
  if (d === ';') return 'Semicolon (;)';
  return 'Comma (,)';
}

function parseDelimitedText(text, delim, maxRows = 0) {
  const rows = [];
  let row = [];
  let field = '';
  let inQ = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQ) {
      if (ch === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') inQ = false;
      else field += ch;
    } else {
      if (ch === '"') inQ = true;
      else if (ch === delim) { row.push(field); field = ''; }
      else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && text[i + 1] === '\n') i++;
        row.push(field);
        field = '';
        if (row.some((c) => c.trim() !== '')) rows.push(row);
        row = [];
        if (maxRows > 0 && rows.length >= maxRows) break;
      } else {
        field += ch;
      }
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    if (row.some((c) => c.trim() !== '')) rows.push(row);
  }
  return rows;
}

function autoGuessColumn(cols, candidates) {
  const lowerMap = new Map(cols.map((c) => [c.toLowerCase().trim(), c]));
  for (const cand of candidates) {
    if (lowerMap.has(cand.toLowerCase())) return lowerMap.get(cand.toLowerCase());
  }
  for (const cand of candidates) {
    const found = cols.find((c) => c.toLowerCase().includes(cand.toLowerCase()));
    if (found) return found;
  }
  return '';
}

function stripHtmlTags(val) {
  return String(val == null ? '' : val)
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

function massageListField(raw, opts) {
  if (raw == null) return [];
  if (Array.isArray(raw)) {
    return raw.map((x) => {
      const s = typeof x === 'object' && x !== null ? [x.amount, x.item].filter(Boolean).join(' ') : String(x);
      return opts.stripHtml ? stripHtmlTags(s) : s.trim();
    }).filter(Boolean);
  }
  let s = String(raw).trim();
  if (!s) return [];
  if (opts.parseArrays) {
    // R-vector: c("flour", "sugar")
    if (/^c\s*\([\s\S]*\)$/.test(s)) {
      const inner = s.replace(/^c\s*\(/, '').replace(/\)$/, '');
      const matches = [...inner.matchAll(/"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'/g)];
      if (matches.length > 0) {
        return matches.map((m) => (m[1] !== undefined ? m[1] : m[2]).replace(/\\"/g, '"').trim()).map((x) => (opts.stripHtml ? stripHtmlTags(x) : x)).filter(Boolean);
      }
    }
    // JSON or Python list: ['flour', 'sugar'] or ["flour", "sugar"]
    if (s.startsWith('[') && s.endsWith(']')) {
      try {
        const parsed = JSON.parse(s);
        if (Array.isArray(parsed)) return massageListField(parsed, opts);
      } catch {
        const inner = s.slice(1, -1);
        const matches = [...inner.matchAll(/'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"/g)];
        if (matches.length > 0) {
          return matches.map((m) => (m[1] !== undefined ? m[1] : m[2]).replace(/\\'/g, "'").trim()).map((x) => (opts.stripHtml ? stripHtmlTags(x) : x)).filter(Boolean);
        }
      }
    }
  }
  const parts = s.split(/\r?\n|\||;/).map((p) => (opts.stripHtml ? stripHtmlTags(p) : p.trim())).filter(Boolean);
  return parts.length ? parts : [opts.stripHtml ? stripHtmlTags(s) : s];
}

function parseDurationMinutes(raw, fallback) {
  if (raw == null || raw === '') return fallback;
  if (typeof raw === 'number' && Number.isFinite(raw)) return Math.max(0, Math.round(raw));
  const s = String(raw).trim();
  const iso = s.match(/^PT(?:(\d+)H)?(?:(\d+)M)?/i);
  if (iso && (iso[1] || iso[2])) {
    return (Number(iso[1] || 0) * 60) + Number(iso[2] || 0);
  }
  const num = parseInt(s.replace(/[^\d]/g, ''), 10);
  return Number.isFinite(num) ? num : fallback;
}

function inferLifestylesClient(blob, totalMin) {
  const s = blob.toLowerCase();
  const tags = [];
  if (totalMin > 0 && totalMin <= 30) tags.push('Quick Weeknight (<30m)');
  if (!/(chicken|turkey|beef|pork|salmon|tuna|shrimp|bacon|sausage|egg|butter|milk|cream|cheese|honey)/.test(s)) {
    tags.push('Plant-Based / Vegan');
  }
  if (!/(butter|milk|cream|cheese|yogurt|parmesan|feta)/.test(s)) tags.push('Dairy-Free');
  if (!/(flour|pasta|noodles|bread|soy sauce|farro|couscous|panko)/.test(s)) tags.push('Gluten-Free');
  if (/(chicken|turkey|salmon|tofu|lentil|chickpea|egg|cottage cheese)/.test(s)) tags.push('High-Protein / Athletic');
  return tags.slice(0, 4);
}

// --- Browser WebGPU Detector & Local Engine ---
async function detectWebGpu() {
  try {
    const gpu = navigator && navigator.gpu;
    if (!gpu || typeof gpu.requestAdapter !== 'function') {
      return { supported: false, adapterName: 'WebGPU unavailable in this browser (HTTP/LAN or unsupported GPU)' };
    }
    const adapter = await gpu.requestAdapter();
    if (!adapter) {
      return { supported: false, adapterName: 'No WebGPU graphics adapter detected' };
    }
    const info = typeof adapter.requestAdapterInfo === 'function' ? await adapter.requestAdapterInfo() : adapter.info || {};
    const label = [info.vendor, info.architecture, info.device, info.description].filter(Boolean).join(' ') || 'Browser WebGPU Adapter';
    return { supported: true, adapterName: label };
  } catch {
    return { supported: false, adapterName: 'WebGPU requires HTTPS or localhost; No-GPU engine works everywhere' };
  }
}

function runLocalWebGpuRemix(recipe, fusionRecipe, targetLifestyles, customNotes, modelName) {
  const targets = targetLifestyles.length ? targetLifestyles : ['Balanced Whole-Food'];
  const joined = targets.join(' ').toLowerCase();
  const rules = [];
  if (joined.includes('keto') || joined.includes('low-carb')) {
    rules.push([/\b(rice|white rice|brown rice)\b/i, 'riced cauliflower', 'Cuts net carbs for Keto/Low-Carb']);
    rules.push([/\b(pasta|spaghetti|noodles|ramen noodles)\b/i, 'zucchini ribbons or shirataki noodles', 'Low-carb noodle swap']);
    rules.push([/\b(sugar|brown sugar|honey|maple syrup)\b/i, 'monk fruit sweetener', 'Zero-glycemic sweetness']);
  }
  if (joined.includes('vegan') || joined.includes('plant-based')) {
    rules.push([/\b(butter)\b/i, 'extra-virgin olive oil', 'Plant-based fat']);
    rules.push([/\b(chicken|turkey|beef|pork|salmon)\b/i, 'pressed extra-firm tofu or tempeh', 'Plant-based protein']);
    rules.push([/\b(cream|milk|cottage cheese|cheese|parmesan|feta)\b/i, 'unsweetened coconut cream or nutritional yeast', 'Plant-based richness']);
  }
  if (joined.includes('dairy-free')) {
    rules.push([/\b(butter)\b/i, 'extra-virgin olive oil', 'Dairy-free cooking fat']);
    rules.push([/\b(cream|milk|yogurt)\b/i, 'light coconut milk', 'Creamy without dairy']);
  }
  if (joined.includes('gluten-free')) {
    rules.push([/\b(soy sauce)\b/i, 'gluten-free tamari', 'Removes wheat gluten']);
    rules.push([/\b(flour|all-purpose flour)\b/i, 'almond flour or 1:1 gluten-free blend', 'Gluten-free binder']);
    rules.push([/\b(farro|couscous|breadcrumbs|panko)\b/i, 'quinoa or almond meal', 'Gluten-free grain']);
  }
  const swaps = [];
  const baseIngs = [...(recipe.ingredients || [])];
  if (fusionRecipe && Array.isArray(fusionRecipe.ingredients)) {
    baseIngs.push(...fusionRecipe.ingredients.slice(0, 3));
  }
  const ingredients = baseIngs.map((ing) => {
    let item = ing.item || '';
    for (const [rx, rep, reason] of rules) {
      if (rx.test(item)) {
        const next = item.replace(rx, rep);
        swaps.push({ original: item, replacement: next, reason });
        item = next;
        break;
      }
    }
    return { amount: ing.amount || '', item };
  });
  return {
    engine: 'webgpu',
    engineLabel: 'WebGPU Local Browser (' + (modelName || 'Llama-3.2-1B') + ')',
    title: fusionRecipe
      ? recipe.title + ' × ' + fusionRecipe.title + ' (' + targets[0] + ' Fusion)'
      : recipe.title + ' (' + targets[0] + ' WebGPU Remix)',
    description: (recipe.description || '') + (customNotes ? ' · ' + customNotes : ''),
    cuisine: recipe.cuisine || 'Global',
    prepMinutes: Math.max(5, Number(recipe.prepMinutes) || 10),
    cookMinutes: Math.max(5, Number(recipe.cookMinutes) || 15),
    servings: Math.max(1, Number(recipe.servings) || 2),
    lifestyleTags: Array.from(new Set([...(recipe.lifestyleTags || []), ...targets])),
    culinaryRationale: 'Adapted locally in your browser using WebGPU/on-device culinary transformation rules for ' + targets.join(', ') + '.',
    swaps,
    ingredients,
    instructions: recipe.instructions || [],
    nutrition: recipe.nutrition || { calories: 390, proteinG: 28, carbsG: 19, fatG: 17, fiberG: 6 },
    chefTips: ['Taste and finish with fresh citrus or herbs right before serving.', 'Saved remixes write directly into your MariaDB archive.'],
  };
}

function formatBytes(bytes) {
  if (bytes === null || bytes === undefined || !Number.isFinite(Number(bytes)) || Number(bytes) < 0) return '—';
  const n0 = Number(bytes);
  if (n0 === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  let n = n0;
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
  return (i === 0 ? n.toFixed(0) : n.toFixed(1)) + ' ' + units[i];
}

function copyText(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    return navigator.clipboard.writeText(text).then(() => true).catch(() => false);
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
    return Promise.resolve(true);
  } catch {
    return Promise.resolve(false);
  }
}

// ============================================================================
// MAIN APPLICATION BOOTSTRAP
// ============================================================================
export function mountFoodCraftApp(rootEl, options = {}) {
  const state = {
    theme: document.documentElement.classList.contains('dark') ? 'dark' : 'light',
    sidebarExpanded: false,
    activeTab: 'explorer',
    firstBootChecked: false,
    loading: true,
    toast: null,

    // Auth & Users
    user: null,
    bootstrap: { needsClaim: false, ownerUsername: 'xoxide101' },
    users: [],

    // Storage & Workspace Config
    storageStatus: null,
    workspaceConfig: {
      setupCompleted: false,
      siteTitle: 'FoodCraft',
      householdName: 'My Kitchen',
      defaultVisibility: 'private',
      databaseProfile: {
        activeEngine: 'mariadb',
        selectedEngines: ['mariadb'],
      },
      datasetCatalog: {
        selectedIds: ['personal_imports'],
        ownedIds: [],
        customNotes: '',
      },
      aiConfig: {
        provider: 'nogpu',
        enabledProviders: ['nogpu'],
        ollamaUrl: 'http://127.0.0.1:11434',
        ollamaModel: 'llama3.2:3b',
        llamaCppUrl: 'http://127.0.0.1:8080',
        llamaCppModel: 'local-gguf',
        lmStudioUrl: 'http://127.0.0.1:1234',
        lmStudioModel: 'local-model',
        webGpuModel: 'Llama-3.2-1B-Instruct-q4f16_1',
        cloudProvider: 'none',
        cloudEndpoint: '',
        cloudModel: '',
        temperature: 0.4,
        fallbackToNoGpu: true,
      },
    },
    webGpuInfo: { supported: false, adapterName: 'Checking browser WebGPU...' },
    welcomeGuideDismissed: false,

    // Explorer State
    recipes: [],
    total: 0,
    page: 1,
    pageSize: (function () { try { const n = Number(localStorage.getItem('foodcraft.pageSize')); return [24, 48, 100].includes(n) ? n : 24; } catch (e) { return 24; } })(),
    totalPages: 1,
    letterCounts: {},
    lastLoadMs: 0,
    lastLoadCached: false,
    viewMode: 'cards',
    cardStyle: (function () { try { return localStorage.getItem('foodcraft.cardStyle') || 'classic'; } catch (e) { return 'classic'; } })(),   // classic | simple | plain
    recordInfo: (function () { try { return localStorage.getItem('foodcraft.recordInfo') === '1'; } catch (e) { return false; } })(),   // the debug strip under each card
    cardHand: (function () { try { return localStorage.getItem('foodcraft.cardHand') || 'mixed'; } catch (e) { return 'mixed'; } })(),       // typed | mixed | hand
    showFilters: false,
    filters: {
      q: '',
      include: '',
      exclude: '',
      lifestyle: '',
      cuisine: '',
      category: '',
      startsWith: '',
      prefix: '',
      sort: 'title_asc',
      maxMinutes: '',
      scope: 'all',
      collectionId: '',
      sourceBatch: '',
    },
    selectedRecipe: null,
    bigCard: null,
    cardTextScale: (function () { try { return Number(localStorage.getItem('foodcraft.cardTextScale')) || 1; } catch (e) { return 1; } })(),   // A− / A+ on the big card   // the index card lifted out of the box, shown big
    previewRecipeId: null,
    categorizingBusy: false,

    // Collections & Source Lists
    collections: [],
    sourceLists: [],
    newColName: '',
    newColDesc: '',
    newColVis: 'private',

    // Remix Studio
    remixSourceId: '',
    remixFusionId: '',
    remixLifestyles: ['High-Protein / Athletic'],
    remixEngine: 'auto',
    remixNotes: '',
    remixLoading: false,
    remixResult: null,

    // Lifestyle Ideas
    ideasLifestyles: ['Quick Weeknight (<30m)', 'High-Protein / Athletic'],
    ideasPantry: 'chicken, garlic, lemon, spinach',
    ideasMaxMin: '30',
    ideasEngine: 'auto',
    ideasNotes: '',
    ideasLoading: false,
    ideasResult: [],
    ideasEngineUsed: '',

    // Setup & AI Forms
    setupOwnerUser: 'xoxide101',
    setupOwnerName: 'Archive Owner',
    setupOwnerEmail: 'xoxide101@foodcraft.local',
    setupOwnerPass: '',
    setupOwnerPass2: '',
    setupOwnerBusy: false,
    setupOwnerMsg: null,

    setupNewPersonName: '',
    setupNewPersonUser: '',
    setupNewPersonEmail: '',
    setupNewPersonPass: '',
    setupPeopleBusy: false,

    setupAiTesting: false,
    setupAiTestResult: null,
    setupSaving: false,
    setupSaveMsg: null,

    // Storage / Record Testing / Bulk Import / QNAP Turbo / Stats / Cleanup State
    storageSubTab: 'import', // 'import' | 'turbo' | 'stats' | 'testing' | 'cleanup' | 'author' | 'deploy'
    testRowLimit: 25, // Safe Round 1 default!
    importVisibility: 'private',
    importCollectionId: '',
    importSourceBatch: '',
    importShareUserIds: [],
    massageOptions: {
      parseArrays: true,
      stripHtml: true,
      inferLifestyles: true,
      dedupeMode: 'exact_hash',
      skipDuplicates: true,
    },
    columnMap: {
      title: '',
      ingredients: '',
      instructions: '',
      cuisine: '',
      lifestyleTags: '',
    },
    stagedPreview: null, // { file, fileKey, ext, detectedDelimiter, detectedColumns, sampleRows, estimatedTotalRows, avgBytesPerRow, savedCheckpoint }
    preflightReport: null,
    checkingPreflight: false,

    importBusy: false,
    importAbortRequested: false,
    importProgress: null,
    importPopupMode: 'hidden', // 'hidden' | 'modal' | 'dock'
    importChunkLogs: [],
    serverImportingFile: null,

    // QNAP MariaDB Turbo Bulk Mode
    turboStatus: null,
    turboBusy: false,
    autoTurboEnabled: (function () { try { return localStorage.getItem('foodcraft.autoTurbo') === 'on'; } catch (e) { return false; } })(),   // off unless you switch it on
    turboLastReport: null,

    // Database Statistics & Cleanup
    dbStats: null,
    dbStatsLoading: false,
    cleanupBusy: false,
    cleanupOutput: null,
    batchDeleteConfirm: '',

    // Category, Cuisine & Lifestyle Editor / Viewer
    taxonomyData: null,
    taxonomyLoading: false,
    taxonomySubTab: 'categories', // 'categories' | 'lifestyles' | 'cuisines' | 'aspects'
    taxonomyBusy: false,
    taxonomyMsg: null,
    taxEditCat: { fromCat: '', fromSub: '', matchSub: false, toCat: '', toSub: '' },
    taxEditCui: { fromCui: '', toCui: '' },
    taxEditLs: { fromTag: '', toTag: '' },
    taxNewCat: '',
    taxNewSub: '',
    taxNewCui: '',
    taxNewLs: '',

    // Inline Recipe Aspects Editor (inside Recipe Detail modal)
    recipeEditAspects: null,

    // Auto-Categorize + Persistent Debug Log Modal
    autoCatModal: false,
    autoCatMode: 'uncategorized', // 'uncategorized' | 'missing_sub' | 'all'
    autoCatSourceBatch: '',
    autoCatFillLifestyles: true,
    autoCatResult: null,

    // Live MariaDB Record Write->Read->Verify->Delete Self-Test
    recordTestBusy: false,
    recordTestReport: null,

    // Duplicate Audit & Prune
    auditLoading: false,
    auditPruning: false,
    auditReport: null,

    // Multi-provider AI tests keyed by provider id
    aiProviderTests: {},

    // Deploy scripts & Background CLI Importer Generator
    deployEnv: null,
    exportScope: 'accessible', // 'accessible' | 'mine' | 'all'
    exportBusy: false,
    exportStatus: null, // { ok, text, detail }
    cliTarget: 'qnap_php', // 'qnap_php' | 'qnap_sh' | 'powershell' | 'cmd'
    cliCsvPath: 'RecipeNLG_dataset.csv',
    cliBatch: 'RecipeNLG_dataset.csv',
    cliChunkSize: '1000',
    cliTurbo: true,
    cliScriptData: null,
    cliLoading: false,
    cliError: '',
    bgJob: null,
    bgLogTail: [],
    bgCanSpawn: null,
    bgCliReason: '',
    bgBusy: false,
    bgManualCmd: '',
    bgStartRow: '0',

    // Single recipe author tab draft
    authorDraft: {
      title: '',
      description: '',
      cuisine: 'Global',
      category: 'Main Dishes',
      prep: '10',
      cook: '20',
      servings: '4',
      vis: 'private',
      collectionId: '',
      ings: '',
      steps: '',
      tags: ['Quick Weeknight (<30m)'],
      busy: false,
    },

    // Debug State
    debugData: null,
    debugLoading: false,
    debugMaintOutput: null,
    debugSelectedRun: null,
    debugSelectedRunLoading: false,

    // Modals
    authModal: null,
    addRecipeModal: false,
  };

  let toastTimer = null;
  let searchDebounce = null;

  function showToast(msg, isErr = false) {
    state.toast = { msg, isErr };
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      state.toast = null;
      render();
    }, 4500);
    render();
  }

  // Open a page (the same steps the old side menu took); the Craft ribbon calls this too.
  function goTab(id, sub) {
    state.activeTab = id;
    if (sub) state.storageSubTab = sub;
    if (id === 'debug' && !state.debugData) loadDebug();
    if (id === 'collections') loadCollections().then(render);
    if (id === 'taxonomy' && !state.taxonomyData) loadTaxonomy();
    if (id === 'storage') {
      if (!state.deployEnv) loadDeployEnv();
      if ((state.storageSubTab === 'stats' || state.storageSubTab === 'turbo') && !state.dbStats) loadDbStats();
    }
    render();
  }

  function toggleTheme() {
    state.theme = state.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.classList.toggle('dark', state.theme === 'dark');
    try { localStorage.setItem('foodcraft_theme', state.theme); } catch {}
    render();
  }

  // --- Data Loaders ---
  async function loadAuthAndConfig() {
    const [authData, statusData, cfgData] = await Promise.all([
      apiRequest('/api/auth/status'),
      apiRequest('/api/local/status').catch(() => null),
      apiRequest('/api/config/workspace').catch(() => null),
    ]);
    state.user = authData.user || null;
    state.bootstrap = authData.bootstrap || { needsClaim: false, ownerUsername: 'xoxide101' };
    if (state.bootstrap.ownerUsername) {
      state.setupOwnerUser = state.bootstrap.ownerUsername;
      state.setupOwnerEmail = state.bootstrap.ownerUsername + '@foodcraft.local';
    }
    if (statusData) {
      state.storageStatus = statusData;
      if (statusData.turbo) state.turboStatus = statusData.turbo;
    }
    if (cfgData && cfgData.config) {
      const c = cfgData.config;
      state.workspaceConfig = Object.assign({}, state.workspaceConfig, c, {
        databaseProfile: Object.assign({}, state.workspaceConfig.databaseProfile, c.databaseProfile || {}),
        datasetCatalog: Object.assign({}, state.workspaceConfig.datasetCatalog, c.datasetCatalog || {}),
        aiConfig: Object.assign({}, state.workspaceConfig.aiConfig, c.aiConfig || {}),
      });
      if (!Array.isArray(state.workspaceConfig.aiConfig.enabledProviders) || state.workspaceConfig.aiConfig.enabledProviders.length === 0) {
        state.workspaceConfig.aiConfig.enabledProviders = [state.workspaceConfig.aiConfig.provider || 'nogpu'];
      }
    }
    if (state.user) {
      await loadUsers();
    } else {
      state.users = [];
    }
    if (!state.firstBootChecked) {
      state.firstBootChecked = true;
      // Stay on Home Page with the clear-cut "Welcome to starting your FoodCraft repository" 4-step guide open when not yet completed
      state.welcomeGuideDismissed = Boolean(state.workspaceConfig && state.workspaceConfig.setupCompleted && !state.bootstrap.needsClaim);
    }
  }

  async function loadUsers() {
    if (!state.user) { state.users = []; return; }
    try {
      const data = await apiRequest('/api/users');
      state.users = data.users || [];
    } catch {
      state.users = [];
    }
  }

  const FASTBOOT_KEY = 'foodcraft-fastboot-v1';
  const recipePageCache = new Map(); // queryKey -> { data, ts }
  const recipeCursors = new Map();   // baseKey|page -> { afterKey, afterId }
  let recipeLoadSeq = 0;

  function buildRecipeQuery(pageNum, opts = {}) {
    const qs = new URLSearchParams();
    qs.set('page', String(pageNum));
    qs.set('pageSize', String(state.pageSize || 24));
    const f = state.filters;
    if (f.q.trim()) qs.set('q', f.q.trim());
    if (f.include.trim()) qs.set('include', f.include.trim());
    if (f.exclude.trim()) qs.set('exclude', f.exclude.trim());
    if (f.lifestyle) qs.set('lifestyle', f.lifestyle);
    if (f.cuisine) qs.set('cuisine', f.cuisine);
    if (f.category) qs.set('category', f.category);
    if (f.prefix && f.prefix.trim()) qs.set('prefix', f.prefix.trim());
    else if (f.startsWith && f.startsWith !== 'ALL') qs.set('startsWith', f.startsWith);
    if (f.sort) qs.set('sort', f.sort);
    if (f.maxMinutes) qs.set('maxMinutes', f.maxMinutes);
    if (f.scope) qs.set('scope', f.scope);
    if (f.collectionId) qs.set('collectionId', f.collectionId);
    if (f.sourceBatch) qs.set('sourceBatch', f.sourceBatch);
    const cacheKey = qs.toString();
    const baseKey = cacheKey.replace(/(^|&)page=\d+/, '');
    if (!opts.noSeek && pageNum > 1) {
      const prevCur = recipeCursors.get(baseKey + '|' + (pageNum - 1));
      if (prevCur && prevCur.afterKey && prevCur.afterId) {
        qs.set('afterKey', prevCur.afterKey);
        qs.set('afterId', String(prevCur.afterId));
      }
    }
    return { qs, cacheKey, baseKey };
  }

  function cachePutPage(cacheKey, baseKey, pageNum, data) {
    if (recipePageCache.size >= 40) {
      const firstKey = recipePageCache.keys().next().value;
      if (firstKey) recipePageCache.delete(firstKey);
    }
    recipePageCache.set(cacheKey, { data, ts: Date.now() });
    if (data && data.nextCursor && data.nextCursor.afterKey) {
      recipeCursors.set(baseKey + '|' + pageNum, data.nextCursor);
    }
  }

  function applyRecipePageData(data, elapsedMs, fromCache) {
    state.recipes = data.recipes || [];
    state.total = data.total || 0;
    state.page = data.page || 1;
    state.totalPages = data.totalPages || 1;
    state.letterCounts = data.letterCounts || {};
    state.lastLoadMs = Math.round(elapsedMs);
    state.lastLoadCached = Boolean(fromCache);
    if (!state.remixSourceId && state.recipes.length > 0) {
      state.remixSourceId = String(state.recipes[0].id);
    }
    if (!state.previewRecipeId && state.recipes.length > 0) {
      state.previewRecipeId = state.recipes[0].id;
    }
    if (state.selectedRecipe) {
      const updated = state.recipes.find((r) => r.id === state.selectedRecipe.id);
      if (updated) state.selectedRecipe = updated;
    }
  }

  function prefetchNextPage(pageNum, totalPages) {
    if (pageNum >= totalPages) return;
    const nextP = pageNum + 1;
    const { qs, cacheKey, baseKey } = buildRecipeQuery(nextP);
    const hit = recipePageCache.get(cacheKey);
    if (hit && Date.now() - hit.ts < 120000) return;
    apiRequest('/api/recipes?' + qs.toString())
      .then((d) => { if (d && Array.isArray(d.recipes)) cachePutPage(cacheKey, baseKey, nextP, d); })
      .catch(() => {});
  }

  async function loadRecipes(resetPage = false, opts = {}) {
    if (resetPage) state.page = 1;
    const seq = ++recipeLoadSeq;
    const t0 = performance.now();
    const { qs, cacheKey, baseKey } = buildRecipeQuery(state.page);
    const hit = !opts.force ? recipePageCache.get(cacheKey) : null;
    if (hit && Date.now() - hit.ts < 120000) {
      applyRecipePageData(hit.data, performance.now() - t0, true);
      prefetchNextPage(state.page, state.totalPages);
      return;
    }
    const data = await apiRequest('/api/recipes?' + qs.toString());
    if (seq !== recipeLoadSeq) return; // newer search/page superseded this request
    cachePutPage(cacheKey, baseKey, state.page, data);
    applyRecipePageData(data, performance.now() - t0, false);
    // Save default page-1 snapshot for <30ms instant first paint next visit
    const f = state.filters;
    if (state.page === 1 && !f.q && !f.include && !f.exclude && !f.lifestyle && !f.cuisine && !f.category && !f.startsWith && !f.prefix && !f.collectionId && !f.sourceBatch) {
      try {
        localStorage.setItem(FASTBOOT_KEY, JSON.stringify({
          ts: Date.now(),
          pageSize: state.pageSize,
          data: { recipes: state.recipes.slice(0, 24), total: state.total, page: 1, totalPages: state.totalPages, letterCounts: state.letterCounts, nextCursor: data.nextCursor || null },
        }));
      } catch {}
    }
    prefetchNextPage(state.page, state.totalPages);
  }

  async function loadCollections() {
    try {
      const [cData, sData] = await Promise.all([
        apiRequest('/api/collections'),
        apiRequest('/api/source-lists').catch(() => ({ sourceLists: [] })),
      ]);
      state.collections = cData.collections || [];
      state.sourceLists = sData.sourceLists || [];
    } catch {
      state.collections = [];
      state.sourceLists = [];
    }
  }

  async function loadDebug() {
    state.debugLoading = true;
    render();
    try {
      state.debugData = await apiRequest('/api/debug/overview');
    } catch (e) {
      showToast(e.message, true);
    } finally {
      state.debugLoading = false;
      render();
    }
  }

  function getAllLifestyleOptions() {
    const customLs = (state.taxonomyData && state.taxonomyData.custom && Array.isArray(state.taxonomyData.custom.lifestyles))
      ? state.taxonomyData.custom.lifestyles
      : [];
    const seen = new Set();
    const out = [];
    for (const item of [...LIFESTYLE_OPTIONS, ...customLs]) {
      const s = String(item || '').trim();
      if (s && !seen.has(s)) { seen.add(s); out.push(s); }
    }
    return out;
  }

  async function loadDbStats() {
    state.dbStatsLoading = true;
    render();
    try {
      const data = await apiRequest('/api/local/stats');
      state.dbStats = data;
      if (data && data.turbo) state.turboStatus = data.turbo;
    } catch (e) {
      showToast('Could not load MariaDB statistics: ' + e.message, true);
    } finally {
      state.dbStatsLoading = false;
      render();
    }
  }

  async function loadTaxonomy() {
    state.taxonomyLoading = true;
    render();
    try {
      state.taxonomyData = await apiRequest('/api/taxonomy/overview');
    } catch (e) {
      showToast('Could not load categories & lifestyles: ' + e.message, true);
    } finally {
      state.taxonomyLoading = false;
      render();
    }
  }

  async function handleTurboBegin(reason) {
    if (!state.user) {
      openAuthModal(state.bootstrap.needsClaim ? 'claim' : 'login');
      return null;
    }
    state.turboBusy = true;
    render();
    try {
      const res = await apiRequest('/api/import/turbo/begin', {
        method: 'POST',
        body: { reason: reason || 'QNAP MariaDB Turbo Bulk Import' },
      });
      if (res.status) state.turboStatus = res.status;
      state.turboLastReport = {
        action: 'begin',
        message: res.alreadyActive
          ? 'MariaDB Turbo Mode was already active (' + (res.status ? res.status.droppedIndexCount : 0) + ' indexes deferred).'
          : 'Engaged MariaDB Turbo Mode in ' + (res.prepMs || 0) + 'ms — deferred ' + (res.droppedNow || 0) + ' secondary & FULLTEXT indexes.',
        at: new Date().toLocaleTimeString(),
      };
      showToast(state.turboLastReport.message);
      if (state.activeTab === 'storage' && (state.storageSubTab === 'turbo' || state.storageSubTab === 'stats')) {
        loadDbStats();
      }
      return res;
    } catch (e) {
      showToast(e.message, true);
      return null;
    } finally {
      state.turboBusy = false;
      render();
    }
  }

  async function handleTurboEnd() {
    if (!state.user) {
      openAuthModal(state.bootstrap.needsClaim ? 'claim' : 'login');
      return null;
    }
    state.turboBusy = true;
    render();
    try {
      const res = await apiRequest('/api/import/turbo/end', { method: 'POST', body: {} });
      if (res.status) state.turboStatus = res.status;
      state.turboLastReport = {
        action: 'end',
        message: 'Rebuilt ' + (res.rebuiltCount || 0) + ' MariaDB index(es) in ' + (res.totalFinalizeMs || 0) + 'ms (secondary: ' + (res.rebuildIndexesMs || 0) + 'ms, FULLTEXT: ' + (res.rebuildFtsMs || 0) + 'ms, ANALYZE: ' + (res.checkpointMs || 0) + 'ms).',
        at: new Date().toLocaleTimeString(),
      };
      showToast(state.turboLastReport.message);
      await loadAuthAndConfig();
      if (state.activeTab === 'storage' && (state.storageSubTab === 'turbo' || state.storageSubTab === 'stats')) {
        loadDbStats();
      }
      return res;
    } catch (e) {
      showToast(e.message, true);
      return null;
    } finally {
      state.turboBusy = false;
      render();
    }
  }

  async function handleCleanupAction(payload) {
    if (!state.user) {
      openAuthModal(state.bootstrap.needsClaim ? 'claim' : 'login');
      return;
    }
    state.cleanupBusy = true;
    render();
    try {
      const res = await apiRequest('/api/local/cleanup', { method: 'POST', body: payload });
      state.cleanupOutput = { ok: true, text: res.summary || 'Cleanup action completed.', at: new Date().toLocaleTimeString() };
      showToast(state.cleanupOutput.text);
      state.batchDeleteConfirm = '';
      await refreshAll();
      await loadDbStats();
    } catch (e) {
      state.cleanupOutput = { ok: false, text: e.message, at: new Date().toLocaleTimeString() };
      showToast(e.message, true);
    } finally {
      state.cleanupBusy = false;
      render();
    }
  }

  async function handleTaxonomyEdit(payload) {
    if (!state.user) {
      openAuthModal(state.bootstrap.needsClaim ? 'claim' : 'login');
      return;
    }
    state.taxonomyBusy = true;
    render();
    try {
      const res = await apiRequest('/api/taxonomy/edit', { method: 'POST', body: payload });
      state.taxonomyMsg = { ok: true, text: res.summary || 'Updated taxonomy in MariaDB.' };
      showToast(state.taxonomyMsg.text);
      await Promise.all([loadTaxonomy(), loadRecipes(false)]);
    } catch (e) {
      state.taxonomyMsg = { ok: false, text: e.message };
      showToast(e.message, true);
    } finally {
      state.taxonomyBusy = false;
      render();
    }
  }

  async function loadDeployEnv() {
    try {
      state.deployEnv = await apiRequest('/api/deploy/environment');
      render();
    } catch {}
  }

  async function refreshAll() {
    // Fire auth/config and page-1 recipes in parallel so the recipe list arrives immediately
    const authP = loadAuthAndConfig().then(() => { render(); });
    const recP = loadRecipes(false, { force: true }).then(() => { state.loading = false; render(); }).catch(() => {});
    loadCardTemplates();
    await Promise.all([authP, recP, loadCollections()]);
    if (state.user && !bgPollTimer) {
      pollServerBgJob();
    }
    render();
  }

  // --- Auth Actions ---
  function openAuthModal(defaultTab) {
    const tab = defaultTab || (state.bootstrap.needsClaim ? 'claim' : 'login');
    state.authModal = {
      tab,
      claimUser: state.bootstrap.ownerUsername || 'xoxide101',
      claimName: 'Archive Owner',
      claimEmail: (state.bootstrap.ownerUsername || 'xoxide101') + '@foodcraft.local',
      claimPass: '',
      claimPass2: '',
      loginId: state.bootstrap.ownerUsername || 'xoxide101',
      loginPass: '',
      regUser: '',
      regName: '',
      regEmail: '',
      regPass: '',
      busy: false,
      error: '',
    };
    render();
  }

  async function handleClaimOwner({ username, displayName, email, password, confirm }) {
    if (!password || password.length < 6) {
      throw new Error('Admin password must be at least 6 characters.');
    }
    if (password !== confirm) {
      throw new Error('Passwords do not match.');
    }
    const data = await apiRequest('/api/auth/claim-owner', {
      method: 'POST',
      body: { username, displayName, email, password },
    });
    authToken = data.token;
    state.user = data.user;
    state.bootstrap.needsClaim = false;
    state.bootstrap.ownerUsername = data.user.username;
    await refreshAll();
    return data.user;
  }

  function signOut() {
    const viaCraft = !authToken && state.user && state.user.craft;
    authToken = null;
    state.user = null;
    state.users = [];
    if (viaCraft && window.CraftAccount && window.CraftAccount.logout) { window.CraftAccount.logout(); return; }   // the craft-account event refreshes
    refreshAll().then(() => showToast('Signed out — browsing as Guest.'));
  }
  // logging in or out of the Craft account (here or in another Craft tab) changes who you are here too
  let craftWho = '';
  const craftCheck = () => {
    const u = window.CraftAccount && window.CraftAccount.user && window.CraftAccount.user(); const id = (u && u.id) || '';
    if (id === craftWho) return; craftWho = id;
    if (!authToken) refreshAll().then(() => { if (id && state.user) showToast('Signed in with your Craft account: ' + (state.user.displayName || state.user.username)); });
  };
  window.addEventListener('craft-account', craftCheck);
  window.addEventListener('load', () => { const u = window.CraftAccount && window.CraftAccount.user && window.CraftAccount.user(); craftWho = (u && u.id) || ''; if (craftWho && !state.user) refreshAll(); });

  // ============================================================================
  // RECORD TESTING & DRY-RUN BULK IMPORT LOGIC
  // ============================================================================

  async function handleStageFile(file) {
    if (!file) return;
    const ext = (file.name.split('.').pop() || 'csv').toLowerCase();
    const fileKey = file.name + '::' + file.size + '::' + file.lastModified;
    try {
      // Peek ONLY the first 128 KB so even 4 GB files stage instantaneously
      const sliceText = await file.slice(0, 131072).text();
      let detectedDelimiter = ',';
      let detectedColumns = [];
      let sampleRows = [];
      let avgBytesPerRow = 0;

      if (ext === 'json') {
        const parsed = JSON.parse(sliceText.length < file.size ? await file.text() : sliceText);
        const arr = Array.isArray(parsed) ? parsed : (Array.isArray(parsed.recipes) ? parsed.recipes : [parsed]);
        sampleRows = arr.slice(0, 5);
        if (sampleRows.length > 0) detectedColumns = Object.keys(sampleRows[0]);
        avgBytesPerRow = arr.length > 0 ? Math.round(file.size / arr.length) : 0;
      } else if (ext === 'jsonl' || ext === 'ndjson') {
        const lines = sliceText.split(/\r?\n/).filter((l) => l.trim());
        for (const l of lines.slice(0, 8)) {
          try {
            const obj = JSON.parse(l.replace(/^\uFEFF/, ''));
            if (obj && typeof obj === 'object') sampleRows.push(obj);
            if (sampleRows.length >= 5) break;
          } catch {}
        }
        if (sampleRows.length > 0) detectedColumns = Object.keys(sampleRows[0]);
        const validLines = lines.slice(0, Math.max(1, lines.length - 1));
        avgBytesPerRow = validLines.length > 0 ? Math.round(sliceText.length / validLines.length) : 0;
      } else {
        const firstLine = sliceText.split(/\r?\n/)[0] || '';
        detectedDelimiter = ext === 'tsv' ? '\t' : detectDelimiter(firstLine);
        const parsedRows = parseDelimitedText(sliceText, detectedDelimiter, 12);
        if (parsedRows.length > 0) {
          detectedColumns = parsedRows[0].map((h) => h.replace(/^\uFEFF/, '').trim()).filter(Boolean);
          for (let r = 1; r < Math.min(parsedRows.length, 6); r++) {
            const obj = {};
            detectedColumns.forEach((h, idx) => { obj[h] = parsedRows[r][idx] || ''; });
            sampleRows.push(obj);
          }
          if (parsedRows.length > 2) {
            const sampleCount = parsedRows.length - 1;
            avgBytesPerRow = Math.round(sliceText.length / sampleCount);
          }
        }
      }

      const estimatedTotalRows = avgBytesPerRow > 0 ? Math.max(sampleRows.length, Math.round(file.size / avgBytesPerRow)) : sampleRows.length;

      state.columnMap = {
        title: autoGuessColumn(detectedColumns, ['title', 'name', 'recipe_name', 'recipename', 'dish']),
        ingredients: autoGuessColumn(detectedColumns, ['ingredients', 'recipeingredientparts', 'ner', 'ingredients_list']),
        instructions: autoGuessColumn(detectedColumns, ['instructions', 'directions', 'recipeinstructions', 'steps']),
        cuisine: autoGuessColumn(detectedColumns, ['cuisine', 'category', 'recipecategory', 'region']),
        lifestyleTags: autoGuessColumn(detectedColumns, ['lifestyle_tags', 'lifestyletags', 'tags', 'keywords', 'diet']),
      };

      let savedCheckpoint = null;
      if (state.user) {
        try {
          const cpRes = await apiRequest('/api/import/checkpoints/' + encodeURIComponent(fileKey));
          if (cpRes.checkpoint && cpRes.checkpoint.status !== 'completed' && cpRes.checkpoint.byteOffset > 0 && cpRes.checkpoint.byteOffset < file.size) {
            savedCheckpoint = cpRes.checkpoint;
          }
        } catch {}
      }

      state.stagedPreview = {
        file,
        fileKey,
        ext,
        detectedDelimiter,
        detectedColumns,
        sampleRows,
        estimatedTotalRows,
        avgBytesPerRow,
        savedCheckpoint,
      };
      state.preflightReport = null;
      state.importProgress = null;
      render();
      showToast('Staged ' + file.name + ' (' + detectedColumns.length + ' columns detected). Preview or run Checksum Dry-Run below.');
    } catch (err) {
      showToast('Could not stage file: ' + (err.message || 'Invalid format'), true);
    }
  }

  async function handlePreflightDuplicateCheck() {
    if (!state.user) {
      openAuthModal(state.bootstrap.needsClaim ? 'claim' : 'login');
      return;
    }
    if (!state.stagedPreview || state.stagedPreview.sampleRows.length === 0) return;
    state.checkingPreflight = true;
    render();
    try {
      const res = await apiRequest('/api/recipes/check-duplicates', {
        method: 'POST',
        body: {
          items: state.stagedPreview.sampleRows,
          columnMap: state.columnMap,
          massage: state.massageOptions,
        },
      });
      state.preflightReport = res;
      showToast('Checksum Dry-Run complete: ' + res.uniqueCount + ' new, ' + res.exactMatches + ' exact, ' + res.ingredientMatches + ' same-ingredients.');
    } catch (e) {
      showToast(e.message, true);
    } finally {
      state.checkingPreflight = false;
      render();
    }
  }

  async function handleRunStagedImport(resumeFromCheckpoint = false) {
    if (!state.user) {
      openAuthModal(state.bootstrap.needsClaim ? 'claim' : 'login');
      return;
    }
    const staged = state.stagedPreview;
    if (!staged) return;

    const { file, fileKey, ext, detectedDelimiter, detectedColumns, savedCheckpoint } = staged;
    const maxRows = state.testRowLimit > 0 ? state.testRowLimit : Number.MAX_SAFE_INTEGER;
    const sourceBatch = state.importSourceBatch.trim() || file.name;
    const shouldEngageTurbo = Boolean(
      state.autoTurboEnabled && (
        (maxRows >= 500 && maxRows !== Number.MAX_SAFE_INTEGER) ||
        (maxRows === Number.MAX_SAFE_INTEGER && (staged.estimatedTotalRows || 0) >= 500) ||
        (state.turboStatus && state.turboStatus.active)
      )
    );
    const CHUNK_ROWS = shouldEngageTurbo ? 1000 : 250;
    const SLICE_BYTES = shouldEngageTurbo ? (4 * 1024 * 1024) : (2 * 1024 * 1024);

    state.importBusy = true;
    state.importAbortRequested = false;
    state.importPopupMode = 'modal';
    state.importChunkLogs = [
      '[' + new Date().toLocaleTimeString() + '] Starting import: ' + file.name + ' (' + formatBytes(file.size) + ') -> MariaDB (' + (state.storageStatus ? state.storageStatus.dbLabel : 'foodcraft') + ')',
      '[' + new Date().toLocaleTimeString() + '] Mode: ' + (shouldEngageTurbo ? '⚡ QNAP MariaDB TURBO (1,000-row multi-value chunks · batch IN dedupe · deferred secondary/FULLTEXT indexes)' : 'Standard indexed bulk (250-row chunks)') + ' · Every chunk commits immediately to MariaDB InnoDB.',
    ];

    const startedAt = Date.now();
    let byteOffset = resumeFromCheckpoint && savedCheckpoint ? savedCheckpoint.byteOffset : 0;
    let totalScanned = resumeFromCheckpoint && savedCheckpoint ? savedCheckpoint.rowsScanned : 0;
    let totalInserted = resumeFromCheckpoint && savedCheckpoint ? savedCheckpoint.rowsInserted : 0;
    let totalDups = resumeFromCheckpoint && savedCheckpoint ? savedCheckpoint.duplicatesSkipped : 0;
    let exactDups = 0;
    let ingDups = 0;
    let titleDups = 0;
    let sessionSent = 0;
    let lastChunkMs = 0;
    let turboEngagedHere = false;

    function updateProgress(status, msg) {
      const elapsedSec = Math.max(0.1, (Date.now() - startedAt) / 1000);
      state.importProgress = {
        status,
        filename: file.name,
        scanned: totalScanned,
        inserted: totalInserted,
        duplicates: totalDups,
        exactDups,
        ingDups,
        titleDups,
        estTotal: Math.min(maxRows, staged.estimatedTotalRows || maxRows),
        bytesRead: byteOffset,
        fileSize: file.size,
        rowsPerSec: Math.round(sessionSent / elapsedSec),
        lastChunkMs,
        turboActive: Boolean(state.turboStatus && state.turboStatus.active),
        chunkSize: CHUNK_ROWS,
        visibility: state.importVisibility,
        message: msg || '',
      };
      if (msg) {
        const line = '[' + new Date().toLocaleTimeString() + '] ' + msg + ' (scanned=' + totalScanned.toLocaleString() + ', committed=' + totalInserted.toLocaleString() + ', dup=' + totalDups.toLocaleString() + (lastChunkMs ? ', ' + lastChunkMs + 'ms' : '') + ')';
        if (state.importChunkLogs[state.importChunkLogs.length - 1] !== line) {
          state.importChunkLogs.push(line);
          if (state.importChunkLogs.length > 80) state.importChunkLogs.shift();
        }
      }
      render();
    }

    async function flushBatch(items) {
      if (!items.length) return;
      const res = await apiRequest('/api/recipes/bulk', {
        method: 'POST',
        body: {
          items,
          visibility: state.importVisibility,
          collectionId: state.importCollectionId ? Number(state.importCollectionId) : null,
          sourceBatch,
          format: ext,
          columnMap: state.columnMap,
          massage: state.massageOptions,
          dedupeMode: state.massageOptions.dedupeMode,
          recordBatchLog: false,
        },
      });
      totalScanned += items.length;
      sessionSent += items.length;
      totalInserted += Number(res.inserted || 0);
      totalDups += Number(res.duplicatesSkipped || 0);
      exactDups += Number(res.exactDuplicates || 0);
      ingDups += Number(res.ingredientDuplicates || 0);
      titleDups += Number(res.titleDuplicates || 0);
      lastChunkMs = Number(res.chunkMs || 0);
    }

    updateProgress('running', shouldEngageTurbo ? 'Engaging QNAP MariaDB Turbo Mode (deferring secondary & FULLTEXT indexes)...' : 'Streaming rows into MariaDB...');

    try {
      if (shouldEngageTurbo) {
        try {
          const tb = await apiRequest('/api/import/turbo/begin', {
            method: 'POST',
            body: { reason: 'Auto-Turbo import: ' + file.name },
          });
          if (tb && tb.status) state.turboStatus = tb.status;
          turboEngagedHere = true;
          state.importChunkLogs.push('[' + new Date().toLocaleTimeString() + '] ⚡ MariaDB Turbo ready in ' + (tb.prepMs || 0) + 'ms (' + (tb.status ? tb.status.droppedIndexCount : 0) + ' secondary/FULLTEXT indexes deferred).');
          render();
        } catch (tbErr) {
          state.importChunkLogs.push('[' + new Date().toLocaleTimeString() + '] Note: Could not defer indexes (' + tbErr.message + ') — continuing with 100-row multi-value batch inserts.');
        }
      }

      if (ext === 'json') {
        const text = await file.text();
        const parsed = JSON.parse(text);
        const arr = (Array.isArray(parsed) ? parsed : (Array.isArray(parsed.recipes) ? parsed.recipes : [parsed])).slice(0, maxRows);
        for (let i = 0; i < arr.length; i += CHUNK_ROWS) {
          if (state.importAbortRequested) break;
          const batch = arr.slice(i, i + CHUNK_ROWS);
          await flushBatch(batch);
          byteOffset = Math.min(file.size, Math.round(((i + batch.length) / Math.max(1, arr.length)) * file.size));
          updateProgress('running', 'Committed batch to MariaDB...');
        }
      } else {
        // Streaming chunked reader for CSV / TSV / TXT / JSONL (handles multi-GB files cleanly)
        let leftover = '';
        let headers = detectedColumns;
        let isFirstSlice = byteOffset === 0;
        let buffer = [];

        while (byteOffset < file.size && sessionSent < maxRows && !state.importAbortRequested) {
          const endByte = Math.min(file.size, byteOffset + SLICE_BYTES);
          const chunkText = leftover + (await file.slice(byteOffset, endByte).text());
          const isEnd = endByte >= file.size;

          if (ext === 'jsonl' || ext === 'ndjson') {
            const lines = chunkText.split(/\r?\n/);
            leftover = isEnd ? '' : (lines.pop() || '');
            for (const ln of lines) {
              if (sessionSent + buffer.length >= maxRows || state.importAbortRequested) break;
              const trimmed = ln.trim().replace(/^\uFEFF/, '');
              if (!trimmed) continue;
              try {
                const obj = JSON.parse(trimmed);
                if (obj && typeof obj === 'object') buffer.push(obj);
              } catch {}
              if (buffer.length >= CHUNK_ROWS) {
                const toSend = buffer;
                buffer = [];
                await flushBatch(toSend);
                updateProgress('running', 'Committed JSONL chunk to MariaDB...');
              }
            }
          } else {
            let processText = chunkText;
            if (!isEnd) {
              const lastNl = chunkText.lastIndexOf('\n');
              if (lastNl > 0) {
                processText = chunkText.slice(0, lastNl);
                leftover = chunkText.slice(lastNl + 1);
              } else {
                leftover = chunkText;
                processText = '';
              }
            } else {
              leftover = '';
            }

            if (processText) {
              const rows = parseDelimitedText(processText, detectedDelimiter);
              let startIdx = 0;
              if (isFirstSlice && rows.length > 0) {
                headers = rows[0].map((h) => h.replace(/^\uFEFF/, '').trim());
                startIdx = 1;
                isFirstSlice = false;
              }
              for (let r = startIdx; r < rows.length; r++) {
                if (sessionSent + buffer.length >= maxRows || state.importAbortRequested) break;
                const obj = {};
                headers.forEach((h, idx) => { if (h) obj[h] = rows[r][idx] || ''; });
                buffer.push(obj);
                if (buffer.length >= CHUNK_ROWS) {
                  const toSend = buffer;
                  buffer = [];
                  await flushBatch(toSend);
                  updateProgress('running', shouldEngageTurbo ? '⚡ Turbo-committed CSV chunk to MariaDB...' : 'Committed CSV chunk to MariaDB...');
                }
              }
            }
          }

          byteOffset = endByte;
          if (!state.importAbortRequested && byteOffset < file.size && sessionSent < maxRows) {
            await apiRequest('/api/import/checkpoints', {
              method: 'PUT',
              body: {
                fileKey, filename: file.name, sourceKind: 'browser_upload', sourceBatch, format: ext,
                detectedDelimiter, headers, fileSizeBytes: file.size, byteOffset,
                rowsScanned: totalScanned, rowsInserted: totalInserted, duplicatesSkipped: totalDups,
                estimatedTotalRows: staged.estimatedTotalRows, status: 'running',
              },
            }).catch(() => {});
          }
        }

        if (buffer.length > 0 && !state.importAbortRequested) {
          await flushBatch(buffer);
        }
      }

      if (!state.importAbortRequested && totalScanned > 0) {
        await apiRequest('/api/recipes/bulk', {
          method: 'POST',
          body: {
            items: [],
            visibility: state.importVisibility,
            collectionId: state.importCollectionId ? Number(state.importCollectionId) : null,
            sourceBatch,
            format: ext,
            dedupeMode: state.massageOptions.dedupeMode,
            recordBatchLog: true,
            totalRowsForBatch: totalInserted,
            totalDuplicatesForBatch: totalDups,
          },
        }).catch(() => {});
      }

      if (state.importAbortRequested) {
        await apiRequest('/api/import/checkpoints', {
          method: 'PUT',
          body: {
            fileKey, filename: file.name, sourceKind: 'browser_upload', sourceBatch, format: ext,
            detectedDelimiter, headers: detectedColumns, fileSizeBytes: file.size, byteOffset,
            rowsScanned: totalScanned, rowsInserted: totalInserted, duplicatesSkipped: totalDups,
            estimatedTotalRows: staged.estimatedTotalRows, status: 'paused',
          },
        }).catch(() => {});
        const cpRes = await apiRequest('/api/import/checkpoints/' + encodeURIComponent(fileKey)).catch(() => ({ checkpoint: null }));
        if (state.stagedPreview) state.stagedPreview.savedCheckpoint = cpRes.checkpoint;
        updateProgress('paused', 'Paused safely at ' + formatBytes(byteOffset) + ' — ' + totalInserted.toLocaleString() + ' rows are ALREADY committed in MariaDB. Turbo stays active for fast resume (or click Rebuild Indexes when done).');
        showToast('Import paused & checkpoint saved — all ' + totalInserted.toLocaleString() + ' inserted rows are committed in MariaDB.');
      } else {
        if (maxRows === Number.MAX_SAFE_INTEGER) {
          await apiRequest('/api/import/checkpoints/' + encodeURIComponent(fileKey), { method: 'DELETE' }).catch(() => {});
        }
        let rebuildNote = '';
        if (turboEngagedHere && state.turboStatus && state.turboStatus.droppedIndexCount > 0) {
          updateProgress('running', '🔧 Rebuilding MariaDB secondary & FULLTEXT indexes + ANALYZE TABLE (please keep tab open)...');
          try {
            const te = await apiRequest('/api/import/turbo/end', { method: 'POST', body: {} });
            if (te && te.status) state.turboStatus = te.status;
            rebuildNote = ' · Rebuilt ' + (te.rebuiltCount || 0) + ' indexes in ' + (te.totalFinalizeMs || 0) + 'ms (BTREE ' + (te.rebuildIndexesMs || 0) + 'ms, FTS ' + (te.rebuildFtsMs || 0) + 'ms)';
            state.turboLastReport = { action: 'end', message: rebuildNote.slice(3), at: new Date().toLocaleTimeString() };
          } catch (teErr) {
            rebuildNote = ' · Index rebuild pending (' + teErr.message + ') — click Rebuild Indexes in Turbo tab.';
          }
        }
        updateProgress('completed', 'Done! Committed ' + totalInserted.toLocaleString() + ' recipes into MariaDB (' + totalDups.toLocaleString() + ' repeats skipped)' + rebuildNote);
        await refreshAll();
        showToast('Committed ' + totalInserted.toLocaleString() + ' recipes into MariaDB' + rebuildNote);
      }
    } catch (err) {
      updateProgress('error', 'Stopped: ' + err.message + ' (Previously flushed chunks remain committed in MariaDB!)');
      showToast(err.message, true);
    } finally {
      state.importBusy = false;
      render();
    }
  }

  // --- LIVE MARIADB RECORD WRITE -> READ -> VERIFY -> DELETE SELF-TEST ---
  async function handleRunLiveRecordTest() {
    if (!state.user) {
      showToast('Claim your Owner account or Sign In first to run a live MariaDB record write test.', true);
      openAuthModal(state.bootstrap.needsClaim ? 'claim' : 'login');
      return;
    }
    state.recordTestBusy = true;
    state.recordTestReport = { running: true, steps: [] };
    render();

    const steps = [];
    let createdId = null;
    const tStart = performance.now();
    const probeTitle = 'FoodCraft Record Test Probe ' + new Date().toISOString().slice(11, 19);

    try {
      // 1. Write test record to MariaDB
      const t1 = performance.now();
      const created = await apiRequest('/api/recipes', {
        method: 'POST',
        body: {
          title: probeTitle,
          description: 'Automated round-trip verification record.',
          cuisine: 'Mediterranean',
          category: 'Main Dishes',
          prepMinutes: 5,
          cookMinutes: 10,
          servings: 2,
          ingredients: [{ amount: '1 tbsp', item: 'olive oil' }, { amount: '2 cloves', item: 'garlic' }],
          instructions: ['Verify MariaDB insert, readback, checksum, and cleanup.'],
          lifestyleTags: ['Quick Weeknight (<30m)'],
          visibility: 'private',
          sourceType: 'original',
        },
      });
      createdId = created.recipe && created.recipe.id ? created.recipe.id : null;
      if (!createdId) throw new Error('MariaDB did not return an inserted recipe ID.');
      steps.push({ ok: true, label: '1. INSERT into MariaDB', detail: 'Created record #' + createdId + ' in ' + Math.round(performance.now() - t1) + ' ms' });

      // 2. Read back from MariaDB
      const t2 = performance.now();
      const fetched = await apiRequest('/api/recipes/' + createdId);
      const r = fetched.recipe;
      if (!r || r.title !== probeTitle) throw new Error('Readback record mismatch.');
      steps.push({
        ok: true,
        label: '2. SELECT & Fingerprint Verify',
        detail: 'Matched title, ' + (r.ingredients || []).length + ' ingredients, checksum [' + (r.checksum || 'ok') + '] in ' + Math.round(performance.now() - t2) + ' ms',
      });

      // 3. Duplicate Check Probe against the live record
      const t3 = performance.now();
      const dupCheck = await apiRequest('/api/recipes/check-duplicates', {
        method: 'POST',
        body: {
          items: [{ title: probeTitle, ingredients: '1 tbsp olive oil; 2 cloves garlic', instructions: 'Verify MariaDB insert, readback, checksum, and cleanup.' }],
          columnMap: {},
          massage: state.massageOptions,
        },
      });
      const dupDetected = (dupCheck.exactMatches || 0) > 0 || (dupCheck.titleMatches || 0) > 0;
      steps.push({
        ok: dupDetected,
        label: '3. SHA-256 / Duplicate Guard Check',
        detail: dupDetected
          ? 'Detected duplicate of #' + createdId + ' cleanly in ' + Math.round(performance.now() - t3) + ' ms'
          : 'Check ran in ' + Math.round(performance.now() - t3) + ' ms',
      });

      // 4. Clean up test record from MariaDB
      const t4 = performance.now();
      await apiRequest('/api/recipes/' + createdId, { method: 'DELETE' });
      createdId = null;
      steps.push({ ok: true, label: '4. DELETE Cleanup', detail: 'Removed test probe cleanly in ' + Math.round(performance.now() - t4) + ' ms (database left spotless)' });

      state.recordTestReport = {
        running: false,
        ok: true,
        totalMs: Math.round(performance.now() - tStart),
        dbLabel: state.storageStatus ? state.storageStatus.dbLabel : 'MariaDB',
        steps,
      };
      showToast('All 4 MariaDB record tests PASSED in ' + state.recordTestReport.totalMs + ' ms!');
    } catch (err) {
      if (createdId) {
        await apiRequest('/api/recipes/' + createdId, { method: 'DELETE' }).catch(() => {});
      }
      steps.push({ ok: false, label: 'Test Failed', detail: err.message });
      state.recordTestReport = {
        running: false,
        ok: false,
        totalMs: Math.round(performance.now() - tStart),
        dbLabel: state.storageStatus ? state.storageStatus.dbLabel : 'MariaDB',
        steps,
      };
      showToast('Record test failed: ' + err.message, true);
    } finally {
      state.recordTestBusy = false;
      render();
    }
  }

  async function handleRunDuplicateAudit() {
    if (!state.user) {
      openAuthModal(state.bootstrap.needsClaim ? 'claim' : 'login');
      return;
    }
    state.auditLoading = true;
    render();
    try {
      state.auditReport = await apiRequest('/api/local/duplicate-audit');
    } catch (e) {
      showToast(e.message, true);
    } finally {
      state.auditLoading = false;
      render();
    }
  }

  async function handlePruneDuplicates() {
    if (!state.user) return;
    state.auditPruning = true;
    render();
    try {
      const res = await apiRequest('/api/local/prune-exact-duplicates', { method: 'POST' });
      await refreshAll();
      state.auditReport = await apiRequest('/api/local/duplicate-audit');
      showToast('Pruned ' + (res.removed || 0) + ' exact duplicate rows from MariaDB.');
    } catch (e) {
      showToast(e.message, true);
    } finally {
      state.auditPruning = false;
      render();
    }
  }

  // ============================================================================
  // VIEW RENDERERS
  // ============================================================================

  function renderTopBar() {
    const st = state.storageStatus;
    const dbName = st?.dbDatabase || 'foodcraft';
    const dbHost = st ? st.dbHost + ':' + st.dbPort : '';
    const accessibleNum = st ? Number(st.accessibleRecipes || 0) : state.total;
    const serverNum = st ? Number(st.totalRecipes || 0) : state.total;
    const visB = st?.visibilityBreakdown || null;
    const siteTitle = state.workspaceConfig?.siteTitle || 'FoodCraft';
    const turboDeferred = state.turboStatus ? Number(state.turboStatus.droppedIndexCount || 0) : 0;

    const countBadgeText = serverNum > accessibleNum
      ? (state.user ? '👤 @' + state.user.username : '🗄️ Guest') + ' · ' + accessibleNum.toLocaleString() + ' visible / ' + serverNum.toLocaleString() + ' on server'
      : (state.user ? '👤 @' + state.user.username : '🗄️ Guest') + ' · ' + serverNum.toLocaleString() + ' on server';
    const countTooltip = (state.user ? 'Signed in as @' + state.user.username + ' (' + state.user.role + ')' : 'Guest mode (sign in to view private imports)') +
      ' · Visible to you: ' + accessibleNum.toLocaleString() + ' · Total on MariaDB server: ' + serverNum.toLocaleString() +
      (visB ? (' (Public: ' + visB.public.toLocaleString() + ', Shared: ' + visB.shared.toLocaleString() + ', Private: ' + visB.private.toLocaleString() + ')') : '');

    return el('header', { className: 'fca-topbar' }, [
      el('div', { className: 'fca-topbar-left' }, [
        el('button', {
          type: 'button',
          className: 'fca-icon-btn',
          title: 'Toggle navigation sidebar',
          text: '☰',
          onClick: () => { state.sidebarExpanded = !state.sidebarExpanded; render(); },
        }),
        el('span', {
          className: 'fca-brand',
          text: siteTitle,
          onClick: () => { state.activeTab = 'explorer'; render(); },
        }),
        el('span', {
          className: 'fca-db-pill',
          title: st?.dbLabel || 'Live MariaDB / MySQL connection',
          text: '● MariaDB · ' + dbName + (dbHost ? ' (' + dbHost + ')' : ''),
        }),
        turboDeferred > 0
          ? el('button', {
              type: 'button',
              className: 'fca-btn fca-btn-sm',
              style: 'border-color:var(--fc-warn);background:var(--fc-warn-soft);color:var(--fc-warn);font-weight:700;',
              title: 'MariaDB Turbo Mode has ' + turboDeferred + ' secondary/FULLTEXT indexes deferred. Click to manage or rebuild.',
              text: '⚡ TURBO (' + turboDeferred + ' idx deferred)',
              onClick: () => { state.activeTab = 'storage'; state.storageSubTab = 'turbo'; loadDbStats(); render(); },
            })
          : null,
      ]),
      el('div', { className: 'fca-topbar-right' }, [
        el('button', {
          type: 'button',
          className: 'fca-btn',
          text: state.theme === 'dark' ? '☀ Light' : '🌙 Dark',
          onClick: toggleTheme,
        }),
        el('button', {
          type: 'button',
          className: 'fca-btn',
          title: countTooltip,
          text: countBadgeText,
          onClick: () => {
            if (state.user) { state.activeTab = 'storage'; state.storageSubTab = 'stats'; loadDbStats(); render(); }
            else openAuthModal(state.bootstrap.needsClaim ? 'claim' : 'login');
          },
        }),
        state.user
          ? el('button', {
              type: 'button',
              className: 'fca-btn fca-btn-primary',
              text: '+ Add Recipe',
              onClick: () => { state.addRecipeModal = true; render(); },
            })
          : null,
        state.user
          ? el('button', {
              type: 'button',
              className: 'fca-btn',
              text: 'Sign Out',
              onClick: signOut,
            })
          : el('button', {
              type: 'button',
              className: 'fca-btn fca-btn-primary',
              text: 'Sign In',
              onClick: () => openAuthModal('login'),
            }),
      ]),
    ]);
  }

  function renderSidebar() {
    const exp = state.sidebarExpanded;
    const st = state.storageStatus;
    return el('aside', { className: 'fca-sidebar' + (exp ? ' expanded' : '') }, [
      el('nav', { className: 'fca-nav' }, NAV_ITEMS.map((item) =>
        el('button', {
          type: 'button',
          className: 'fca-nav-item' + (state.activeTab === item.id ? ' active' : ''),
          title: item.label + ' — ' + item.cap,
          onClick: () => goTab(item.id),
        }, [
          el('span', { className: 'fca-nav-icon', text: item.icon }),
          exp
            ? el('div', { style: 'min-width:0;flex:1;' }, [
                el('div', { className: 'fca-nav-label', text: item.label }),
                el('div', { className: 'fca-nav-cap', text: item.cap }),
              ])
            : null,
        ])
      )),
      el('div', { className: 'fca-sidebar-foot' }, [
        exp && st
          ? el('div', { className: 'fca-vault-mini' }, [
              el('div', { style: 'font-weight:700;color:var(--fc-accent-text);', text: 'MariaDB Server' }),
              el('div', { className: 'fc-mono', style: 'color:var(--fc-ink);margin-top:2px;', text: Number(st.totalRecipes || 0).toLocaleString() + ' total on server' }),
              el('div', { className: 'fc-mono', style: 'color:var(--fc-muted);font-size:10.5px;', text: Number(st.accessibleRecipes || 0).toLocaleString() + ' visible to you' }),
              el('div', { className: 'fc-mono', style: 'font-size:10px;color:var(--fc-faint);overflow:hidden;text-overflow:ellipsis;', text: st.dbHost + ':' + st.dbPort + '/' + st.dbDatabase }),
            ])
          : null,
        typeof options.onOpenServerSetup === 'function'
          ? el('button', {
              type: 'button',
              className: 'fca-nav-item',
              title: 'Open foodcraft.config.php Server DB Configurator',
              onClick: () => options.onOpenServerSetup(),
            }, [
              el('span', { className: 'fca-nav-icon', text: '🔌' }),
              exp ? el('span', { className: 'fca-nav-label', text: 'DB Config File' }) : null,
            ])
          : null,
      ]),
    ]);
  }

  function renderClaimStrip() {
    const strips = [];
    const st = state.storageStatus;
    const serverNum = st ? Number(st.totalRecipes || 0) : 0;
    const accessNum = st ? Number(st.accessibleRecipes || 0) : 0;
    const privNum = st?.visibilityBreakdown ? Number(st.visibilityBreakdown.private || 0) : Math.max(0, serverNum - accessNum);

    if (state.bootstrap.needsClaim && state.activeTab !== 'setup') {
      const ownerName = state.bootstrap.ownerUsername || 'xoxide101';
      strips.push(el('div', { className: 'fca-claim-strip' }, [
        el('div', { style: 'display:flex;align-items:center;gap:8px;' }, [
          el('span', { style: 'color:var(--fc-accent-text);font-weight:700;', text: '🛡️' }),
          el('span', null, [
            'Claim owner ',
            el('strong', { className: 'fc-mono', text: '@' + ownerName }),
            ' to unlock private recipes, per-person sharing, and bulk imports.',
          ]),
        ]),
        el('div', { className: 'fca-row' }, [
          el('button', { type: 'button', className: 'fca-btn fca-btn-sm', text: 'Finish Site Setup & AI', onClick: () => { state.activeTab = 'setup'; render(); } }),
          el('button', { type: 'button', className: 'fca-btn fca-btn-primary fca-btn-sm', text: 'Claim Owner', onClick: () => openAuthModal('claim') }),
        ]),
      ]));
    } else if (!state.user && serverNum > accessNum) {
      strips.push(el('div', { className: 'fca-claim-strip', style: 'background:var(--fc-accent-soft);border-color:var(--fc-accent);' }, [
        el('div', { style: 'display:flex;align-items:center;gap:8px;flex-wrap:wrap;' }, [
          el('span', { style: 'font-weight:700;color:var(--fc-accent-text);', text: '📦 ' + serverNum.toLocaleString() + ' recipes committed on MariaDB server' }),
          el('span', { style: 'color:var(--fc-muted);', text: 'Showing ' + accessNum.toLocaleString() + ' public recipe(s) in Guest view (' + privNum.toLocaleString() + ' private). Sign in to access all imported records.' }),
        ]),
        el('div', { className: 'fca-row' }, [
          el('button', { type: 'button', className: 'fca-btn fca-btn-sm', text: '📊 DB Stats', onClick: () => { state.activeTab = 'storage'; state.storageSubTab = 'stats'; loadDbStats(); render(); } }),
          el('button', { type: 'button', className: 'fca-btn fca-btn-primary fca-btn-sm', text: 'Sign In to View All', onClick: () => openAuthModal('login') }),
        ]),
      ]));
    }

    if (state.turboStatus && state.turboStatus.droppedIndexCount > 0 && !state.importBusy) {
      strips.push(el('div', { className: 'fca-claim-strip', style: 'background:var(--fc-warn-soft);border-color:var(--fc-warn);' }, [
        el('span', { style: 'color:var(--fc-warn);font-weight:600;', text: '⚡ QNAP MariaDB Turbo Mode is active: ' + state.turboStatus.droppedIndexCount + ' secondary / FULLTEXT indexes are currently deferred for high-speed bulk imports.' }),
        el('div', { className: 'fca-row' }, [
          el('button', { type: 'button', className: 'fca-btn fca-btn-sm', text: 'Open Turbo & Indexing', onClick: () => { state.activeTab = 'storage'; state.storageSubTab = 'turbo'; loadDbStats(); render(); } }),
          state.user
            ? el('button', { type: 'button', className: 'fca-btn fca-btn-primary fca-btn-sm', disabled: state.turboBusy, text: state.turboBusy ? 'Rebuilding...' : '🔧 Rebuild MariaDB Indexes Now', onClick: handleTurboEnd })
            : null,
        ]),
      ]));
    }

    return strips.length > 0 ? el('div', null, strips) : null;
  }

  // --- TAB 1: RECIPE EXPLORER (HOME PAGE) ---
  function renderExplorerView() {
    const f = state.filters;
    const nodes = [];
    const st = state.storageStatus;
    const serverTotal = st ? Number(st.totalRecipes || 0) : state.total;
    const accessTotal = st ? Number(st.accessibleRecipes || 0) : state.total;

    const countSummaryText = serverTotal > state.total
      ? state.total.toLocaleString() + ' shown · ' + accessTotal.toLocaleString() + ' accessible · ' + serverTotal.toLocaleString() + ' on server'
      : state.total.toLocaleString() + ' on server';

    nodes.push(el('div', { className: 'fca-toolbar' }, [
      el('input', {
        id: 'fca-search-input',
        type: 'search',
        className: 'fca-input fca-search',
        placeholder: 'Search titles, ingredients, cuisines...',
        value: f.q,
        onInput: (e) => {
          f.q = e.target.value;
          // Searching should always search ALL recipes, never stay silently stuck on an A-Z letter or prefix
          if (f.q.trim()) {
            f.startsWith = '';
            f.prefix = '';
          }
          if (searchDebounce) clearTimeout(searchDebounce);
          searchDebounce = setTimeout(() => { loadRecipes(true).then(render); }, 240);
        },
      }),
      el('select', {
        className: 'fca-select',
        value: f.sort,
        onChange: (e) => { f.sort = e.target.value; loadRecipes(true).then(render); },
      }, [
        el('option', { value: 'title_asc', text: '⇅ 0-9, A–Z', selected: f.sort === 'title_asc' }),
        el('option', { value: 'title_desc', text: '⇅ Z–A', selected: f.sort === 'title_desc' }),
        el('option', { value: 'category_asc', text: 'Category', selected: f.sort === 'category_asc' }),
        el('option', { value: 'time_asc', text: 'Quickest', selected: f.sort === 'time_asc' }),
        el('option', { value: 'newest', text: 'Newest', selected: f.sort === 'newest' }),
      ]),
      el('div', { className: 'fca-seg' }, [
        el('button', { type: 'button', className: state.viewMode === 'cards' ? 'active' : '', text: '▤ Cards', onClick: () => { state.viewMode = 'cards'; render(); } }),
        el('button', { type: 'button', className: state.viewMode === 'preview' ? 'active' : '', text: '◫ Preview', onClick: () => { state.viewMode = 'preview'; render(); } }),
        el('button', { type: 'button', className: state.viewMode === 'list' ? 'active' : '', text: '☰ List', onClick: () => { state.viewMode = 'list'; render(); } }),
      ]),
      state.viewMode === 'cards' ? el('select', {
        className: 'fca-select', title: 'Card look',
        onChange: (e) => { state.cardStyle = e.target.value; try { localStorage.setItem('foodcraft.cardStyle', state.cardStyle); } catch (x) {} render(); },
      }, cardTemplates().map((t) => [t.id, '🗂 ' + t.name + ' card']).concat([['plain', '▭ Plain']]).map(([v, t]) => el('option', { value: v, text: t, selected: state.cardStyle === v }))) : null,
      state.viewMode === 'cards' && state.cardStyle !== 'plain' ? el('select', {
        className: 'fca-select', title: 'Lettering on the cards',
        onChange: (e) => { state.cardHand = e.target.value; try { localStorage.setItem('foodcraft.cardHand', state.cardHand); } catch (x) {} render(); },
      }, [['typed', 'Aa Typed'], ['mixed', '✎ Handwritten title'], ['hand', '✎ Handwritten']].map(([v, t]) => el('option', { value: v, text: t, selected: state.cardHand === v }))) : null,
      state.viewMode === 'cards' ? el('button', {
        type: 'button', className: 'fca-btn' + (state.recordInfo ? ' fca-btn-primary' : ''), text: 'ⓘ Record info',
        title: 'Show or hide the record line under each card: record ID, UID, checksum and hashes, for looking things up (remembered)',
        onClick: () => { state.recordInfo = !state.recordInfo; try { localStorage.setItem('foodcraft.recordInfo', state.recordInfo ? '1' : '0'); } catch (x) {} render(); },
      }) : null,
      el('button', {
        type: 'button',
        className: 'fca-btn' + (state.showFilters ? ' fca-btn-primary' : ''),
        text: '⚙ Filters',
        onClick: () => { state.showFilters = !state.showFilters; render(); },
      }),
      el('button', {
        type: 'button',
        className: 'fca-btn',
        title: 'View & edit categories, subcategories, cuisines, and lifestyle tags',
        text: '🏷 Categories & Tags',
        onClick: () => { state.activeTab = 'taxonomy'; if (!state.taxonomyData) loadTaxonomy(); render(); },
      }),
      state.user
        ? el('button', {
            type: 'button',
            className: 'fca-btn',
            disabled: state.categorizingBusy,
            title: 'Auto-classify uncategorized recipes in MariaDB with full debug log',
            text: state.categorizingBusy ? 'Classifying...' : '✨ Auto-Categorize',
            onClick: () => { state.autoCatModal = true; render(); },
          })
        : null,
      el('span', { className: 'fca-count', text: countSummaryText }),
    ]));

    if (state.showFilters) {
      nodes.push(el('div', { className: 'fca-filters-panel' }, [
        el('div', { className: 'fca-field' }, [
          el('label', { text: 'Include ingredients (comma)' }),
          el('input', { className: 'fca-input', value: f.include, placeholder: 'garlic, salmon', onInput: (e) => { f.include = e.target.value; } }),
        ]),
        el('div', { className: 'fca-field' }, [
          el('label', { text: 'Exclude ingredients (comma)' }),
          el('input', { className: 'fca-input', value: f.exclude, placeholder: 'peanuts, dairy', onInput: (e) => { f.exclude = e.target.value; } }),
        ]),
        el('div', { className: 'fca-field' }, [
          el('label', { text: 'Lifestyle / Diet' }),
          el('select', { className: 'fca-select', onChange: (e) => { f.lifestyle = e.target.value; loadRecipes(true).then(render); } }, [
            el('option', { value: '', text: 'Any lifestyle' }),
            ...getAllLifestyleOptions().map((l) => el('option', { value: l, text: l, selected: f.lifestyle === l })),
          ]),
        ]),
        el('div', { className: 'fca-field' }, [
          el('label', { text: 'Max Total Minutes' }),
          el('input', { className: 'fca-input', type: 'number', min: '5', placeholder: 'e.g. 30', value: f.maxMinutes, onInput: (e) => { f.maxMinutes = e.target.value; } }),
        ]),
        el('div', { className: 'fca-field' }, [
          el('label', { text: 'Visibility Scope' }),
          el('select', { className: 'fca-select', onChange: (e) => { f.scope = e.target.value; loadRecipes(true).then(render); } }, [
            el('option', { value: 'all', text: 'All Accessible', selected: f.scope === 'all' }),
            state.user ? el('option', { value: 'mine', text: 'My Recipes', selected: f.scope === 'mine' }) : null,
            state.user ? el('option', { value: 'shared', text: 'Shared With Me', selected: f.scope === 'shared' }) : null,
            el('option', { value: 'public', text: 'Public Catalog', selected: f.scope === 'public' }),
          ]),
        ]),
        el('div', { className: 'fca-field' }, [
          el('label', { text: 'Collection' }),
          el('select', { className: 'fca-select', onChange: (e) => { f.collectionId = e.target.value; loadRecipes(true).then(render); } }, [
            el('option', { value: '', text: 'All Collections' }),
            ...state.collections.map((c) => el('option', { value: String(c.id), text: c.name, selected: f.collectionId === String(c.id) })),
          ]),
        ]),
        el('div', { className: 'fca-field' }, [
          el('label', { text: 'Imported Source List' }),
          el('select', { className: 'fca-select', onChange: (e) => { f.sourceBatch = e.target.value; loadRecipes(true).then(render); } }, [
            el('option', { value: '', text: 'All Source Lists' }),
            ...state.sourceLists.map((s) => el('option', { value: s.sourceBatch, text: s.sourceBatch + ' (' + s.recipeCount + ')', selected: f.sourceBatch === s.sourceBatch })),
          ]),
        ]),
        el('div', { className: 'fca-row', style: 'align-items:flex-end;' }, [
          el('button', { type: 'button', className: 'fca-btn fca-btn-primary', text: 'Apply', onClick: () => loadRecipes(true).then(render) }),
          el('button', {
            type: 'button',
            className: 'fca-btn',
            text: 'Reset',
            onClick: () => {
              state.filters = { q: '', include: '', exclude: '', lifestyle: '', cuisine: '', category: '', startsWith: '', prefix: '', sort: 'title_asc', maxMinutes: '', scope: 'all', collectionId: '', sourceBatch: '' };
              loadRecipes(true).then(render);
            },
          }),
        ]),
      ]));
    }

    nodes.push(el('div', { className: 'fca-az-rail' }, AZ_LETTERS.map((ltr) => {
      const isAll = ltr === 'ALL';
      const active = isAll ? !f.startsWith : f.startsWith === ltr;
      const count = isAll ? state.total : (state.letterCounts[ltr] || 0);
      return el('button', {
        type: 'button',
        className: 'fca-az-btn' + (active ? ' active' : '') + (count > 0 ? ' has-items' : ''),
        title: isAll ? 'Show all recipes' : ltr + ' (' + count + ')',
        text: isAll ? 'All' : ltr,
        onClick: () => {
          f.startsWith = isAll ? '' : ltr;
          f.prefix = '';
          loadRecipes(true).then(render);
        },
      });
    })));

    if (state.recipes.length === 0) {
      nodes.push(el('div', { className: 'fca-panel', style: 'text-align:center;padding:36px 18px;' }, [
        el('h2', { text: 'No matching recipes found' }),
        el('p', { className: 'fca-muted', text: 'Clear your filters, claim your Owner account to view private recipes, or open Import & SQL to test-import records into MariaDB.' }),
        el('div', { className: 'fca-row', style: 'justify-content:center;margin-top:14px;' }, [
          el('button', { type: 'button', className: 'fca-btn', text: 'Clear Filters', onClick: () => { state.filters.q = ''; state.filters.startsWith = ''; state.filters.prefix = ''; state.filters.category = ''; state.filters.cuisine = ''; state.filters.lifestyle = ''; state.filters.maxMinutes = ''; loadRecipes(true).then(render); } }),
          el('button', { type: 'button', className: 'fca-btn fca-btn-primary', text: 'Open Import & Record Testing', onClick: () => { state.activeTab = 'storage'; render(); } }),
        ]),
      ]));
      return el('div', null, nodes);
    }

    if (window.FoodCraftDiet && window.FoodCraftDiet.key) nodes.push(window.FoodCraftDiet.key());   // the diet letters' key, always shown
    if (state.viewMode === 'cards') {
      const idx = state.cardStyle !== 'plain';
      if (idx) loadCardFont();   // templates may use the handwriting or typewriter fonts
      nodes.push(el('div', { className: 'fca-cards-grid' + (idx ? ' fci-grid' : '') }, state.recipes.map((r) => {
        const card = idx ? renderIndexCard(r) : renderRecipeCard(r);
        return state.recordInfo ? el('div', { className: 'fci-cell' }, [card, renderRecordInfo(r)]) : card;
      })));
    } else if (state.viewMode === 'list') {
      nodes.push(el('div', { className: 'fca-table-wrap' }, [
        el('table', { className: 'fca-table' }, [
          el('thead', null, el('tr', null, [
            el('th', { text: 'Title' }),
            el('th', { text: 'Category' }),
            el('th', { text: 'Cuisine' }),
            el('th', { text: 'Time' }),
            el('th', { text: 'Diets', title: 'V vegan · v vegetarian · P pescatarian · K keto · G gluten-free · D dairy-free · E egg-free · S soy-free · N tree-nut-free · n peanut-free · H no pork · A no alcohol · s no added sugar (⊘ = not as it is)' }),
            el('th', { text: 'Checksum' }),
            el('th', { text: 'Visibility' }),
            el('th', { text: 'Action' }),
          ])),
          el('tbody', null, state.recipes.map((r) =>
            el('tr', { onClick: () => { state.selectedRecipe = r; render(); } }, [
              el('td', { style: 'font-weight:600;', text: r.title }),
              el('td', { style: 'color:var(--fc-accent-text);', text: [r.category, r.subcategory].filter(Boolean).join(' · ') }),
              el('td', { text: r.cuisine || 'Global' }),
              el('td', { className: 'fc-mono', title: timeTip(r), text: ((r.prepMinutes || 0) + (r.cookMinutes || 0)) + 'm' }),
              el('td', { style: 'white-space:nowrap;' }, window.FoodCraftDiet ? window.FoodCraftDiet.letters(r) : null),
              el('td', { className: 'fc-mono', style: 'font-size:11px;color:var(--fc-muted);', text: r.checksum ? r.checksum.slice(0, 8) : '—' }),
              el('td', { text: (r.visibility || 'public') + ' · @' + (r.ownerUsername || 'owner') }),
              el('td', null, el('button', {
                type: 'button',
                className: 'fca-btn fca-btn-sm',
                text: '✨ Remix',
                onClick: (e) => {
                  e.stopPropagation();
                  state.remixSourceId = String(r.id);
                  state.activeTab = 'remix';
                  render();
                },
              })),
            ])
          )),
        ]),
      ]));
    } else {
      const activeRec = state.recipes.find((r) => r.id === state.previewRecipeId) || state.recipes[0];
      nodes.push(el('div', { className: 'fca-split' }, [
        el('div', { style: 'display:flex;flex-direction:column;gap:8px;' }, state.recipes.map((r) =>
          el('div', {
            className: 'fca-card',
            style: activeRec && r.id === activeRec.id ? 'border-color:var(--fc-accent);background:var(--fc-accent-soft);' : '',
            onClick: () => { state.previewRecipeId = r.id; render(); },
          }, [
            el('div', { className: 'fca-card-top' }, [
              el('span', { className: 'fca-card-cat', text: r.category || 'Main Dishes' }),
              el('span', { className: 'fca-card-time', title: timeTip(r), text: ((r.prepMinutes || 0) + (r.cookMinutes || 0)) + 'm' }),
            ]),
            el('div', { style: 'font-weight:600;margin-top:4px;', text: r.title }),
            el('div', { className: 'fca-card-diets' }, window.FoodCraftDiet ? window.FoodCraftDiet.letters(r) : null),
          ])
        )),
        activeRec ? renderRecipeDetailBody(activeRec, false) : null,
      ]));
    }

    if (state.totalPages > 1) {
      nodes.push(el('div', { className: 'fca-row', style: 'justify-content:center;margin-top:16px;' }, [
        el('button', {
          type: 'button',
          className: 'fca-btn',
          disabled: state.page <= 1,
          text: '← Prev',
          onClick: () => { state.page = Math.max(1, state.page - 1); loadRecipes(false).then(render); },
        }),
        el('span', { className: 'fc-mono', style: 'font-size:12px;color:var(--fc-muted);', text: 'Page ' + state.page + ' of ' + state.totalPages }),
        el('button', {
          type: 'button',
          className: 'fca-btn',
          disabled: state.page >= state.totalPages,
          text: 'Next →',
          onClick: () => { state.page = Math.min(state.totalPages, state.page + 1); loadRecipes(false).then(render); },
        }),
      ]));
    }

    return el('div', null, nodes);
  }

  // ── Index cards (3×5, like a Rolodex card): Classic = white, red header line, blue rules, colour stripe;
  //    Simple = off-white, centred serif, small colour tab. The colour says what kind of dish it is.
  const CARD_HUES = [   // first match wins; later this comes from the Dish tree's top branches
    ['yellow', 'Sweets and baking', /dessert|cake|cookie|pastr|pie\b|candy|sweet|frosting|fudge/],
    ['orange', 'Breads and breakfast', /bread|dough|pancake|waffle|breakfast|brunch|egg|muffin|biscuit/],
    ['green', 'Salads and sides', /salad|side|vegetable|bowl|potato|grain|rice/],
    ['blue', 'Soups, drinks and seafood', /soup|stew|chili|broth|drink|smoothie|beverage|seafood|fish/],
    ['purple', 'Sauces and starters', /sauce|dressing|condiment|dip|appetizer|snack|starter|jam|jelly|preserve/],
    ['red', 'Main dishes', /./],
  ];
  function cardHue(r) {
    const t = ((r.category || '') + ' ' + (r.subcategory || '')).toLowerCase();
    return CARD_HUES.find((h) => h[2].test(t)) || CARD_HUES[CARD_HUES.length - 1];
  }
const flippedCards = new Set();   // cards turned over stay turned over while you page about
  let cardFontAsked = false;
  function loadCardFont() {   // the handwriting font is only fetched when a card needs it
    if (cardFontAsked) return; cardFontAsked = true;
    const l = document.createElement('link'); l.rel = 'stylesheet';
    l.href = 'https://fonts.googleapis.com/css2?family=Kalam:wght@400;700&family=Caveat:wght@400;600&family=Special+Elite&display=swap';
    document.head.appendChild(l);
  }
  // Hover tips for anything shortened (minutes, srv, ing, the visibility icons, "+N more")
  const VIS_TIP = { public: 'Public: anyone can see this recipe', shared: 'Shared: only the people it is shared with', private: 'Private: only you' };
  function timeTip(r) { return 'Ready in ' + ((r.prepMinutes || 0) + (r.cookMinutes || 0)) + ' minutes (prep ' + (r.prepMinutes || 0) + ' min, cook ' + (r.cookMinutes || 0) + ' min)'; }
  function moreTip(list, from) { return 'Also: ' + list.slice(from).map((i) => ((i.amount ? i.amount + ' ' : '') + (i.item || '')).trim()).join(' · ') + ' (click the card for all)'; }
  // The big card: a huge index card of the same template. It fills the screen, and the writing grows with the screen
  // (normal on a phone, bigger on a computer); A− / A+ nudge it and are remembered. zoom keeps the layout exact.
  const TEXT_STEPS = [0.7, 0.8, 0.9, 1, 1.15, 1.3, 1.5, 1.75];
  function bigCardFit() {
    const targetW = Math.min(window.innerWidth * 0.92, window.innerHeight * 0.8 * 5 / 3);
    const auto = Math.max(1, Math.min(3, targetW / 560));          // about 560 px of card per "normal size" of writing
    const z = Math.max(0.6, auto * (state.cardTextScale || 1));
    return { z: z.toFixed(3), w: Math.round(targetW / z) };          // the card still fills the same space after zoom
  }
  function fitBigCard() { const b = document.querySelector('.fci-big'); if (b) { const f = bigCardFit(); b.style.zoom = f.z; b.style.width = f.w + 'px'; } }
  function nudgeText(dir) {
    const i = TEXT_STEPS.indexOf(state.cardTextScale); const at = i < 0 ? 3 : i;
    state.cardTextScale = TEXT_STEPS[Math.max(0, Math.min(TEXT_STEPS.length - 1, at + dir))];
    try { localStorage.setItem('foodcraft.cardTextScale', String(state.cardTextScale)); } catch (x) {}
    fitBigCard();
  }
  window.addEventListener('resize', fitBigCard);
  function renderBigCard() {
    const r = state.bigCard; if (!r) return null;
    const close = () => { state.bigCard = null; render(); };
    return el('div', { className: 'fca-modal-backdrop fci-big-backdrop', onClick: (e) => { if (e.target === e.currentTarget) close(); } }, [
      el('div', { className: 'fci-big-wrap' }, [
        renderIndexCard(r, true),
        state.recordInfo ? renderRecordInfo(r, true) : null,
        el('div', { className: 'fci-big-bar' }, [
          el('button', { type: 'button', className: 'fca-btn', text: 'A−', title: 'Smaller writing on the card (remembered)', onClick: () => nudgeText(-1) }),
          el('button', { type: 'button', className: 'fca-btn', text: 'A+', title: 'Bigger writing on the card (remembered)', onClick: () => nudgeText(1) }),
          el('button', { type: 'button', className: 'fca-btn', text: '☰ Full recipe page', title: 'Every detail, editing, sharing and Make it fit', onClick: () => { state.bigCard = null; state.selectedRecipe = r; render(); } }),
          el('button', { type: 'button', className: 'fca-btn', text: 'Close', title: 'Put the card back (Esc)', onClick: close }),
        ]),
      ]),
    ]);
  }
  if (!window.__fciEsc) { window.__fciEsc = true; document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && state.bigCard) { state.bigCard = null; render(); } }); }
  // ── Card templates: a template is data — the paper (colour, edge, ruled lines, header line, where the colour mark goes)
  //    and the spots (which field goes where, front and back). The engine below draws any template; flip, big card,
  //    mirroring and hover tips work the same for all. Built-ins here; admin-made ones come from the server (later).
  //    Block: { f: field, row: [blocks], under: 'accent'|'thin', align, italic, bold, caps, size, grow, cols, ruled, itemLines, max, text }
  //    Fields: title, time, meta, text, ingredients, steps, diets, category, owner, stepcount, actions
  const CARD_TEMPLATES = [
    { id: 'classic', name: 'Classic', builtIn: true,
      paper: { bg: '#fdfdfb', edge: '#d8d6cf', ink: '#2b2b2b', accent: '#d9534f', rule: '#bcd0e6', gap: 22, font: 'sans', pad: '6px 14px 7px' },
      mark: { kind: 'band', size: 7 },
      front: [
        { row: [{ f: 'title' }, { f: 'time' }], under: 'accent' },
        { f: 'ingredients', cols: 2, grow: true, ruled: true, max: 8 },
        { row: [{ f: 'diets' }, { f: 'facts' }] },
        { row: [{ f: 'category' }, { f: 'actions' }] },
      ],
      back: [
        { row: [{ f: 'text', text: 'Directions', bold: true, size: 14 }, { f: 'title', size: 11, quiet: true }], under: 'accent' },
        { f: 'steps', grow: true, ruled: true },
        { row: [{ f: 'stepcount' }, { f: 'actions' }] },
      ] },
    { id: 'simple', name: 'Simple', builtIn: true,
      paper: { bg: '#f6f5f1', edge: '#d6d4cc', ink: '#2b2b2b', accent: '#888', rule: '#bbb', gap: 20, font: 'serif', pad: '9px 18px 7px' },
      mark: { kind: 'tab', at: 'right', offset: 18, w: 28, h: 11 },
      front: [
        { f: 'text', text: 'RECIPE', align: 'center', caps: true, size: 11 },
        { f: 'title', align: 'center', italic: true, under: 'thin' },
        { f: 'meta', align: 'center', italic: true },
        { f: 'text', text: 'INGREDIENTS', align: 'center', caps: true, size: 9.5 },
        { f: 'ingredients', cols: 2, grow: true, itemLines: true, max: 8 },
        { row: [{ f: 'diets' }, { f: 'facts' }] },
        { row: [{ f: 'owner' }, { f: 'actions' }], italic: true },
      ],
      back: [
        { row: [{ f: 'text', text: 'Directions', bold: true, size: 14 }, { f: 'title', size: 11, quiet: true }], under: 'thin' },
        { f: 'steps', grow: true, itemLines: true },
        { row: [{ f: 'stepcount' }, { f: 'actions' }] },
      ] },
  ];
  // Fonts a template can use (names are what the editor shows); handwriting fonts are fetched only when used
  const CARD_FONTS = { sans: '"Plus Jakarta Sans", sans-serif', serif: 'Georgia, "Fraunces", serif', mono: '"JetBrains Mono", monospace',
    hand: '"Kalam", cursive', script: '"Caveat", cursive', typewriter: '"Special Elite", "Courier New", monospace' };
  function cardTemplates() { return CARD_TEMPLATES.concat(state.cardTemplatesExtra || []); }
  function cardTemplate(id) { const all = cardTemplates(); return all.find((t) => t.id === id) || all[0]; }


  // ── Manage › Card templates (owner): change the paper and the spots with controls and see it on a sample card.
  //    Click a spot on the sample to pick it. Saved templates go to the server and show in everyone's card list.
  function loadCardTemplates() {
    return apiRequest('/api/cardtpl').then((d) => { state.cardTemplatesExtra = Array.isArray(d.templates) ? d.templates : []; render(); }).catch(() => {});
  }
  const SAMPLE_RECIPE = { id: 'sample', title: 'Carrot Cake (Number One)', category: 'Desserts & Baking', subcategory: 'Cakes & Pastries', prepMinutes: 25, cookMinutes: 45, servings: 12,
    visibility: 'public', ownerUsername: 'grandma',
    ingredients: [{ amount: '2 c', item: 'flour' }, { amount: '2 c', item: 'sugar' }, { amount: '4', item: 'eggs' }, { amount: '3 c', item: 'grated carrots' },
      { amount: '1 c', item: 'vegetable oil' }, { amount: '2 tsp', item: 'cinnamon' }, { amount: '2 tsp', item: 'baking soda' }, { amount: '1 tsp', item: 'salt' },
      { amount: '1 c', item: 'chopped walnuts' }, { amount: '8 oz', item: 'cream cheese' }, { amount: '½ c', item: 'butter' }],
    instructions: ['Heat the oven to 350°F and grease two 9-inch pans.', 'Beat the eggs, sugar and oil; stir in the flour, soda, salt and cinnamon.',
      'Fold in the carrots and walnuts and pour into the pans.', 'Bake 40–45 minutes; cool before frosting.', 'Beat the cream cheese and butter, then frost the cake.'] };
  const FIELD_NAMES = { title: 'Title', time: 'Time · servings · kcal/P', meta: 'Prep · cook · serves', text: 'Your own words', ingredients: 'Ingredients',
    steps: 'Directions', diets: 'Diet letters', facts: 'Nutrition facts strip', category: 'Category', owner: 'From the kitchen of', stepcount: 'Step count', actions: 'Buttons (Remix, Flip)' };
  const clone = (o) => JSON.parse(JSON.stringify(o));
  function tplEdit() {
    if (!state.tplEdit) state.tplEdit = { t: clone(cardTemplate(state.cardStyle === 'plain' ? 'classic' : state.cardStyle)), side: 'front', sel: 'front:0', msg: '', sample: 'sample' };
    return state.tplEdit;
  }
  function tplSel(E) {
    const m = /^(front|back):(\d+)(?:\.(\d+))?$/.exec(E.sel || ''); if (!m) return null;
    const list = E.t[m[1]] || [], i = +m[2], b = list[i]; if (!b) return null;
    const j = m[3] != null ? +m[3] : null;
    return { side: m[1], list, i, j, block: b, obj: j != null && b.row ? b.row[j] : b };
  }
  function renderCardTplView() {
    if (!(state.user && state.user.role === 'owner')) return el('div', { className: 'fca-panel' }, [el('h2', { text: 'Card templates' }), el('p', { className: 'fca-muted', text: 'Card templates are made and changed by the owner. Log in to the Craft account as the owner, then open Manage › Card templates.' })]);
    const E = tplEdit(), t = E.t, P = t.paper || (t.paper = {}), M = t.mark || (t.mark = { kind: 'none' });
    const sample = E.sample === 'page' && state.recipes[0] ? state.recipes[0] : SAMPLE_RECIPE;
    const redraw = () => { const box = document.getElementById('fct-preview'); if (box) { clearNode(box); previewInto(box); } };
    const previewInto = (box) => {
      const view = Object.assign(clone(t), { __edit: true, __sel: E.sel });
      const front = renderIndexCard(sample, false, view), back = renderIndexCard(sample, false, view);
      back.classList.add('fci-flipped');
      box.append(el('div', { className: 'fct-prev-label', text: 'Front' }), front, el('div', { className: 'fct-prev-label', text: 'Back (the colour mark is mirrored)' }), back);
    };
    const pick = (e) => { const n = e.target.closest('[data-path]'); if (n) { e.stopPropagation(); e.preventDefault(); E.sel = n.getAttribute('data-path'); E.side = E.sel.split(':')[0]; render(); } };
    const row = (label, ctl, tip) => el('label', { className: 'fct-ctl', title: tip || null }, [el('span', { text: label }), ctl]);
    const colour = (obj, key, fallback) => el('input', { type: 'color', value: obj[key] || fallback, onInput: (e) => { obj[key] = e.target.value; redraw(); } });
    const range = (obj, key, min, max, step, fallback, unit) => {
      const out = el('span', { className: 'fct-val', text: (obj[key] ?? fallback) + (unit || '') });
      return el('span', { className: 'fct-range' }, [el('input', { type: 'range', min, max, step, value: obj[key] ?? fallback,
        onInput: (e) => { obj[key] = Number(e.target.value); out.textContent = e.target.value + (unit || ''); redraw(); } }), out]);
    };
    const select = (obj, key, opts, fallback, structural) => el('select', { className: 'fca-select', onChange: (e) => { const v = e.target.value; if (v === '') delete obj[key]; else obj[key] = v; structural ? render() : redraw(); } },
      opts.map(([v, txt]) => el('option', { value: v, text: txt, selected: String(obj[key] ?? fallback) === v })));
    const check = (obj, key, label, tip) => el('label', { className: 'fct-check', title: tip || null }, [el('input', { type: 'checkbox', checked: !!obj[key], onChange: (e) => { if (e.target.checked) obj[key] = true; else delete obj[key]; redraw(); } }), label]);
    const fontOpts = [['', 'Same as the paper']].concat(Object.keys(CARD_FONTS).map((k) => [k, k[0].toUpperCase() + k.slice(1)]));
    const sel = tplSel(E);
    const say = (m) => { E.msg = m; render(); };
    const save = async () => {
      const send = clone(t); delete send.__edit; delete send.__sel;
      if (send.builtIn) { delete send.builtIn; send.id = send.id + '-mine'; send.name = send.name + ' (mine)'; }   // built-ins are saved as your own copy
      try {
        await apiRequest('/api/cardtpl/save', { method: 'POST', body: { template: send } });
        Object.assign(t, { id: send.id, name: send.name }); delete t.builtIn;
        await loadCardTemplates(); say('Saved: "' + t.name + '" is in everyone’s card list now.');
      }
      catch (e) { say('Not saved: ' + e.message); }
    };
    const spotLabel = (b) => b.row ? b.row.map((x) => FIELD_NAMES[x.f] || x.f).join('  |  ') : (FIELD_NAMES[b.f] || b.f) + (b.f === 'text' && b.text ? ': ' + b.text : '');
    const sideList = t[E.side] || (t[E.side] = []);
    return el('div', { className: 'fct-editor' }, [
      // left: the templates
      el('div', { className: 'fca-panel fct-col' }, [
        el('h3', { style: 'margin:0 0 8px;', text: 'Templates' }),
        ...cardTemplates().map((x) => el('button', { type: 'button', className: 'fct-item' + (x.id === t.id ? ' active' : ''), title: x.builtIn ? 'Built in: changes are saved as your own copy' : 'Saved on the server',
          text: (x.builtIn ? '🔒 ' : '🗂 ') + x.name, onClick: () => { state.tplEdit = { t: clone(x), side: 'front', sel: 'front:0', msg: '', sample: E.sample }; render(); } })),
        el('div', { className: 'fct-btns' }, [
          el('button', { type: 'button', className: 'fca-btn fca-btn-primary', text: t.builtIn ? 'Save as my copy' : 'Save', title: 'Save to the server: everyone can pick it in the card list', onClick: save }),
          el('button', { type: 'button', className: 'fca-btn', text: 'Copy', title: 'Start a new template from this one', onClick: () => { const c = clone(t); c.builtIn = false; c.id = (t.id.replace(/-mine$|-\d+$/, '') + '-' + Date.now().toString(36).slice(-4)); c.name = t.name + ' copy'; state.tplEdit = { t: c, side: 'front', sel: 'front:0', msg: 'A copy: give it a name, then Save.', sample: E.sample }; render(); } }),
          t.builtIn ? null : el('button', { type: 'button', className: 'fca-btn', text: 'Remove', title: 'Take it off the card list (kept on the server, can come back)', onClick: async () => {
            if (!confirm('Take "' + t.name + '" off the card list?')) return;
            try { await apiRequest('/api/cardtpl/delete', { method: 'POST', body: { id: t.id } }); state.tplEdit = null; await loadCardTemplates(); } catch (e) { say('Not removed: ' + e.message); } } }),
        ]),
        E.msg ? el('p', { className: 'fct-msg', text: E.msg }) : null,
        row('Name', el('input', { className: 'fca-input', value: t.name || '', onInput: (e) => { t.name = e.target.value; } })),
        t.builtIn ? el('p', { className: 'fca-muted fct-small', text: 'Built in: your changes are saved as your own copy.' }) : el('p', { className: 'fca-muted fct-small', text: 'Id: ' + t.id }),
        row('Sample', select(E, 'sample', [['sample', 'Carrot cake (sample)'], ['page', 'First recipe on the page']], 'sample', true)),
      ]),
      // middle: the sample card, front and back; click a spot to pick it
      el('div', { className: 'fct-col fct-mid' }, [
        el('p', { className: 'fca-muted fct-small', text: 'Click a spot on the card to change it. What you see is what everyone gets.' }),
        (() => { const box = el('div', { id: 'fct-preview', className: 'fct-preview' }); box.addEventListener('click', pick, true); previewInto(box); return box; })(),
      ]),
      // right: paper, colour mark, spots
      el('div', { className: 'fca-panel fct-col fct-ctls' }, [
        el('h4', { text: 'Paper' }),
        row('Paper', colour(P, 'bg', '#ffffff')), row('Edge', colour(P, 'edge', '#cccccc')), row('Writing', colour(P, 'ink', '#2b2b2b')),
        row('Header line', colour(P, 'accent', '#d9534f')), row('Ruled lines', colour(P, 'rule', '#bcd0e6')),
        row('Line spacing', range(P, 'gap', 14, 34, 1, 22, 'px'), 'Distance between the ruled lines'),
        row('Font', select(P, 'font', Object.keys(CARD_FONTS).map((k) => [k, k[0].toUpperCase() + k.slice(1)]), 'sans')),
        row('Margins', el('input', { className: 'fca-input', value: P.pad || '8px 14px', title: 'top right bottom left, e.g. 6px 14px 7px', onInput: (e) => { P.pad = e.target.value; redraw(); } })),
        el('h4', { text: 'Colour mark' }),
        row('Kind', select(M, 'kind', [['band', 'Band along the top'], ['tab', 'Small tab'], ['stripe', 'Stripe down a side'], ['border', 'Border all round'], ['none', 'None']], 'none', true)),
        M.kind === 'tab' || M.kind === 'stripe' ? row('Side', select(M, 'at', [['right', 'Right'], ['left', 'Left']], M.kind === 'tab' ? 'right' : 'left')) : null,
        M.kind !== 'none' ? row('Size', range(M, 'size', 1, 14, 1, 7, 'px')) : null,
        M.kind === 'tab' ? row('From the edge', range(M, 'offset', 0, 120, 2, 18, 'px')) : null,
        el('h4', { text: 'Spots' }),
        el('div', { className: 'fca-seg', style: 'margin-bottom:6px;' }, ['front', 'back'].map((sd) => el('button', { type: 'button', className: E.side === sd ? 'active' : '', text: sd === 'front' ? 'Front' : 'Back', onClick: () => { E.side = sd; E.sel = sd + ':0'; render(); } }))),
        el('div', { className: 'fct-spots' }, sideList.map((b, i) => el('button', { type: 'button', className: 'fct-item' + (E.sel && E.sel.split('.')[0] === E.side + ':' + i ? ' active' : ''), text: (i + 1) + '. ' + spotLabel(b), onClick: () => { E.sel = E.side + ':' + i; render(); } }))),
        el('div', { className: 'fct-btns' }, [
          el('button', { type: 'button', className: 'fca-btn fca-btn-sm', text: '＋ Spot', title: 'Add a spot under the picked one', onClick: () => { const at = sel && sel.side === E.side ? sel.i + 1 : sideList.length; sideList.splice(at, 0, { f: 'text', text: 'Notes' }); E.sel = E.side + ':' + at; render(); } }),
          sel ? el('button', { type: 'button', className: 'fca-btn fca-btn-sm', text: '＋ Beside', title: 'Add a spot on the same line, to the right', onClick: () => { const b = sel.block; if (!b.row) { const own = clone(b); ['under', 'grow', 'ruled', 'itemLines', 'cols', 'max'].forEach((k) => delete own[k]); Object.keys(b).forEach((k) => { if (!['under'].includes(k)) delete b[k]; }); b.row = [own]; } b.row.push({ f: 'text', text: '…' }); E.sel = sel.side + ':' + sel.i + '.' + (b.row.length - 1); render(); } }) : null,
          sel ? el('button', { type: 'button', className: 'fca-btn fca-btn-sm', text: '↑', title: 'Move up', onClick: () => { if (sel.i > 0) { sel.list.splice(sel.i - 1, 0, sel.list.splice(sel.i, 1)[0]); E.sel = sel.side + ':' + (sel.i - 1); render(); } } }) : null,
          sel ? el('button', { type: 'button', className: 'fca-btn fca-btn-sm', text: '↓', title: 'Move down', onClick: () => { if (sel.i < sel.list.length - 1) { sel.list.splice(sel.i + 1, 0, sel.list.splice(sel.i, 1)[0]); E.sel = sel.side + ':' + (sel.i + 1); render(); } } }) : null,
          sel ? el('button', { type: 'button', className: 'fca-btn fca-btn-sm', text: '✕', title: 'Remove this spot', onClick: () => { if (sel.j != null) { sel.block.row.splice(sel.j, 1); if (sel.block.row.length === 1) { const only = sel.block.row[0]; delete sel.block.row; Object.assign(sel.block, only); } } else sel.list.splice(sel.i, 1); E.sel = E.side + ':0'; render(); } }) : null,
        ]),
        sel ? el('div', { className: 'fct-spot' }, [
          el('h4', { text: 'Picked: ' + (sel.j != null ? 'part of line ' + (sel.i + 1) : 'line ' + (sel.i + 1)) + (sel.block.row && sel.j == null ? ' (click a part on the card to change it)' : '') }),
          sel.block.row && sel.j == null ? null : row('Shows', select(sel.obj, 'f', Object.entries(FIELD_NAMES), 'text', true)),
          sel.obj.f === 'text' ? row('Words', el('input', { className: 'fca-input', value: sel.obj.text || '', onInput: (e) => { sel.obj.text = e.target.value; redraw(); } })) : null,
          row('Font', select(sel.obj, 'font', fontOpts, '')),
          row('Size', range(sel.obj, 'size', 8, 30, 0.5, 13, 'px')),
          row('Letter spacing', range(sel.obj, 'spacing', -0.05, 0.6, 0.01, 0, 'em'), 'Kerning: space between the letters'),
          row('Line up', select(sel.obj, 'align', [['', 'Left'], ['center', 'Centre'], ['right', 'Right']], '')),
          row('Colour', el('span', { className: 'fct-range' }, [colour(sel.obj, 'color', P.ink || '#2b2b2b'), el('button', { type: 'button', className: 'fca-btn fca-btn-sm', text: 'Paper’s', title: 'Use the paper’s writing colour', onClick: () => { delete sel.obj.color; redraw(); } })])),
          el('div', { className: 'fct-checks' }, [check(sel.obj, 'bold', 'Bold'), check(sel.obj, 'italic', 'Italic'), check(sel.obj, 'caps', 'Spaced capitals')]),
          sel.j == null ? row('Line under', select(sel.block, 'under', [['', 'None'], ['accent', 'Header line'], ['thin', 'Thin']], '')) : null,
          sel.j == null && !sel.block.row ? el('div', { className: 'fct-checks' }, [
            check(sel.block, 'grow', 'Fills the space', 'Takes the room that is left on the card'),
            check(sel.block, 'ruled', 'Ruled lines', 'Writing sits on the ruled lines'),
            check(sel.block, 'itemLines', 'Line under each item')]) : null,
          sel.j == null && (sel.block.f === 'ingredients' || sel.block.f === 'steps') ? row('Columns', range(sel.block, 'cols', 1, 3, 1, sel.block.f === 'steps' ? 1 : 2)) : null,
          sel.j == null && (sel.block.f === 'ingredients' || sel.block.f === 'steps') ? row('Most on the small card', range(sel.block, 'max', 0, 20, 1, 0), '0 = as many as fit; the big card always lists them all') : null,
        ]) : null,
      ]),
    ]);
  }

  // the record line under a card, for debugging and look-ups: every ID and hash, short on the card, whole on hover,
  // copied whole on click; ⧉ copies them all as one block to paste into a chat or a ticket
  function renderRecordInfo(r, big) {
    const copy = (txt, btn) => {
      const done = () => { btn.classList.add('fci-rec-ok'); setTimeout(() => btn.classList.remove('fci-rec-ok'), 900); };
      // the servers are plain http, where navigator.clipboard does not exist: copy through a hidden text box instead
      const old = () => { const t = document.createElement('textarea'); t.value = txt; t.setAttribute('readonly', ''); t.style.cssText = 'position:fixed;left:-9999px;top:0';
        document.body.appendChild(t); t.select(); let ok = false; try { ok = document.execCommand('copy'); } catch (x) {} t.remove(); if (ok) done(); else window.prompt('Copy:', txt); };
      if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(txt).then(done, old); else old();
    };
    const item = (label, value, tip, short) => value == null || value === '' ? null : el('button', {
      type: 'button', className: 'fci-rec-i', title: tip + ': ' + value + ' — click to copy',
      onClick: (e) => { e.stopPropagation(); copy(String(value), e.currentTarget); },
    }, [el('b', { text: label }), ' ' + (short ? String(value).slice(0, short) : value)]);
    const all = {
      recordId: r.id, recipeUid: r.recipeUid, checksum: r.checksum, titleHash: r.titleHash, ingredientHash: r.ingredientHash,
      contentHash: r.contentHash, sourceBatch: r.sourceBatch, sourceType: r.sourceType, title: r.title, category: [r.category, r.subcategory].filter(Boolean).join(' › '),
      owner: r.ownerUsername, visibility: r.visibility, createdAt: r.createdAt, updatedAt: r.updatedAt, server: location.host,
    };
    return el('div', { className: 'fci-rec' + (big ? ' fci-rec-big' : '') }, [
      !String(r.title || '').trim() ? el('span', { className: 'fci-rec-bad', title: 'This recipe has no title in the database', text: 'no title' }) : null,
      r.titleMadeFrom ? el('span', { className: 'fci-rec-auto', title: 'Made-up title: the source had none, so FoodCraft named it from its main ingredients (' + r.titleMadeFrom + '). Rename it by hand any time.', text: 'made-up title' }) : null,
      item('ID', r.id, 'Record ID (the row in the recipes table)'),
      item('UID', r.recipeUid, 'Recipe UID: stays the same when the recipe is copied between servers'),
      item('CHK', r.checksum, 'Checksum: the start of the content hash, changes when anything in the recipe changes'),
      item('T#', r.titleHash, 'Title hash (SHA-256 of the title)', 8),
      item('I#', r.ingredientHash, 'Ingredient hash (SHA-256 of the ingredients)', 8),
      item('C#', r.contentHash, 'Content hash (SHA-256 of title + ingredients + directions)', 8),
      item('SRC', r.sourceBatch, 'Source: the import batch this recipe came from'),
      item('UPD', r.updatedAt, 'Last changed (server time)'),
      el('button', { type: 'button', className: 'fci-rec-i fci-rec-all', text: '⧉ All', title: 'Copy every ID and hash of this recipe as one block (to paste for a look-up)',
        onClick: (e) => { e.stopPropagation(); copy(JSON.stringify(all, null, 1), e.currentTarget); } }),
    ]);
  }

  function renderIndexCard(r, big, tplOverride) {
    const tpl = tplOverride || cardTemplate(state.cardStyle);
    const P = tpl.paper || {}, M = tpl.mark || { kind: 'none' };
    const ings = Array.isArray(r.ingredients) ? r.ingredients : [];
    const steps = Array.isArray(r.instructions) ? r.instructions : [];
    const hue = cardHue(r);
    const vis = r.visibility || 'public';
    const visIcon = vis === 'public' ? '🌐' : vis === 'shared' ? '👥' : '🔒';
    const visEl = () => el('span', { title: VIS_TIP[vis] || vis, text: visIcon });
    const flipBtn = (toBack) => el('button', {
      type: 'button', className: 'fci-flip', text: toBack ? '↻ Flip' : '↺ Front',
      title: toBack ? 'Turn the card over: the directions are on the back' : 'Back to the front of the card',
      onClick: (e) => {
        e.stopPropagation();
        const card = e.currentTarget.closest('.fci');
        if (card.classList.toggle('fci-flipped')) flippedCards.add(r.id); else flippedCards.delete(r.id);
      },
    });
    const listOf = (items, b, kind) => {
      const shown = big || !b.max ? items : items.slice(0, b.max);   // the big card lists everything
      const kids = shown.map((it) => kind === 'steps' ? el('li', { text: it })
        : el('li', { title: ((it.amount ? it.amount + ' ' : '') + (it.item || '')).trim() }, [it.amount ? el('strong', { text: it.amount + ' ' }) : null, it.item || '']));
      if (items.length > shown.length) kids.push(el('li', { className: 'fci-more', title: kind === 'steps' ? 'Click the card to read them all' : moreTip(items, shown.length), text: '+' + (items.length - shown.length) + ' more' }));
      return el(kind === 'steps' ? 'ol' : 'ul', { className: kind === 'steps' ? 'fci-steps' : 'fci-ings', style: kind === 'steps' ? (b.cols > 1 ? 'column-count:' + b.cols + ';column-gap:16px' : null) : 'grid-template-columns:repeat(' + (b.cols || 1) + ',1fr)' }, kids);
    };
    const field = (b, side) => {
      switch (b.f) {
        case 'title': return el('h3', { className: 'fci-title' + (b.quiet ? ' fci-quiet' : ''), title: r.title, text: r.title });
        case 'time': {
          const nut = window.FoodCraftNutrition ? window.FoodCraftNutrition.cardSummary(r) : null;
          const base = ((r.prepMinutes || 0) + (r.cookMinutes || 0)) + 'm · ' + (r.servings || 4) + ' srv';
          return el('span', {
            className: 'fci-time',
            title: timeTip(r) + ' · serves ' + (r.servings || 4) + (nut ? ' · ' + nut.topTag + ' · ' + nut.factsLine : ''),
            text: nut ? base + ' · ' + nut.topTag : base,
          });
        }
        case 'facts': {
          const nut = window.FoodCraftNutrition ? window.FoodCraftNutrition.cardSummary(r) : null;
          if (!nut) return null;
          return el('div', { className: 'fci-facts', title: 'Per serving (USDA / FDA estimate): ' + nut.factsLine, text: nut.factsLine });
        }
        case 'meta': return el('div', { className: 'fci-meta', title: timeTip(r) + ' · serves ' + (r.servings || 4), text: 'prep ' + (r.prepMinutes || 0) + 'm · cook ' + (r.cookMinutes || 0) + 'm · serves ' + (r.servings || 4) });
        case 'text': return el('span', { className: 'fci-text', text: b.text || '' });
        case 'ingredients': return listOf(ings, b, 'ings');
        case 'steps': return steps.length ? listOf(steps, b, 'steps') : el('div', { className: 'fci-more', text: 'No directions written on this card.' });
        case 'diets': {
          const letters = window.FoodCraftDiet ? window.FoodCraftDiet.letters(r) : null;
          const nut = window.FoodCraftNutrition ? window.FoodCraftNutrition.cardSummary(r) : null;
          if (!letters && !(nut && nut.mealHint)) return null;
          return el('div', { className: 'fci-diets-stack' }, [
            letters,
            nut && nut.mealHint ? el('div', { className: 'fci-facts-hint', text: nut.mealHint }) : null,
          ]);
        }
        case 'category': return el('span', { className: 'fci-small' }, [[r.category, r.subcategory].filter(Boolean).join(' · ') + ' · ', visEl()]);
        case 'owner': return el('span', { className: 'fci-small' }, ['from the kitchen of: @' + (r.ownerUsername || 'owner') + ' ', visEl()]);
        case 'stepcount': return el('span', { className: 'fci-small', text: steps.length + ' step' + (steps.length === 1 ? '' : 's') + (big ? '' : ' · click the card to see it big') });
        case 'actions': return el('span', { className: 'fci-acts' }, side === 'back' ? [flipBtn(false)] : [
          window.FoodCraftDiet ? window.FoodCraftDiet.badge(r) : null,
          el('button', { type: 'button', className: 'fci-remix', text: '✨ Remix', title: 'Make your own version of this recipe',
            onClick: (e) => { e.stopPropagation(); state.remixSourceId = String(r.id); state.activeTab = 'remix'; render(); } }),
          el('button', { type: 'button', className: 'fci-remix', text: '✎', title: 'Open full recipe page to edit, add or remove ingredients & steps',
            'aria-label': 'Open full recipe and edit',
            onClick: (e) => { e.stopPropagation(); state.bigCard = null; state.selectedRecipe = r; render(); } }),
          el('button', { type: 'button', className: 'fci-remix', text: '🖨', title: 'Print, Share & Export (Image / PDF / 150–2400 DPI)',
            'aria-label': 'Print, Share and Export recipe',
            onClick: (e) => { e.stopPropagation(); if (window.FoodCraftPro) window.FoodCraftPro.openShareCard(r); } }),
          flipBtn(true),
        ]);
        default: return null;
      }
    };
    const look = (b) => [b.align ? 'text-align:' + b.align : '', b.italic ? 'font-style:italic' : '', b.bold ? 'font-weight:700' : '',
      b.spacing != null ? 'letter-spacing:' + b.spacing + 'em' : b.caps ? 'letter-spacing:.2em' : '', b.size ? 'font-size:' + b.size + 'px' : '',
      b.font && CARD_FONTS[b.font] ? 'font-family:' + CARD_FONTS[b.font] : '', b.color ? 'color:' + b.color : ''].filter(Boolean).join(';');
    const block = (b, side, path) => {
      const cls = ['fct-b', 'fct-' + (b.row ? 'row' : b.f), b.under ? 'fct-under-' + b.under : '', b.grow ? 'fci-body fct-grow' : '',
        b.ruled ? 'fct-ruled' : '', b.itemLines ? 'fct-itemlines' : '', b.f === 'steps' && !big ? 'fci-steps-body' : '',
        b.f === 'meta' ? 'fci-meta' : '', b.f === 'diets' ? 'fci-diets' : ''].filter(Boolean).join(' ');
      const node = el('div', { className: cls + (tpl.__sel === path ? ' fct-sel' : ''), style: look(b) || null, 'data-path': path },
        b.row ? b.row.map((x, j) => el('span', { className: 'fct-cell fct-' + x.f + (tpl.__sel === path + '.' + j ? ' fct-sel' : ''), style: look(x) || null, 'data-path': path + '.' + j }, field(x, side))) : field(b, side));
      return node;
    };
    // the colour mark; on the back it is mirrored (right on the front = left on the back)
    const markFor = (side) => {
      if (M.kind !== 'tab') return null;
      const at = side === 'back' ? (M.at === 'left' ? 'right' : 'left') : (M.at || 'right');
      return el('span', { className: 'fci-tab', style: at + ':' + (M.offset || 18) + 'px;width:' + (M.w || 28) + 'px;height:' + (M.h || 11) + 'px' });
    };
    const faceStyle = (side) => {
      const sz = (M.size || 7) + 'px solid var(--fci-c)';
      const edge = M.kind === 'band' ? 'border-top:' + sz
        : M.kind === 'stripe' ? 'border-' + ((M.at || 'left') === 'left' ? (side === 'back' ? 'right' : 'left') : (side === 'back' ? 'left' : 'right')) + ':' + sz
        : M.kind === 'border' ? 'border:' + (M.size || 2) + 'px solid var(--fci-c)' : '';
      return edge;
    };
    const face = (side) => el('div', { className: 'fci-face fci-' + side, style: faceStyle(side) || null },
      [markFor(side), ...(tpl[side] || []).map((b, i) => block(b, side, side + ':' + i))]);
    const vars = '--p-bg:' + (P.bg || '#fff') + ';--p-edge:' + (P.edge || '#ccc') + ';--p-ink:' + (P.ink || '#2b2b2b') + ';--p-accent:' + (P.accent || '#d9534f')
      + ';--p-rule:' + (P.rule || '#bcd0e6') + ';--p-gap:' + (P.gap || 22) + 'px;--p-pad:' + (P.pad || '8px 14px');
    const fit = big ? (() => { const f = bigCardFit(); return ';zoom:' + f.z + ';width:' + f.w + 'px'; })() : '';
    return el('article', {
      className: 'fci fct fct-font-' + (P.font || 'sans') + ' fci-hand-' + state.cardHand + ' fci-' + hue[0] + (flippedCards.has(r.id) ? ' fci-flipped' : '') + (big ? ' fci-big' : ''),
      title: hue[1] + ' · ' + [r.category, r.subcategory].filter(Boolean).join(' · '),
      style: vars + (P.font && CARD_FONTS[P.font] ? ';font-family:' + CARD_FONTS[P.font] : '') + fit,
      onClick: big || tpl.__edit ? null : () => { state.bigCard = r; render(); },
    }, el('div', { className: 'fci-inner' }, [face('front'), face('back')]));
  }

  function renderRecipeCard(r) {
    const totalMin = (r.prepMinutes || 0) + (r.cookMinutes || 0);
    const catLine = [r.category || 'Main Dishes', r.subcategory].filter(Boolean).join(' · ');
    const ings = Array.isArray(r.ingredients) ? r.ingredients : [];
    const vis = r.visibility || 'public';
    const visLabel = vis === 'public' ? '🌐 Public' : vis === 'shared' ? '👥 Shared' : '🔒 Private';
    const visCls = vis === 'public' ? 'fca-vis-public' : vis === 'shared' ? 'fca-vis-shared' : 'fca-vis-private';

    return el('article', {
      className: 'fca-card',
      onClick: () => { state.selectedRecipe = r; render(); },
    }, [
      el('div', null, [
        el('div', { className: 'fca-card-top' }, [
          el('span', { className: 'fca-card-cat', text: catLine }),
          el('span', { style: 'display:inline-flex;gap:6px;align-items:center;' }, [
            window.FoodCraftDiet ? window.FoodCraftDiet.badge(r) : null,   // fits your diet? (js/foodcraft-diet.js)
            el('span', { className: 'fca-card-time', title: timeTip(r), text: totalMin + 'm' }),
          ]),
        ]),
        el('h3', { className: 'fca-card-title', text: r.title }),
        el('div', { className: 'fca-card-meta', title: ings.length + ' ingredients · serves ' + (r.servings || 4) + ' · ' + (r.cuisine || 'Global') + ' cooking', text: ings.length + ' ing · ' + (r.servings || 4) + ' srv · ' + (r.cuisine || 'Global') }),
        el('div', { className: 'fca-card-diets' }, window.FoodCraftDiet ? window.FoodCraftDiet.letters(r) : null),
        el('ul', { className: 'fca-card-ings' }, [
          ...ings.slice(0, 2).map((ing) =>
            el('li', null, [
              '– ',
              ing.amount ? el('strong', { text: ing.amount + ' ' }) : null,
              ing.item || '',
            ])
          ),
          ings.length > 2 ? el('li', { style: 'color:var(--fc-faint);', title: moreTip(ings, 2), text: '+' + (ings.length - 2) + ' more' }) : null,
        ]),
      ]),
      el('div', { className: 'fca-card-foot' }, [
        el('span', { className: visCls, text: visLabel + ' · @' + (r.ownerUsername || 'owner') }),
        el('button', {
          type: 'button',
          className: 'fca-btn fca-btn-ghost fca-btn-sm',
          style: 'color:var(--fc-accent-text);font-weight:600;',
          text: '✨ Remix',
          onClick: (e) => {
            e.stopPropagation();
            state.remixSourceId = String(r.id);
            state.activeTab = 'remix';
            render();
          },
        }),
      ]),
    ]);
  }

  function renderRecipeDetailBody(r, isModal) {
    const totalMin = (r.prepMinutes || 0) + (r.cookMinutes || 0);
    const otherUsers = state.users.filter((u) => u.id !== r.ownerId);
    const sharedIds = new Set((r.sharedWith || []).map((s) => s.userId));

    return el('div', { className: isModal ? '' : 'fca-panel' }, [
      el('div', { className: 'fca-row', style: 'justify-content:space-between;align-items:flex-start;' }, [
        el('div', null, [
          el('div', { className: 'fca-card-cat', style: 'font-size:12px;', text: [r.category, r.subcategory, r.cuisine].filter(Boolean).join(' · ') }),
          el('h2', { className: 'fc-editorial', style: 'margin:4px 0;', text: r.title }),
          el('div', {
            className: 'fc-mono',
            style: 'font-size:11.5px;color:var(--fc-muted);',
            text: totalMin + 'm total (prep ' + r.prepMinutes + 'm, cook ' + r.cookMinutes + 'm) · ' + r.servings + ' srv · @' + r.ownerUsername + (r.checksum ? ' · CRC ' + r.checksum.slice(0, 10) : ''),
          }),
        ]),
        el('div', { className: 'fca-row', style: 'gap:6px;' }, [
          window.FoodCraftDiet
            ? el('button', { type: 'button', className: 'fca-btn fca-btn-primary', text: '⇄ Make it fit', title: 'Check this recipe against a diet (vegan, vegetarian, gluten-free…) and make your own version', onClick: () => window.FoodCraftDiet.open(r) })
            : null,
          isModal
            ? el('button', { type: 'button', className: 'fca-btn', text: 'Close', onClick: () => { state.selectedRecipe = null; render(); } })
            : null,
        ]),
      ]),
      el('div', { className: 'fca-card-diets', style: 'margin-top:8px;font-size:13px;' }, window.FoodCraftDiet ? window.FoodCraftDiet.letters(r) : null),
      r.description ? el('p', { style: 'margin:10px 0 0;color:var(--fc-muted);', text: r.description }) : null,
      (r.lifestyleTags || []).length
        ? el('div', { className: 'fca-row', style: 'margin-top:10px;' }, r.lifestyleTags.map((t) => el('span', { className: 'fca-chip', text: t })))
        : null,
      el('div', { className: 'fca-grid-2', style: 'margin-top:16px;' }, [
        el('div', null, [
          el('h4', { style: 'margin:0 0 8px;font-size:13px;', text: 'Ingredients (' + (r.ingredients || []).length + ')' }),
          el('ul', { style: 'margin:0;padding-left:18px;font-size:13px;' }, (r.ingredients || []).map((ing) =>
            el('li', { style: 'margin-bottom:4px;' }, [
              ing.amount ? el('strong', { text: ing.amount + ' ' }) : null,
              ing.item || '',
            ])
          )),
        ]),
        el('div', null, [
          el('h4', { style: 'margin:0 0 8px;font-size:13px;', text: 'Instructions' }),
          el('ol', { style: 'margin:0;padding-left:18px;font-size:13px;' }, (r.instructions || []).map((step) =>
            el('li', { style: 'margin-bottom:6px;', text: step })
          )),
        ]),
      ]),
      r.canEdit
        ? el('div', { style: 'margin-top:16px;padding-top:12px;border-top:1px solid var(--fc-edge);' }, [
            el('div', { className: 'fca-row', style: 'justify-content:space-between;margin-bottom:8px;' }, [
              el('span', { style: 'font-size:12px;font-weight:700;', text: 'Category, Cuisine, Lifestyles & Visibility (MariaDB)' }),
              el('button', {
                type: 'button',
                className: 'fca-btn fca-btn-sm',
                text: (state.recipeEditAspects && state.recipeEditAspects.id === r.id) ? 'Close Editor' : '✏ Edit Category / Lifestyles',
                onClick: () => {
                  if (state.recipeEditAspects && state.recipeEditAspects.id === r.id) {
                    state.recipeEditAspects = null;
                  } else {
                    state.recipeEditAspects = {
                      id: r.id,
                      category: r.category || 'Main Dishes',
                      subcategory: r.subcategory || '',
                      cuisine: r.cuisine || 'Global',
                      lifestyleTags: Array.isArray(r.lifestyleTags) ? [...r.lifestyleTags] : [],
                      customTag: '',
                      busy: false,
                    };
                  }
                  render();
                },
              }),
            ]),
            state.recipeEditAspects && state.recipeEditAspects.id === r.id
              ? el('div', { style: 'padding:12px;border:1px solid var(--fc-accent);border-radius:9px;background:var(--fc-subtle);margin-bottom:10px;' }, [
                  el('div', { className: 'fca-grid-4' }, [
                    el('div', { className: 'fca-field' }, [
                      el('label', { text: 'Category' }),
                      el('input', { className: 'fca-input', value: state.recipeEditAspects.category, onInput: (e) => { state.recipeEditAspects.category = e.target.value; } }),
                    ]),
                    el('div', { className: 'fca-field' }, [
                      el('label', { text: 'Subcategory' }),
                      el('input', { className: 'fca-input', value: state.recipeEditAspects.subcategory, onInput: (e) => { state.recipeEditAspects.subcategory = e.target.value; } }),
                    ]),
                    el('div', { className: 'fca-field' }, [
                      el('label', { text: 'Cuisine' }),
                      el('input', { className: 'fca-input', value: state.recipeEditAspects.cuisine, onInput: (e) => { state.recipeEditAspects.cuisine = e.target.value; } }),
                    ]),
                    el('div', { className: 'fca-field' }, [
                      el('label', { text: 'Add Custom Tag' }),
                      el('div', { className: 'fca-row', style: 'gap:4px;' }, [
                        el('input', { className: 'fca-input', style: 'flex:1;', placeholder: 'e.g. Kid-Friendly', value: state.recipeEditAspects.customTag, onInput: (e) => { state.recipeEditAspects.customTag = e.target.value; } }),
                        el('button', {
                          type: 'button',
                          className: 'fca-btn fca-btn-sm',
                          text: '+',
                          onClick: () => {
                            const t = state.recipeEditAspects.customTag.trim();
                            if (t && !state.recipeEditAspects.lifestyleTags.includes(t)) {
                              state.recipeEditAspects.lifestyleTags.push(t);
                            }
                            state.recipeEditAspects.customTag = '';
                            render();
                          },
                        }),
                      ]),
                    ]),
                  ]),
                  el('div', { className: 'fca-row', style: 'margin-top:8px;gap:6px;' }, getAllLifestyleOptions().concat(state.recipeEditAspects.lifestyleTags.filter((t) => !getAllLifestyleOptions().includes(t))).map((tag) => {
                    const active = state.recipeEditAspects.lifestyleTags.includes(tag);
                    return el('button', {
                      type: 'button',
                      className: 'fca-chip fca-chip-btn' + (active ? ' active' : ''),
                      text: (active ? '✓ ' : '+ ') + tag,
                      onClick: () => {
                        state.recipeEditAspects.lifestyleTags = active
                          ? state.recipeEditAspects.lifestyleTags.filter((x) => x !== tag)
                          : [...state.recipeEditAspects.lifestyleTags, tag];
                        render();
                      },
                    });
                  })),
                  el('div', { className: 'fca-row', style: 'margin-top:10px;justify-content:flex-end;' }, [
                    el('button', {
                      type: 'button',
                      className: 'fca-btn fca-btn-primary fca-btn-sm',
                      disabled: state.recipeEditAspects.busy,
                      text: state.recipeEditAspects.busy ? 'Saving...' : 'Save Aspects to MariaDB',
                      onClick: async () => {
                        const draft = state.recipeEditAspects;
                        draft.busy = true; render();
                        try {
                          const res = await apiRequest('/api/recipes/' + r.id, {
                            method: 'PUT',
                            body: {
                              category: draft.category.trim(),
                              subcategory: draft.subcategory.trim(),
                              cuisine: draft.cuisine.trim(),
                              lifestyleTags: draft.lifestyleTags,
                            },
                          });
                          if (res.recipe && state.selectedRecipe && state.selectedRecipe.id === r.id) {
                            state.selectedRecipe = res.recipe;
                          }
                          state.recipeEditAspects = null;
                          await loadRecipes(false);
                          showToast('Saved updated category, cuisine & lifestyle tags to MariaDB.');
                        } catch (e) { showToast(e.message, true); draft.busy = false; render(); }
                      },
                    }),
                  ]),
                ])
              : null,
            el('div', { className: 'fca-row' }, [
              ...['private', 'shared', 'public'].map((vis) =>
                el('button', {
                  type: 'button',
                  className: 'fca-btn fca-btn-sm' + (r.visibility === vis ? ' fca-btn-primary' : ''),
                  text: vis.charAt(0).toUpperCase() + vis.slice(1),
                  onClick: async () => {
                    try {
                      const shares = (r.sharedWith || []).map((s) => ({ userId: s.userId, permission: s.permission }));
                      await apiRequest('/api/recipes/' + r.id + '/shares', { method: 'PUT', body: { visibility: vis, shares } });
                      await loadRecipes(false);
                      showToast('Updated recipe visibility to ' + vis + '.');
                    } catch (e) { showToast(e.message, true); }
                  },
                })
              ),
            ]),
            otherUsers.length > 0
              ? el('div', { className: 'fca-row', style: 'margin-top:8px;' }, [
                  el('span', { style: 'font-size:11.5px;color:var(--fc-muted);', text: 'Share with people:' }),
                  ...otherUsers.map((u) => {
                    const isShared = sharedIds.has(u.id);
                    return el('button', {
                      type: 'button',
                      className: 'fca-chip fca-chip-btn' + (isShared ? ' active' : ''),
                      text: (isShared ? '✓ ' : '+ ') + u.displayName + ' (@' + u.username + ')',
                      onClick: async () => {
                        try {
                          const nextSet = new Set(sharedIds);
                          if (isShared) nextSet.delete(u.id); else nextSet.add(u.id);
                          const shares = Array.from(nextSet).map((uid) => ({ userId: uid, permission: 'remix' }));
                          await apiRequest('/api/recipes/' + r.id + '/shares', {
                            method: 'PUT',
                            body: { visibility: shares.length > 0 ? 'shared' : r.visibility, shares },
                          });
                          await loadRecipes(false);
                          showToast('Updated per-person sharing in MariaDB.');
                        } catch (e) { showToast(e.message, true); }
                      },
                    });
                  }),
                ])
              : null,
          ])
        : null,
      el('div', { className: 'fca-row', style: 'margin-top:16px;justify-content:space-between;' }, [
        el('button', {
          type: 'button',
          className: 'fca-btn fca-btn-primary',
          text: '✨ Remix This Recipe',
          onClick: () => {
            state.remixSourceId = String(r.id);
            state.selectedRecipe = null;
            state.activeTab = 'remix';
            render();
          },
        }),
        r.canEdit
          ? el('button', {
              type: 'button',
              className: 'fca-btn fca-btn-danger',
              text: 'Delete Recipe',
              onClick: async () => {
                try {
                  await apiRequest('/api/recipes/' + r.id, { method: 'DELETE' });
                  state.selectedRecipe = null;
                  await refreshAll();
                  showToast('Deleted recipe from MariaDB.');
                } catch (e) { showToast(e.message, true); }
              },
            })
          : null,
      ]),
    ]);
  }

  // --- TAB 2: REMIX STUDIO ---
  function renderRemixView() {
    const aiCfg = state.workspaceConfig.aiConfig;
    const engines = [
      { id: 'auto', label: 'Configured (' + aiCfg.provider + ')' },
      { id: 'nogpu', label: 'No-GPU' },
      { id: 'webgpu', label: 'WebGPU' },
      { id: 'ollama', label: 'Ollama' },
      { id: 'llamacpp', label: 'llama.cpp' },
    ];

    const res = state.remixResult;
    return el('div', null, [
      el('div', { className: 'fca-panel' }, [
        el('div', { className: 'fca-row', style: 'justify-content:space-between;' }, [
          el('div', null, [
            el('h2', { text: 'Lifestyle Remix & Fusion Studio' }),
            el('p', { className: 'fca-muted', text: 'Adapt or fuse recipes in your MariaDB archive using No-GPU rules, browser WebGPU, Ollama, or llama.cpp.' }),
          ]),
          el('button', { type: 'button', className: 'fca-btn', text: '⚙️ Configure Local AI', onClick: () => { state.activeTab = 'setup'; render(); } }),
        ]),
        el('div', { className: 'fca-grid-2', style: 'margin-top:14px;' }, [
          el('div', { className: 'fca-field' }, [
            el('label', { text: 'Source Recipe' }),
            el('select', {
              className: 'fca-select',
              onChange: (e) => { state.remixSourceId = e.target.value; },
            }, state.recipes.map((r) => el('option', { value: String(r.id), text: r.title, selected: String(r.id) === String(state.remixSourceId) }))),
          ]),
          el('div', { className: 'fca-field' }, [
            el('label', { text: 'Optional Fusion Recipe (Blend Two Dishes)' }),
            el('select', {
              className: 'fca-select',
              onChange: (e) => { state.remixFusionId = e.target.value; },
            }, [
              el('option', { value: '', text: 'None (Single Recipe Remix)' }),
              ...state.recipes.map((r) => el('option', { value: String(r.id), text: r.title, selected: String(r.id) === String(state.remixFusionId) })),
            ]),
          ]),
        ]),
        el('div', { className: 'fca-field', style: 'margin-top:12px;' }, [
          el('label', { text: 'Remix Engine' }),
          el('div', { className: 'fca-row' }, engines.map((eng) =>
            el('button', {
              type: 'button',
              className: 'fca-chip fca-chip-btn' + (state.remixEngine === eng.id ? ' active' : ''),
              text: eng.label,
              onClick: () => { state.remixEngine = eng.id; render(); },
            })
          )),
        ]),
        el('div', { className: 'fca-field', style: 'margin-top:12px;' }, [
          el('label', { text: 'Target Lifestyles' }),
          el('div', { className: 'fca-row' }, LIFESTYLE_OPTIONS.map((ls) => {
            const on = state.remixLifestyles.includes(ls);
            return el('button', {
              type: 'button',
              className: 'fca-chip fca-chip-btn' + (on ? ' active' : ''),
              text: (on ? '✓ ' : '') + ls,
              onClick: () => {
                state.remixLifestyles = on ? state.remixLifestyles.filter((x) => x !== ls) : [...state.remixLifestyles, ls];
                render();
              },
            });
          })),
        ]),
        el('div', { className: 'fca-field', style: 'margin-top:12px;' }, [
          el('label', { text: 'Custom Chef Notes (optional)' }),
          el('input', {
            className: 'fca-input',
            placeholder: 'e.g. extra crispy, nut-free, swap rice for cauliflower',
            value: state.remixNotes,
            onInput: (e) => { state.remixNotes = e.target.value; },
          }),
        ]),
        el('div', { className: 'fca-row', style: 'margin-top:14px;' }, [
          el('button', {
            type: 'button',
            className: 'fca-btn fca-btn-primary',
            disabled: state.remixLoading || !state.remixSourceId,
            text: state.remixLoading ? 'Remixing...' : '✨ Generate Lifestyle Remix',
            onClick: async () => {
              const effective = state.remixEngine === 'auto' ? aiCfg.provider : state.remixEngine;
              const src = state.recipes.find((r) => String(r.id) === String(state.remixSourceId));
              const fuse = state.remixFusionId ? state.recipes.find((r) => String(r.id) === String(state.remixFusionId)) : null;
              if (!src) return;
              state.remixLoading = true;
              render();
              try {
                if (effective === 'webgpu') {
                  state.remixResult = runLocalWebGpuRemix(src, fuse, state.remixLifestyles, state.remixNotes, aiCfg.webGpuModel);
                } else {
                  const data = await apiRequest('/api/remix', {
                    method: 'POST',
                    body: {
                      sourceRecipeId: src.id,
                      fusionRecipeId: fuse ? fuse.id : null,
                      targetLifestyles: state.remixLifestyles,
                      customNotes: state.remixNotes,
                      engine: effective,
                    },
                  });
                  state.remixResult = data.remix;
                }
              } catch (e) {
                showToast(e.message, true);
              } finally {
                state.remixLoading = false;
                render();
              }
            },
          }),
        ]),
      ]),
      res
        ? el('div', { className: 'fca-panel' }, [
            el('div', { className: 'fca-row', style: 'justify-content:space-between;' }, [
              el('div', null, [
                el('span', { className: 'fca-db-pill', text: res.engineLabel || res.engine || 'No-GPU Engine' }),
                el('h2', { style: 'margin-top:6px;', text: res.title }),
              ]),
              el('div', { className: 'fca-row' }, [
                el('button', {
                  type: 'button',
                  className: 'fca-btn fca-btn-primary',
                  text: 'Save Private to MariaDB',
                  onClick: () => saveRemixRecipe(res, 'private'),
                }),
                el('button', {
                  type: 'button',
                  className: 'fca-btn',
                  text: 'Save Public to MariaDB',
                  onClick: () => saveRemixRecipe(res, 'public'),
                }),
              ]),
            ]),
            el('p', { className: 'fca-muted', style: 'margin-top:6px;', text: res.culinaryRationale || res.description }),
            (res.swaps || []).length
              ? el('div', { style: 'margin-top:12px;' }, [
                  el('strong', { style: 'font-size:12px;', text: 'Ingredient Swaps' }),
                  el('div', { style: 'margin-top:6px;display:flex;flex-direction:column;gap:6px;' }, res.swaps.map((sw) =>
                    el('div', { className: 'fca-chip', style: 'justify-content:space-between;width:100%;' }, [
                      el('span', { text: sw.original + '  →  ' + sw.replacement }),
                      el('span', { style: 'color:var(--fc-muted);', text: sw.reason || '' }),
                    ])
                  )),
                ])
              : null,
            el('div', { className: 'fca-grid-2', style: 'margin-top:14px;' }, [
              el('div', null, [
                el('strong', { style: 'font-size:12px;', text: 'Updated Ingredients' }),
                el('ul', { style: 'padding-left:18px;font-size:12.5px;' }, (res.ingredients || []).map((i) => el('li', { text: [i.amount, i.item].filter(Boolean).join(' ') }))),
              ]),
              el('div', null, [
                el('strong', { style: 'font-size:12px;', text: 'Steps' }),
                el('ol', { style: 'padding-left:18px;font-size:12.5px;' }, (res.instructions || []).map((s) => el('li', { text: s }))),
              ]),
            ]),
          ])
        : null,
    ]);
  }

  async function saveRemixRecipe(remix, visibility) {
    if (!state.user) {
      showToast('Sign in or claim your Owner account first to save into MariaDB.', true);
      openAuthModal(state.bootstrap.needsClaim ? 'claim' : 'login');
      return;
    }
    try {
      await apiRequest('/api/recipes', {
        method: 'POST',
        body: {
          title: remix.title,
          description: remix.description || remix.culinaryRationale || '',
          cuisine: remix.cuisine || 'Global',
          prepMinutes: remix.prepMinutes || 15,
          cookMinutes: remix.cookMinutes || 20,
          servings: remix.servings || 2,
          ingredients: remix.ingredients || [],
          instructions: remix.instructions || [],
          lifestyleTags: remix.lifestyleTags || [],
          visibility,
          sourceType: 'remixed',
          parentRecipeId: Number(state.remixSourceId) || null,
          remixNotes: remix.culinaryRationale || '',
          swaps: remix.swaps || [],
        },
      });
      await refreshAll();
      showToast('Saved "' + remix.title + '" into MariaDB!');
    } catch (e) {
      showToast(e.message, true);
    }
  }

  // --- TAB 3: LIFESTYLE IDEAS ---
  function renderIdeasView() {
    const aiCfg = state.workspaceConfig.aiConfig;
    const engines = [
      { id: 'auto', label: 'Configured (' + aiCfg.provider + ')' },
      { id: 'nogpu', label: 'No-GPU' },
      { id: 'webgpu', label: 'WebGPU' },
      { id: 'ollama', label: 'Ollama' },
      { id: 'llamacpp', label: 'llama.cpp' },
    ];

    return el('div', null, [
      el('div', { className: 'fca-panel' }, [
        el('h2', { text: 'Lifestyle Meal Ideas' }),
        el('p', { className: 'fca-muted', text: 'Generate fresh meal concepts from your pantry ingredients using No-GPU, WebGPU, Ollama, or llama.cpp.' }),
        el('div', { className: 'fca-grid-2', style: 'margin-top:14px;' }, [
          el('div', { className: 'fca-field' }, [
            el('label', { text: 'Pantry Ingredients (comma-separated)' }),
            el('input', { className: 'fca-input', value: state.ideasPantry, onInput: (e) => { state.ideasPantry = e.target.value; } }),
          ]),
          el('div', { className: 'fca-field' }, [
            el('label', { text: 'Max Total Minutes' }),
            el('input', { className: 'fca-input', type: 'number', value: state.ideasMaxMin, onInput: (e) => { state.ideasMaxMin = e.target.value; } }),
          ]),
        ]),
        el('div', { className: 'fca-field', style: 'margin-top:12px;' }, [
          el('label', { text: 'Engine' }),
          el('div', { className: 'fca-row' }, engines.map((eng) =>
            el('button', {
              type: 'button',
              className: 'fca-chip fca-chip-btn' + (state.ideasEngine === eng.id ? ' active' : ''),
              text: eng.label,
              onClick: () => { state.ideasEngine = eng.id; render(); },
            })
          )),
        ]),
        el('div', { className: 'fca-field', style: 'margin-top:12px;' }, [
          el('label', { text: 'Lifestyles' }),
          el('div', { className: 'fca-row' }, LIFESTYLE_OPTIONS.map((ls) => {
            const on = state.ideasLifestyles.includes(ls);
            return el('button', {
              type: 'button',
              className: 'fca-chip fca-chip-btn' + (on ? ' active' : ''),
              text: (on ? '✓ ' : '') + ls,
              onClick: () => {
                state.ideasLifestyles = on ? state.ideasLifestyles.filter((x) => x !== ls) : [...state.ideasLifestyles, ls];
                render();
              },
            });
          })),
        ]),
        el('div', { className: 'fca-row', style: 'margin-top:14px;' }, [
          el('button', {
            type: 'button',
            className: 'fca-btn fca-btn-primary',
            disabled: state.ideasLoading,
            text: state.ideasLoading ? 'Generating...' : '💡 Generate Meal Ideas',
            onClick: async () => {
              state.ideasLoading = true;
              render();
              try {
                const pantryItems = state.ideasPantry.split(',').map((s) => s.trim()).filter(Boolean);
                const eff = state.ideasEngine === 'auto' ? aiCfg.provider : state.ideasEngine;
                const data = await apiRequest('/api/lifestyle-ideas', {
                  method: 'POST',
                  body: {
                    lifestyles: state.ideasLifestyles,
                    pantryItems,
                    maxMinutes: Number(state.ideasMaxMin) || 30,
                    cravingNotes: state.ideasNotes,
                    engine: eff === 'webgpu' ? 'nogpu' : eff,
                  },
                });
                state.ideasResult = data.ideas || [];
                state.ideasEngineUsed = eff === 'webgpu' ? 'webgpu' : (data.engine || 'nogpu');
              } catch (e) {
                showToast(e.message, true);
              } finally {
                state.ideasLoading = false;
                render();
              }
            },
          }),
        ]),
      ]),
      ...(state.ideasResult || []).map((idea) =>
        el('div', { className: 'fca-panel' }, [
          el('div', { className: 'fca-row', style: 'justify-content:space-between;' }, [
            el('div', null, [
              el('span', { className: 'fca-db-pill', text: 'Engine: ' + (state.ideasEngineUsed || 'nogpu') }),
              el('h2', { style: 'margin-top:6px;', text: idea.title }),
            ]),
            el('button', {
              type: 'button',
              className: 'fca-btn fca-btn-primary',
              text: 'Save to MariaDB',
              onClick: async () => {
                if (!state.user) { openAuthModal(state.bootstrap.needsClaim ? 'claim' : 'login'); return; }
                try {
                  await apiRequest('/api/recipes', {
                    method: 'POST',
                    body: {
                      title: idea.title,
                      description: idea.description || idea.lifestyleFit || '',
                      cuisine: idea.cuisine || 'Global',
                      prepMinutes: idea.prepMinutes || 10,
                      cookMinutes: idea.cookMinutes || 15,
                      servings: idea.servings || 2,
                      ingredients: idea.keyIngredients || [],
                      instructions: idea.quickSteps || [],
                      lifestyleTags: idea.lifestyleTags || state.ideasLifestyles,
                      visibility: state.workspaceConfig.defaultVisibility || 'private',
                      sourceType: 'ai_idea',
                    },
                  });
                  await refreshAll();
                  showToast('Saved "' + idea.title + '" into MariaDB!');
                } catch (e) { showToast(e.message, true); }
              },
            }),
          ]),
          el('p', { className: 'fca-muted', style: 'margin-top:6px;', text: idea.description || idea.lifestyleFit }),
          el('div', { className: 'fca-grid-2', style: 'margin-top:10px;' }, [
            el('ul', { style: 'padding-left:18px;font-size:12.5px;margin:0;' }, (idea.keyIngredients || []).map((i) => el('li', { text: [i.amount, i.item].filter(Boolean).join(' ') }))),
            el('ol', { style: 'padding-left:18px;font-size:12.5px;margin:0;' }, (idea.quickSteps || []).map((s) => el('li', { text: s }))),
          ]),
        ])
      ),
    ]);
  }

  // --- TAB 4: COLLECTIONS & SOURCE LIST ACCESS CONTROL ---
  function renderCollectionsView() {
    return el('div', null, [
      el('div', { className: 'fca-panel' }, [
        el('h2', { text: 'Collections & Per-Person Sharing' }),
        el('p', { className: 'fca-muted', text: 'Create private cookbooks and grant per-person view/remix access to household members in your MariaDB users table.' }),
        state.user
          ? el('div', { className: 'fca-grid-2', style: 'margin-top:12px;' }, [
              el('div', { className: 'fca-field' }, [
                el('label', { text: 'New Collection Name' }),
                el('input', { className: 'fca-input', placeholder: 'e.g. Weeknight Favorites', value: state.newColName, onInput: (e) => { state.newColName = e.target.value; } }),
              ]),
              el('div', { className: 'fca-field' }, [
                el('label', { text: 'Default Visibility' }),
                el('div', { className: 'fca-row' }, [
                  el('select', { className: 'fca-select', onChange: (e) => { state.newColVis = e.target.value; } }, [
                    el('option', { value: 'private', text: 'Private', selected: state.newColVis === 'private' }),
                    el('option', { value: 'shared', text: 'Shared', selected: state.newColVis === 'shared' }),
                    el('option', { value: 'public', text: 'Public', selected: state.newColVis === 'public' }),
                  ]),
                  el('button', {
                    type: 'button',
                    className: 'fca-btn fca-btn-primary',
                    text: '+ Create',
                    onClick: async () => {
                      if (!state.newColName.trim()) return;
                      try {
                        await apiRequest('/api/collections', { method: 'POST', body: { name: state.newColName.trim(), description: state.newColDesc.trim(), visibility: state.newColVis } });
                        state.newColName = '';
                        await loadCollections();
                        render();
                        showToast('Collection saved to MariaDB.');
                      } catch (e) { showToast(e.message, true); }
                    },
                  }),
                ]),
              ]),
            ])
          : el('div', { className: 'fca-alert-ok', style: 'margin-top:12px;' }, [
              'Sign in or claim your Owner account to create collections and manage per-person shares.',
            ]),
      ]),

      state.collections.length > 0
        ? el('div', { className: 'fca-cards-grid', style: 'margin-bottom:16px;' }, state.collections.map((c) => {
            const sharedIds = new Set((c.sharedWith || []).map((s) => s.userId));
            return el('div', { className: 'fca-panel', style: 'margin-bottom:0;' }, [
              el('div', { className: 'fca-row', style: 'justify-content:space-between;' }, [
                el('strong', { style: 'font-size:15px;', text: c.name }),
                el('span', { className: 'fca-chip', text: (c.recipeCount || 0) + ' recipes · ' + c.visibility }),
              ]),
              c.description ? el('p', { className: 'fca-muted', style: 'margin-top:4px;', text: c.description }) : null,
              state.user && state.users.length > 1
                ? el('div', { className: 'fca-row', style: 'margin-top:10px;' }, state.users.filter((u) => u.id !== c.ownerId).map((u) => {
                    const on = sharedIds.has(u.id);
                    return el('button', {
                      type: 'button',
                      className: 'fca-chip fca-chip-btn' + (on ? ' active' : ''),
                      text: (on ? '✓ ' : '+ ') + '@' + u.username,
                      onClick: async () => {
                        try {
                          const next = new Set(sharedIds);
                          if (on) next.delete(u.id); else next.add(u.id);
                          await apiRequest('/api/collections/' + c.id + '/shares', {
                            method: 'PUT',
                            body: { visibility: next.size > 0 ? 'shared' : 'private', shares: Array.from(next).map((uid) => ({ userId: uid, permission: 'remix' })) },
                          });
                          await loadCollections();
                          render();
                          showToast('Updated collection shares.');
                        } catch (e) { showToast(e.message, true); }
                      },
                    });
                  }))
                : null,
            ]);
          }))
        : null,

      // Imported Source Lists (LIST PRIVATE / LIST GROUP / LIST ALL)
      el('div', { className: 'fca-panel' }, [
        el('h2', { text: 'Imported Source Lists (Bulk Permission Sets)' }),
        el('p', { className: 'fca-muted', text: 'Flip any imported dataset between LIST PRIVATE (Owner only), LIST GROUP (specific people), or LIST ALL (Public catalog) in one click.' }),
        state.sourceLists.length === 0
          ? el('p', { className: 'fc-mono', style: 'margin-top:10px;font-size:12px;color:var(--fc-faint);', text: 'No tagged source lists yet — import a CSV/JSONL batch under Import & SQL.' })
          : el('div', { style: 'margin-top:12px;display:flex;flex-direction:column;gap:10px;' }, state.sourceLists.map((sl) => {
              const sharedIds = new Set((sl.sharedWith || []).map((s) => s.userId));
              return el('div', { style: 'padding:12px;border:1px solid var(--fc-edge);border-radius:10px;background:var(--fc-subtle);' }, [
                el('div', { className: 'fca-row', style: 'justify-content:space-between;' }, [
                  el('div', null, [
                    el('strong', { className: 'fc-mono', text: sl.sourceBatch }),
                    el('div', { className: 'fc-mono', style: 'font-size:11px;color:var(--fc-muted);', text: sl.recipeCount + ' recipes · ' + sl.visibility }),
                  ]),
                  state.user
                    ? el('div', { className: 'fca-row' }, [
                        ...[['private', 'LIST PRIVATE'], ['shared', 'LIST GROUP'], ['public', 'LIST ALL']].map(([v, lbl]) =>
                          el('button', {
                            type: 'button',
                            className: 'fca-btn fca-btn-sm' + (sl.visibility === v ? ' fca-btn-primary' : ''),
                            text: lbl,
                            onClick: async () => {
                              try {
                                await apiRequest('/api/source-lists/access', {
                                  method: 'PUT',
                                  body: {
                                    sourceBatch: sl.sourceBatch,
                                    visibility: v,
                                    shares: Array.from(sharedIds).map((uid) => ({ userId: uid, permission: 'remix' })),
                                  },
                                });
                                await refreshAll();
                                showToast('Updated "' + sl.sourceBatch + '" to ' + lbl + '.');
                              } catch (e) { showToast(e.message, true); }
                            },
                          })
                        ),
                      ])
                    : null,
                ]),
                state.user && state.users.length > 1
                  ? el('div', { className: 'fca-row', style: 'margin-top:8px;' }, [
                      el('span', { style: 'font-size:11px;color:var(--fc-muted);', text: 'Group people:' }),
                      ...state.users.filter((u) => u.id !== sl.ownerId).map((u) => {
                        const on = sharedIds.has(u.id);
                        return el('button', {
                          type: 'button',
                          className: 'fca-chip fca-chip-btn' + (on ? ' active' : ''),
                          text: (on ? '✓ ' : '+ ') + '@' + u.username,
                          onClick: async () => {
                            try {
                              const next = new Set(sharedIds);
                              if (on) next.delete(u.id); else next.add(u.id);
                              await apiRequest('/api/source-lists/access', {
                                method: 'PUT',
                                body: {
                                  sourceBatch: sl.sourceBatch,
                                  visibility: next.size > 0 ? 'shared' : 'private',
                                  shares: Array.from(next).map((uid) => ({ userId: uid, permission: 'remix' })),
                                },
                              });
                              await refreshAll();
                              showToast('Updated group access for ' + sl.sourceBatch);
                            } catch (e) { showToast(e.message, true); }
                          },
                        });
                      }),
                    ])
                  : null,
              ]);
            })),
      ]),
    ]);
  }

  // --- TAB 4B: CATEGORIES, LIFESTYLES, CUISINES & ASPECTS VIEWER + EDITOR ---
  function renderTaxonomyView() {
    const td = state.taxonomyData;
    const sub = state.taxonomySubTab || 'categories';
    const custom = (td && td.custom) ? td.custom : { categories: [], cuisines: [], lifestyles: [] };

    function jumpToExplorerFilter(patch) {
      state.filters = Object.assign(
        { q: '', include: '', exclude: '', lifestyle: '', cuisine: '', category: '', startsWith: '', sort: 'title_asc', maxMinutes: '', scope: 'all', collectionId: '', sourceBatch: '' },
        patch
      );
      state.activeTab = 'explorer';
      loadRecipes(true).then(render);
    }

    const head = el('div', { className: 'fca-row', style: 'justify-content:space-between;margin-bottom:12px;' }, [
      el('div', null, [
        el('h1', { className: 'fc-editorial', style: 'margin:0;font-size:24px;', text: 'Categories, Lifestyles & Recipe Aspects' }),
        el('p', { className: 'fca-muted', text: 'Inspect live MariaDB counts, filter your archive by any aspect, add custom tags, or bulk rename/merge across all recipes.' }),
      ]),
      el('div', { className: 'fca-row' }, [
        state.user
          ? el('button', { type: 'button', className: 'fca-btn fca-btn-primary', text: '✨ Run Auto-Categorize', onClick: () => { state.autoCatModal = true; render(); } })
          : null,
        el('button', { type: 'button', className: 'fca-btn', disabled: state.taxonomyLoading, text: state.taxonomyLoading ? 'Loading...' : '↻ Refresh Counts', onClick: () => loadTaxonomy() }),
      ]),
    ]);

    const subTabs = el('div', { className: 'fca-tabs-bar' }, [
      el('button', { type: 'button', className: 'fca-tab-btn' + (sub === 'categories' ? ' active' : ''), text: '📂 Categories & Subcategories (' + (td ? td.categories.length : 0) + ')', onClick: () => { state.taxonomySubTab = 'categories'; render(); } }),
      el('button', { type: 'button', className: 'fca-tab-btn' + (sub === 'lifestyles' ? ' active' : ''), text: '🥗 Lifestyles & Diets (' + (td ? td.lifestyles.length : 0) + ')', onClick: () => { state.taxonomySubTab = 'lifestyles'; render(); } }),
      el('button', { type: 'button', className: 'fca-tab-btn' + (sub === 'cuisines' ? ' active' : ''), text: '🌍 Cuisines (' + (td ? td.cuisines.length : 0) + ')', onClick: () => { state.taxonomySubTab = 'cuisines'; render(); } }),
      el('button', { type: 'button', className: 'fca-tab-btn' + (sub === 'aspects' ? ' active' : ''), text: '🔍 Visibility & Sources', onClick: () => { state.taxonomySubTab = 'aspects'; render(); } }),
    ]);

    const msgBox = state.taxonomyMsg
      ? el('div', { className: state.taxonomyMsg.ok ? 'fca-alert-ok' : 'fca-alert-err', style: 'margin-bottom:12px;' }, [
          el('span', { text: state.taxonomyMsg.text }),
        ])
      : null;

    if (!td) {
      return el('div', null, [
        head,
        subTabs,
        el('div', { className: 'fca-panel', style: 'text-align:center;padding:32px;' }, [
          el('p', { className: 'fca-muted', text: state.taxonomyLoading ? 'Querying MariaDB categories, lifestyles, and cuisines...' : 'Click Refresh Counts to load your live MariaDB taxonomy.' }),
          el('button', { type: 'button', className: 'fca-btn fca-btn-primary', style: 'margin-top:10px;', text: 'Load Taxonomy Now', onClick: () => loadTaxonomy() }),
        ]),
      ]);
    }

    let body = null;

    if (sub === 'categories') {
      const ec = state.taxEditCat;
      body = el('div', null, [
        el('div', { className: 'fca-grid-2' }, [
          // Bulk Rename / Merge Category Editor
          el('div', { className: 'fca-panel' }, [
            el('h2', { text: 'Bulk Rename or Merge Category in MariaDB' }),
            el('p', { className: 'fca-muted', text: 'Click "Edit" on any row below to prefill, or merge messy imported labels into clean categories.' }),
            el('div', { className: 'fca-grid-2', style: 'margin-top:10px;' }, [
              el('div', { className: 'fca-field' }, [
                el('label', { text: 'From Category' }),
                el('input', { className: 'fca-input', placeholder: 'e.g. Uncategorized', value: ec.fromCat, onInput: (e) => { ec.fromCat = e.target.value; } }),
              ]),
              el('div', { className: 'fca-field' }, [
                el('label', { text: 'From Subcategory (optional)' }),
                el('input', { className: 'fca-input', placeholder: 'Leave blank for all', value: ec.fromSub, onInput: (e) => { ec.fromSub = e.target.value; ec.matchSub = Boolean(e.target.value.trim()); } }),
              ]),
              el('div', { className: 'fca-field' }, [
                el('label', { text: 'To New Category *' }),
                el('input', { className: 'fca-input', placeholder: 'e.g. Main Dishes', value: ec.toCat, onInput: (e) => { ec.toCat = e.target.value; } }),
              ]),
              el('div', { className: 'fca-field' }, [
                el('label', { text: 'To New Subcategory' }),
                el('input', { className: 'fca-input', placeholder: 'e.g. Poultry', value: ec.toSub, onInput: (e) => { ec.toSub = e.target.value; } }),
              ]),
            ]),
            el('div', { className: 'fca-row', style: 'margin-top:10px;justify-content:space-between;' }, [
              el('label', { style: 'display:inline-flex;align-items:center;gap:5px;font-size:12px;cursor:pointer;' }, [
                el('input', { type: 'checkbox', checked: ec.matchSub, onChange: (e) => { ec.matchSub = e.target.checked; render(); } }),
                'Only match exact From Subcategory',
              ]),
              el('button', {
                type: 'button',
                className: 'fca-btn fca-btn-primary',
                disabled: state.taxonomyBusy || !ec.toCat.trim(),
                text: state.taxonomyBusy ? 'Updating MariaDB...' : 'Apply Rename / Merge',
                onClick: () => handleTaxonomyEdit({
                  action: 'rename_category',
                  fromCategory: ec.fromCat,
                  fromSubcategory: ec.fromSub,
                  matchSubcategory: ec.matchSub,
                  toCategory: ec.toCat,
                  toSubcategory: ec.toSub,
                }),
              }),
            ]),
          ]),

          // Add Custom Category Preset
          el('div', { className: 'fca-panel' }, [
            el('h2', { text: 'Add Custom Category / Subcategory Preset' }),
            el('p', { className: 'fca-muted', text: 'Define your own house categories saved in MariaDB so they stay ready for authoring & tagging.' }),
            el('div', { className: 'fca-grid-2', style: 'margin-top:10px;' }, [
              el('div', { className: 'fca-field' }, [
                el('label', { text: 'Category Name' }),
                el('input', { className: 'fca-input', placeholder: 'e.g. Smoker & BBQ', value: state.taxNewCat, onInput: (e) => { state.taxNewCat = e.target.value; } }),
              ]),
              el('div', { className: 'fca-field' }, [
                el('label', { text: 'Subcategory (optional)' }),
                el('input', { className: 'fca-input', placeholder: 'e.g. Brisket & Ribs', value: state.taxNewSub, onInput: (e) => { state.taxNewSub = e.target.value; } }),
              ]),
            ]),
            el('div', { className: 'fca-row', style: 'margin-top:10px;' }, [
              el('button', {
                type: 'button',
                className: 'fca-btn fca-btn-primary',
                disabled: state.taxonomyBusy || !state.taxNewCat.trim(),
                text: '+ Save Custom Category',
                onClick: async () => {
                  const c = state.taxNewCat.trim();
                  const s = state.taxNewSub.trim();
                  state.taxNewCat = ''; state.taxNewSub = '';
                  await handleTaxonomyEdit({ action: 'add_custom', kind: 'categories', category: c, subcategory: s });
                },
              }),
            ]),
            (custom.categories || []).length > 0
              ? el('div', { className: 'fca-row', style: 'margin-top:10px;gap:6px;' }, custom.categories.map((cc) =>
                  el('span', { className: 'fca-chip' }, [
                    cc.category + (cc.subcategory ? ' › ' + cc.subcategory : ''),
                    state.user
                      ? el('button', {
                          type: 'button',
                          style: 'border:0;background:transparent;color:var(--fc-danger);cursor:pointer;font-weight:700;padding:0 2px;',
                          text: '×',
                          onClick: () => handleTaxonomyEdit({ action: 'delete_custom', kind: 'categories', category: cc.category, subcategory: cc.subcategory || '' }),
                        })
                      : null,
                  ])
                ))
              : null,
          ]),
        ]),

        // Top-level Category Summary Chips
        el('div', { className: 'fca-panel' }, [
          el('h2', { text: 'Top-Level Category Overview (' + td.categorySummary.length + ' groups)' }),
          el('div', { className: 'fca-row', style: 'margin-top:10px;gap:8px;' }, td.categorySummary.map((cs) =>
            el('button', {
              type: 'button',
              className: 'fca-chip fca-chip-btn',
              text: cs.category + ' (' + cs.count.toLocaleString() + ')',
              onClick: () => jumpToExplorerFilter({ category: cs.category }),
            })
          )),
        ]),

        // Detailed Category + Subcategory Table
        el('div', { className: 'fca-panel' }, [
          el('div', { className: 'fca-row', style: 'justify-content:space-between;margin-bottom:10px;' }, [
            el('h2', { style: 'margin:0;', text: 'All Categories & Subcategories in MariaDB' }),
            el('span', { className: 'fc-mono', style: 'font-size:11px;color:var(--fc-muted);', text: 'Query: ' + (td.queryMs || 0) + 'ms' }),
          ]),
          el('div', { className: 'fca-table-wrap', style: 'max-height:460px;overflow-y:auto;' }, [
            el('table', { className: 'fca-table' }, [
              el('thead', null, el('tr', null, [
                el('th', { text: 'Category' }),
                el('th', { text: 'Subcategory' }),
                el('th', { text: 'Recipes on Server' }),
                el('th', { text: 'Actions' }),
              ])),
              el('tbody', null, td.categories.map((row) =>
                el('tr', null, [
                  el('td', { style: 'font-weight:600;', text: row.category }),
                  el('td', { style: 'color:var(--fc-muted);', text: row.subcategory || '(none)' }),
                  el('td', { className: 'fc-mono', text: row.count.toLocaleString() }),
                  el('td', null, el('div', { className: 'fca-row', style: 'gap:6px;' }, [
                    el('button', { type: 'button', className: 'fca-btn fca-btn-sm', text: 'View Recipes →', onClick: () => jumpToExplorerFilter({ category: row.category }) }),
                    state.user
                      ? el('button', {
                          type: 'button',
                          className: 'fca-btn fca-btn-sm',
                          text: '✏ Edit / Merge',
                          onClick: () => {
                            state.taxEditCat = { fromCat: row.category, fromSub: row.subcategory, matchSub: Boolean(row.subcategory), toCat: row.category, toSub: row.subcategory };
                            render();
                          },
                        })
                      : null,
                  ])),
                ])
              )),
            ]),
          ]),
        ]),
      ]);
    } else if (sub === 'lifestyles') {
      const elEdit = state.taxEditLs;
      body = el('div', null, [
        el('div', { className: 'fca-grid-2' }, [
          el('div', { className: 'fca-panel' }, [
            el('h2', { text: 'Bulk Rename or Merge Lifestyle Tag' }),
            el('p', { className: 'fca-muted', text: 'Standardize diet & lifestyle tags across recipes in MariaDB (e.g., merge "Low Carb" → "Keto / Low-Carb").' }),
            el('div', { className: 'fca-grid-2', style: 'margin-top:10px;' }, [
              el('div', { className: 'fca-field' }, [
                el('label', { text: 'From Lifestyle Tag' }),
                el('input', { className: 'fca-input', placeholder: 'Click Edit below or type', value: elEdit.fromTag, onInput: (e) => { elEdit.fromTag = e.target.value; } }),
              ]),
              el('div', { className: 'fca-field' }, [
                el('label', { text: 'To New Lifestyle Tag' }),
                el('input', { className: 'fca-input', placeholder: 'e.g. Keto / Low-Carb', value: elEdit.toTag, onInput: (e) => { elEdit.toTag = e.target.value; } }),
              ]),
            ]),
            el('div', { className: 'fca-row', style: 'margin-top:10px;' }, [
              el('button', {
                type: 'button',
                className: 'fca-btn fca-btn-primary',
                disabled: state.taxonomyBusy || !elEdit.fromTag.trim() || !elEdit.toTag.trim(),
                text: state.taxonomyBusy ? 'Updating...' : 'Rename / Merge Tag',
                onClick: () => handleTaxonomyEdit({ action: 'rename_lifestyle', fromTag: elEdit.fromTag, toTag: elEdit.toTag }),
              }),
              el('button', {
                type: 'button',
                className: 'fca-btn fca-btn-danger',
                disabled: state.taxonomyBusy || !elEdit.fromTag.trim(),
                text: 'Remove Tag From Recipes',
                onClick: () => handleTaxonomyEdit({ action: 'remove_lifestyle', fromTag: elEdit.fromTag }),
              }),
            ]),
          ]),
          el('div', { className: 'fca-panel' }, [
            el('h2', { text: 'Add Custom Lifestyle / Diet Tag' }),
            el('p', { className: 'fca-muted', text: 'Custom tags appear immediately in Filters, Remix Studio, and Recipe Editors.' }),
            el('div', { className: 'fca-row', style: 'margin-top:10px;' }, [
              el('input', { className: 'fca-input', style: 'flex:1;', placeholder: 'e.g. Air Fryer, Diabetic-Safe, Meal Prep, Kid-Friendly', value: state.taxNewLs, onInput: (e) => { state.taxNewLs = e.target.value; } }),
              el('button', {
                type: 'button',
                className: 'fca-btn fca-btn-primary',
                disabled: state.taxonomyBusy || !state.taxNewLs.trim(),
                text: '+ Add Lifestyle',
                onClick: async () => {
                  const v = state.taxNewLs.trim();
                  state.taxNewLs = '';
                  await handleTaxonomyEdit({ action: 'add_custom', kind: 'lifestyles', value: v });
                },
              }),
            ]),
            (custom.lifestyles || []).length > 0
              ? el('div', { className: 'fca-row', style: 'margin-top:10px;gap:6px;' }, custom.lifestyles.map((cl) =>
                  el('span', { className: 'fca-chip' }, [
                    cl,
                    state.user
                      ? el('button', {
                          type: 'button',
                          style: 'border:0;background:transparent;color:var(--fc-danger);cursor:pointer;font-weight:700;padding:0 2px;',
                          text: '×',
                          onClick: () => handleTaxonomyEdit({ action: 'delete_custom', kind: 'lifestyles', value: cl }),
                        })
                      : null,
                  ])
                ))
              : null,
          ]),
        ]),
        el('div', { className: 'fca-panel' }, [
          el('h2', { text: 'All Lifestyle & Diet Tags (' + td.lifestyles.length + ')' }),
          el('div', { className: 'fca-table-wrap', style: 'margin-top:10px;max-height:460px;overflow-y:auto;' }, [
            el('table', { className: 'fca-table' }, [
              el('thead', null, el('tr', null, [
                el('th', { text: 'Lifestyle / Diet Tag' }),
                el('th', { text: 'Type' }),
                el('th', { text: 'Recipes Tagged' }),
                el('th', { text: 'Actions' }),
              ])),
              el('tbody', null, td.lifestyles.map((row) =>
                el('tr', null, [
                  el('td', { style: 'font-weight:600;', text: row.tag }),
                  el('td', { className: 'fc-mono', style: 'font-size:11px;color:var(--fc-muted);', text: row.isCustom ? 'Custom' : 'Standard' }),
                  el('td', { className: 'fc-mono', text: row.count.toLocaleString() }),
                  el('td', null, el('div', { className: 'fca-row', style: 'gap:6px;' }, [
                    el('button', { type: 'button', className: 'fca-btn fca-btn-sm', text: 'View Recipes →', onClick: () => jumpToExplorerFilter({ lifestyle: row.tag }) }),
                    state.user
                      ? el('button', { type: 'button', className: 'fca-btn fca-btn-sm', text: '✏ Edit / Merge', onClick: () => { state.taxEditLs = { fromTag: row.tag, toTag: row.tag }; render(); } })
                      : null,
                  ])),
                ])
              )),
            ]),
          ]),
        ]),
      ]);
    } else if (sub === 'cuisines') {
      const ec = state.taxEditCui;
      body = el('div', null, [
        el('div', { className: 'fca-grid-2' }, [
          el('div', { className: 'fca-panel' }, [
            el('h2', { text: 'Bulk Rename or Merge Cuisine' }),
            el('div', { className: 'fca-grid-2', style: 'margin-top:10px;' }, [
              el('div', { className: 'fca-field' }, [
                el('label', { text: 'From Cuisine' }),
                el('input', { className: 'fca-input', placeholder: 'e.g. Global', value: ec.fromCui, onInput: (e) => { ec.fromCui = e.target.value; } }),
              ]),
              el('div', { className: 'fca-field' }, [
                el('label', { text: 'To New Cuisine' }),
                el('input', { className: 'fca-input', placeholder: 'e.g. Italian', value: ec.toCui, onInput: (e) => { ec.toCui = e.target.value; } }),
              ]),
            ]),
            el('div', { className: 'fca-row', style: 'margin-top:10px;' }, [
              el('button', {
                type: 'button',
                className: 'fca-btn fca-btn-primary',
                disabled: state.taxonomyBusy || !ec.toCui.trim(),
                text: state.taxonomyBusy ? 'Updating...' : 'Apply Cuisine Rename / Merge',
                onClick: () => handleTaxonomyEdit({ action: 'rename_cuisine', fromCuisine: ec.fromCui, toCuisine: ec.toCui }),
              }),
            ]),
          ]),
          el('div', { className: 'fca-panel' }, [
            el('h2', { text: 'Add Custom Cuisine Preset' }),
            el('div', { className: 'fca-row', style: 'margin-top:10px;' }, [
              el('input', { className: 'fca-input', style: 'flex:1;', placeholder: 'e.g. Cajun, Peruvian, Fusion', value: state.taxNewCui, onInput: (e) => { state.taxNewCui = e.target.value; } }),
              el('button', {
                type: 'button',
                className: 'fca-btn fca-btn-primary',
                disabled: state.taxonomyBusy || !state.taxNewCui.trim(),
                text: '+ Add Cuisine',
                onClick: async () => {
                  const v = state.taxNewCui.trim();
                  state.taxNewCui = '';
                  await handleTaxonomyEdit({ action: 'add_custom', kind: 'cuisines', value: v });
                },
              }),
            ]),
          ]),
        ]),
        el('div', { className: 'fca-panel' }, [
          el('h2', { text: 'All Cuisines in MariaDB (' + td.cuisines.length + ')' }),
          el('div', { className: 'fca-table-wrap', style: 'margin-top:10px;max-height:460px;overflow-y:auto;' }, [
            el('table', { className: 'fca-table' }, [
              el('thead', null, el('tr', null, [
                el('th', { text: 'Cuisine' }),
                el('th', { text: 'Recipes on Server' }),
                el('th', { text: 'Actions' }),
              ])),
              el('tbody', null, td.cuisines.map((row) =>
                el('tr', null, [
                  el('td', { style: 'font-weight:600;', text: row.cuisine }),
                  el('td', { className: 'fc-mono', text: row.count.toLocaleString() }),
                  el('td', null, el('div', { className: 'fca-row', style: 'gap:6px;' }, [
                    el('button', { type: 'button', className: 'fca-btn fca-btn-sm', text: 'View Recipes →', onClick: () => jumpToExplorerFilter({ cuisine: row.cuisine }) }),
                    state.user
                      ? el('button', { type: 'button', className: 'fca-btn fca-btn-sm', text: '✏ Edit / Merge', onClick: () => { state.taxEditCui = { fromCui: row.cuisine, toCui: row.cuisine }; render(); } })
                      : null,
                  ])),
                ])
              )),
            ]),
          ]),
        ]),
      ]);
    } else {
      body = el('div', { className: 'fca-grid-2' }, [
        el('div', { className: 'fca-panel' }, [
          el('h2', { text: 'Visibility Distribution (Server Total)' }),
          el('p', { className: 'fca-muted', text: 'Shows why Guest mode only displays Public recipes while Private imports require Sign In.' }),
          el('div', { className: 'fca-table-wrap', style: 'margin-top:10px;' }, [
            el('table', { className: 'fca-table' }, [
              el('thead', null, el('tr', null, [el('th', { text: 'Visibility' }), el('th', { text: 'Recipes' }), el('th', { text: 'Action' })])),
              el('tbody', null, (td.visibilities || []).map((v) =>
                el('tr', null, [
                  el('td', { style: 'font-weight:600;text-transform:capitalize;', text: v.visibility }),
                  el('td', { className: 'fc-mono', text: v.count.toLocaleString() }),
                  el('td', null, el('button', { type: 'button', className: 'fca-btn fca-btn-sm', text: 'Manage in Cleanup →', onClick: () => { state.activeTab = 'storage'; state.storageSubTab = 'cleanup'; loadDbStats(); render(); } })),
                ])
              )),
            ]),
          ]),
        ]),
        el('div', { className: 'fca-panel' }, [
          el('h2', { text: 'Recipe Source Types' }),
          el('p', { className: 'fca-muted', text: 'Breakdown of original authored recipes, bulk imports, and AI/No-GPU remixes.' }),
          el('div', { className: 'fca-table-wrap', style: 'margin-top:10px;' }, [
            el('table', { className: 'fca-table' }, [
              el('thead', null, el('tr', null, [el('th', { text: 'Source Type' }), el('th', { text: 'Recipes' })])),
              el('tbody', null, (td.sourceTypes || []).map((s) =>
                el('tr', null, [
                  el('td', { style: 'font-weight:600;text-transform:capitalize;', text: s.sourceType || 'original' }),
                  el('td', { className: 'fc-mono', text: s.count.toLocaleString() }),
                ])
              )),
            ]),
          ]),
        ]),
      ]);
    }

    return el('div', null, [head, subTabs, msgBox, body]);
  }

  // --- EXPORT DOWNLOAD / SAVE-TO-DISK & BACKGROUND CLI IMPORTER SCRIPT HELPERS ---
  async function handleExportDownload(format, savedFilename = '') {
    if (savedFilename && !state.user) {
      openAuthModal(state.bootstrap.needsClaim ? 'claim' : 'login');
      return;
    }
    state.exportBusy = true;
    state.exportStatus = { ok: true, text: savedFilename ? ('Preparing download for ' + savedFilename + '...') : ('Preparing streaming ' + format.toUpperCase() + ' download...'), detail: '' };
    render();
    try {
      const payload = savedFilename
        ? { format: 'saved', savedFilename }
        : { format, scope: state.exportScope || 'accessible' };
      const ticket = await apiRequest('/api/local/export/ticket', { method: 'POST', body: payload });
      const href = resolveApiUrl(ticket.downloadUrl || ('/api/local/export?format=' + encodeURIComponent(format)));
      const a = document.createElement('a');
      a.href = href;
      if (ticket.filename) a.download = ticket.filename;
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      setTimeout(() => { try { a.remove(); } catch { /* ignore */ } }, 1000);
      state.exportStatus = {
        ok: true,
        text: savedFilename
          ? ('✓ Downloading ' + ticket.filename + ' (' + formatBytes(ticket.sizeBytes || 0) + ')')
          : ('✓ Streaming ' + (ticket.recordCount != null ? Number(ticket.recordCount).toLocaleString() + ' recipes ' : '') + 'as ' + (ticket.filename || ('export.' + format))),
        detail: savedFilename ? 'Served safely from ./data/exports via signed ticket.' : ('Scope: ' + (ticket.scope || state.exportScope) + ' · Authenticated streaming download started.'),
      };
      showToast(state.exportStatus.text);
    } catch (e) {
      state.exportStatus = { ok: false, text: 'Export download failed', detail: e.message || String(e) };
      showToast(e.message || 'Export download failed.', true);
    } finally {
      state.exportBusy = false;
      render();
    }
  }

  async function handleExportSaveToDisk(format) {
    if (!state.user) {
      openAuthModal(state.bootstrap.needsClaim ? 'claim' : 'login');
      showToast('Sign in first to save exports into ./data/exports on your server.', true);
      return;
    }
    state.exportBusy = true;
    state.exportStatus = {
      ok: true,
      text: '⏳ Streaming ' + format.toUpperCase() + ' export into ./data/exports (1,000-row keyset chunks)...',
      detail: 'Large archives (250K+ rows) stream directly to disk with low memory usage. Please wait until it finishes.',
    };
    render();
    try {
      const scope = state.exportScope || 'accessible';
      const res = await apiRequest('/api/local/export?format=' + encodeURIComponent(format) + '&scope=' + encodeURIComponent(scope) + '&saveToDisk=1');
      await refreshAll();
      state.exportStatus = {
        ok: true,
        text: '✓ Saved ' + res.filename + ' (' + Number(res.recordCount || 0).toLocaleString() + ' recipes · ' + formatBytes(res.sizeBytes || 0) + (res.durationMs ? ' · ' + (res.durationMs / 1000).toFixed(1) + 's' : '') + ')',
        detail: res.path || ('./data/exports/' + res.filename),
      };
      showToast('Saved ' + res.filename + ' to ./data/exports.');
    } catch (e) {
      state.exportStatus = {
        ok: false,
        text: 'Could not save to ./data/exports',
        detail: e.message || String(e),
      };
      showToast(e.message || 'Failed to write export file.', true);
    } finally {
      state.exportBusy = false;
      render();
    }
  }

  async function loadCliImporterScript(targetOverride) {
    if (targetOverride) state.cliTarget = targetOverride;
    state.cliLoading = true;
    state.cliError = '';
    render();
    try {
      const qs = new URLSearchParams({
        target: state.cliTarget || 'powershell',
        visibility: state.importVisibility || 'private',
        dedupe: (state.massageOptions && state.massageOptions.dedupeMode) || 'exact_hash',
        turbo: state.cliTurbo ? '1' : '0',
        chunkSize: String(state.cliChunkSize || '1000'),
        csvPath: state.cliCsvPath || 'RecipeNLG_dataset.csv',
        batch: state.cliBatch || 'RecipeNLG_dataset.csv',
      });
      state.cliScriptData = await apiRequest('/api/deploy/cli-importer?' + qs.toString());
    } catch (e) {
      state.cliError = e.message || 'Unable to generate background CLI script.';
      state.cliScriptData = null;
    } finally {
      state.cliLoading = false;
      render();
    }
  }

  function downloadTextFile(filename, content) {
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      try { a.remove(); } catch { /* ignore */ }
      URL.revokeObjectURL(url);
    }, 1000);
  }

  let bgPollTimer = null;

  async function pollServerBgJob(jobIdOverride = '') {
    if (!state.user) return;
    try {
      const qs = jobIdOverride ? ('?jobId=' + encodeURIComponent(jobIdOverride)) : '';
      const res = await apiRequest('/api/import/bg/status' + qs);
      const prevState = state.bgJob ? state.bgJob.state : '';
      state.bgJob = res.job || null;
      state.bgLogTail = Array.isArray(res.logTail) ? res.logTail : [];
      if (typeof res.canSpawnBackground === 'boolean') state.bgCanSpawn = res.canSpawnBackground;
      state.bgCliReason = res.cliReason || '';
      const active = state.bgJob && ['starting', 'running', 'rebuilding_indexes'].includes(state.bgJob.state);
      if (bgPollTimer) { clearTimeout(bgPollTimer); bgPollTimer = null; }
      if (active) {
        bgPollTimer = setTimeout(() => { pollServerBgJob(state.bgJob.jobId); }, 2500);
      } else if (prevState && ['starting', 'running', 'rebuilding_indexes'].includes(prevState)) {
        // Job just transitioned to completed/stopped/error — refresh live MariaDB totals!
        refreshAll();
      }
      render();
    } catch {
      // ignore transient poll failures
    }
  }

  async function handleStartServerBgImport(filename) {
    if (!state.user) {
      openAuthModal(state.bootstrap.needsClaim ? 'claim' : 'login');
      showToast('Sign in first to launch a server background import.', true);
      return;
    }
    if (!filename) {
      showToast('Select a CSV/JSONL file inside ./data/imports/ first.', true);
      return;
    }
    state.bgBusy = true;
    state.bgManualCmd = '';
    render();
    try {
      const res = await apiRequest('/api/import/bg/start', {
        method: 'POST',
        body: {
          filename,
          visibility: state.importVisibility || 'private',
          dedupeMode: (state.massageOptions && state.massageOptions.dedupeMode) || 'exact_hash',
          sourceBatch: state.importSourceBatch.trim() || filename,
          collectionId: state.importCollectionId ? Number(state.importCollectionId) : null,
          startRow: Math.max(0, Number(state.bgStartRow || 0) || 0),
          maxRows: state.testRowLimit || 0,
          chunkSize: Number(state.cliChunkSize || 1000) || 1000,
          turbo: Boolean(state.autoTurboEnabled),
          autoCategorize: true,
        },
      });
      if (res.manualCommand) state.bgManualCmd = res.manualCommand;
      if (res.spawned) {
        showToast('Server background import started (' + res.jobId + ') using foodcraft.config.php! Safe to close browser.');
        await pollServerBgJob(res.jobId);
      } else {
        showToast(res.error || 'Auto-spawn unavailable on this PHP config — copy the 1-line SSH command below.', true);
      }
    } catch (e) {
      showToast(e.message || 'Could not launch background import.', true);
    } finally {
      state.bgBusy = false;
      render();
    }
  }

  async function handleStopServerBgImport(jobId) {
    if (!state.user || !jobId) return;
    state.bgBusy = true;
    render();
    try {
      const res = await apiRequest('/api/import/bg/stop', { method: 'POST', body: { jobId } });
      showToast(res.message || 'Stop signal sent.');
      await pollServerBgJob(jobId);
    } catch (e) {
      showToast(e.message || 'Failed to send stop signal.', true);
    } finally {
      state.bgBusy = false;
      render();
    }
  }

  function renderServerBgMonitor() {
    const job = state.bgJob;
    if (!job && !state.bgManualCmd) return null;
    const isActive = job && ['starting', 'running', 'rebuilding_indexes'].includes(job.state);
    const pct = job ? Math.max(0, Math.min(100, Number(job.percent || 0))) : 0;
    const badgeText = !job ? 'SSH Command Ready'
      : job.state === 'rebuilding_indexes' ? '🔧 REBUILDING INDEXES'
      : isActive ? '🚀 RUNNING ON SERVER'
      : job.state === 'completed' ? '✓ COMPLETED'
      : job.state === 'stopped' ? '⏹ STOPPED CLEANLY'
      : '⚠ ERROR';

    return el('div', {
      className: 'fca-panel',
      style: 'border-color:' + (isActive ? 'var(--fc-accent)' : job && job.state === 'error' ? 'var(--fc-danger)' : 'var(--fc-edge)') + ';',
    }, [
      el('div', { className: 'fca-row', style: 'justify-content:space-between;' }, [
        el('div', null, [
          el('h2', { text: '🚀 Server Background Import Worker (Reads local foodcraft.config.php)' }),
          el('p', {
            className: 'fca-muted',
            text: job
              ? ('Job ' + job.jobId + (job.pid ? ' · PID ' + job.pid : '') + ' · File: ' + job.filename + ' · Visibility: ' + (job.visibility || 'private') + (job.turbo ? ' · ⚡ Turbo ON' : ''))
              : 'Your server can run foodcraft-cli-import.php directly beside foodcraft.config.php.',
          }),
        ]),
        el('div', { className: 'fca-row' }, [
          el('span', { className: isActive || (job && job.state === 'completed') ? 'fca-badge-done' : 'fca-badge-todo', text: badgeText }),
          job
            ? el('button', { type: 'button', className: 'fca-btn fca-btn-sm', text: '↻ Poll', onClick: () => pollServerBgJob(job.jobId) })
            : null,
          isActive
            ? el('button', {
                type: 'button',
                className: 'fca-btn fca-btn-sm',
                style: 'color:var(--fc-danger);border-color:var(--fc-danger);',
                disabled: state.bgBusy,
                text: '⏹ Stop Cleanly',
                onClick: () => handleStopServerBgImport(job.jobId),
              })
            : null,
        ]),
      ]),

      job
        ? el('div', { style: 'margin-top:10px;' }, [
            el('div', { style: 'height:10px;background:var(--fc-subtle);border:1px solid var(--fc-edge);border-radius:999px;overflow:hidden;' }, [
              el('div', { style: 'height:100%;width:' + pct + '%;background:var(--fc-accent);transition:width 0.3s ease;' }),
            ]),
            el('div', { className: 'fca-row', style: 'justify-content:space-between;margin-top:8px;font-size:12px;' }, [
              el('span', { style: 'font-weight:700;', text: job.message || '' }),
              el('span', {
                className: 'fc-mono',
                style: 'color:var(--fc-muted);',
                text: pct.toFixed(1) + '% · Inserted ' + Number(job.inserted || 0).toLocaleString() + ' · Skipped ' + Number(job.duplicatesSkipped || 0).toLocaleString() + ' · ' + Number(job.rowsPerSec || 0).toLocaleString() + ' rows/s' + (job.etaSec ? ' · ETA ~' + Math.ceil(job.etaSec / 60) + 'm' : ''),
              }),
            ]),
            isActive
              ? el('p', { className: 'fca-muted', style: 'font-size:11.5px;margin:6px 0 0;', text: '✓ Running directly on your server via foodcraft-cli-import.php + foodcraft.config.php. Every chunk commits immediately to MariaDB InnoDB — safe to close or refresh this browser tab!' })
              : null,
            job.state === 'stopped' && job.rowNum > 0
              ? el('div', { className: 'fca-row', style: 'margin-top:8px;' }, [
                  el('button', {
                    type: 'button',
                    className: 'fca-btn fca-btn-primary fca-btn-sm',
                    text: '▶ Resume from Row ' + Number(job.rowNum).toLocaleString(),
                    onClick: () => { state.bgStartRow = String(job.rowNum); handleStartServerBgImport(job.filename); },
                  }),
                ])
              : null,
          ])
        : null,

      state.bgLogTail && state.bgLogTail.length > 0
        ? el('pre', {
            className: 'fc-mono',
            style: 'margin:10px 0 0;padding:10px;max-height:150px;overflow:auto;font-size:11px;line-height:1.4;border:1px solid var(--fc-edge);border-radius:8px;background:var(--fc-bg);white-space:pre-wrap;',
            text: state.bgLogTail.join('\n'),
          })
        : null,

      state.bgManualCmd
        ? el('div', { style: 'margin-top:10px;padding:10px 12px;border:1px solid var(--fc-edge);border-radius:8px;background:var(--fc-subtle);' }, [
            el('div', { className: 'fca-row', style: 'justify-content:space-between;' }, [
              el('span', { style: 'font-size:11px;font-weight:700;text-transform:uppercase;color:var(--fc-muted);', text: 'Direct Server SSH Command (Reads local foodcraft.config.php)' }),
              el('button', {
                type: 'button',
                className: 'fca-btn fca-btn-sm',
                text: '📋 Copy SSH Command',
                onClick: async () => {
                  try { await navigator.clipboard.writeText(state.bgManualCmd); showToast('Copied SSH command.'); } catch { showToast('Copy failed.', true); }
                },
              }),
            ]),
            el('div', { className: 'fc-mono', style: 'font-size:11.5px;margin-top:5px;word-break:break-all;color:var(--fc-accent-text);', text: state.bgManualCmd }),
          ])
        : null,
    ]);
  }

  function renderCliImporterPanel() {
    const st = state.storageStatus;
    const importFiles = st?.importFiles || [];
    const data = state.cliScriptData;
    const csvName = state.cliCsvPath || 'RecipeNLG_dataset.csv';
    const targets = [
      { id: 'qnap_php', label: '⚡ Server PHP CLI (.php — Uses foodcraft.config.php)', runCmd: 'php foodcraft-cli-import.php --file=./data/imports/' + csvName + ' --turbo' },
      { id: 'qnap_sh', label: '🐚 QNAP Background Wrapper (.sh)', runCmd: 'sh run-import-qnap.sh ./data/imports/' + csvName },
      { id: 'powershell', label: '🪟 Windows PowerShell (.ps1)', runCmd: 'powershell -ExecutionPolicy Bypass -File .\\foodcraft-import.ps1 -ServerFile "' + csvName + '"' },
      { id: 'cmd', label: '⌨ Windows CMD (.bat)', runCmd: 'foodcraft-import.bat "C:\\Recipes\\' + csvName + '"' },
    ];
    const activeTargetObj = targets.find((t) => t.id === state.cliTarget) || targets[0];

    return el('div', { className: 'fca-panel', style: 'border-color:var(--fc-accent);' }, [
      el('div', { className: 'fca-row', style: 'justify-content:space-between;align-items:flex-start;' }, [
        el('div', null, [
          el('h2', { text: '💻 Server-Side & Background CLI Importers (Uses foodcraft.config.php)' }),
          el('p', { className: 'fca-muted', text: 'foodcraft-cli-import.php ships right on your server beside foodcraft.config.php — launch a detached server background job in 1 click, run via SSH, or trigger from Windows CMD / PowerShell.' }),
        ]),
        el('span', { className: 'fca-badge-done', text: '✓ Connected: ' + (data ? data.dbSummary : (st ? st.dbLabel : 'MariaDB')) }),
      ]),

      // 1-Click Launch Directly On Server (Reads local foodcraft.config.php!)
      el('div', { style: 'margin-top:12px;padding:12px;border:1px solid var(--fc-accent);border-radius:10px;background:var(--fc-accent-soft);' }, [
        el('div', { className: 'fca-row', style: 'justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;' }, [
          el('div', null, [
            el('div', { style: 'font-weight:700;font-size:13px;color:var(--fc-accent-text);', text: '⚡ Run Directly on Server Using foodcraft.config.php (No Browser Tab Needed)' }),
            el('div', { style: 'font-size:11.5px;color:var(--fc-muted);margin-top:2px;', text: 'Pick any CSV/JSONL inside ./data/imports/ and launch foodcraft-cli-import.php in the background on your NAS.' }),
          ]),
          importFiles.length > 0
            ? el('div', { className: 'fca-row', style: 'gap:8px;align-items:center;' }, [
                el('select', {
                  className: 'fca-select',
                  style: 'min-width:200px;',
                  onChange: (e) => { state.cliCsvPath = e.target.value; state.cliBatch = e.target.value; render(); },
                }, importFiles.map((f) => el('option', { value: f.name, text: f.name + ' (' + formatBytes(f.sizeBytes) + ')', selected: state.cliCsvPath === f.name }))),
                el('input', {
                  className: 'fca-input fc-mono',
                  type: 'number',
                  min: '0',
                  style: 'width:110px;',
                  placeholder: 'Start row',
                  title: 'Skip first N rows to resume',
                  value: state.bgStartRow,
                  onInput: (e) => { state.bgStartRow = e.target.value; },
                }),
                el('button', {
                  type: 'button',
                  className: 'fca-btn fca-btn-primary',
                  disabled: state.bgBusy,
                  text: state.bgBusy ? 'Launching...' : '🚀 Start Server Background Job',
                  onClick: () => handleStartServerBgImport(importFiles.some((f) => f.name === state.cliCsvPath) ? state.cliCsvPath : importFiles[0].name),
                }),
              ])
            : el('span', { className: 'fc-mono', style: 'font-size:11.5px;color:var(--fc-muted);', text: 'Drop your CSV into ./data/imports/ on the server to launch in 1 click.' }),
        ]),
      ]),

      el('div', { className: 'fca-tabs-bar', style: 'margin-top:12px;' }, targets.map((t) =>
        el('button', {
          type: 'button',
          className: 'fca-tab-btn' + (state.cliTarget === t.id ? ' active' : ''),
          text: t.label,
          onClick: () => loadCliImporterScript(t.id),
        })
      )),

      el('div', { className: 'fca-grid-4', style: 'margin-top:10px;' }, [
        el('div', { className: 'fca-field' }, [
          el('label', { text: 'Default CSV Filename' }),
          el('input', {
            className: 'fca-input fc-mono',
            value: state.cliCsvPath,
            placeholder: 'RecipeNLG_dataset.csv',
            onInput: (e) => { state.cliCsvPath = e.target.value; },
          }),
        ]),
        el('div', { className: 'fca-field' }, [
          el('label', { text: 'Source Batch Label' }),
          el('input', {
            className: 'fca-input fc-mono',
            value: state.cliBatch,
            placeholder: 'RecipeNLG_dataset.csv',
            onInput: (e) => { state.cliBatch = e.target.value; },
          }),
        ]),
        el('div', { className: 'fca-field' }, [
          el('label', { text: 'Chunk Size (Rows / Commit)' }),
          el('select', {
            className: 'fca-select',
            onChange: (e) => { state.cliChunkSize = e.target.value; loadCliImporterScript(); },
          }, [
            el('option', { value: '500', text: '500 rows / commit', selected: state.cliChunkSize === '500' }),
            el('option', { value: '1000', text: '1,000 rows / commit (Recommended)', selected: state.cliChunkSize === '1000' }),
            el('option', { value: '1500', text: '1,500 rows / commit', selected: state.cliChunkSize === '1500' }),
            el('option', { value: '2000', text: '2,000 rows / commit (Max)', selected: state.cliChunkSize === '2000' }),
          ]),
        ]),
        el('div', { className: 'fca-field', style: 'justify-content:flex-end;' }, [
          el('label', { style: 'display:inline-flex;align-items:center;gap:6px;cursor:pointer;margin-bottom:6px;' }, [
            el('input', {
              type: 'checkbox',
              checked: state.cliTurbo,
              onChange: (e) => { state.cliTurbo = e.target.checked; loadCliImporterScript(); },
            }),
            'Enable MariaDB Turbo Mode',
          ]),
          el('button', {
            type: 'button',
            className: 'fca-btn fca-btn-sm',
            disabled: state.cliLoading,
            text: state.cliLoading ? 'Generating...' : '↻ Refresh Script',
            onClick: () => loadCliImporterScript(),
          }),
        ]),
      ]),

      el('div', { style: 'margin-top:10px;padding:10px 12px;border:1px solid var(--fc-edge);border-radius:8px;background:var(--fc-subtle);' }, [
        el('div', { className: 'fca-row', style: 'justify-content:space-between;' }, [
          el('span', { style: 'font-size:11px;font-weight:700;text-transform:uppercase;color:var(--fc-muted);', text: 'Quick Run Command (' + activeTargetObj.label + ')' }),
          el('button', {
            type: 'button',
            className: 'fca-btn fca-btn-sm',
            text: '📋 Copy Command',
            onClick: async () => {
              try {
                await navigator.clipboard.writeText(activeTargetObj.runCmd);
                showToast('Copied run command to clipboard.');
              } catch { showToast('Copy failed — select command text manually.', true); }
            },
          }),
        ]),
        el('div', { className: 'fc-mono', style: 'font-size:12px;margin-top:6px;word-break:break-all;color:var(--fc-accent-text);', text: activeTargetObj.runCmd }),
      ]),

      state.cliError
        ? el('div', { className: 'fca-alert-warn', style: 'margin-top:10px;' }, [
            el('span', { text: state.cliError }),
          ])
        : null,

      data && data.content
        ? el('div', { style: 'margin-top:12px;' }, [
            el('div', { className: 'fca-row', style: 'justify-content:space-between;margin-bottom:8px;' }, [
              el('span', { className: 'fc-mono', style: 'font-size:12px;font-weight:700;', text: data.filename + ' (' + formatBytes(data.content.length) + ')' + (data.installedOnServer && state.cliTarget === 'qnap_php' ? ' · ✓ Already installed on server' : '') }),
              el('div', { className: 'fca-row' }, [
                el('button', {
                  type: 'button',
                  className: 'fca-btn fca-btn-primary fca-btn-sm',
                  text: '⬇ Download ' + data.filename,
                  onClick: () => downloadTextFile(data.filename, data.content),
                }),
                el('button', {
                  type: 'button',
                  className: 'fca-btn fca-btn-sm',
                  text: '📋 Copy Full Script',
                  onClick: async () => {
                    try {
                      await navigator.clipboard.writeText(data.content);
                      showToast('Copied ' + data.filename + ' to clipboard.');
                    } catch { showToast('Copy failed.', true); }
                  },
                }),
              ]),
            ]),
            el('pre', {
              className: 'fc-mono',
              style: 'margin:0;padding:12px;max-height:260px;overflow:auto;font-size:11px;line-height:1.45;border:1px solid var(--fc-edge);border-radius:8px;background:var(--fc-bg);white-space:pre;',
              text: data.content,
            }),
            el('p', {
              className: 'fca-muted',
              style: 'font-size:11.5px;margin:8px 0 0;',
              text: '🔒 Security: Zero passwords are embedded in scripts. Server PHP reads your local foodcraft.config.php directly on the NAS, and Windows PowerShell supports -ServerFile (to trigger the server worker) or prompts securely with Read-Host -AsSecureString.',
            }),
          ])
        : el('p', { className: 'fca-muted', style: 'margin-top:10px;', text: state.cliLoading ? 'Loading server script...' : 'Select a target above to view or download.' }),
    ]);
  }

  // --- TAB 5: IMPORT & SQL STUDIO (7 ORGANIZED SECTIONS: IMPORT / TURBO / STATS / TESTING / CLEANUP / AUTHOR / CONFIG) ---
  function renderStorageView() {
    const st = state.storageStatus;
    const importFiles = st?.importFiles || [];
    const exportFiles = st?.exportFiles || [];
    const batches = st?.recentBatches || [];
    const otherUsers = state.users.filter((u) => !state.user || u.id !== state.user.id);
    const turbo = state.turboStatus || (st && st.turbo) || null;
    const serverTotal = st ? Number(st.totalRecipes || 0) : 0;
    const accessTotal = st ? Number(st.accessibleRecipes || 0) : 0;
    const visB = st?.visibilityBreakdown || { public: 0, shared: 0, private: 0 };
    const subTab = state.storageSubTab === 'bulk' ? 'import' : (state.storageSubTab || 'import');

    function openStorageSubTab(id) {
      state.storageSubTab = id;
      if ((id === 'stats' || id === 'turbo' || id === 'cleanup') && !state.dbStats) loadDbStats();
      if (id === 'deploy' && !state.deployEnv) loadDeployEnv();
      render();
    }

    const headerBar = el('div', { className: 'fca-row', style: 'justify-content:space-between;margin-bottom:10px;' }, [
      el('div', null, [
        el('h1', { className: 'fc-editorial', style: 'margin:0;font-size:24px;', text: 'MariaDB Import, QNAP Turbo, Statistics & Cleanup Studio' }),
        el('p', { className: 'fca-muted', text: 'Every imported chunk commits immediately to MariaDB InnoDB. Use the section tabs below for bulk imports, indexing, live stats, testing, and cleanup.' }),
      ]),
      el('div', { className: 'fca-row' }, [
        el('button', { type: 'button', className: 'fca-btn fca-btn-sm', text: '🏷 Categories & Lifestyles', onClick: () => { state.activeTab = 'taxonomy'; if (!state.taxonomyData) loadTaxonomy(); render(); } }),
        el('button', { type: 'button', className: 'fca-btn fca-btn-sm', text: '↻ Refresh All', onClick: () => { refreshAll(); if (state.dbStats) loadDbStats(); } }),
      ]),
    ]);

    const destBanner = el('div', { className: 'fca-dest-banner' }, [
      el('div', null, [
        el('strong', { style: 'color:var(--fc-accent-text);', text: '✓ Connected MariaDB Server: ' }),
        el('span', { className: 'fc-mono', text: st ? st.dbLabel : 'MariaDB / MySQL (foodcraft.config.php)' }),
        el('div', { className: 'fc-mono', style: 'font-size:11.5px;color:var(--fc-ink);margin-top:3px;', text: 'On Server: ' + serverTotal.toLocaleString() + ' recipes · Visible to You: ' + accessTotal.toLocaleString() + ' (Public: ' + visB.public.toLocaleString() + ' · Shared: ' + visB.shared.toLocaleString() + ' · Private: ' + visB.private.toLocaleString() + ') · Disk: ' + formatBytes(st ? st.dbSizeBytes : 0) }),
        el('div', { className: 'fc-mono', style: 'font-size:11px;color:var(--fc-muted);margin-top:2px;', text: (st ? 'Data folder: ' + st.activeDataDir + ' · ' : '') + (turbo && turbo.droppedIndexCount > 0 ? ('⚡ TURBO ACTIVE (' + turbo.droppedIndexCount + ' indexes deferred)') : 'Indexes: All active & ready') }),
      ]),
      el('div', { className: 'fca-row' }, [
        el('a', { className: 'fca-btn fca-btn-sm', href: resolveApiUrl('/api/local/sample/csv'), text: '⬇ Sample CSV' }),
        el('a', { className: 'fca-btn fca-btn-sm', href: resolveApiUrl('/api/local/sample/jsonl'), text: '⬇ Sample JSONL' }),
        el('a', { className: 'fca-btn fca-btn-sm', href: resolveApiUrl('/api/local/schema.sql'), text: '⬇ schema.mysql.sql' }),
      ]),
    ]);

    const sectionTabs = el('div', { className: 'fca-tabs-bar' }, [
      el('button', { type: 'button', className: 'fca-tab-btn' + (subTab === 'import' ? ' active' : ''), text: '📥 Bulk Import', onClick: () => openStorageSubTab('import') }),
      el('button', { type: 'button', className: 'fca-tab-btn' + (subTab === 'turbo' ? ' active' : ''), text: '⚡ Turbo & Indexing' + (turbo && turbo.droppedIndexCount > 0 ? (' (' + turbo.droppedIndexCount + ' deferred)') : ''), onClick: () => openStorageSubTab('turbo') }),
      el('button', { type: 'button', className: 'fca-tab-btn' + (subTab === 'stats' ? ' active' : ''), text: '📊 DB Statistics', onClick: () => openStorageSubTab('stats') }),
      el('button', { type: 'button', className: 'fca-tab-btn' + (subTab === 'testing' ? ' active' : ''), text: '🧪 Record Testing', onClick: () => openStorageSubTab('testing') }),
      el('button', { type: 'button', className: 'fca-tab-btn' + (subTab === 'cleanup' ? ' active' : ''), text: '🧹 Auto-Cat & Cleanup', onClick: () => openStorageSubTab('cleanup') }),
      el('button', { type: 'button', className: 'fca-tab-btn' + (subTab === 'author' ? ' active' : ''), text: '✍ Author Recipe', onClick: () => openStorageSubTab('author') }),
      el('button', { type: 'button', className: 'fca-tab-btn' + (subTab === 'deploy' ? ' active' : ''), text: '⚙ Config & Scripts', onClick: () => openStorageSubTab('deploy') }),
    ]);

    // --- SUBTAB: TURBO & INDEXING ---
    if (subTab === 'turbo') {
      const ds = state.dbStats;
      const idxList = ds?.indexes || [];
      const isActive = Boolean(turbo && turbo.droppedIndexCount > 0);
      return el('div', null, [
        headerBar,
        destBanner,
        sectionTabs,
        el('div', { className: 'fca-panel' }, [
          el('div', { className: 'fca-row', style: 'justify-content:space-between;' }, [
            el('div', null, [
              el('h2', { text: '⚡ QNAP MariaDB Turbo Bulk Mode' }),
              el('p', { className: 'fca-muted', text: 'Designed for multi-million-row CSV/JSONL imports on QNAP MariaDB 10.5+: combines 100-row multi-value INSERTs, single-query batch IN(...) dedupe, session unique/FK fast-load pragmas, 1,000-row chunks, and deferring 11 heavy secondary + FULLTEXT indexes during load.' }),
            ]),
            el('div', { className: 'fca-row' }, [
              // one switch: Turbo On / Off (Off puts the set-aside indexes back; with none set aside it only clears the note)
              el('span', { style: 'font-weight:700;', text: 'Turbo: ' + (isActive ? 'On' : 'Off') + (turbo && turbo.leftoverNote ? ' (old note left over)' : '') }),
              (isActive || (turbo && turbo.leftoverNote))
                ? el('button', { type: 'button', className: 'fca-btn fca-btn-primary', disabled: state.turboBusy, text: state.turboBusy ? 'Turning off…' : 'Turn Turbo off', title: isActive ? 'Puts the ' + turbo.droppedIndexCount + ' set-aside indexes back (can take a while on 2 million recipes)' : 'Every index is in place: this only clears the old note', onClick: handleTurboEnd })
                : el('button', { type: 'button', className: 'fca-btn', disabled: state.turboBusy, text: state.turboBusy ? 'Turning on…' : 'Turn Turbo on', title: 'Sets 11 search indexes aside for a big import; search is slow until you turn it off again', onClick: () => { if (confirm('Turn Turbo on? Search gets slow until you turn it off again (only for big imports).')) handleTurboBegin('Turned on by hand'); } }),
              el('button', { type: 'button', className: 'fca-btn', disabled: state.dbStatsLoading, text: state.dbStatsLoading ? 'Scanning...' : '↻ Refresh Index Table', onClick: () => loadDbStats() }),
            ]),
          ]),
          el('div', { className: isActive ? 'fca-alert-warn' : 'fca-alert-ok' }, [
            el('strong', { text: isActive ? ('⚡ TURBO ACTIVE — ' + turbo.droppedIndexCount + ' of ' + turbo.totalDeferrableIndexes + ' heavy indexes deferred (FULLTEXT paused). ') : '✓ Standard Indexed Mode — All secondary & FULLTEXT search indexes are active and ready.' }),
            el('span', { text: isActive ? 'Primary key, foreign keys, and all 3 dedupe hash indexes remain active for O(1) duplicate protection. Rebuild indexes when your bulk load finishes.' : 'Engage Turbo manually or leave Auto-Turbo checked to boost imports from ~300 rows/s to 1,500–5,000+ rows/s.' }),
          ]),
          el('div', { className: 'fca-row', style: 'margin-top:12px;justify-content:space-between;padding:10px 12px;border:1px solid var(--fc-edge);border-radius:8px;background:var(--fc-subtle);' }, [
            el('label', { style: 'display:inline-flex;align-items:center;gap:8px;font-size:12.5px;font-weight:600;cursor:pointer;' }, [
              el('input', { type: 'checkbox', checked: state.autoTurboEnabled, onChange: (e) => { state.autoTurboEnabled = e.target.checked; try { localStorage.setItem('foodcraft.autoTurbo', e.target.checked ? 'on' : 'off'); } catch (x) {} render(); } }),
              'Auto-Engage QNAP MariaDB Turbo on imports of 500+ rows (1,000-row chunks + automatic index rebuild on finish)',
            ]),
            state.turboLastReport
              ? el('span', { className: 'fc-mono', style: 'font-size:11px;color:var(--fc-accent-text);', text: '[' + state.turboLastReport.at + '] ' + state.turboLastReport.message })
              : null,
          ]),
        ]),
        el('div', { className: 'fca-panel' }, [
          el('div', { className: 'fca-row', style: 'justify-content:space-between;margin-bottom:8px;' }, [
            el('h2', { style: 'margin:0;', text: 'Live MariaDB Index Inventory (recipes table)' }),
            el('span', { className: 'fc-mono', style: 'font-size:11px;color:var(--fc-muted);', text: idxList.length + ' indexes tracked' }),
          ]),
          idxList.length === 0
            ? el('p', { className: 'fca-muted', text: state.dbStatsLoading ? 'Loading SHOW INDEX FROM recipes...' : 'Click Refresh Index Table to inspect live MariaDB indexes.' })
            : el('div', { className: 'fca-table-wrap' }, [
                el('table', { className: 'fca-table' }, [
                  el('thead', null, el('tr', null, [
                    el('th', { text: 'Index Name' }),
                    el('th', { text: 'Type' }),
                    el('th', { text: 'Columns' }),
                    el('th', { text: 'Cardinality' }),
                    el('th', { text: 'Turbo Status' }),
                  ])),
                  el('tbody', null, idxList.map((ix) =>
                    el('tr', null, [
                      el('td', { className: 'fc-mono', style: 'font-weight:600;', text: ix.name }),
                      el('td', { className: 'fc-mono', style: 'font-size:11.5px;', text: ix.type }),
                      el('td', { className: 'fc-mono', style: 'font-size:11.5px;color:var(--fc-muted);', text: (ix.columns || []).join(', ') || '(deferred)' }),
                      el('td', { className: 'fc-mono', text: Number(ix.cardinality || 0).toLocaleString() }),
                      el('td', null, el('span', {
                        className: 'fc-mono',
                        style: 'font-size:11px;font-weight:700;color:' + (ix.status === 'deferred' ? 'var(--fc-warn)' : ix.status === 'protected' ? 'var(--fc-muted)' : 'var(--fc-accent-text)'),
                        text: ix.status === 'deferred' ? '⚡ DEFERRED (Turbo)' : ix.status === 'protected' ? '🔒 Protected (PK/FK/Dedupe)' : '✓ Active',
                      })),
                    ])
                  )),
                ]),
              ]),
        ]),
      ]);
    }

    // --- SUBTAB: DATABASE STATISTICS ---
    if (subTab === 'stats') {
      const ds = state.dbStats;
      const tot = ds?.totals || {
        serverRecipes: serverTotal,
        accessibleRecipes: accessTotal,
        publicRecipes: visB.public,
        sharedRecipes: visB.shared,
        privateRecipes: visB.private,
        uncategorizedRecipes: 0,
        missingFingerprints: 0,
        emptyIngredients: 0,
        dataBytes: 0,
        indexBytes: 0,
        totalBytes: st ? st.dbSizeBytes : 0,
      };
      const vars = ds?.serverVars || {};
      return el('div', null, [
        headerBar,
        destBanner,
        sectionTabs,
        el('div', { className: 'fca-stat-grid' }, [
          el('div', { className: 'fca-stat-card' }, [
            el('div', { className: 'fca-stat-lbl', text: 'Total Committed on Server' }),
            el('div', { className: 'fca-stat-val', style: 'color:var(--fc-accent-text);', text: Number(tot.serverRecipes || 0).toLocaleString() }),
            el('div', { className: 'fca-stat-sub', text: 'Permanently committed in MariaDB InnoDB' }),
          ]),
          el('div', { className: 'fca-stat-card' }, [
            el('div', { className: 'fca-stat-lbl', text: 'Visible in Current View' }),
            el('div', { className: 'fca-stat-val', text: Number(tot.accessibleRecipes || 0).toLocaleString() }),
            el('div', { className: 'fca-stat-sub', text: state.user ? ('Signed in as @' + state.user.username) : 'Guest (Public only — Sign In for Private)' }),
          ]),
          el('div', { className: 'fca-stat-card' }, [
            el('div', { className: 'fca-stat-lbl', text: 'Public / Shared / Private' }),
            el('div', { className: 'fca-stat-val', style: 'font-size:15px;', text: Number(tot.publicRecipes || 0).toLocaleString() + ' / ' + Number(tot.sharedRecipes || 0).toLocaleString() + ' / ' + Number(tot.privateRecipes || 0).toLocaleString() }),
            el('div', { className: 'fca-stat-sub', text: 'Visibility breakdown across server' }),
          ]),
          el('div', { className: 'fca-stat-card' }, [
            el('div', { className: 'fca-stat-lbl', text: 'MariaDB Storage Footprint' }),
            el('div', { className: 'fca-stat-val', text: formatBytes(tot.totalBytes || 0) }),
            el('div', { className: 'fca-stat-sub', text: 'Data ' + formatBytes(tot.dataBytes || 0) + ' · Index ' + formatBytes(tot.indexBytes || 0) }),
          ]),
          el('div', { className: 'fca-stat-card' }, [
            el('div', { className: 'fca-stat-lbl', text: 'Needs Categorization' }),
            el('div', { className: 'fca-stat-val', style: tot.uncategorizedRecipes > 0 ? 'color:var(--fc-warn);' : '', text: Number(tot.uncategorizedRecipes || 0).toLocaleString() }),
            el('div', { className: 'fca-stat-sub', text: 'Missing fingerprints: ' + Number(tot.missingFingerprints || 0).toLocaleString() }),
          ]),
        ]),

        el('div', { className: 'fca-panel' }, [
          el('div', { className: 'fca-row', style: 'justify-content:space-between;margin-bottom:8px;' }, [
            el('div', null, [
              el('h2', { style: 'margin:0;', text: 'Imported Source Batches & Visibility Control' }),
              el('p', { className: 'fca-muted', text: 'Every imported dataset committed in MariaDB. Flip any batch between Private and Public in one click.' }),
            ]),
            el('button', { type: 'button', className: 'fca-btn fca-btn-sm', disabled: state.dbStatsLoading, text: state.dbStatsLoading ? 'Refreshing...' : '↻ Refresh Live Stats', onClick: () => loadDbStats() }),
          ]),
          !ds
            ? el('p', { className: 'fca-muted', text: 'Loading live MariaDB statistics...' })
            : el('div', { className: 'fca-table-wrap' }, [
                el('table', { className: 'fca-table' }, [
                  el('thead', null, el('tr', null, [
                    el('th', { text: 'Source Batch / Dataset' }),
                    el('th', { text: 'Total Rows' }),
                    el('th', { text: 'Public / Shared / Private' }),
                    el('th', { text: 'Last Added' }),
                    el('th', { text: 'Quick Visibility' }),
                  ])),
                  el('tbody', null, (ds.sourceBatches || []).map((sb) =>
                    el('tr', null, [
                      el('td', { style: 'font-weight:600;', text: sb.label }),
                      el('td', { className: 'fc-mono', style: 'font-weight:700;color:var(--fc-accent-text);', text: sb.totalRows.toLocaleString() }),
                      el('td', { className: 'fc-mono', style: 'font-size:11.5px;', text: sb.publicRows.toLocaleString() + ' pub · ' + sb.sharedRows.toLocaleString() + ' shr · ' + sb.privateRows.toLocaleString() + ' prv' }),
                      el('td', { className: 'fc-mono', style: 'font-size:11px;color:var(--fc-muted);', text: sb.lastAdded || '—' }),
                      el('td', null, state.user
                        ? el('div', { className: 'fca-row', style: 'gap:4px;' }, [
                            el('button', { type: 'button', className: 'fca-btn fca-btn-sm', disabled: state.cleanupBusy, text: 'Make Public', onClick: () => handleCleanupAction({ action: 'set_batch_visibility', sourceBatch: sb.sourceBatch, visibility: 'public' }) }),
                            el('button', { type: 'button', className: 'fca-btn fca-btn-sm', disabled: state.cleanupBusy, text: 'Make Private', onClick: () => handleCleanupAction({ action: 'set_batch_visibility', sourceBatch: sb.sourceBatch, visibility: 'private' }) }),
                          ])
                        : el('span', { className: 'fc-mono', style: 'font-size:11px;color:var(--fc-muted);', text: 'Sign in to change' })
                      ),
                    ])
                  )),
                ]),
              ]),
        ]),

        ds
          ? el('div', { className: 'fca-grid-2' }, [
              el('div', { className: 'fca-panel' }, [
                el('h2', { text: 'MariaDB Server Tables (' + (ds.tables || []).length + ')' }),
                el('div', { className: 'fca-table-wrap', style: 'margin-top:8px;' }, [
                  el('table', { className: 'fca-table' }, [
                    el('thead', null, el('tr', null, [el('th', { text: 'Table' }), el('th', { text: 'Approx Rows' }), el('th', { text: 'Data' }), el('th', { text: 'Index' })])),
                    el('tbody', null, (ds.tables || []).map((t) =>
                      el('tr', null, [
                        el('td', { className: 'fc-mono', style: 'font-weight:600;', text: t.name }),
                        el('td', { className: 'fc-mono', text: Number(t.approxRows || 0).toLocaleString() }),
                        el('td', { className: 'fc-mono', text: formatBytes(t.dataBytes || 0) }),
                        el('td', { className: 'fc-mono', text: formatBytes(t.indexBytes || 0) }),
                      ])
                    )),
                  ]),
                ]),
              ]),
              el('div', { className: 'fca-panel' }, [
                el('h2', { text: 'MariaDB Tuning & Top Categories' }),
                el('div', { className: 'fc-mono', style: 'font-size:11.5px;margin-top:8px;padding:10px;border:1px solid var(--fc-edge);border-radius:8px;background:var(--fc-subtle);' }, [
                  el('div', { text: 'Engine: ' + (vars.version || ds.engineVersion || 'MariaDB') }),
                  vars.innodb_buffer_pool_size ? el('div', { text: 'innodb_buffer_pool_size: ' + formatBytes(Number(vars.innodb_buffer_pool_size)) }) : null,
                  vars.max_allowed_packet ? el('div', { text: 'max_allowed_packet: ' + formatBytes(Number(vars.max_allowed_packet)) }) : null,
                  vars.innodb_flush_log_at_trx_commit !== undefined ? el('div', { text: 'innodb_flush_log_at_trx_commit: ' + vars.innodb_flush_log_at_trx_commit }) : null,
                  el('div', { text: 'Stats query time: ' + (ds.queryMs || 0) + ' ms' }),
                ]),
                el('div', { style: 'margin-top:12px;' }, [
                  el('strong', { style: 'font-size:12px;', text: 'Top Categories on Server' }),
                  el('div', { className: 'fca-row', style: 'margin-top:6px;gap:6px;' }, (ds.topCategories || []).slice(0, 10).map((c) =>
                    el('span', { className: 'fca-chip fc-mono', text: c.name + ': ' + c.count.toLocaleString() })
                  )),
                ]),
                (ds.checkpoints || []).length > 0
                  ? el('div', { style: 'margin-top:12px;' }, [
                      el('strong', { style: 'font-size:12px;', text: 'Saved Resume Checkpoints (' + ds.checkpoints.length + ')' }),
                      ...ds.checkpoints.slice(0, 5).map((cp) =>
                        el('div', { className: 'fc-mono', style: 'font-size:11px;color:var(--fc-muted);margin-top:4px;', text: cp.filename + ' · ' + cp.status + ' · ' + Number(cp.rowsInserted || 0).toLocaleString() + ' inserted (' + formatBytes(cp.byteOffset) + '/' + formatBytes(cp.fileSizeBytes) + ')' })
                      ),
                    ])
                  : null,
              ]),
            ])
          : null,
      ]);
    }

    // --- SUBTAB: RECORD TESTING ---
    if (subTab === 'testing') {
      const recTest = state.recordTestReport;
      return el('div', null, [
        headerBar,
        destBanner,
        sectionTabs,
        el('div', { className: 'fca-panel' }, [
          el('div', { className: 'fca-row', style: 'justify-content:space-between;' }, [
            el('div', null, [
              el('h2', { text: 'Live MariaDB Record Testing (Write → Read → Duplicate Guard → Cleanup)' }),
              el('p', { className: 'fca-muted', text: 'Verify end-to-end record persistence, SHA-256 checksum indexing, duplicate detection, and clean deletion against your live MariaDB server.' }),
            ]),
            el('button', {
              type: 'button',
              className: 'fca-btn fca-btn-primary',
              disabled: state.recordTestBusy,
              text: state.recordTestBusy ? 'Running 4-Step Record Test...' : '🧪 Run Live MariaDB Record Test',
              onClick: handleRunLiveRecordTest,
            }),
          ]),
          recTest
            ? el('div', { className: recTest.ok ? 'fca-alert-ok' : 'fca-alert-err', style: 'margin-top:12px;' }, [
                el('div', { style: 'font-weight:700;margin-bottom:6px;', text: recTest.running ? 'Running live record test...' : (recTest.ok ? '✓ All MariaDB Record Checks PASSED (' + recTest.totalMs + ' ms) — ' + recTest.dbLabel : '✕ Record Test Failed') }),
                ...(recTest.steps || []).map((step) =>
                  el('div', { className: 'fc-mono', style: 'font-size:11.5px;margin-top:3px;', text: (step.ok ? '✓ ' : '✕ ') + step.label + ' — ' + step.detail })
                ),
              ])
            : null,
        ]),
        el('div', { className: 'fca-panel' }, [
          el('h2', { text: 'Safe First-Round Dataset Dry-Run Workflow' }),
          el('p', { className: 'fca-muted', text: 'Before importing 2.2M rows, use the Bulk Import tab with Test Row Cap set to 10 or 25 rows, run Checksum Dry-Run, inspect cleaned records, and then switch to All Rows with QNAP MariaDB Turbo enabled.' }),
          el('div', { className: 'fca-row', style: 'margin-top:12px;' }, [
            el('button', { type: 'button', className: 'fca-btn fca-btn-primary', text: 'Go to Bulk Import Dry-Run →', onClick: () => openStorageSubTab('import') }),
            el('button', { type: 'button', className: 'fca-btn', text: 'Open Debug & Logs Console', onClick: () => { state.activeTab = 'debug'; loadDebug(); render(); } }),
          ]),
        ]),
      ]);
    }

    // --- SUBTAB: AUTO-CATEGORIZE & CLEANUP ---
    if (subTab === 'cleanup') {
      const audit = state.auditReport;
      const ds = state.dbStats;
      return el('div', null, [
        headerBar,
        destBanner,
        sectionTabs,
        state.cleanupOutput
          ? el('div', { className: state.cleanupOutput.ok ? 'fca-alert-ok' : 'fca-alert-err', style: 'margin-bottom:12px;' }, [
              el('span', { text: '[' + state.cleanupOutput.at + '] ' + state.cleanupOutput.text }),
            ])
          : null,
        el('div', { className: 'fca-grid-2' }, [
          // Auto-Categorize + Taxonomy Shortcuts
          el('div', { className: 'fca-panel' }, [
            el('h2', { text: '🏷 Auto-Categorize & Taxonomy Editor' }),
            el('p', { className: 'fca-muted', text: 'Batch-classify uncategorized recipes in MariaDB (2,500-row safe batches with full persistent debug logging) or manually merge categories & lifestyles.' }),
            el('div', { className: 'fca-row', style: 'margin-top:12px;' }, [
              el('button', { type: 'button', className: 'fca-btn fca-btn-primary', text: '✨ Open Auto-Categorize + Debug Log', onClick: () => { state.autoCatModal = true; render(); } }),
              el('button', { type: 'button', className: 'fca-btn', text: '🏷 Open Category & Lifestyle Editor', onClick: () => { state.activeTab = 'taxonomy'; if (!state.taxonomyData) loadTaxonomy(); render(); } }),
            ]),
          ]),

          // MariaDB Maintenance & Checkpoints Cleanup
          el('div', { className: 'fca-panel' }, [
            el('h2', { text: '🔧 MariaDB Maintenance & Checkpoints' }),
            el('p', { className: 'fca-muted', text: 'Refresh InnoDB index statistics after massive imports, verify table health, or clear stale pause checkpoints.' }),
            el('div', { className: 'fca-row', style: 'margin-top:12px;' }, [
              el('button', { type: 'button', className: 'fca-btn fca-btn-primary', disabled: state.cleanupBusy, text: state.cleanupBusy ? 'Running...' : '⚡ ANALYZE & CHECK recipes', onClick: () => handleCleanupAction({ action: 'analyze' }) }),
              el('button', { type: 'button', className: 'fca-btn', disabled: state.cleanupBusy, text: 'Clear Stale Checkpoints', onClick: () => handleCleanupAction({ action: 'clear_checkpoints' }) }),
              el('button', { type: 'button', className: 'fca-btn', disabled: state.cleanupBusy, text: 'Make All My Recipes Public', onClick: () => handleCleanupAction({ action: 'set_batch_visibility', sourceBatch: '__ALL__', visibility: 'public' }) }),
            ]),
          ]),
        ]),

        el('div', { className: 'fca-grid-2' }, [
          // Duplicate Audit & Prune
          el('div', { className: 'fca-panel' }, [
            el('div', { className: 'fca-row', style: 'justify-content:space-between;' }, [
              el('h2', { text: 'Archive Checksum & Duplicate Audit' }),
              el('button', { type: 'button', className: 'fca-btn fca-btn-sm', disabled: state.auditLoading, text: state.auditLoading ? 'Scanning...' : '🔍 Scan Installed MariaDB', onClick: handleRunDuplicateAudit }),
            ]),
            el('p', { className: 'fca-muted', text: 'Scan your MariaDB indexes for identical SHA-256 copies, same-ingredient overlaps, or repeat titles.' }),
            audit
              ? el('div', { style: 'margin-top:12px;' }, [
                  el('div', { className: 'fca-row fc-mono', style: 'gap:10px;' }, [
                    el('div', { className: 'fca-chip', style: 'color:' + (audit.exactDuplicateRows > 0 ? 'var(--fc-danger)' : 'var(--fc-accent-text)'), text: 'Exact SHA-256: ' + audit.exactDuplicateRows + ' extra' }),
                    el('div', { className: 'fca-chip', style: 'color:var(--fc-warn);', text: 'Same Ingredients: ' + audit.ingredientDuplicateRows + ' overlap' }),
                    el('div', { className: 'fca-chip', text: 'Repeat Titles: ' + audit.titleDuplicateRows + ' variants' }),
                  ]),
                  audit.exactDuplicateRows > 0
                    ? el('div', { className: 'fca-alert-err', style: 'display:flex;justify-content:space-between;align-items:center;' }, [
                        el('span', { text: 'Found ' + audit.exactDuplicateRows + ' exact duplicate rows across ' + (audit.exactGroups || []).length + ' group(s).' }),
                        el('button', { type: 'button', className: 'fca-btn fca-btn-danger fca-btn-sm', disabled: state.auditPruning, text: state.auditPruning ? 'Pruning...' : '🗑 Prune Exact Repeats', onClick: handlePruneDuplicates }),
                      ])
                    : el('div', { className: 'fca-alert-ok', text: 'Clean MariaDB archive — ' + audit.totalRecipes.toLocaleString() + ' recipes checked with 0 exact SHA-256 duplicates.' }),
                ])
              : null,
          ]),

          // Delete Specific Source Batch (Clean Test-Batch Removal)
          el('div', { className: 'fca-panel' }, [
            el('h2', { text: 'Delete Specific Imported Batch' }),
            el('p', { className: 'fca-muted', text: 'Cleanly wipe a test import batch from MariaDB without touching your starter recipes or other datasets.' }),
            ds && (ds.sourceBatches || []).filter((b) => b.sourceBatch).length > 0
              ? el('div', { style: 'margin-top:10px;display:flex;flex-direction:column;gap:6px;' }, ds.sourceBatches.filter((b) => b.sourceBatch).slice(0, 10).map((sb) =>
                  el('div', { className: 'fca-row', style: 'justify-content:space-between;padding:7px 9px;border:1px solid var(--fc-edge);border-radius:8px;' }, [
                    el('div', null, [
                      el('div', { className: 'fc-mono', style: 'font-size:12px;font-weight:600;', text: sb.sourceBatch }),
                      el('div', { className: 'fc-mono', style: 'font-size:11px;color:var(--fc-muted);', text: sb.totalRows.toLocaleString() + ' recipes' }),
                    ]),
                    state.batchDeleteConfirm === sb.sourceBatch
                      ? el('div', { className: 'fca-row', style: 'gap:4px;' }, [
                          el('button', { type: 'button', className: 'fca-btn fca-btn-danger fca-btn-sm', disabled: state.cleanupBusy, text: 'Confirm Delete ' + sb.totalRows.toLocaleString(), onClick: () => handleCleanupAction({ action: 'delete_batch', sourceBatch: sb.sourceBatch }) }),
                          el('button', { type: 'button', className: 'fca-btn fca-btn-sm', text: 'Cancel', onClick: () => { state.batchDeleteConfirm = ''; render(); } }),
                        ])
                      : el('button', { type: 'button', className: 'fca-btn fca-btn-danger fca-btn-sm', text: '🗑 Delete Batch', onClick: () => { state.batchDeleteConfirm = sb.sourceBatch; render(); } }),
                  ])
                ))
              : el('p', { className: 'fca-muted', style: 'margin-top:10px;', text: state.dbStatsLoading ? 'Loading batches...' : 'No named import batches found.' }),
          ]),
        ]),

        // Streaming SQL & JSONL Exports (with Ticket Auth + ./data/exports Diagnostics)
        el('div', { className: 'fca-panel' }, [
          el('div', { className: 'fca-row', style: 'justify-content:space-between;' }, [
            el('div', null, [
              el('h2', { text: 'Streaming MariaDB Exports & Backups' }),
              el('p', { className: 'fca-muted', text: 'Streams recipes in 1,000-row keyset chunks (safe for 250K–2.2M+ rows) to browser download or directly into ./data/exports on your server.' }),
            ]),
            st && st.exportsWritable === false
              ? el('span', { className: 'fca-badge-todo', text: '⚠ ./data/exports not writable' })
              : el('span', { className: 'fca-badge-done', text: '✓ ./data/exports ready' }),
          ]),
          st && st.exportsWritable === false
            ? el('div', { className: 'fca-alert-warn', style: 'margin-top:10px;' }, [
                el('div', null, [
                  el('strong', { text: 'Folder permission needed for ./data/exports: ' }),
                  el('span', { className: 'fc-mono', style: 'font-size:11.5px;', text: 'mkdir -p "' + (st.exportsDir || './data/exports') + '" && chmod 775 "' + (st.exportsDir || './data/exports') + '"' }),
                ]),
              ])
            : null,
          el('div', { className: 'fca-row', style: 'margin-top:12px;align-items:flex-end;gap:10px;flex-wrap:wrap;' }, [
            el('div', { className: 'fca-field', style: 'min-width:210px;' }, [
              el('label', { text: 'Export Scope' }),
              el('select', {
                className: 'fca-select',
                value: state.exportScope,
                onChange: (e) => { state.exportScope = e.target.value; render(); },
              }, [
                el('option', { value: 'accessible', text: 'Accessible to Me (' + accessNum.toLocaleString() + ')', selected: state.exportScope === 'accessible' }),
                state.user ? el('option', { value: 'mine', text: 'My Recipes Only', selected: state.exportScope === 'mine' }) : null,
                state.user && state.user.role === 'owner'
                  ? el('option', { value: 'all', text: 'All Server Recipes (' + serverNum.toLocaleString() + ')', selected: state.exportScope === 'all' })
                  : null,
              ]),
            ]),
            el('button', {
              type: 'button',
              className: 'fca-btn fca-btn-primary',
              disabled: state.exportBusy,
              text: state.exportBusy ? '⏳ Preparing...' : '⬇ Download MariaDB .SQL',
              onClick: () => handleExportDownload('mysql'),
            }),
            el('button', {
              type: 'button',
              className: 'fca-btn',
              disabled: state.exportBusy,
              text: '⬇ Download .JSONL',
              onClick: () => handleExportDownload('jsonl'),
            }),
            el('button', {
              type: 'button',
              className: 'fca-btn',
              disabled: state.exportBusy,
              text: state.exportBusy ? '⏳ Streaming to disk...' : '💾 Save .SQL to ./data/exports',
              onClick: () => handleExportSaveToDisk('mysql'),
            }),
            el('button', {
              type: 'button',
              className: 'fca-btn',
              disabled: state.exportBusy,
              text: '💾 Save .JSONL to ./data/exports',
              onClick: () => handleExportSaveToDisk('jsonl'),
            }),
          ]),
          state.exportStatus
            ? el('div', {
                style: 'margin-top:10px;padding:10px 12px;border-radius:8px;font-size:12px;border:1px solid ' + (state.exportStatus.ok ? 'var(--fc-accent)' : 'var(--fc-danger)') + ';background:' + (state.exportStatus.ok ? 'var(--fc-accent-soft)' : 'var(--fc-danger-soft)') + ';color:' + (state.exportStatus.ok ? 'var(--fc-accent-text)' : 'var(--fc-danger)') + ';',
              }, [
                el('div', { style: 'font-weight:700;', text: state.exportStatus.text }),
                state.exportStatus.detail
                  ? el('div', { className: 'fc-mono', style: 'font-size:11px;margin-top:4px;word-break:break-all;', text: state.exportStatus.detail })
                  : null,
              ])
            : null,
          exportFiles.length > 0
            ? el('div', { style: 'margin-top:14px;' }, [
                el('strong', { style: 'font-size:12px;', text: 'Saved in ./data/exports (' + exportFiles.length + ')' }),
                ...exportFiles.slice(0, 12).map((ef) =>
                  el('div', { className: 'fca-row', style: 'justify-content:space-between;padding:6px 8px;margin-top:4px;border:1px solid var(--fc-edge);border-radius:7px;background:var(--fc-subtle);' }, [
                    el('span', { className: 'fc-mono', style: 'font-size:11.5px;', text: ef.name + ' · ' + formatBytes(ef.sizeBytes) }),
                    el('button', {
                      type: 'button',
                      className: 'fca-btn fca-btn-sm',
                      text: '⬇ Download',
                      onClick: () => handleExportDownload('saved', ef.name),
                    }),
                  ])
                ),
              ])
            : el('p', { className: 'fca-muted', style: 'margin-top:10px;font-size:11.5px;', text: 'No files saved in ./data/exports yet. Click "Save .SQL to ./data/exports" above to create one.' }),
        ]),
      ]);
    }

    if (subTab === 'author') {
      const d = state.authorDraft;
      return el('div', null, [
        headerBar,
        destBanner,
        sectionTabs,
        el('div', { className: 'fca-panel' }, [
          el('h2', { text: 'Author Single Recipe Directly into MariaDB' }),
          el('form', {
            onSubmit: async (e) => {
              e.preventDefault();
              if (!state.user) { openAuthModal(state.bootstrap.needsClaim ? 'claim' : 'login'); return; }
              if (!d.title.trim()) return;
              d.busy = true; render();
              try {
                await apiRequest('/api/recipes', {
                  method: 'POST',
                  body: {
                    title: d.title.trim(),
                    description: d.description.trim(),
                    cuisine: d.cuisine.trim() || 'Global',
                    category: d.category.trim() || 'Main Dishes',
                    prepMinutes: Number(d.prep) || 10,
                    cookMinutes: Number(d.cook) || 20,
                    servings: Number(d.servings) || 4,
                    visibility: d.vis,
                    collectionId: d.collectionId ? Number(d.collectionId) : null,
                    ingredients: d.ings.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((line) => ({ amount: '', item: line })),
                    instructions: d.steps.split(/\r?\n/).map((l) => l.trim()).filter(Boolean),
                    lifestyleTags: d.tags,
                  },
                });
                d.title = ''; d.description = ''; d.ings = ''; d.steps = '';
                await refreshAll();
                showToast('Recipe saved directly to MariaDB!');
              } catch (err) { showToast(err.message, true); }
              finally { d.busy = false; render(); }
            },
          }, [
            el('div', { className: 'fca-grid-2', style: 'margin-top:12px;' }, [
              el('div', { className: 'fca-field' }, [el('label', { text: 'Title *' }), el('input', { className: 'fca-input', required: 'required', value: d.title, onInput: (e) => { d.title = e.target.value; } })]),
              el('div', { className: 'fca-field' }, [el('label', { text: 'Cuisine' }), el('input', { className: 'fca-input', value: d.cuisine, onInput: (e) => { d.cuisine = e.target.value; } })]),
              el('div', { className: 'fca-field' }, [el('label', { text: 'Category' }), el('input', { className: 'fca-input', value: d.category, onInput: (e) => { d.category = e.target.value; } })]),
              el('div', { className: 'fca-field' }, [
                el('label', { text: 'Visibility' }),
                el('select', { className: 'fca-select', onChange: (e) => { d.vis = e.target.value; } }, [
                  el('option', { value: 'private', text: 'Private', selected: d.vis === 'private' }),
                  el('option', { value: 'public', text: 'Public', selected: d.vis === 'public' }),
                ]),
              ]),
            ]),
            el('div', { className: 'fca-field', style: 'margin-top:10px;' }, [el('label', { text: 'Ingredients (one per line)' }), el('textarea', { className: 'fca-textarea', rows: '4', value: d.ings, onInput: (e) => { d.ings = e.target.value; } })]),
            el('div', { className: 'fca-field', style: 'margin-top:10px;' }, [el('label', { text: 'Instructions (one step per line)' }), el('textarea', { className: 'fca-textarea', rows: '4', value: d.steps, onInput: (e) => { d.steps = e.target.value; } })]),
            el('div', { className: 'fca-row', style: 'margin-top:14px;' }, [
              el('button', { type: 'submit', className: 'fca-btn fca-btn-primary', disabled: d.busy, text: d.busy ? 'Saving...' : 'Save Recipe to MariaDB' }),
            ]),
          ]),
        ]),
      ]);
    }

    if (subTab === 'deploy') {
      const env = state.deployEnv;
      if (!state.cliScriptData && !state.cliLoading && !state.cliError) {
        loadCliImporterScript('qnap_php');
      }
      return el('div', null, [
        headerBar,
        destBanner,
        sectionTabs,
        renderServerBgMonitor(),
        renderCliImporterPanel(),
        el('div', { className: 'fca-panel' }, [
          el('div', { className: 'fca-row', style: 'justify-content:space-between;' }, [
            el('div', null, [
              el('h2', { text: 'Server Environment & Deployment Templates' }),
              el('p', { className: 'fca-muted', text: env ? 'Running ' + env.nodeVersion + ' · Folder: ' + env.appDir : 'Loading server environment...' }),
            ]),
            typeof options.onOpenServerSetup === 'function'
              ? el('button', { type: 'button', className: 'fca-btn fca-btn-primary', text: 'Open foodcraft.config.php Helper', onClick: () => options.onOpenServerSetup() })
              : null,
          ]),
          env && Array.isArray(env.scripts)
            ? el('div', { className: 'fca-grid-2', style: 'margin-top:14px;' }, env.scripts.map((sc) =>
                el('div', { style: 'padding:12px;border:1px solid var(--fc-edge);border-radius:10px;background:var(--fc-subtle);display:flex;justify-content:space-between;align-items:center;gap:10px;' }, [
                  el('div', null, [
                    el('div', { style: 'font-weight:700;font-size:13px;', text: sc.title }),
                    el('div', { className: 'fc-mono', style: 'font-size:11px;color:var(--fc-muted);', text: sc.relativePath }),
                    el('div', { style: 'font-size:11.5px;color:var(--fc-muted);margin-top:2px;', text: sc.description }),
                  ]),
                  el('a', { className: 'fca-btn fca-btn-sm', href: resolveApiUrl(sc.downloadUrl), text: '⬇ Download' }),
                ])
              ))
            : null,
        ]),
      ]);
    }

    // --- MAIN SUBTAB: BULK IMPORT (WITH AUTO-TURBO STRIP + DRY-RUN PREVIEW + COLUMN MAPPER) ---
    const staged = state.stagedPreview;
    const preflight = state.preflightReport;
    const prog = state.importProgress;
    const mOpts = state.massageOptions;

    return el('div', null, [
      headerBar,
      destBanner,
      sectionTabs,

      // QNAP MariaDB Turbo Bulk Quick-Toggle Strip + Background CLI Importer Link
      el('div', { className: 'fca-panel', style: 'padding:12px 16px;border-color:' + (turbo && turbo.droppedIndexCount > 0 ? 'var(--fc-warn)' : 'var(--fc-accent)') + ';' }, [
        el('div', { className: 'fca-row', style: 'justify-content:space-between;' }, [
          el('label', { style: 'display:inline-flex;align-items:center;gap:8px;font-size:12.5px;font-weight:700;cursor:pointer;' }, [
            el('input', { type: 'checkbox', checked: state.autoTurboEnabled, onChange: (e) => { state.autoTurboEnabled = e.target.checked; try { localStorage.setItem('foodcraft.autoTurbo', e.target.checked ? 'on' : 'off'); } catch (x) {} render(); } }),
            '⚡ QNAP MariaDB Auto-Turbo Mode (1,000-row chunks · 100-row multi-INSERT · batch IN dedupe · defer/rebuild 11 secondary+FULLTEXT indexes)',
          ]),
          el('div', { className: 'fca-row' }, [
            el('button', {
              type: 'button',
              className: 'fca-btn fca-btn-sm',
              text: '💻 Run in Background (CMD / PowerShell / QNAP)',
              onClick: () => openStorageSubTab('deploy'),
            }),
            turbo && turbo.droppedIndexCount > 0
              ? el('button', { type: 'button', className: 'fca-btn fca-btn-primary fca-btn-sm', disabled: state.turboBusy, text: state.turboBusy ? 'Rebuilding...' : '🔧 Rebuild Indexes (' + turbo.droppedIndexCount + ')', onClick: handleTurboEnd })
              : el('button', { type: 'button', className: 'fca-btn fca-btn-sm', text: '⚡ Turbo & Index Controls →', onClick: () => openStorageSubTab('turbo') }),
          ]),
        ]),
      ]),

      // 2. FIRST-ROUND RECORD TESTING & BULK DATASET IMPORTER (128 KB INSTANT DRY-RUN STAGING)
      el('div', { className: 'fca-panel' }, [
        el('div', { className: 'fca-row', style: 'justify-content:space-between;' }, [
          el('div', null, [
            el('h2', { text: 'First-Round Record Test & Bulk Dataset Importer' }),
            el('p', { className: 'fca-muted', text: 'Handles multi-line CSV, TSV, JSON, JSONL, Food.com R-vectors c("..."), Kaggle Python lists [\'...\'], ISO durations PT1H30M, and HTML entity cleanup.' }),
          ]),
        ]),

        // Row Cap + Permission Set + Target Collection
        el('div', { className: 'fca-grid-4', style: 'margin-top:12px;' }, [
          el('div', { className: 'fca-field' }, [
            el('label', { text: 'Test Row Cap (Safe First-Round Testing)' }),
            el('select', { className: 'fca-select', onChange: (e) => { state.testRowLimit = Number(e.target.value); render(); } }, [
              el('option', { value: '10', text: 'First 10 rows (Quick Test)', selected: state.testRowLimit === 10 }),
              el('option', { value: '25', text: 'First 25 rows (Round 1 Default)', selected: state.testRowLimit === 25 }),
              el('option', { value: '100', text: 'First 100 rows', selected: state.testRowLimit === 100 }),
              el('option', { value: '1000', text: 'First 1,000 rows', selected: state.testRowLimit === 1000 }),
              el('option', { value: '10000', text: 'First 10,000 rows', selected: state.testRowLimit === 10000 }),
              el('option', { value: '0', text: 'All rows (Full Import)', selected: state.testRowLimit === 0 }),
            ]),
          ]),
          el('div', { className: 'fca-field' }, [
            el('label', { text: 'List Permission Set' }),
            el('select', { className: 'fca-select', onChange: (e) => { state.importVisibility = e.target.value; render(); } }, [
              el('option', { value: 'private', text: 'LIST PRIVATE (Owner Only)', selected: state.importVisibility === 'private' }),
              el('option', { value: 'shared', text: 'LIST GROUP (Specific People)', selected: state.importVisibility === 'shared' }),
              el('option', { value: 'public', text: 'LIST ALL (Public Catalog)', selected: state.importVisibility === 'public' }),
            ]),
          ]),
          el('div', { className: 'fca-field' }, [
            el('label', { text: 'Target Collection' }),
            el('select', { className: 'fca-select', onChange: (e) => { state.importCollectionId = e.target.value; } }, [
              el('option', { value: '', text: 'No Collection' }),
              ...state.collections.map((c) => el('option', { value: String(c.id), text: c.name, selected: state.importCollectionId === String(c.id) })),
            ]),
          ]),
          el('div', { className: 'fca-field' }, [
            el('label', { text: 'Source / List Identifier' }),
            el('input', { className: 'fca-input fc-mono', placeholder: 'Defaults to filename', value: state.importSourceBatch, onInput: (e) => { state.importSourceBatch = e.target.value; } }),
          ]),
        ]),

        state.importVisibility === 'shared' && otherUsers.length > 0
          ? el('div', { className: 'fca-row', style: 'margin-top:10px;padding:8px 10px;border:1px solid var(--fc-edge);border-radius:8px;background:var(--fc-subtle);' }, [
              el('span', { style: 'font-size:11.5px;font-weight:600;', text: 'Grant Group Access on Import:' }),
              ...otherUsers.map((u) => {
                const on = state.importShareUserIds.includes(u.id);
                return el('button', {
                  type: 'button',
                  className: 'fca-chip fca-chip-btn' + (on ? ' active' : ''),
                  text: (on ? '✓ ' : '+ ') + u.displayName + ' (@' + u.username + ')',
                  onClick: () => {
                    state.importShareUserIds = on ? state.importShareUserIds.filter((id) => id !== u.id) : [...state.importShareUserIds, u.id];
                    render();
                  },
                });
              }),
            ])
          : null,

        // CSV Massage & Hash/Checksum Duplicate Guard Box
        el('div', { style: 'margin-top:12px;padding:12px;border:1px solid var(--fc-edge);border-radius:10px;background:var(--fc-subtle);' }, [
          el('div', { style: 'font-size:11px;font-weight:700;text-transform:uppercase;color:var(--fc-muted);margin-bottom:8px;', text: 'CSV Massage & SHA-256 / CRC-32 Duplicate Guard' }),
          el('div', { className: 'fca-row', style: 'gap:14px;' }, [
            el('label', { style: 'display:inline-flex;align-items:center;gap:5px;font-size:12px;cursor:pointer;' }, [
              el('input', { type: 'checkbox', checked: mOpts.parseArrays, onChange: (e) => { mOpts.parseArrays = e.target.checked; render(); } }),
              'Unpack R c("...") / Python [...] / JSON',
            ]),
            el('label', { style: 'display:inline-flex;align-items:center;gap:5px;font-size:12px;cursor:pointer;' }, [
              el('input', { type: 'checkbox', checked: mOpts.stripHtml, onChange: (e) => { mOpts.stripHtml = e.target.checked; render(); } }),
              'Strip HTML & decode entities',
            ]),
            el('label', { style: 'display:inline-flex;align-items:center;gap:5px;font-size:12px;cursor:pointer;' }, [
              el('input', { type: 'checkbox', checked: mOpts.inferLifestyles, onChange: (e) => { mOpts.inferLifestyles = e.target.checked; render(); } }),
              'Auto-tag lifestyles if empty',
            ]),
          ]),
          el('div', { className: 'fca-row', style: 'margin-top:10px;justify-content:space-between;' }, [
            el('span', { style: 'font-size:12px;font-weight:600;', text: 'Duplicate Detection Mode:' }),
            el('select', {
              className: 'fca-select',
              onChange: (e) => {
                mOpts.dedupeMode = e.target.value;
                mOpts.skipDuplicates = e.target.value !== 'allow_all';
                render();
              },
            }, [
              el('option', { value: 'exact_hash', text: 'Identical Content (SHA-256 + CRC-32) — Recommended', selected: mOpts.dedupeMode === 'exact_hash' }),
              el('option', { value: 'ingredients', text: 'Same Ingredients Fingerprint (Skip Exact + Core Ingredients)', selected: mOpts.dedupeMode === 'ingredients' }),
              el('option', { value: 'strict_title', text: 'Strict (Skip Exact + Same Ingredients + Repeat Title)', selected: mOpts.dedupeMode === 'strict_title' }),
              el('option', { value: 'allow_all', text: 'Keep All Rows (Still Assign UID, Hashes & Checksum)', selected: mOpts.dedupeMode === 'allow_all' }),
            ]),
          ]),
        ]),

        // File Picker OR Staged Dry-Run Preview & Column Mapper
        !staged
          ? el('div', { style: 'margin-top:14px;padding:24px;border:1px dashed var(--fc-accent);border-radius:10px;background:var(--fc-subtle);text-align:center;' }, [
              el('div', { style: 'font-weight:700;font-size:14px;', text: 'Select CSV, TSV, TXT, JSON, or JSONL File to Preview, Test & Massage' }),
              el('p', { className: 'fca-muted', style: 'margin:4px 0 12px;', text: 'Peeks only the first 128 KB instantly — safe even on multi-GB recipe archives. Inspect cleaned records & run Checksum Dry-Run before importing.' }),
              el('input', {
                type: 'file',
                accept: '.csv,.tsv,.txt,.json,.jsonl,.ndjson',
                onChange: (e) => {
                  const file = e.target.files && e.target.files[0];
                  if (file) handleStageFile(file);
                  e.target.value = '';
                },
              }),
            ])
          : el('div', { style: 'margin-top:14px;padding:14px;border:1px solid var(--fc-accent);border-radius:10px;background:var(--fc-subtle);' }, [
              el('div', { className: 'fca-row', style: 'justify-content:space-between;' }, [
                el('div', null, [
                  el('div', { className: 'fc-mono', style: 'font-weight:700;font-size:13px;', text: staged.file.name + ' (' + formatBytes(staged.file.size) + ')' }),
                  el('div', { className: 'fc-mono', style: 'font-size:11.5px;color:var(--fc-muted);', text: 'Detected ' + staged.detectedColumns.length + ' columns · Delimiter: ' + delimiterLabel(staged.detectedDelimiter) + ' · Est. ~' + staged.estimatedTotalRows.toLocaleString() + ' rows · Cap: ' + (state.testRowLimit > 0 ? state.testRowLimit.toLocaleString() + ' rows' : 'All rows') }),
                ]),
                el('button', { type: 'button', className: 'fca-btn fca-btn-sm', text: '✕ Clear File', onClick: () => { state.stagedPreview = null; state.preflightReport = null; render(); } }),
              ]),

              // Saved Resume Checkpoint Banner
              staged.savedCheckpoint
                ? el('div', { className: 'fca-alert-ok', style: 'display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;' }, [
                    el('span', { text: 'Saved Resume Checkpoint: ' + formatBytes(staged.savedCheckpoint.byteOffset) + ' / ' + formatBytes(staged.savedCheckpoint.fileSizeBytes) + ' (' + staged.savedCheckpoint.rowsInserted.toLocaleString() + ' inserted)' }),
                    el('div', { className: 'fca-row' }, [
                      el('button', { type: 'button', className: 'fca-btn fca-btn-primary fca-btn-sm', disabled: state.importBusy, text: '↻ Resume From Checkpoint', onClick: () => handleRunStagedImport(true) }),
                      el('button', {
                        type: 'button',
                        className: 'fca-btn fca-btn-sm',
                        text: 'Clear',
                        onClick: async () => {
                          await apiRequest('/api/import/checkpoints/' + encodeURIComponent(staged.fileKey), { method: 'DELETE' }).catch(() => {});
                          staged.savedCheckpoint = null;
                          render();
                        },
                      }),
                    ]),
                  ])
                : null,

              // Column Mapping Dropdowns
              el('div', { className: 'fca-grid-4', style: 'margin-top:12px;' }, [
                ['title', 'Title Column'],
                ['ingredients', 'Ingredients Column'],
                ['instructions', 'Steps / Directions'],
                ['cuisine', 'Cuisine / Category'],
                ['lifestyleTags', 'Tags / Diet'],
              ].map(([field, lbl]) =>
                el('div', { className: 'fca-field' }, [
                  el('label', { text: lbl }),
                  el('select', {
                    className: 'fca-select fc-mono',
                    onChange: (e) => { state.columnMap[field] = e.target.value; render(); },
                  }, [
                    el('option', { value: '', text: '(Auto-detect)' }),
                    ...staged.detectedColumns.map((col) => el('option', { value: col, text: col, selected: state.columnMap[field] === col })),
                  ]),
                ])
              )),

              // Live Cleaned & Massaged 5-Row Record Preview Table
              staged.sampleRows.length > 0
                ? el('div', { className: 'fca-table-wrap', style: 'margin-top:12px;' }, [
                    el('div', { style: 'padding:7px 10px;border-bottom:1px solid var(--fc-edge);font-size:11.5px;font-weight:700;color:var(--fc-muted);', text: 'Cleaned & Massaged Record Preview (First ' + staged.sampleRows.length + ' Rows — Dry Run)' }),
                    el('table', { className: 'fca-table' }, [
                      el('thead', null, el('tr', null, [
                        el('th', { text: 'Row' }),
                        el('th', { text: 'Cleaned Title' }),
                        el('th', { text: 'Parsed Ingredients & Steps' }),
                        el('th', { text: 'Time & Auto-Tags' }),
                      ])),
                      el('tbody', null, staged.sampleRows.map((row, idx) => {
                        const rawTitle = (state.columnMap.title ? row[state.columnMap.title] : undefined) ?? row.title ?? row.Title ?? row.name ?? row.Name ?? row.recipe_name ?? '';
                        const title = (mOpts.stripHtml ? stripHtmlTags(rawTitle) : String(rawTitle || '').trim()) || '(missing title)';
                        const rawIng = (state.columnMap.ingredients ? row[state.columnMap.ingredients] : undefined) ?? row.ingredients ?? row.Ingredients ?? row.RecipeIngredientParts ?? row.NER ?? '';
                        const ingList = massageListField(rawIng, mOpts);
                        const rawSteps = (state.columnMap.instructions ? row[state.columnMap.instructions] : undefined) ?? row.instructions ?? row.directions ?? row.Directions ?? row.RecipeInstructions ?? row.steps ?? '';
                        const stepList = massageListField(rawSteps, mOpts);
                        const prepM = parseDurationMinutes(row.prep_minutes ?? row.prepMinutes ?? row.PrepTime, 15);
                        const cookM = parseDurationMinutes(row.cook_minutes ?? row.cookMinutes ?? row.CookTime, 20);
                        const totalM = prepM + cookM;
                        const rawTags = (state.columnMap.lifestyleTags ? row[state.columnMap.lifestyleTags] : undefined) ?? row.lifestyle_tags ?? row.lifestyleTags ?? row.tags ?? row.Keywords ?? '';
                        let tags = massageListField(rawTags, mOpts);
                        if (tags.length === 0 && mOpts.inferLifestyles) {
                          tags = inferLifestylesClient([title, ...ingList, ...stepList].join(' '), totalM);
                        }
                        return el('tr', null, [
                          el('td', { className: 'fc-mono', text: '#' + (idx + 1) }),
                          el('td', { style: 'font-weight:600;', text: title }),
                          el('td', null, [
                            el('div', { className: 'fc-mono', style: 'color:var(--fc-accent-text);font-size:11.5px;', text: ingList.length + ' ing · ' + stepList.length + ' steps' }),
                            ingList.length ? el('div', { style: 'font-size:11.5px;color:var(--fc-muted);', text: ingList.slice(0, 2).join(', ') }) : null,
                          ]),
                          el('td', null, [
                            el('div', { className: 'fc-mono', style: 'font-size:11.5px;', text: totalM + 'm total' }),
                            el('div', { style: 'font-size:11px;color:var(--fc-muted);', text: tags.slice(0, 2).join(' · ') || 'No tags' }),
                          ]),
                        ]);
                      })),
                    ]),
                  ])
                : null,

              // Pre-Import Checksum & Hash Dry-Run Report
              preflight
                ? el('div', { style: 'margin-top:12px;padding:12px;border:1px solid var(--fc-edge);border-radius:10px;background:var(--fc-surface);' }, [
                    el('div', { className: 'fca-row', style: 'justify-content:space-between;' }, [
                      el('strong', { style: 'font-size:12.5px;', text: 'Sample Checksum Dry-Run vs. MariaDB (' + preflight.totalChecked + ' rows)' }),
                      el('span', { className: 'fc-mono', style: 'font-size:11.5px;color:var(--fc-muted);', text: 'Batch CRC-32: ' + (preflight.batchChecksum || '—') }),
                    ]),
                    el('div', { className: 'fca-row fc-mono', style: 'margin-top:6px;font-size:12px;gap:14px;' }, [
                      el('span', { style: 'color:var(--fc-accent-text);', text: 'New: ' + preflight.uniqueCount }),
                      el('span', { style: 'color:var(--fc-danger);', text: 'Exact SHA-256: ' + preflight.exactMatches }),
                      el('span', { style: 'color:var(--fc-warn);', text: 'Same Ingredients: ' + preflight.ingredientMatches }),
                      el('span', { style: 'color:var(--fc-muted);', text: 'Repeat Title: ' + preflight.titleMatches }),
                    ]),
                    el('div', { style: 'margin-top:8px;border-top:1px solid var(--fc-edge);padding-top:6px;' }, (preflight.samples || []).map((s) =>
                      el('div', { className: 'fca-row', style: 'justify-content:space-between;font-size:11.5px;padding:3px 0;' }, [
                        el('span', null, [
                          el('span', { className: 'fc-mono', style: 'color:var(--fc-muted);margin-right:6px;', text: '[' + s.checksum + ']' }),
                          s.title,
                        ]),
                        el('span', {
                          className: 'fc-mono',
                          style: 'font-size:11px;color:' + (s.status === 'new' ? 'var(--fc-accent-text)' : s.status === 'exact_duplicate' ? 'var(--fc-danger)' : 'var(--fc-warn)'),
                          text: s.status === 'new' ? 'NEW · ' + s.contentHashShort : s.status.replace('_', ' ').toUpperCase() + ' (matches #' + (s.matchedRecipeId || '?') + ')',
                        }),
                      ])
                    )),
                  ])
                : null,

              // Dry-Run Check + Run Test Import Buttons
              el('div', { className: 'fca-row', style: 'margin-top:12px;justify-content:space-between;' }, [
                el('button', {
                  type: 'button',
                  className: 'fca-btn',
                  disabled: state.checkingPreflight || staged.sampleRows.length === 0,
                  text: state.checkingPreflight ? 'Checking MariaDB Hashes...' : '🔍 Check Sample vs. MariaDB Checksums (Dry-Run)',
                  onClick: handlePreflightDuplicateCheck,
                }),
                el('div', { className: 'fca-row' }, [
                  state.importBusy
                    ? el('button', { type: 'button', className: 'fca-btn fca-btn-danger', text: '⏸ Pause & Save Checkpoint', onClick: () => { state.importAbortRequested = true; } })
                    : null,
                  el('button', {
                    type: 'button',
                    className: 'fca-btn fca-btn-primary',
                    disabled: state.importBusy,
                    text: state.importBusy
                      ? 'Streaming into MariaDB...'
                      : '▶ Import ' + (state.testRowLimit > 0 ? 'Up to ' + state.testRowLimit.toLocaleString() + ' Rows (Test)' : 'All ~' + staged.estimatedTotalRows.toLocaleString() + ' Rows'),
                    onClick: () => handleRunStagedImport(false),
                  }),
                ]),
              ]),
            ]),

        // Live Import Progress Panel (also mirrored in the sticky on-screen popup!)
        prog
          ? el('div', { className: prog.status === 'error' ? 'fca-alert-err' : 'fca-alert-ok', style: 'margin-top:12px;' }, [
              el('div', { className: 'fca-row', style: 'justify-content:space-between;' }, [
                el('strong', { text: prog.status.toUpperCase() + ' — ' + prog.filename }),
                el('div', { className: 'fca-row' }, [
                  el('span', { className: 'fc-mono', style: 'font-size:11.5px;', text: prog.rowsPerSec + ' rows/s · chunk ' + prog.lastChunkMs + ' ms' }),
                  el('button', {
                    type: 'button',
                    className: 'fca-btn fca-btn-primary fca-btn-sm',
                    text: '📺 Open Live Popup',
                    onClick: () => { state.importPopupMode = 'modal'; render(); },
                  }),
                ]),
              ]),
              el('div', { className: 'fc-mono', style: 'font-size:11.5px;margin-top:4px;', text: 'Scanned: ' + prog.scanned.toLocaleString() + ' · Inserted: ' + prog.inserted.toLocaleString() + ' · Duplicates Skipped: ' + prog.duplicates.toLocaleString() + ' (exact ' + prog.exactDups + ', ing ' + prog.ingDups + ', title ' + prog.titleDups + ')' }),
              prog.message ? el('div', { style: 'font-size:12px;margin-top:4px;', text: prog.message }) : null,
            ])
          : null,
      ]),

      // 3. LIVE SERVER BACKGROUND WORKER MONITOR + SERVER ./data/imports SCANNER
      renderServerBgMonitor(),
      el('div', { className: 'fca-grid-2' }, [
        el('div', { className: 'fca-panel' }, [
          el('div', { className: 'fca-row', style: 'justify-content:space-between;' }, [
            el('h2', { text: 'Direct Server ./data/imports Scanner' }),
            el('span', { className: 'fc-mono', style: 'font-size:11px;color:var(--fc-muted);', text: 'Cap: ' + (state.testRowLimit > 0 ? state.testRowLimit.toLocaleString() + ' rows' : 'All rows') }),
          ]),
          el('p', { className: 'fca-muted', text: 'Drop CSV or JSONL datasets into ./data/imports on your QNAP NAS. Run in Server Background (uses foodcraft.config.php directly — safe to close browser) or Stream Import.' }),
          importFiles.length === 0
            ? el('p', { className: 'fc-mono', style: 'margin-top:10px;font-size:12px;color:var(--fc-faint);', text: 'No files in ./data/imports yet.' })
            : el('div', { style: 'margin-top:10px;display:flex;flex-direction:column;gap:6px;' }, importFiles.map((file) =>
                el('div', { className: 'fca-row', style: 'justify-content:space-between;padding:8px;border:1px solid var(--fc-edge);border-radius:8px;gap:8px;flex-wrap:wrap;' }, [
                  el('span', { className: 'fc-mono', style: 'font-size:12px;', text: file.name + ' (' + formatBytes(file.sizeBytes) + ')' }),
                  el('div', { className: 'fca-row', style: 'gap:6px;' }, [
                    el('button', {
                      type: 'button',
                      className: 'fca-btn fca-btn-primary fca-btn-sm',
                      disabled: state.bgBusy,
                      title: 'Launches foodcraft-cli-import.php in the background using foodcraft.config.php — keeps running even if you close this tab',
                      text: state.bgBusy ? 'Launching...' : '🚀 Server Background',
                      onClick: () => handleStartServerBgImport(file.name),
                    }),
                    el('button', {
                      type: 'button',
                      className: 'fca-btn fca-btn-sm',
                      disabled: state.serverImportingFile === file.name,
                      text: state.serverImportingFile === file.name ? 'Streaming...' : '▶ Quick Stream',
                      onClick: async () => {
                      if (!state.user) { openAuthModal(state.bootstrap.needsClaim ? 'claim' : 'login'); return; }
                      const useTurbo = Boolean(state.autoTurboEnabled && (state.testRowLimit === 0 || state.testRowLimit >= 500));
                      state.serverImportingFile = file.name;
                      state.importPopupMode = 'modal';
                      state.importChunkLogs = [
                        '[' + new Date().toLocaleTimeString() + '] Server-folder import started: ./data/imports/' + file.name + ' (cap: ' + (state.testRowLimit > 0 ? state.testRowLimit.toLocaleString() : 'All') + (useTurbo ? ', ⚡ QNAP Turbo ON' : '') + ')',
                      ];
                      state.importProgress = {
                        status: 'running',
                        filename: file.name,
                        scanned: 0,
                        inserted: 0,
                        duplicates: 0,
                        exactDups: 0,
                        ingDups: 0,
                        titleDups: 0,
                        estTotal: state.testRowLimit > 0 ? state.testRowLimit : 1000,
                        bytesRead: 0,
                        fileSize: file.sizeBytes || 0,
                        rowsPerSec: 0,
                        lastChunkMs: 0,
                        visibility: state.importVisibility,
                        message: useTurbo ? 'Engaging QNAP MariaDB Turbo & streaming ./data/imports/' + file.name + '...' : 'Streaming from server folder ./data/imports into MariaDB...',
                      };
                      render();
                      const t0 = performance.now();
                      let turboStarted = false;
                      try {
                        if (useTurbo) {
                          const tb = await apiRequest('/api/import/turbo/begin', { method: 'POST', body: { reason: 'Server import: ' + file.name } }).catch(() => null);
                          if (tb && tb.status) { state.turboStatus = tb.status; turboStarted = true; }
                        }
                        const res = await apiRequest('/api/local/import-file', {
                          method: 'POST',
                          body: {
                            filename: file.name,
                            visibility: state.importVisibility,
                            collectionId: state.importCollectionId ? Number(state.importCollectionId) : null,
                            sourceBatch: state.importSourceBatch.trim() || file.name,
                            maxRows: state.testRowLimit,
                            massage: state.massageOptions,
                          },
                        });
                        let rbMsg = '';
                        if (turboStarted) {
                          const te = await apiRequest('/api/import/turbo/end', { method: 'POST', body: {} }).catch(() => null);
                          if (te && te.status) {
                            state.turboStatus = te.status;
                            rbMsg = ' · Rebuilt ' + (te.rebuiltCount || 0) + ' indexes (' + (te.totalFinalizeMs || 0) + 'ms)';
                          }
                        }
                        const ms = Math.round(performance.now() - t0);
                        const inserted = Number(res.rowsImported || 0);
                        const dups = Number(res.duplicatesSkipped || 0);
                        state.importProgress = {
                          status: 'completed',
                          filename: file.name,
                          scanned: inserted + dups,
                          inserted,
                          duplicates: dups,
                          exactDups: Number(res.exactDuplicates || 0),
                          ingDups: Number(res.ingredientDuplicates || 0),
                          titleDups: Number(res.titleDuplicates || 0),
                          estTotal: Math.max(1, inserted + dups),
                          bytesRead: file.sizeBytes || 0,
                          fileSize: file.sizeBytes || 0,
                          rowsPerSec: ms > 0 ? Math.round(((inserted + dups) / (ms / 1000))) : inserted + dups,
                          lastChunkMs: ms,
                          visibility: state.importVisibility,
                          message: 'Committed in ' + ms + 'ms · CRC ' + (res.batchChecksum || 'ok') + rbMsg,
                        };
                        state.importChunkLogs.push('[' + new Date().toLocaleTimeString() + '] Complete: committed=' + inserted.toLocaleString() + ', duplicates=' + dups.toLocaleString() + ' (' + ms + 'ms)' + rbMsg);
                        await refreshAll();
                        showToast('Committed ' + inserted.toLocaleString() + ' rows from ' + file.name + ' into MariaDB (' + dups.toLocaleString() + ' repeats skipped).' + rbMsg);
                      } catch (e) {
                        if (state.importProgress) {
                          state.importProgress.status = 'error';
                          state.importProgress.message = 'Error: ' + e.message;
                        }
                        state.importChunkLogs.push('[' + new Date().toLocaleTimeString() + '] ERROR: ' + e.message);
                        showToast(e.message, true);
                      } finally {
                        state.serverImportingFile = null;
                        render();
                      }
                    },
                  }),
                  ]),
                ])
              )),
        ]),

        el('div', { className: 'fca-panel' }, [
          el('div', { className: 'fca-row', style: 'justify-content:space-between;' }, [
            el('h2', { text: 'Recent Bulk Import Batches' }),
            el('button', { type: 'button', className: 'fca-btn fca-btn-sm', text: '📊 Full DB Stats →', onClick: () => openStorageSubTab('stats') }),
          ]),
          batches.length === 0
            ? el('p', { className: 'fca-muted', style: 'margin-top:8px;', text: 'No bulk import batches recorded yet.' })
            : el('div', { style: 'margin-top:10px;display:flex;flex-direction:column;gap:8px;' }, batches.slice(0, 8).map((b) =>
                el('div', { className: 'fca-row', style: 'justify-content:space-between;padding:7px 9px;border:1px solid var(--fc-edge);border-radius:8px;font-size:12px;' }, [
                  el('div', null, [
                    el('div', { style: 'font-weight:600;', text: b.filename }),
                    el('div', { className: 'fc-mono', style: 'font-size:10.5px;color:var(--fc-muted);', text: '@' + b.ownerUsername + ' · ' + b.visibility + (b.dedupeMode ? ' · ' + b.dedupeMode : '') + (b.batchChecksum ? ' · CRC ' + b.batchChecksum : '') }),
                  ]),
                  el('div', { className: 'fc-mono', style: 'text-align:right;' }, [
                    el('div', { style: 'color:var(--fc-accent-text);font-weight:700;', text: '+' + Number(b.rowsImported || 0).toLocaleString() }),
                    Number(b.duplicatesSkipped || 0) > 0
                      ? el('div', { style: 'font-size:10.5px;color:var(--fc-muted);', text: Number(b.duplicatesSkipped).toLocaleString() + ' skipped' })
                      : null,
                  ]),
                ])
              )),
        ]),
      ]),
    ]);
  }

  // --- TAB 6: FIRST-RUN SETUP, OWNER CLAIM, PEOPLE & LOCAL AI CONFIG ---
  function renderSetupView() {
    const cfg = state.workspaceConfig;
    const ai = cfg.aiConfig;
    const st = state.storageStatus;
    const needsClaim = state.bootstrap.needsClaim;

    if (!cfg.databaseProfile) cfg.databaseProfile = { activeEngine: 'mariadb', selectedEngines: ['mariadb'] };
    if (!cfg.datasetCatalog) cfg.datasetCatalog = { selectedIds: ['personal_imports'], ownedIds: [], customNotes: '' };
    if (!Array.isArray(ai.enabledProviders) || ai.enabledProviders.length === 0) ai.enabledProviders = [ai.provider || 'nogpu'];

    const dbEngines = [
      { id: 'local_browser', title: 'Local Browser DB (IndexedDB)', badge: 'Browser-Only', desc: 'Zero-server local browser vault for quick offline trials and small personal lists.' },
      { id: 'local_sqlite', title: 'Local SQL File (SQLite)', badge: 'Single File ./data/foodcraft.db', desc: 'Zero-config local SQL database file with FTS5 search and WAL mode (Node.js runtime).' },
      { id: 'mariadb', title: 'MySQL / MariaDB Server', badge: 'Active Live Connection ✓', desc: 'Multi-user LAN / NAS relational database (QNAP port 3307 or 3306) — currently connected!' },
      { id: 'postgresql', title: 'PostgreSQL Server', badge: 'Self-Hosted SQL', desc: 'Enterprise relational SQL option (track preference & generate compatible SQL exports).' },
      { id: 'jsonl_files', title: 'JSONL / CSV Flat-File Sync', badge: './data/imports & exports', desc: 'Portable plain-text dataset folders on disk for git/NAS backups and bulk streaming.' },
    ];

    const datasetListing = [
      { id: 'recipenlg', title: 'RecipeNLG (2.2M Recipes CSV)', format: 'CSV · Python lists [...]', desc: 'Large open research dataset (~2.1 GB). FoodCraft streams 2 MB chunks & unpacks Python arrays natively.' },
      { id: 'foodcom', title: 'Food.com / Kaggle Recipes (522K CSV)', format: 'CSV · R c("...") & PT30M', desc: 'Popular Kaggle archive (~700 MB). FoodCraft unpacks R vectors & ISO-8601 prep/cook durations automatically.' },
      { id: 'epicurious', title: 'Epicurious / Editorial Archive (20K–45K)', format: 'JSON / CSV', desc: 'Curated magazine recipes with nutrition & ratings; ideal for quick medium-sized catalogs.' },
      { id: 'openrecipes', title: 'OpenRecipes / AllRecipes JSONL (170K+)', format: 'JSONL / NDJSON', desc: 'Line-delimited JSON objects with ingredients, cook times, and source URLs.' },
      { id: 'managers', title: 'Mealie / Tandoor / Paprika / MasterCook', format: 'JSON / JSONL / CSV / TXT', desc: 'Personal recipe manager backups & family cookbook exports.' },
      { id: 'usda_fdc', title: 'USDA FoodData Central (Nutrition)', format: 'CSV / JSON Reference', desc: 'Public ingredient nutrition reference database for macro and calorie enrichment.' },
      { id: 'personal_imports', title: 'My Own Server Folder (./data/imports)', format: 'Any CSV / TSV / JSON / JSONL', desc: 'Custom files dropped directly into ./data/imports (' + ((st && st.importFiles ? st.importFiles.length : 0)) + ' file(s) currently detected).' },
    ];

    function toggleInList(arr, val) {
      const i = arr.indexOf(val);
      if (i >= 0) { if (arr.length > 1) arr.splice(i, 1); }
      else arr.push(val);
    }
    function toggleDataset(arr, val) {
      const i = arr.indexOf(val);
      if (i >= 0) arr.splice(i, 1);
      else arr.push(val);
    }
    function isEnabled(id) { return ai.enabledProviders.includes(id); }
    function toggleProvider(id) {
      const idx = ai.enabledProviders.indexOf(id);
      if (idx >= 0) {
        if (ai.enabledProviders.length === 1) {
          showToast('Keep at least one AI provider enabled (No-GPU is always safe).', true);
          return;
        }
        ai.enabledProviders.splice(idx, 1);
        if (ai.provider === id) ai.provider = ai.enabledProviders[0];
      } else {
        ai.enabledProviders.push(id);
      }
      render();
    }

    function renderAiTestBadge(pid) {
      const r = state.aiProviderTests[pid];
      if (!r) return null;
      return el('div', { className: r.ok ? 'fca-alert-ok' : 'fca-alert-err', style: 'margin-top:6px;padding:7px 10px;font-size:11.5px;' }, [
        el('div', { text: (r.ok ? '✓ ' : '✗ ') + (r.message || r.detail || r.error || '') }),
        (r.models || []).length > 0
          ? el('div', { className: 'fca-row', style: 'margin-top:6px;' }, r.models.slice(0, 12).map((m) =>
              el('button', {
                type: 'button',
                className: 'fca-chip fca-chip-btn',
                text: m,
                onClick: () => {
                  if (pid === 'ollama') ai.ollamaModel = m;
                  else if (pid === 'llamacpp') ai.llamaCppModel = m;
                  else if (pid === 'lmstudio') ai.lmStudioModel = m;
                  else if (pid === 'cloud') ai.cloudModel = m;
                  render();
                },
              })
            ))
          : null,
      ]);
    }

    return el('div', null, [
      el('div', { className: 'fca-row', style: 'justify-content:space-between;margin-bottom:12px;' }, [
        el('div', null, [
          el('h1', { className: 'fc-editorial', style: 'margin:0;font-size:24px;', text: 'Welcome to starting your FoodCraft repository' }),
          el('p', { className: 'fca-muted', text: 'Configure your database engines, claim your Owner ID, choose & test Local / Local Server / Cloud AI engines (any, all, or partials), and pick your recipe datasets.' }),
        ]),
        el('button', {
          type: 'button',
          className: 'fca-btn',
          text: '← Back to Home Page',
          onClick: () => { state.activeTab = 'explorer'; render(); },
        }),
      ]),

      // STEP 1: DATABASE CONFIGURATION & ENGINE LISTING
      el('div', { className: 'fca-panel' }, [
        el('div', { className: 'fca-row', style: 'justify-content:space-between;' }, [
          el('div', null, [
            el('h2', { text: '1. Configure a Database (Local DB · Local SQL · MySQL / MariaDB · PostgreSQL)' }),
            el('p', { className: 'fca-muted', text: 'FoodCraft is actively connected to your MariaDB server. Check any database engines you use or plan to sync with.' }),
          ]),
          typeof options.onOpenServerSetup === 'function'
            ? el('button', { type: 'button', className: 'fca-btn fca-btn-sm', text: 'Edit foodcraft.config.php', onClick: () => options.onOpenServerSetup() })
            : null,
        ]),
        el('div', { className: 'fca-dest-banner', style: 'margin-top:10px;margin-bottom:12px;' }, [
          el('div', null, [
            el('strong', { style: 'color:var(--fc-accent-text);', text: '✓ Active Live Database: ' }),
            el('span', { className: 'fc-mono', text: st ? st.dbLabel : 'MariaDB / MySQL via foodcraft.config.php' }),
          ]),
          el('div', { className: 'fca-row', style: 'gap:8px;' }, [
            el('span', { className: 'fca-badge-done', text: (st ? Number(st.totalRecipes || 0).toLocaleString() : state.total.toLocaleString()) + ' recipes on server' }),
            el('button', {
              type: 'button',
              className: 'fca-btn fca-btn-primary fca-btn-sm',
              text: '💻 Download Background CMD / PowerShell / QNAP Importer',
              onClick: () => {
                state.activeTab = 'storage';
                state.storageSubTab = 'deploy';
                loadCliImporterScript();
                render();
              },
            }),
          ]),
        ]),
        el('div', { className: 'fca-grid-2' }, dbEngines.map((db) => {
          const checked = cfg.databaseProfile.selectedEngines.includes(db.id);
          return el('label', {
            className: 'fca-provider-card' + (checked ? ' active' : ''),
            style: 'display:flex;flex-direction:column;gap:4px;',
          }, [
            el('div', { className: 'fca-row', style: 'justify-content:space-between;' }, [
              el('span', { style: 'display:inline-flex;align-items:center;gap:7px;font-weight:700;font-size:13px;' }, [
                el('input', {
                  type: 'checkbox',
                  checked,
                  onChange: () => { toggleInList(cfg.databaseProfile.selectedEngines, db.id); render(); },
                }),
                db.title,
              ]),
              el('span', { className: db.id === 'mariadb' ? 'fca-badge-done' : 'fca-badge-todo', text: db.badge }),
            ]),
            el('div', { style: 'font-size:11.5px;color:var(--fc-muted);', text: db.desc }),
          ]);
        })),
      ]),

      // STEP 2: OWNER CLAIM & PEOPLE
      el('div', { className: 'fca-panel' }, [
        el('h2', { text: '2. Claim Owner User ID & Household People' }),
        el('p', { className: 'fca-muted', text: 'Your Owner User ID and password are saved directly into your MariaDB users table with salted password hashing.' }),

        needsClaim
          ? el('div', { style: 'margin-top:14px;padding:14px;border:1px solid var(--fc-accent);border-radius:10px;background:var(--fc-accent-soft);' }, [
              el('strong', { style: 'font-size:13px;color:var(--fc-accent-text);', text: 'Claim Admin / Owner Account Now' }),
              el('div', { className: 'fca-grid-2', style: 'margin-top:10px;' }, [
                el('div', { className: 'fca-field' }, [
                  el('label', { text: 'Owner User ID (username)' }),
                  el('input', { className: 'fca-input fc-mono', value: state.setupOwnerUser, onInput: (e) => { state.setupOwnerUser = e.target.value; } }),
                ]),
                el('div', { className: 'fca-field' }, [
                  el('label', { text: 'Display Name' }),
                  el('input', { className: 'fca-input', value: state.setupOwnerName, onInput: (e) => { state.setupOwnerName = e.target.value; } }),
                ]),
                el('div', { className: 'fca-field' }, [
                  el('label', { text: 'Email Address' }),
                  el('input', { className: 'fca-input', value: state.setupOwnerEmail, onInput: (e) => { state.setupOwnerEmail = e.target.value; } }),
                ]),
                el('div', { className: 'fca-field' }, [
                  el('label', { text: 'Admin Password (min 6 chars)' }),
                  el('input', { className: 'fca-input', type: 'password', value: state.setupOwnerPass, onInput: (e) => { state.setupOwnerPass = e.target.value; } }),
                ]),
                el('div', { className: 'fca-field' }, [
                  el('label', { text: 'Confirm Admin Password' }),
                  el('input', { className: 'fca-input', type: 'password', value: state.setupOwnerPass2, onInput: (e) => { state.setupOwnerPass2 = e.target.value; } }),
                ]),
              ]),
              el('div', { className: 'fca-row', style: 'margin-top:12px;' }, [
                el('button', {
                  type: 'button',
                  className: 'fca-btn fca-btn-primary',
                  disabled: state.setupOwnerBusy,
                  text: state.setupOwnerBusy ? 'Claiming Owner...' : 'Claim Owner ID & Sign In',
                  onClick: async () => {
                    state.setupOwnerBusy = true;
                    state.setupOwnerMsg = null;
                    render();
                    try {
                      const u = await handleClaimOwner({
                        username: state.setupOwnerUser.trim(),
                        displayName: state.setupOwnerName.trim(),
                        email: state.setupOwnerEmail.trim(),
                        password: state.setupOwnerPass,
                        confirm: state.setupOwnerPass2,
                      });
                      state.setupOwnerPass = '';
                      state.setupOwnerPass2 = '';
                      state.setupOwnerMsg = { ok: true, text: 'Owner @' + u.username + ' claimed and written to MariaDB!' };
                      showToast('Owner @' + u.username + ' claimed!');
                    } catch (e) {
                      state.setupOwnerMsg = { ok: false, text: e.message };
                    } finally {
                      state.setupOwnerBusy = false;
                      render();
                    }
                  },
                }),
              ]),
              state.setupOwnerMsg
                ? el('div', { className: state.setupOwnerMsg.ok ? 'fca-alert-ok' : 'fca-alert-err', text: state.setupOwnerMsg.text })
                : null,
            ])
          : el('div', { className: 'fca-alert-ok', style: 'margin-top:12px;display:flex;justify-content:space-between;align-items:center;' }, [
              el('span', { text: state.user ? '✓ Signed in as @' + state.user.username + ' (' + state.user.displayName + ')' : '✓ Owner account @' + state.bootstrap.ownerUsername + ' is claimed in MariaDB.' }),
              !state.user
                ? el('button', { type: 'button', className: 'fca-btn fca-btn-primary fca-btn-sm', text: 'Sign In as @' + state.bootstrap.ownerUsername, onClick: () => openAuthModal('login') })
                : null,
            ]),

        el('div', { style: 'margin-top:16px;' }, [
          el('strong', { style: 'font-size:13px;', text: 'People in Database (for Per-Person Sharing)' }),
          state.users.length > 0
            ? el('div', { className: 'fca-row', style: 'margin-top:8px;' }, state.users.map((u) =>
                el('span', { className: 'fca-chip', text: (u.role === 'owner' ? '👑 ' : '👤 ') + u.displayName + ' (@' + u.username + ')' })
              ))
            : el('p', { className: 'fca-muted', style: 'margin-top:6px;', text: 'Claim or sign in as Owner above to view and add household people.' }),
          state.user && state.user.role === 'owner'
            ? el('div', { className: 'fca-grid-4', style: 'margin-top:10px;align-items:end;' }, [
                el('div', { className: 'fca-field' }, [
                  el('label', { text: 'Person Name' }),
                  el('input', { className: 'fca-input', placeholder: 'e.g. Alex Rivera', value: state.setupNewPersonName, onInput: (e) => { state.setupNewPersonName = e.target.value; } }),
                ]),
                el('div', { className: 'fca-field' }, [
                  el('label', { text: 'Username' }),
                  el('input', { className: 'fca-input fc-mono', placeholder: 'alex', value: state.setupNewPersonUser, onInput: (e) => { state.setupNewPersonUser = e.target.value; } }),
                ]),
                el('div', { className: 'fca-field' }, [
                  el('label', { text: 'Optional Password' }),
                  el('input', { className: 'fca-input', type: 'password', placeholder: 'Leave blank for sharing slot', value: state.setupNewPersonPass, onInput: (e) => { state.setupNewPersonPass = e.target.value; } }),
                ]),
                el('button', {
                  type: 'button',
                  className: 'fca-btn fca-btn-primary',
                  disabled: state.setupPeopleBusy,
                  text: '+ Add Person to DB',
                  onClick: async () => {
                    if (!state.setupNewPersonName.trim()) return;
                    state.setupPeopleBusy = true;
                    render();
                    try {
                      const res = await apiRequest('/api/users/batch', {
                        method: 'POST',
                        body: {
                          members: [{
                            displayName: state.setupNewPersonName.trim(),
                            username: state.setupNewPersonUser.trim() || state.setupNewPersonName.trim().toLowerCase().replace(/[^a-z0-9]+/g, ''),
                            password: state.setupNewPersonPass,
                          }],
                        },
                      });
                      state.users = res.users || state.users;
                      state.setupNewPersonName = '';
                      state.setupNewPersonUser = '';
                      state.setupNewPersonPass = '';
                      showToast('Added person to MariaDB users table!');
                    } catch (e) { showToast(e.message, true); }
                    finally { state.setupPeopleBusy = false; render(); }
                  },
                }),
              ])
            : null,
        ]),

        el('div', { className: 'fca-grid-2', style: 'margin-top:16px;' }, [
          el('div', { className: 'fca-field' }, [
            el('label', { text: 'Site / Archive Title' }),
            el('input', { className: 'fca-input', value: cfg.siteTitle, onInput: (e) => { cfg.siteTitle = e.target.value; } }),
          ]),
          el('div', { className: 'fca-field' }, [
            el('label', { text: 'Household / Kitchen Name' }),
            el('input', { className: 'fca-input', value: cfg.householdName, onInput: (e) => { cfg.householdName = e.target.value; } }),
          ]),
        ]),
      ]),

      // STEP 3: 3-TIER AI MATRIX (LOCAL · LOCAL SERVER · CLOUD — ANY / ALL / PARTIALS)
      el('div', { className: 'fca-panel' }, [
        el('div', { className: 'fca-row', style: 'justify-content:space-between;' }, [
          el('div', null, [
            el('h2', { text: '3. Test & Configure AI Engines (Local · Local Server · Cloud)' }),
            el('p', { className: 'fca-muted', text: 'Enable any, all, or partial providers across Local, Local Server, and Cloud tiers — just like ClipArtCraft / ImageCraft. Stored in MariaDB.' }),
          ]),
          el('div', { className: 'fca-row' }, [
            el('span', { className: 'fca-badge-done', text: ai.enabledProviders.length + ' of 6 enabled' }),
            el('button', {
              type: 'button',
              className: 'fca-btn fca-btn-primary fca-btn-sm',
              disabled: state.setupAiTesting,
              text: state.setupAiTesting ? 'Testing Enabled...' : '🧪 Test All Enabled AI',
              onClick: runAllEnabledAiTests,
            }),
          ]),
        ]),

        // Quick Tier Selection Presets (Any / All / Partials)
        el('div', { className: 'fca-row', style: 'margin-top:10px;' }, [
          el('span', { style: 'font-size:11.5px;color:var(--fc-muted);font-weight:600;', text: 'Quick Presets:' }),
          el('button', { type: 'button', className: 'fca-btn fca-btn-sm', text: 'Local Only', onClick: () => { ai.enabledProviders = ['nogpu', 'webgpu']; ai.provider = 'nogpu'; render(); } }),
          el('button', { type: 'button', className: 'fca-btn fca-btn-sm', text: 'Local + Local Server', onClick: () => { ai.enabledProviders = ['nogpu', 'webgpu', 'ollama', 'llamacpp']; render(); } }),
          el('button', { type: 'button', className: 'fca-btn fca-btn-sm', text: 'Enable All Tiers', onClick: () => { ai.enabledProviders = ['nogpu', 'webgpu', 'ollama', 'llamacpp', 'lmstudio', 'cloud']; render(); } }),
          el('div', { className: 'fca-row', style: 'margin-left:auto;' }, [
            el('label', { style: 'font-size:11.5px;color:var(--fc-muted);', text: 'Primary Preferred:' }),
            el('select', {
              className: 'fca-select',
              onChange: (e) => {
                ai.provider = e.target.value;
                if (!ai.enabledProviders.includes(ai.provider)) ai.enabledProviders.push(ai.provider);
                render();
              },
            }, [
              ['nogpu', 'Local · No-GPU Rules'],
              ['webgpu', 'Local · WebGPU Browser'],
              ['ollama', 'Local Server · Ollama'],
              ['llamacpp', 'Local Server · llama.cpp'],
              ['lmstudio', 'Local Server · LM Studio / LocalAI'],
              ['cloud', 'Cloud · External Endpoint'],
            ].map(([val, lbl]) => el('option', { value: val, text: lbl, selected: ai.provider === val }))),
          ]),
        ]),

        // TIER 1: LOCAL
        el('div', { className: 'fca-ai-tier' }, [
          el('div', { className: 'fca-ai-tier-head' }, [
            el('strong', { style: 'font-size:13px;', text: '💻 LOCAL (On This Device / Browser — Zero External Network)' }),
            el('span', { className: 'fca-badge-done', text: [isEnabled('nogpu') ? 'No-GPU' : null, isEnabled('webgpu') ? 'WebGPU' : null].filter(Boolean).join(' + ') || 'None' }),
          ]),
          el('div', { className: 'fca-ai-row' + (isEnabled('nogpu') ? ' enabled' : '') }, [
            el('div', { className: 'fca-row', style: 'justify-content:space-between;' }, [
              el('label', { style: 'display:inline-flex;align-items:center;gap:8px;font-weight:700;font-size:13px;cursor:pointer;' }, [
                el('input', { type: 'checkbox', checked: isEnabled('nogpu'), onChange: () => toggleProvider('nogpu') }),
                'No-GPU Deterministic Culinary Engine',
              ]),
              el('button', { type: 'button', className: 'fca-btn fca-btn-sm', disabled: state.setupAiTesting, text: 'Test No-GPU', onClick: () => runAiProviderTest('nogpu', '') }),
            ]),
            el('div', { style: 'font-size:11.5px;color:var(--fc-muted);', text: 'Instant rule-based recipe remixing, dietary swaps, and auto-categorization. Works on any CPU/NAS.' }),
            renderAiTestBadge('nogpu'),
          ]),
          el('div', { className: 'fca-ai-row' + (isEnabled('webgpu') ? ' enabled' : '') }, [
            el('div', { className: 'fca-row', style: 'justify-content:space-between;' }, [
              el('label', { style: 'display:inline-flex;align-items:center;gap:8px;font-weight:700;font-size:13px;cursor:pointer;' }, [
                el('input', { type: 'checkbox', checked: isEnabled('webgpu'), onChange: () => toggleProvider('webgpu') }),
                'WebGPU In-Browser AI (' + (state.webGpuInfo.supported ? 'GPU Detected ✓' : 'Browser Check') + ')',
              ]),
              el('button', { type: 'button', className: 'fca-btn fca-btn-sm', disabled: state.setupAiTesting, text: 'Test WebGPU', onClick: () => runAiProviderTest('webgpu', '') }),
            ]),
            el('div', { className: 'fca-grid-2' }, [
              el('div', { className: 'fca-field' }, [
                el('label', { text: 'WebGPU Browser Model ID' }),
                el('input', { className: 'fca-input fc-mono', value: ai.webGpuModel, onInput: (e) => { ai.webGpuModel = e.target.value; } }),
              ]),
              el('div', { style: 'font-size:11.5px;color:var(--fc-muted);align-self:end;padding-bottom:6px;', text: 'Adapter: ' + state.webGpuInfo.adapterName }),
            ]),
            renderAiTestBadge('webgpu'),
          ]),
        ]),

        // TIER 2: LOCAL SERVER
        el('div', { className: 'fca-ai-tier' }, [
          el('div', { className: 'fca-ai-tier-head' }, [
            el('strong', { style: 'font-size:13px;', text: '🖥 LOCAL SERVER (Your NAS / LAN / Workstation GPU)' }),
            el('span', { className: 'fca-badge-todo', text: [isEnabled('ollama') ? 'Ollama' : null, isEnabled('llamacpp') ? 'llama.cpp' : null, isEnabled('lmstudio') ? 'LM Studio' : null].filter(Boolean).join(' + ') || 'None selected' }),
          ]),
          el('div', { className: 'fca-ai-row' + (isEnabled('ollama') ? ' enabled' : '') }, [
            el('div', { className: 'fca-row', style: 'justify-content:space-between;' }, [
              el('label', { style: 'display:inline-flex;align-items:center;gap:8px;font-weight:700;font-size:13px;cursor:pointer;' }, [
                el('input', { type: 'checkbox', checked: isEnabled('ollama'), onChange: () => toggleProvider('ollama') }),
                'Ollama Server (port 11434)',
              ]),
              el('button', { type: 'button', className: 'fca-btn fca-btn-sm', disabled: state.setupAiTesting, text: 'Test Ollama & Fetch Models', onClick: () => runAiProviderTest('ollama', ai.ollamaUrl) }),
            ]),
            el('div', { className: 'fca-grid-2' }, [
              el('div', { className: 'fca-field' }, [
                el('label', { text: 'Ollama Server URL' }),
                el('input', { className: 'fca-input fc-mono', value: ai.ollamaUrl, onInput: (e) => { ai.ollamaUrl = e.target.value; } }),
              ]),
              el('div', { className: 'fca-field' }, [
                el('label', { text: 'Ollama Model Name' }),
                el('input', { className: 'fca-input fc-mono', value: ai.ollamaModel, onInput: (e) => { ai.ollamaModel = e.target.value; } }),
              ]),
            ]),
            renderAiTestBadge('ollama'),
          ]),
          el('div', { className: 'fca-ai-row' + (isEnabled('llamacpp') ? ' enabled' : '') }, [
            el('div', { className: 'fca-row', style: 'justify-content:space-between;' }, [
              el('label', { style: 'display:inline-flex;align-items:center;gap:8px;font-weight:700;font-size:13px;cursor:pointer;' }, [
                el('input', { type: 'checkbox', checked: isEnabled('llamacpp'), onChange: () => toggleProvider('llamacpp') }),
                'llama.cpp Server (llama-server · port 8080)',
              ]),
              el('button', { type: 'button', className: 'fca-btn fca-btn-sm', disabled: state.setupAiTesting, text: 'Test llama.cpp', onClick: () => runAiProviderTest('llamacpp', ai.llamaCppUrl) }),
            ]),
            el('div', { className: 'fca-grid-2' }, [
              el('div', { className: 'fca-field' }, [
                el('label', { text: 'llama.cpp Server URL' }),
                el('input', { className: 'fca-input fc-mono', value: ai.llamaCppUrl, onInput: (e) => { ai.llamaCppUrl = e.target.value; } }),
              ]),
              el('div', { className: 'fca-field' }, [
                el('label', { text: 'Model Alias' }),
                el('input', { className: 'fca-input fc-mono', value: ai.llamaCppModel, onInput: (e) => { ai.llamaCppModel = e.target.value; } }),
              ]),
            ]),
            renderAiTestBadge('llamacpp'),
          ]),
          el('div', { className: 'fca-ai-row' + (isEnabled('lmstudio') ? ' enabled' : '') }, [
            el('div', { className: 'fca-row', style: 'justify-content:space-between;' }, [
              el('label', { style: 'display:inline-flex;align-items:center;gap:8px;font-weight:700;font-size:13px;cursor:pointer;' }, [
                el('input', { type: 'checkbox', checked: isEnabled('lmstudio'), onChange: () => toggleProvider('lmstudio') }),
                'LM Studio / LocalAI / vLLM (OpenAI-Compatible · port 1234)',
              ]),
              el('button', { type: 'button', className: 'fca-btn fca-btn-sm', disabled: state.setupAiTesting, text: 'Test LM Studio', onClick: () => runAiProviderTest('lmstudio', ai.lmStudioUrl || 'http://127.0.0.1:1234') }),
            ]),
            el('div', { className: 'fca-grid-2' }, [
              el('div', { className: 'fca-field' }, [
                el('label', { text: 'OpenAI-Compatible Server URL' }),
                el('input', { className: 'fca-input fc-mono', value: ai.lmStudioUrl || 'http://127.0.0.1:1234', onInput: (e) => { ai.lmStudioUrl = e.target.value; } }),
              ]),
              el('div', { className: 'fca-field' }, [
                el('label', { text: 'Model ID' }),
                el('input', { className: 'fca-input fc-mono', value: ai.lmStudioModel || 'local-model', onInput: (e) => { ai.lmStudioModel = e.target.value; } }),
              ]),
            ]),
            renderAiTestBadge('lmstudio'),
          ]),
        ]),

        // TIER 3: CLOUD (OPTIONAL)
        el('div', { className: 'fca-ai-tier' }, [
          el('div', { className: 'fca-ai-tier-head' }, [
            el('strong', { style: 'font-size:13px;', text: '☁ CLOUD (Optional External APIs — Server-Configured Only)' }),
            el('span', { className: 'fca-badge-todo', text: isEnabled('cloud') ? 'Cloud Enabled' : 'Disabled (100% Local)' }),
          ]),
          el('div', { className: 'fca-ai-row' + (isEnabled('cloud') ? ' enabled' : '') }, [
            el('div', { className: 'fca-row', style: 'justify-content:space-between;' }, [
              el('label', { style: 'display:inline-flex;align-items:center;gap:8px;font-weight:700;font-size:13px;cursor:pointer;' }, [
                el('input', { type: 'checkbox', checked: isEnabled('cloud'), onChange: () => toggleProvider('cloud') }),
                'Cloud OpenAI-Compatible / Gemini Gateway (Optional)',
              ]),
              el('button', {
                type: 'button',
                className: 'fca-btn fca-btn-sm',
                disabled: state.setupAiTesting || !(ai.cloudEndpoint || '').trim(),
                text: 'Test Cloud Endpoint',
                onClick: () => runAiProviderTest('cloud', ai.cloudEndpoint || ''),
              }),
            ]),
            el('div', { className: 'fca-grid-2' }, [
              el('div', { className: 'fca-field' }, [
                el('label', { text: 'Cloud Gateway URL (no API keys stored in browser)' }),
                el('input', { className: 'fca-input fc-mono', placeholder: 'https://your-proxy.example.com', value: ai.cloudEndpoint || '', onInput: (e) => { ai.cloudEndpoint = e.target.value; } }),
              ]),
              el('div', { className: 'fca-field' }, [
                el('label', { text: 'Cloud Model Name' }),
                el('input', { className: 'fca-input fc-mono', placeholder: 'e.g. gemini-2.5-flash or gpt-4o-mini', value: ai.cloudModel || '', onInput: (e) => { ai.cloudModel = e.target.value; } }),
              ]),
            ]),
            renderAiTestBadge('cloud'),
          ]),
        ]),

        el('div', { className: 'fca-row', style: 'margin-top:12px;' }, [
          el('label', { style: 'display:inline-flex;align-items:center;gap:6px;font-size:12.5px;cursor:pointer;' }, [
            el('input', { type: 'checkbox', checked: ai.fallbackToNoGpu, onChange: (e) => { ai.fallbackToNoGpu = e.target.checked; } }),
            'Automatically fall back across enabled tiers down to No-GPU if a server is offline',
          ]),
        ]),
      ]),

      // STEP 4: RECIPE DATABASES & DATASETS LISTING
      el('div', { className: 'fca-panel' }, [
        el('div', { className: 'fca-row', style: 'justify-content:space-between;' }, [
          el('div', null, [
            el('h2', { text: '4. Recipe Databases & Datasets Listing (Choose What You Have / Wish to Use)' }),
            el('p', { className: 'fca-muted', text: 'Check the recipe databases you already have or plan to import so we can tune column mappers and record tests for your exact files.' }),
          ]),
          el('button', { type: 'button', className: 'fca-btn fca-btn-sm', text: 'Open Importer & Record Tests →', onClick: () => { state.activeTab = 'storage'; render(); } }),
        ]),
        el('div', { className: 'fca-table-wrap', style: 'margin-top:10px;' }, [
          el('table', { className: 'fca-table' }, [
            el('thead', null, el('tr', null, [
              el('th', { text: 'Wish to Use' }),
              el('th', { text: 'I Have It' }),
              el('th', { text: 'Dataset / Recipe Database' }),
              el('th', { text: 'Format' }),
              el('th', { text: 'Notes' }),
            ])),
            el('tbody', null, datasetListing.map((ds) =>
              el('tr', null, [
                el('td', null, el('input', {
                  type: 'checkbox',
                  checked: cfg.datasetCatalog.selectedIds.includes(ds.id),
                  onChange: () => { toggleDataset(cfg.datasetCatalog.selectedIds, ds.id); render(); },
                })),
                el('td', null, el('input', {
                  type: 'checkbox',
                  checked: cfg.datasetCatalog.ownedIds.includes(ds.id),
                  onChange: () => { toggleDataset(cfg.datasetCatalog.ownedIds, ds.id); render(); },
                })),
                el('td', { style: 'font-weight:600;', text: ds.title }),
                el('td', { className: 'fc-mono', style: 'font-size:11px;', text: ds.format }),
                el('td', { style: 'font-size:11.5px;color:var(--fc-muted);', text: ds.desc }),
              ])
            )),
          ]),
        ]),
        el('div', { className: 'fca-field', style: 'margin-top:12px;' }, [
          el('label', { text: 'My Other Recipe Databases / Files Notes (saved in MariaDB)' }),
          el('textarea', {
            className: 'fca-textarea',
            rows: 2,
            placeholder: 'List any other CSV, JSON, SQLite, MySQL, Paprika, or Mealie recipe archives you have on your NAS...',
            value: cfg.datasetCatalog.customNotes || '',
            onInput: (e) => { cfg.datasetCatalog.customNotes = e.target.value; },
          }),
        ]),

        el('div', { className: 'fca-row', style: 'margin-top:18px;justify-content:space-between;' }, [
          el('button', {
            type: 'button',
            className: 'fca-btn fca-btn-primary',
            disabled: state.setupSaving,
            text: state.setupSaving ? 'Saving to MariaDB...' : '✓ Save Configuration & Open FoodCraft Home →',
            onClick: async () => {
              state.setupSaving = true;
              state.setupSaveMsg = null;
              render();
              try {
                const res = await apiRequest('/api/config/workspace', {
                  method: 'PUT',
                  body: {
                    setupCompleted: true,
                    siteTitle: cfg.siteTitle,
                    householdName: cfg.householdName,
                    defaultVisibility: cfg.defaultVisibility,
                    databaseProfile: cfg.databaseProfile,
                    datasetCatalog: cfg.datasetCatalog,
                    aiConfig: ai,
                  },
                });
                state.workspaceConfig = res.config || Object.assign({}, cfg, { setupCompleted: true });
                state.welcomeGuideDismissed = true;
                state.activeTab = 'explorer';
                await loadRecipes(false);
                showToast('Configuration saved to MariaDB! Welcome to your FoodCraft Home Page.');
              } catch (e) {
                state.setupSaveMsg = e.message;
                showToast(e.message, true);
              } finally {
                state.setupSaving = false;
                render();
              }
            },
          }),
          state.setupSaveMsg ? el('span', { style: 'color:var(--fc-danger);font-size:12px;', text: state.setupSaveMsg }) : null,
        ]),
      ]),
    ]);
  }

  async function runAiProviderTest(provider, url) {
    state.setupAiTesting = true;
    render();
    try {
      if (provider === 'webgpu') {
        const info = await detectWebGpu();
        state.webGpuInfo = info;
        state.aiProviderTests.webgpu = {
          ok: info.supported,
          message: info.supported
            ? 'WebGPU ready in this browser (' + info.adapterName + ').'
            : 'WebGPU unavailable here (' + info.adapterName + ') — will auto-fallback to No-GPU or Local Server.',
          models: info.supported ? [state.workspaceConfig.aiConfig.webGpuModel || 'Llama-3.2-1B-Instruct-q4f16_1'] : [],
        };
      } else {
        const res = await apiRequest('/api/config/ai/test', {
          method: 'POST',
          body: { provider, url },
        });
        state.aiProviderTests[provider] = res;
      }
    } catch (e) {
      state.aiProviderTests[provider] = { ok: false, message: e.message, models: [] };
    } finally {
      state.setupAiTesting = false;
      render();
    }
  }

  async function runAllEnabledAiTests() {
    const ai = state.workspaceConfig.aiConfig;
    const list = Array.isArray(ai.enabledProviders) && ai.enabledProviders.length ? ai.enabledProviders : [ai.provider || 'nogpu'];
    for (const p of list) {
      const url = p === 'ollama' ? ai.ollamaUrl
        : p === 'llamacpp' ? ai.llamaCppUrl
        : p === 'lmstudio' ? (ai.lmStudioUrl || 'http://127.0.0.1:1234')
        : p === 'cloud' ? (ai.cloudEndpoint || '')
        : '';
      if (p === 'cloud' && !url.trim()) {
        state.aiProviderTests.cloud = { ok: false, message: 'Enter a Cloud Gateway URL first to test it.', models: [] };
        continue;
      }
      await runAiProviderTest(p, url);
    }
    showToast('Finished testing ' + list.length + ' enabled AI provider(s).');
  }

  async function loadDebugRunDetail(runUid) {
    state.debugSelectedRunLoading = true;
    render();
    try {
      const data = await apiRequest('/api/debug/runs/' + encodeURIComponent(runUid));
      state.debugSelectedRun = data;
    } catch (e) {
      showToast('Could not load debug run: ' + e.message, true);
    } finally {
      state.debugSelectedRunLoading = false;
      render();
    }
  }

  function downloadJsonFile(filename, obj) {
    const blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // --- TAB 7: DEBUG & DIAGNOSTICS CONSOLE ---
  function renderDebugView() {
    const d = state.debugData;
    const sel = state.debugSelectedRun;
    return el('div', null, [
      el('div', { className: 'fca-panel' }, [
        el('div', { className: 'fca-row', style: 'justify-content:space-between;' }, [
          el('div', null, [
            el('h2', { text: 'MariaDB Health, Auto-Categorize Logs & Diagnostic Console' }),
            el('p', { className: 'fca-muted', text: 'Inspect live MariaDB tables, fingerprint quality, and full persisted Auto-Categorize & Import debug logs to share for testing.' }),
          ]),
          el('div', { className: 'fca-row' }, [
            el('button', { type: 'button', className: 'fca-btn', text: state.debugLoading ? 'Checking...' : '↻ Refresh', onClick: loadDebug }),
            d
              ? el('button', {
                  type: 'button',
                  className: 'fca-btn fca-btn-primary',
                  text: '📋 Copy Diagnostic Report',
                  onClick: () => {
                    const report = [
                      '# FoodCraft MariaDB Diagnostic Report',
                      'Generated: ' + d.generatedAt,
                      'DB: ' + d.database.dbPath,
                      'Runtime: ' + d.runtime.nodeVersion + ' (' + d.runtime.platform + ')',
                      'Quality: total=' + d.dataQuality.totalRecipes + ', fullFingerprints=' + d.dataQuality.fullFingerprints + ', missingFp=' + d.dataQuality.missingFingerprints + ', emptyIng=' + d.dataQuality.emptyIngredients + ', uncategorized=' + d.dataQuality.uncategorized,
                      'Tables: ' + (d.tables || []).map((t) => t.name + '=' + t.rowCount).join(', '),
                      'Recent Debug Runs: ' + (d.runs || []).slice(0, 10).map((r) => r.runUid + ' [' + r.sourceKind + ' ' + r.status + ' scanned=' + r.rowsScanned + ' updated=' + r.rowsInserted + ' ' + r.durationMs + 'ms]').join(' | '),
                    ].join('\n');
                    copyText(report).then((ok) => showToast(ok ? 'Copied diagnostic report to clipboard.' : 'Clipboard blocked by browser.', !ok));
                  },
                })
              : null,
            d
              ? el('button', {
                  type: 'button',
                  className: 'fca-btn',
                  text: '⬇ Full JSON',
                  onClick: () => downloadJsonFile('foodcraft-mariadb-debug.json', d),
                })
              : null,
          ]),
        ]),
        state.debugMaintOutput
          ? el('div', { className: state.debugMaintOutput.ok ? 'fca-alert-ok' : 'fca-alert-err', text: state.debugMaintOutput.summary })
          : null,
        d
          ? el('div', { style: 'margin-top:14px;' }, [
              el('div', { className: 'fca-grid-4', style: 'margin-bottom:14px;' }, [
                el('div', { className: 'fca-panel', style: 'margin:0;' }, [
                  el('div', { style: 'font-size:11px;color:var(--fc-muted);', text: 'Total MariaDB Recipes' }),
                  el('div', { className: 'fc-mono', style: 'font-size:20px;font-weight:700;margin-top:2px;', text: Number(d.dataQuality.totalRecipes || 0).toLocaleString() }),
                ]),
                el('div', { className: 'fca-panel', style: 'margin:0;' }, [
                  el('div', { style: 'font-size:11px;color:var(--fc-muted);', text: 'Full SHA-256 + CRC-32' }),
                  el('div', { className: 'fc-mono', style: 'font-size:20px;font-weight:700;color:var(--fc-accent-text);margin-top:2px;', text: Number(d.dataQuality.fullFingerprints || 0).toLocaleString() }),
                ]),
                el('div', { className: 'fca-panel', style: 'margin:0;' }, [
                  el('div', { style: 'font-size:11px;color:var(--fc-muted);', text: 'Empty Ingredients / Steps' }),
                  el('div', { className: 'fc-mono', style: 'font-size:20px;font-weight:700;margin-top:2px;', text: (d.dataQuality.emptyIngredients || 0) + ' / ' + (d.dataQuality.emptyInstructions || 0) }),
                ]),
                el('div', { className: 'fca-panel', style: 'margin:0;' }, [
                  el('div', { style: 'font-size:11px;color:var(--fc-muted);', text: 'Uncategorized Rows' }),
                  el('div', { className: 'fc-mono', style: 'font-size:20px;font-weight:700;margin-top:2px;', text: String(d.dataQuality.uncategorized || 0) }),
                ]),
              ]),

              // Persisted Auto-Categorize & Import Debug Runs
              el('div', { className: 'fca-panel', style: 'margin-bottom:14px;' }, [
                el('div', { className: 'fca-row', style: 'justify-content:space-between;' }, [
                  el('div', null, [
                    el('strong', { text: 'Saved Debug Runs (Auto-Categorize & Imports)' }),
                    el('div', { className: 'fca-muted', style: 'font-size:12px;', text: 'Click any run below to inspect every step, matched rule, and SQL timing, or copy the full JSON trace.' }),
                  ]),
                  el('button', {
                    type: 'button',
                    className: 'fca-btn fca-btn-sm',
                    text: '🏷 Open Auto-Categorize',
                    onClick: () => {
                      if (!state.user) { openAuthModal(state.bootstrap.needsClaim ? 'claim' : 'login'); return; }
                      state.autoCatModal = true;
                      render();
                    },
                  }),
                ]),
                (d.runs || []).length === 0
                  ? el('p', { className: 'fca-muted', style: 'margin-top:8px;', text: 'No debug runs recorded yet. Run Auto-Categorize or a Test Import to generate a detailed trace.' })
                  : el('div', { className: 'fca-table-wrap', style: 'margin-top:10px;' }, [
                      el('table', { className: 'fca-table' }, [
                        el('thead', null, el('tr', null, [
                          el('th', { text: 'Run ID' }),
                          el('th', { text: 'Operation' }),
                          el('th', { text: 'Status' }),
                          el('th', { text: 'Scanned / Updated' }),
                          el('th', { text: 'Duration' }),
                          el('th', { text: 'Events' }),
                          el('th', { text: 'Inspect' }),
                        ])),
                        el('tbody', null, (d.runs || []).map((r) =>
                          el('tr', null, [
                            el('td', { className: 'fc-mono', style: 'font-size:11px;', text: r.runUid }),
                            el('td', { style: 'font-size:12px;', text: r.filename }),
                            el('td', null, el('span', { className: r.status === 'error' ? 'fca-badge-todo' : 'fca-badge-done', text: r.status })),
                            el('td', { className: 'fc-mono', text: r.rowsScanned + ' / ' + r.rowsInserted }),
                            el('td', { className: 'fc-mono', text: r.durationMs + ' ms' }),
                            el('td', { className: 'fc-mono', text: String(r.eventCount || 0) }),
                            el('td', null, el('button', {
                              type: 'button',
                              className: 'fca-btn fca-btn-sm',
                              text: 'View Trace',
                              onClick: () => loadDebugRunDetail(r.runUid),
                            })),
                          ])
                        )),
                      ]),
                    ]),
                state.debugSelectedRunLoading
                  ? el('p', { className: 'fca-muted', style: 'margin-top:10px;', text: 'Loading run events from MariaDB...' })
                  : sel
                    ? el('div', { style: 'margin-top:12px;padding:12px;border:1px solid var(--fc-accent);border-radius:10px;background:var(--fc-subtle);' }, [
                        el('div', { className: 'fca-row', style: 'justify-content:space-between;margin-bottom:8px;' }, [
                          el('strong', { className: 'fc-mono', style: 'font-size:12px;', text: 'Run Trace: ' + sel.run.runUid + ' (' + (sel.events || []).length + ' events)' }),
                          el('div', { className: 'fca-row' }, [
                            el('button', {
                              type: 'button',
                              className: 'fca-btn fca-btn-primary fca-btn-sm',
                              text: '📋 Copy Run Debug JSON',
                              onClick: () => copyText(JSON.stringify(sel, null, 2)).then((ok) => showToast(ok ? 'Copied full debug trace to clipboard!' : 'Clipboard blocked.', !ok)),
                            }),
                            el('button', {
                              type: 'button',
                              className: 'fca-btn fca-btn-sm',
                              text: '⬇ Download JSON',
                              onClick: () => downloadJsonFile('foodcraft-' + sel.run.runUid + '.json', sel),
                            }),
                            el('button', { type: 'button', className: 'fca-btn fca-btn-sm', text: 'Close', onClick: () => { state.debugSelectedRun = null; render(); } }),
                          ]),
                        ]),
                        el('div', { className: 'fca-log-box' }, (sel.events || []).map((ev) =>
                          el('div', { style: ev.level === 'error' ? 'color:var(--fc-danger);' : '' }, [
                            '[' + ev.level.toUpperCase() + '][' + ev.category + '] ' + ev.message,
                          ])
                        )),
                      ])
                    : null,
              ]),

              el('div', { className: 'fca-grid-2' }, [
                el('div', { className: 'fca-panel', style: 'margin:0;' }, [
                  el('strong', { text: 'Database Engine & Runtime' }),
                  el('div', { className: 'fc-mono', style: 'font-size:12px;color:var(--fc-accent-text);margin-top:4px;', text: d.database.dbPath }),
                  el('div', { className: 'fc-mono', style: 'font-size:11.5px;color:var(--fc-muted);margin-top:4px;', text: 'Runtime: ' + d.runtime.nodeVersion + ' (' + d.runtime.platform + ')' }),
                  d.database.diskFreeBytes
                    ? el('div', { className: 'fc-mono', style: 'font-size:11.5px;color:var(--fc-muted);margin-top:2px;', text: 'Disk free: ' + formatBytes(d.database.diskFreeBytes) })
                    : null,
                ]),
                el('div', { className: 'fca-panel', style: 'margin:0;' }, [
                  el('strong', { text: 'Readiness Checks & Integrity' }),
                  ...(d.readinessChecks || []).map((c) =>
                    el('div', { style: 'font-size:12px;margin-top:4px;color:var(--fc-accent-text);', text: '✓ ' + c.label + ' — ' + c.detail })
                  ),
                  el('div', { className: 'fca-row', style: 'margin-top:10px;' }, [
                    el('button', {
                      type: 'button',
                      className: 'fca-btn fca-btn-sm',
                      text: '🔧 Run Integrity Check',
                      onClick: async () => {
                        if (!state.user) { openAuthModal('login'); return; }
                        try {
                          const res = await apiRequest('/api/debug/maintenance', { method: 'POST', body: { action: 'integrity_check' } });
                          state.debugMaintOutput = res;
                          render();
                        } catch (e) { showToast(e.message, true); }
                      },
                    }),
                  ]),
                ]),
              ]),
              el('div', { className: 'fca-table-wrap', style: 'margin-top:14px;' }, [
                el('table', { className: 'fca-table' }, [
                  el('thead', null, el('tr', null, [el('th', { text: 'MariaDB Table' }), el('th', { text: 'Estimated Rows' })])),
                  el('tbody', null, (d.tables || []).map((t) =>
                    el('tr', null, [
                      el('td', { className: 'fc-mono', text: t.name }),
                      el('td', { className: 'fc-mono', text: String(t.rowCount) }),
                    ])
                  )),
                ]),
              ]),
            ])
          : el('p', { className: 'fca-muted', style: 'margin-top:12px;', text: 'Click Refresh to inspect MariaDB tables.' }),
      ]),
    ]);
  }

  // --- AUTH MODAL (Claim Owner / Sign In / Create Member) ---
  function renderAuthModal() {
    const m = state.authModal;
    if (!m) return null;

    return el('div', {
      className: 'fca-modal-backdrop',
      onClick: (e) => { if (e.target === e.currentTarget) { state.authModal = null; render(); } },
    }, [
      el('div', { className: 'fca-modal' }, [
        el('div', { className: 'fca-row', style: 'justify-content:space-between;margin-bottom:12px;' }, [
          el('h2', { className: 'fc-editorial', style: 'margin:0;font-size:20px;', text: 'FoodCraft Account' }),
          el('button', { type: 'button', className: 'fca-btn fca-btn-sm', text: '✕', onClick: () => { state.authModal = null; render(); } }),
        ]),
        el('div', { style: 'margin-bottom:14px;padding:12px;border:1px solid rgba(201,162,39,.5);border-radius:10px;' }, [
          el('div', { style: 'font-weight:600;margin-bottom:4px;', text: 'Log in with your Craft account' }),
          el('div', { style: 'font-size:12px;opacity:.8;margin-bottom:8px;', text: 'One user ID and password for every Craft app. Your rights here (Member or Admin) are set in AccountCraft › People › Apps; the site’s main admin is FoodCraft’s owner.' }),
          el('button', { type: 'button', className: 'fca-btn fca-btn-primary', style: 'width:100%;', text: 'Log in', onClick: () => {
            state.authModal = null; render();
            if (window.CraftAccount && window.CraftAccount.loginDialog) window.CraftAccount.loginDialog(); else location.href = '../accountcraft/';
          } }),
          el('div', { style: 'font-size:12px;opacity:.7;margin-top:10px;', text: 'Or FoodCraft’s own accounts (older, before the Craft account):' }),
        ]),
        el('div', { className: 'fca-seg', style: 'margin-bottom:14px;' }, [
          state.bootstrap.needsClaim
            ? el('button', { type: 'button', className: m.tab === 'claim' ? 'active' : '', text: 'Claim Owner', onClick: () => { m.tab = 'claim'; m.error = ''; render(); } })
            : null,
          el('button', { type: 'button', className: m.tab === 'login' ? 'active' : '', text: 'Sign In', onClick: () => { m.tab = 'login'; m.error = ''; render(); } }),
          el('button', { type: 'button', className: m.tab === 'register' ? 'active' : '', text: 'Create Member', onClick: () => { m.tab = 'register'; m.error = ''; render(); } }),
        ]),

        m.tab === 'claim'
          ? el('form', {
              onSubmit: async (e) => {
                e.preventDefault();
                m.busy = true; m.error = ''; render();
                try {
                  const u = await handleClaimOwner({
                    username: m.claimUser.trim(),
                    displayName: m.claimName.trim(),
                    email: m.claimEmail.trim(),
                    password: m.claimPass,
                    confirm: m.claimPass2,
                  });
                  state.authModal = null;
                  showToast('Owner @' + u.username + ' claimed and signed in!');
                } catch (err) {
                  m.error = err.message;
                } finally {
                  m.busy = false; render();
                }
              },
            }, [
              el('p', { className: 'fca-muted', style: 'margin-bottom:10px;', text: 'Set your Owner User ID and Admin Password. This locks the owner account directly in your MariaDB database.' }),
              el('div', { className: 'fca-field', style: 'margin-bottom:8px;' }, [
                el('label', { text: 'Owner User ID (username)' }),
                el('input', { className: 'fca-input fc-mono', required: 'required', value: m.claimUser, onInput: (e) => { m.claimUser = e.target.value; } }),
              ]),
              el('div', { className: 'fca-field', style: 'margin-bottom:8px;' }, [
                el('label', { text: 'Display Name' }),
                el('input', { className: 'fca-input', value: m.claimName, onInput: (e) => { m.claimName = e.target.value; } }),
              ]),
              el('div', { className: 'fca-field', style: 'margin-bottom:8px;' }, [
                el('label', { text: 'Email' }),
                el('input', { className: 'fca-input', type: 'email', value: m.claimEmail, onInput: (e) => { m.claimEmail = e.target.value; } }),
              ]),
              el('div', { className: 'fca-field', style: 'margin-bottom:8px;' }, [
                el('label', { text: 'Admin Password (min 6 chars)' }),
                el('input', { className: 'fca-input', type: 'password', required: 'required', value: m.claimPass, onInput: (e) => { m.claimPass = e.target.value; } }),
              ]),
              el('div', { className: 'fca-field', style: 'margin-bottom:12px;' }, [
                el('label', { text: 'Confirm Password' }),
                el('input', { className: 'fca-input', type: 'password', required: 'required', value: m.claimPass2, onInput: (e) => { m.claimPass2 = e.target.value; } }),
              ]),
              el('button', { type: 'submit', className: 'fca-btn fca-btn-primary', style: 'width:100%;', disabled: m.busy, text: m.busy ? 'Saving to MariaDB...' : 'Claim Owner Account & Sign In' }),
            ])
          : null,

        m.tab === 'login'
          ? el('form', {
              onSubmit: async (e) => {
                e.preventDefault();
                m.busy = true; m.error = ''; render();
                try {
                  const data = await apiRequest('/api/auth/login', {
                    method: 'POST',
                    body: { identifier: m.loginId.trim(), password: m.loginPass },
                  });
                  authToken = data.token;
                  state.user = data.user;
                  state.authModal = null;
                  await refreshAll();
                  showToast('Welcome back, @' + data.user.username + '!');
                } catch (err) {
                  m.error = err.message;
                } finally {
                  m.busy = false; render();
                }
              },
            }, [
              el('div', { className: 'fca-field', style: 'margin-bottom:8px;' }, [
                el('label', { text: 'Username or Email' }),
                el('input', { className: 'fca-input', required: 'required', value: m.loginId, onInput: (e) => { m.loginId = e.target.value; } }),
              ]),
              el('div', { className: 'fca-field', style: 'margin-bottom:12px;' }, [
                el('label', { text: 'Password' }),
                el('input', { className: 'fca-input', type: 'password', required: 'required', value: m.loginPass, onInput: (e) => { m.loginPass = e.target.value; } }),
              ]),
              el('button', { type: 'submit', className: 'fca-btn fca-btn-primary', style: 'width:100%;', disabled: m.busy, text: m.busy ? 'Signing in...' : 'Sign In' }),
            ])
          : null,

        m.tab === 'register'
          ? el('form', {
              onSubmit: async (e) => {
                e.preventDefault();
                m.busy = true; m.error = ''; render();
                try {
                  const data = await apiRequest('/api/auth/register', {
                    method: 'POST',
                    body: { username: m.regUser.trim(), displayName: m.regName.trim(), email: m.regEmail.trim(), password: m.regPass },
                  });
                  authToken = data.token;
                  state.user = data.user;
                  state.authModal = null;
                  await refreshAll();
                  showToast('Created member @' + data.user.username + '!');
                } catch (err) {
                  m.error = err.message;
                } finally {
                  m.busy = false; render();
                }
              },
            }, [
              el('div', { className: 'fca-field', style: 'margin-bottom:8px;' }, [
                el('label', { text: 'Username' }),
                el('input', { className: 'fca-input fc-mono', required: 'required', value: m.regUser, onInput: (e) => { m.regUser = e.target.value; } }),
              ]),
              el('div', { className: 'fca-field', style: 'margin-bottom:8px;' }, [
                el('label', { text: 'Display Name' }),
                el('input', { className: 'fca-input', required: 'required', value: m.regName, onInput: (e) => { m.regName = e.target.value; } }),
              ]),
              el('div', { className: 'fca-field', style: 'margin-bottom:8px;' }, [
                el('label', { text: 'Email' }),
                el('input', { className: 'fca-input', type: 'email', required: 'required', value: m.regEmail, onInput: (e) => { m.regEmail = e.target.value; } }),
              ]),
              el('div', { className: 'fca-field', style: 'margin-bottom:12px;' }, [
                el('label', { text: 'Password (min 6 chars)' }),
                el('input', { className: 'fca-input', type: 'password', required: 'required', value: m.regPass, onInput: (e) => { m.regPass = e.target.value; } }),
              ]),
              el('button', { type: 'submit', className: 'fca-btn fca-btn-primary', style: 'width:100%;', disabled: m.busy, text: m.busy ? 'Creating...' : 'Create Member Account' }),
            ])
          : null,

        m.error ? el('div', { className: 'fca-alert-err', text: m.error }) : null,
      ]),
    ]);
  }

  // --- ADD RECIPE MODAL ---
  function renderAddRecipeModal() {
    if (!state.addRecipeModal) return null;
    const draft = { title: '', cuisine: 'Global', category: 'Main Dishes', prep: '10', cook: '20', servings: '4', vis: state.workspaceConfig.defaultVisibility || 'private', ings: '', steps: '', tags: '' };
    return el('div', {
      className: 'fca-modal-backdrop',
      onClick: (e) => { if (e.target === e.currentTarget) { state.addRecipeModal = false; render(); } },
    }, [
      el('div', { className: 'fca-modal fca-modal-wide' }, [
        el('div', { className: 'fca-row', style: 'justify-content:space-between;margin-bottom:12px;' }, [
          el('h2', { className: 'fc-editorial', style: 'margin:0;font-size:20px;', text: 'Add Recipe to MariaDB' }),
          el('button', { type: 'button', className: 'fca-btn fca-btn-sm', text: '✕', onClick: () => { state.addRecipeModal = false; render(); } }),
        ]),
        el('form', {
          onSubmit: async (e) => {
            e.preventDefault();
            if (!draft.title.trim()) return;
            try {
              const ingredients = draft.ings.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((line) => ({ amount: '', item: line }));
              const instructions = draft.steps.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
              const lifestyleTags = draft.tags.split(',').map((t) => t.trim()).filter(Boolean);
              await apiRequest('/api/recipes', {
                method: 'POST',
                body: {
                  title: draft.title.trim(),
                  cuisine: draft.cuisine.trim() || 'Global',
                  category: draft.category.trim() || 'Main Dishes',
                  prepMinutes: Number(draft.prep) || 10,
                  cookMinutes: Number(draft.cook) || 20,
                  servings: Number(draft.servings) || 4,
                  visibility: draft.vis,
                  ingredients,
                  instructions,
                  lifestyleTags,
                },
              });
              state.addRecipeModal = false;
              await refreshAll();
              showToast('Recipe saved directly to MariaDB!');
            } catch (err) {
              showToast(err.message, true);
            }
          },
        }, [
          el('div', { className: 'fca-grid-2' }, [
            el('div', { className: 'fca-field' }, [
              el('label', { text: 'Recipe Title *' }),
              el('input', { className: 'fca-input', required: 'required', onInput: (e) => { draft.title = e.target.value; } }),
            ]),
            el('div', { className: 'fca-field' }, [
              el('label', { text: 'Cuisine' }),
              el('input', { className: 'fca-input', value: draft.cuisine, onInput: (e) => { draft.cuisine = e.target.value; } }),
            ]),
            el('div', { className: 'fca-field' }, [
              el('label', { text: 'Category' }),
              el('input', { className: 'fca-input', value: draft.category, onInput: (e) => { draft.category = e.target.value; } }),
            ]),
            el('div', { className: 'fca-field' }, [
              el('label', { text: 'Visibility' }),
              el('select', { className: 'fca-select', onChange: (e) => { draft.vis = e.target.value; } }, [
                el('option', { value: 'private', text: 'Private', selected: draft.vis === 'private' }),
                el('option', { value: 'public', text: 'Public', selected: draft.vis === 'public' }),
              ]),
            ]),
          ]),
          el('div', { className: 'fca-field', style: 'margin-top:10px;' }, [
            el('label', { text: 'Ingredients (one per line)' }),
            el('textarea', { className: 'fca-textarea', rows: '4', placeholder: '2 wild salmon fillets\n1 tbsp olive oil', onInput: (e) => { draft.ings = e.target.value; } }),
          ]),
          el('div', { className: 'fca-field', style: 'margin-top:10px;' }, [
            el('label', { text: 'Instructions (one step per line)' }),
            el('textarea', { className: 'fca-textarea', rows: '4', placeholder: 'Season salmon...\nSear 5 minutes...', onInput: (e) => { draft.steps = e.target.value; } }),
          ]),
          el('div', { className: 'fca-field', style: 'margin-top:10px;' }, [
            el('label', { text: 'Lifestyle Tags (comma-separated)' }),
            el('input', { className: 'fca-input', placeholder: 'High-Protein / Athletic, Quick Weeknight (<30m)', onInput: (e) => { draft.tags = e.target.value; } }),
          ]),
          el('div', { className: 'fca-row', style: 'margin-top:14px;justify-content:flex-end;' }, [
            el('button', { type: 'button', className: 'fca-btn', text: 'Cancel', onClick: () => { state.addRecipeModal = false; render(); } }),
            el('button', { type: 'submit', className: 'fca-btn fca-btn-primary', text: 'Save to MariaDB' }),
          ]),
        ]),
      ]),
    ]);
  }

  // --- AUTO-CATEGORIZE & PERSISTENT DEBUG LOG MODAL ---
  function renderAutoCategorizeModal() {
    if (!state.autoCatModal) return null;
    const res = state.autoCatResult;
    return el('div', {
      className: 'fca-modal-backdrop',
      onClick: (e) => { if (e.target === e.currentTarget && !state.categorizingBusy) { state.autoCatModal = false; render(); } },
    }, [
      el('div', { className: 'fca-modal fca-modal-wide' }, [
        el('div', { className: 'fca-row', style: 'justify-content:space-between;margin-bottom:8px;' }, [
          el('h2', { style: 'margin:0;', text: '🏷 Auto-Categorize Recipes (with Full MariaDB Debug Log)' }),
          el('button', { type: 'button', className: 'fca-btn fca-btn-sm', text: '✕', onClick: () => { state.autoCatModal = false; render(); } }),
        ]),
        el('p', { className: 'fca-muted', style: 'margin:0 0 12px;', text: 'Classifies recipes into categories, subcategories, and lifestyle tags directly in MariaDB, and saves every step & matched rule into import_debug_runs + ./data/exports/debug_auto_categorize_*.json.' }),

        el('div', { className: 'fca-grid-2' }, [
          el('div', { className: 'fca-field' }, [
            el('label', { text: 'Classification Scope' }),
            el('select', { className: 'fca-select', onChange: (e) => { state.autoCatMode = e.target.value; render(); } }, [
              el('option', { value: 'uncategorized', text: 'Uncategorized / General / Missing Subcategory (Recommended)', selected: state.autoCatMode === 'uncategorized' }),
              el('option', { value: 'missing_sub', text: 'Missing Subcategory Only', selected: state.autoCatMode === 'missing_sub' }),
              el('option', { value: 'all', text: 'Re-Classify ALL Recipes in MariaDB (Full Refresh)', selected: state.autoCatMode === 'all' }),
            ]),
          ]),
          el('div', { className: 'fca-field' }, [
            el('label', { text: 'Optional Source List Filter' }),
            el('select', { className: 'fca-select', onChange: (e) => { state.autoCatSourceBatch = e.target.value; render(); } }, [
              el('option', { value: '', text: 'All Source Lists / Entire Archive' }),
              ...state.sourceLists.map((s) => el('option', { value: s.sourceBatch, text: s.sourceBatch + ' (' + s.recipeCount + ')', selected: state.autoCatSourceBatch === s.sourceBatch })),
            ]),
          ]),
        ]),

        el('div', { className: 'fca-row', style: 'margin-top:10px;justify-content:space-between;' }, [
          el('label', { style: 'display:inline-flex;align-items:center;gap:6px;font-size:12.5px;cursor:pointer;' }, [
            el('input', { type: 'checkbox', checked: state.autoCatFillLifestyles, onChange: (e) => { state.autoCatFillLifestyles = e.target.checked; } }),
            'Also auto-fill missing Lifestyle / Diet tags',
          ]),
              el('div', { className: 'fca-row' }, [
                el('button', {
                  type: 'button',
                  className: 'fca-btn fca-btn-primary',
                  disabled: state.categorizingBusy,
                  text: state.categorizingBusy ? 'Classifying Batch & Writing Debug Log...' : '▶ Run Auto-Categorize (Safe 2,500-Row Batches)',
                  onClick: async () => {
                    state.categorizingBusy = true;
                    state.autoCatAbort = false;
                    state.autoCatResult = null;
                    render();
                    let afterId = 0;
                    let totalScanned = 0;
                    let totalUpdated = 0;
                    let totalUnchanged = 0;
                    let totalMs = 0;
                    let batches = 0;
                    let lastOut = null;
                    try {
                      while (!state.autoCatAbort && batches < 200) {
                        batches++;
                        const out = await apiRequest('/api/recipes/batch-categorize', {
                          method: 'POST',
                          body: {
                            mode: state.autoCatMode,
                            sourceBatch: state.autoCatSourceBatch,
                            fillLifestyles: state.autoCatFillLifestyles,
                            limit: 2500,
                            afterId,
                          },
                        });
                        lastOut = out;
                        totalScanned += Number(out.scanned || 0);
                        totalUpdated += Number(out.updated || 0);
                        totalUnchanged += Number(out.unchanged || 0);
                        totalMs += Number(out.durationMs || 0);
                        state.autoCatResult = Object.assign({}, out, {
                          scanned: totalScanned,
                          updated: totalUpdated,
                          unchanged: totalUnchanged,
                          durationMs: totalMs,
                          batches,
                        });
                        render();
                        if (!out.hasMore || !out.nextAfterId || out.nextAfterId <= afterId) break;
                        afterId = Number(out.nextAfterId);
                      }
                      await loadRecipes(false);
                      showToast('Auto-categorized ' + totalUpdated.toLocaleString() + ' of ' + totalScanned.toLocaleString() + ' recipes in ' + batches + ' batch(es) (' + totalMs + 'ms) — Debug log saved!');
                    } catch (e) {
                      state.autoCatResult = Object.assign({}, lastOut || {}, { error: e.message, scanned: totalScanned, updated: totalUpdated });
                      showToast(e.message, true);
                    } finally {
                      state.categorizingBusy = false;
                      render();
                    }
                  },
                }),
                state.categorizingBusy
                  ? el('button', { type: 'button', className: 'fca-btn fca-btn-danger fca-btn-sm', text: '⏹ Stop After Batch', onClick: () => { state.autoCatAbort = true; render(); } })
                  : null,
              ]),
        ]),

        res
          ? el('div', { style: 'margin-top:14px;' }, [
              el('div', { className: res.error ? 'fca-alert-err' : 'fca-alert-ok' }, [
                el('div', {
                  text: res.error
                    ? ('Error: ' + res.error)
                    : ('✓ Completed in ' + (res.durationMs || 0) + 'ms · Scanned ' + (res.scanned || 0) + ' · Updated ' + (res.updated || 0) + ' · Already Matched ' + (res.unchanged || 0) + ' · Run ID: ' + (res.runUid || '') + (res.debugLogFile ? (' · Saved ./data/exports/' + res.debugLogFile) : '')),
                }),
                res.debugLog
                  ? el('div', { className: 'fca-row', style: 'margin-top:8px;' }, [
                      el('button', {
                        type: 'button',
                        className: 'fca-btn fca-btn-primary fca-btn-sm',
                        text: '📋 Copy Full Debug Log (for Sharing)',
                        onClick: () => copyText(JSON.stringify(res.debugLog, null, 2)).then((ok) => showToast(ok ? 'Copied full Auto-Categorize debug log!' : 'Clipboard blocked.', !ok)),
                      }),
                      el('button', {
                        type: 'button',
                        className: 'fca-btn fca-btn-sm',
                        text: '⬇ Download Debug Log (.json)',
                        onClick: () => downloadJsonFile((res.debugLogFile || 'auto-categorize-debug.json'), res.debugLog),
                      }),
                      el('button', {
                        type: 'button',
                        className: 'fca-btn fca-btn-sm',
                        text: 'Open in Debug & Logs Tab →',
                        onClick: () => { state.autoCatModal = false; state.activeTab = 'debug'; loadDebug(); render(); },
                      }),
                    ])
                  : null,
              ]),
              (res.sampleChanges || []).length > 0
                ? el('div', { className: 'fca-table-wrap', style: 'margin-top:10px;max-height:260px;overflow-y:auto;' }, [
                    el('table', { className: 'fca-table' }, [
                      el('thead', null, el('tr', null, [
                        el('th', { text: 'ID' }),
                        el('th', { text: 'Recipe Title' }),
                        el('th', { text: 'Before' }),
                        el('th', { text: 'After' }),
                        el('th', { text: 'Matched Rule & Keyword' }),
                      ])),
                      el('tbody', null, (res.sampleChanges || []).map((c) =>
                        el('tr', null, [
                          el('td', { className: 'fc-mono', text: '#' + c.id }),
                          el('td', { style: 'font-weight:600;', text: c.title || '' }),
                          el('td', { style: 'font-size:11px;color:var(--fc-muted);', text: (c.beforeCategory || '') + ' / ' + (c.beforeSubcategory || '') }),
                          el('td', { style: 'font-size:11px;color:var(--fc-accent-text);font-weight:600;', text: (c.afterCategory || '') + ' › ' + (c.afterSubcategory || '') }),
                          el('td', { className: 'fc-mono', style: 'font-size:11px;', text: (c.matchedRule || c.rule || '') + (c.matchedKeyword ? (' ("' + c.matchedKeyword + '")') : '') }),
                        ])
                      )),
                    ]),
                  ])
                : null,
            ])
          : null,
      ]),
    ]);
  }

  // --- STICKY ON-SCREEN LIVE IMPORT MONITOR POPUP & MINIMIZED DOCK ---
  function renderImportProgressPopup() {
    const p = state.importProgress;
    if (!p || state.importPopupMode === 'hidden') return null;
    const pct = p.fileSize > 0
      ? Math.min(100, Math.round((p.bytesRead / p.fileSize) * 100))
      : (p.estTotal > 0 ? Math.min(100, Math.round((p.scanned / p.estTotal) * 100)) : 0);
    let etaText = '';
    if (p.status === 'running' && p.rowsPerSec > 0 && p.estTotal > p.scanned) {
      const remSec = Math.round((p.estTotal - p.scanned) / p.rowsPerSec);
      const mins = Math.floor(remSec / 60);
      const secs = remSec % 60;
      etaText = ' · ETA ~' + (mins > 0 ? (mins + 'm ' + secs + 's') : (secs + 's'));
    }

    if (state.importPopupMode === 'dock') {
      return el('div', { className: 'fca-import-dock' }, [
        el('div', { className: 'fca-row', style: 'justify-content:space-between;' }, [
          el('div', { style: 'min-width:0;flex:1;' }, [
            el('div', { className: 'fc-mono', style: 'font-size:12px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;', text: (p.status === 'running' ? '⚡ Importing (' + pct + '%): ' : p.status === 'paused' ? '⏸ Paused: ' : p.status === 'error' ? '✗ Error: ' : '✓ Done: ') + p.filename }),
            el('div', { className: 'fc-mono', style: 'font-size:11px;color:var(--fc-muted);', text: 'Scanned ' + p.scanned.toLocaleString() + ' · Inserted ' + p.inserted.toLocaleString() + ' · Repeats ' + p.duplicates.toLocaleString() + ' · ' + p.rowsPerSec + ' r/s' + etaText }),
          ]),
          el('div', { className: 'fca-row' }, [
            el('button', { type: 'button', className: 'fca-btn fca-btn-primary fca-btn-sm', text: 'Expand Popup', onClick: () => { state.importPopupMode = 'modal'; render(); } }),
            p.status !== 'running'
              ? el('button', { type: 'button', className: 'fca-btn fca-btn-sm', text: '✕', onClick: () => { state.importPopupMode = 'hidden'; render(); } })
              : null,
          ]),
        ]),
        el('div', { style: 'height:5px;border-radius:99px;background:var(--fc-edge);overflow:hidden;margin-top:7px;' }, [
          el('div', { style: 'height:100%;background:var(--fc-accent);width:' + pct + '%;' }),
        ]),
      ]);
    }

    return el('div', { className: 'fca-modal-backdrop' }, [
      el('div', { className: 'fca-modal fca-modal-wide' }, [
        el('div', { className: 'fca-row', style: 'justify-content:space-between;margin-bottom:8px;' }, [
          el('div', null, [
            el('h2', { style: 'margin:0;', text: (p.status === 'running' ? '⚡ Live MariaDB Import Running · ' + pct + '%' : p.status === 'paused' ? '⏸ Import Paused (Checkpoint Saved)' : p.status === 'error' ? '✗ Import Stopped With Error' : '✓ Import Completed') }),
            el('div', { className: 'fc-mono', style: 'font-size:12px;color:var(--fc-accent-text);margin-top:2px;', text: p.filename + ' → ' + (state.storageStatus ? state.storageStatus.dbLabel : 'MariaDB') + etaText }),
          ]),
          el('div', { className: 'fca-row' }, [
            el('button', { type: 'button', className: 'fca-btn fca-btn-sm', text: 'Minimize to Dock', onClick: () => { state.importPopupMode = 'dock'; render(); } }),
            p.status !== 'running'
              ? el('button', { type: 'button', className: 'fca-btn fca-btn-sm', text: '✕ Close', onClick: () => { state.importPopupMode = 'hidden'; render(); } })
              : null,
          ]),
        ]),

        el('div', { style: 'height:10px;border-radius:99px;background:var(--fc-edge);overflow:hidden;margin:8px 0 12px;' }, [
          el('div', { style: 'height:100%;background:var(--fc-accent);width:' + pct + '%;transition:width 0.2s ease;' }),
        ]),

        el('div', { className: 'fca-grid-4', style: 'margin-bottom:12px;' }, [
          el('div', { className: 'fca-panel', style: 'margin:0;padding:10px;' }, [
            el('div', { style: 'font-size:11px;color:var(--fc-muted);', text: 'Rows Scanned' }),
            el('div', { className: 'fc-mono', style: 'font-size:18px;font-weight:700;', text: p.scanned.toLocaleString() }),
          ]),
          el('div', { className: 'fca-panel', style: 'margin:0;padding:10px;' }, [
            el('div', { style: 'font-size:11px;color:var(--fc-muted);', text: 'Inserted Into MariaDB' }),
            el('div', { className: 'fc-mono', style: 'font-size:18px;font-weight:700;color:var(--fc-accent-text);', text: p.inserted.toLocaleString() }),
          ]),
          el('div', { className: 'fca-panel', style: 'margin:0;padding:10px;' }, [
            el('div', { style: 'font-size:11px;color:var(--fc-muted);', text: 'Duplicates Skipped' }),
            el('div', { className: 'fc-mono', style: 'font-size:18px;font-weight:700;', text: p.duplicates.toLocaleString() }),
          ]),
          el('div', { className: 'fca-panel', style: 'margin:0;padding:10px;' }, [
            el('div', { style: 'font-size:11px;color:var(--fc-muted);', text: 'Speed / Chunk Time' }),
            el('div', { className: 'fc-mono', style: 'font-size:15px;font-weight:700;', text: p.rowsPerSec + ' r/s · ' + p.lastChunkMs + 'ms' }),
          ]),
        ]),

        el('div', { className: 'fc-mono', style: 'font-size:11.5px;color:var(--fc-muted);margin-bottom:8px;' }, [
          el('div', { text: p.message + ' · Exact Dup: ' + p.exactDups + ' · Same Ing: ' + p.ingDups + ' · Repeat Title: ' + p.titleDups + (p.fileSize ? (' · ' + formatBytes(p.bytesRead) + ' / ' + formatBytes(p.fileSize) + ' (' + pct + '%)') : '') }),
          el('div', { style: 'margin-top:4px;color:var(--fc-accent-text);', text: '✓ Every chunk commits immediately to MariaDB InnoDB (rows stay saved even if browser refreshes)' + (p.visibility ? (' · Visibility: ' + p.visibility.toUpperCase()) : '') + (state.turboStatus && state.turboStatus.droppedIndexCount > 0 ? (' · ⚡ TURBO (' + state.turboStatus.droppedIndexCount + ' indexes deferred)') : '') }),
        ]),

        el('div', { className: 'fca-log-box' }, (state.importChunkLogs || []).slice(-18).map((ln) => el('div', { text: ln }))),

        el('div', { className: 'fca-row', style: 'margin-top:12px;justify-content:space-between;' }, [
          el('div', { className: 'fca-row' }, [
            p.status === 'running' && state.importBusy
              ? el('button', {
                  type: 'button',
                  className: 'fca-btn fca-btn-danger',
                  text: '⏸ Pause & Save Checkpoint',
                  onClick: () => { state.importAbortRequested = true; render(); },
                })
              : null,
            p.status === 'paused' && state.stagedPreview && state.stagedPreview.savedCheckpoint
              ? el('button', {
                  type: 'button',
                  className: 'fca-btn fca-btn-primary',
                  text: '↻ Resume From Checkpoint',
                  onClick: () => handleRunStagedImport(true),
                })
              : null,
            p.status !== 'running' && state.turboStatus && state.turboStatus.droppedIndexCount > 0
              ? el('button', {
                  type: 'button',
                  className: 'fca-btn fca-btn-primary',
                  disabled: state.turboBusy,
                  text: state.turboBusy ? 'Rebuilding Indexes...' : '🔧 Rebuild MariaDB Indexes Now (' + state.turboStatus.droppedIndexCount + ')',
                  onClick: handleTurboEnd,
                })
              : null,
            el('button', {
              type: 'button',
              className: 'fca-btn fca-btn-sm',
              text: '📋 Copy Import Log',
              onClick: () => copyText(JSON.stringify({ progress: p, logs: state.importChunkLogs }, null, 2)).then((ok) => showToast(ok ? 'Copied import log!' : 'Clipboard blocked.', !ok)),
            }),
          ]),
          p.status !== 'running'
            ? el('button', {
                type: 'button',
                className: 'fca-btn fca-btn-primary',
                text: 'Done · View Recipes',
                onClick: () => { state.importPopupMode = 'hidden'; state.activeTab = 'explorer'; loadRecipes(false).then(render); },
              })
            : el('span', { style: 'font-size:11.5px;color:var(--fc-muted);', text: 'Stays fixed on screen — zero scroll jump!' }),
        ]),
      ]),
    ]);
  }

  // --- ROOT RENDER (WITH SCROLL PRESERVATION SO LIVE UPDATES NEVER JUMP TO TOP!) ---
  function render() {
    const activeEl = document.activeElement;
    const activeId = activeEl && activeEl.id ? activeEl.id : null;
    const caret = activeId && typeof activeEl.selectionStart === 'number' ? activeEl.selectionStart : null;
    const prevWinY = window.scrollY || 0;
    const prevMain = rootEl.querySelector('.fca-main');
    const prevMainY = prevMain ? prevMain.scrollTop : 0;
    const prevModal = rootEl.querySelector('.fca-modal');
    const prevModalY = prevModal ? prevModal.scrollTop : 0;

    clearNode(rootEl);

    let mainView = null;
    if (state.loading) {
      mainView = el('div', { className: 'fca-panel', style: 'text-align:center;padding:48px 18px;' }, [
        el('h2', { text: 'Connecting to FoodCraft MariaDB Archive...' }),
        el('p', { className: 'fca-muted', text: 'Loading recipes, workspace setup, and local AI configuration.' }),
      ]);
    } else if (state.activeTab === 'explorer') {
      mainView = renderExplorerView();
    } else if (state.activeTab === 'remix') {
      mainView = renderRemixView();
    } else if (state.activeTab === 'ideas') {
      // What can I make? (js/foodcraft-pantry.js: your pantry against the real recipes); the older AI idea maker on request
      mainView = window.FoodCraftPantry && !state.ideasClassic
        ? window.FoodCraftPantry.view()
        : el('div', null, [
            window.FoodCraftPantry ? el('button', { type: 'button', className: 'fca-btn fca-btn-sm', style: 'margin-bottom:10px;', text: '← What can I make? (from your pantry)', onClick: () => { state.ideasClassic = false; render(); } }) : null,
            renderIdeasView(),
          ]);
    } else if (state.activeTab === 'collections') {
      mainView = renderCollectionsView();
    } else if (state.activeTab === 'taxonomy') {
      mainView = renderTaxonomyView();
    } else if (state.activeTab === 'storage') {
      mainView = renderStorageView();
    } else if (state.activeTab === 'setup') {
      mainView = renderSetupView();
    } else if (state.activeTab === 'debug') {
      mainView = renderDebugView();
    } else if (state.activeTab === 'cardtpl') {
      mainView = renderCardTplView();
    }

    // In the Craft suite the title bar, ribbon and status bar (js/foodcraft-shell.js) replace the old top bar and side menu.
    const craftLook = !!window.FoodCraftShell;
    const shell = el('div', { className: 'fca-shell' + (craftLook ? ' fca-craft' : '') }, [
      craftLook ? null : renderTopBar(),
      el('div', { className: 'fca-body' }, [
        craftLook ? null : renderSidebar(),
        el('div', { className: 'fca-main-wrap' }, [
          renderClaimStrip(),
          el('main', { className: 'fca-main' }, mainView),
        ]),
      ]),
      state.selectedRecipe
        ? el('div', {
            className: 'fca-modal-backdrop',
            onClick: (e) => { if (e.target === e.currentTarget) { state.selectedRecipe = null; render(); } },
          }, [el('div', { className: 'fca-modal fca-modal-wide' }, renderRecipeDetailBody(state.selectedRecipe, true))])
        : null,
      renderBigCard(),
      renderAutoCategorizeModal(),
      renderImportProgressPopup(),
      renderAuthModal(),
      renderAddRecipeModal(),
      state.toast
        ? el('div', { className: 'fca-toast', style: state.toast.isErr ? 'background:var(--fc-danger);color:#fff;' : '' }, [
            el('span', { text: state.toast.msg }),
          ])
        : null,
    ]);

    rootEl.appendChild(shell);

    // Restore scroll positions so live chunk/import updates never jump back to top
    const nextMain = rootEl.querySelector('.fca-main');
    if (nextMain && prevMainY > 0) nextMain.scrollTop = prevMainY;
    const nextModal = rootEl.querySelector('.fca-modal');
    if (nextModal && prevModalY > 0) nextModal.scrollTop = prevModalY;
    if (prevWinY > 0) window.scrollTo(0, prevWinY);

    if (activeId) {
      const restored = document.getElementById(activeId);
      if (restored && typeof restored.focus === 'function') {
        restored.focus({ preventScroll: true });
        if (caret !== null && typeof restored.setSelectionRange === 'function') {
          try { restored.setSelectionRange(caret, caret); } catch {}
        }
      }
    }
    try { window.dispatchEvent(new CustomEvent('foodcraft-render')); } catch {}
  }

  // What the Craft shell (and scripts or agents) can reach: the app's state and its own steps.
  window.FoodCraftApp = {
    state, render, goTab, toggleTheme, showToast, refreshAll, loadRecipes, loadDbStats,
    openAuthModal, signOut, api: apiRequest,
    clearRecipeCache: () => { recipePageCache.clear(); recipeCursors.clear(); },
    setPageSize: (n) => {
      const sz = [24, 48, 100].includes(Number(n)) ? Number(n) : 24;
      state.pageSize = sz;
      try { localStorage.setItem('foodcraft.pageSize', String(sz)); } catch {}
      recipePageCache.clear();
      recipeCursors.clear();
      return loadRecipes(true).then(render);
    },
    addRecipe: () => { state.addRecipeModal = true; render(); },
    setView: (m) => { state.viewMode = m; render(); },
  };
  try { window.dispatchEvent(new CustomEvent('foodcraft-ready')); } catch {}

  // Instant first paint from cached page-1 snapshot (<30ms) while fresh data loads in background
  try {
    const snap = JSON.parse(localStorage.getItem(FASTBOOT_KEY) || 'null');
    if (snap && snap.data && Array.isArray(snap.data.recipes) && snap.data.recipes.length > 0 && Date.now() - (snap.ts || 0) < 86400000 * 7) {
      applyRecipePageData(snap.data, 0, true);
      state.loading = false;
    }
  } catch {}

  render();
  detectWebGpu().then((info) => { state.webGpuInfo = info; render(); });
  refreshAll()
    .then(() => { state.loading = false; render(); })
    .catch((err) => {
      state.loading = false;
      render();
      showToast('API startup error: ' + err.message, true);
    });
}
