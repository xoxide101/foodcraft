// Shared RFC-4180 multi-line CSV parser & real-world recipe dataset massager
// Handles RecipeNLG, Food.com (R c("...") & PT1H30M), Kaggle Python lists, Excel BOM, HTML entities, and TSV/CSV.

export interface MassageOptions {
  stripHtml?: boolean;
  parseArrays?: boolean;
  inferLifestyles?: boolean;
  skipDuplicates?: boolean;
  dedupeMode?: 'exact_hash' | 'ingredients' | 'strict_title' | 'allow_all';
}

export interface ColumnMapping {
  title?: string;
  description?: string;
  cuisine?: string;
  ingredients?: string;
  instructions?: string;
  lifestyleTags?: string;
  prepTime?: string;
  cookTime?: string;
  servings?: string;
}

export function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

export function detectCsvDelimiter(sampleText: string): ',' | '\t' | ';' {
  const firstLine = stripBom(sampleText).split(/\r?\n/)[0] || '';
  let inQuotes = false;
  let commas = 0;
  let tabs = 0;
  let semis = 0;
  for (let i = 0; i < firstLine.length; i++) {
    const ch = firstLine[i];
    if (ch === '"') inQuotes = !inQuotes;
    else if (!inQuotes) {
      if (ch === ',') commas++;
      else if (ch === '\t') tabs++;
      else if (ch === ';') semis++;
    }
  }
  if (tabs > commas && tabs >= semis) return '\t';
  if (semis > commas && semis > tabs) return ';';
  return ',';
}

/**
 * Auto-detects whether a plain `.txt` (or ambiguous) dataset file contains CSV, TSV, JSONL, or JSON.
 */
export function detectTextDatasetFormat(sampleText: string): 'csv' | 'tsv' | 'jsonl' | 'json' {
  const cleaned = stripBom(sampleText).trimStart();
  if (!cleaned) return 'csv';

  if (cleaned.startsWith('[')) {
    return 'json';
  }
  if (cleaned.startsWith('{')) {
    const firstLine = cleaned.split(/\r?\n/)[0]?.trim() || '';
    try {
      const parsed = JSON.parse(firstLine);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return 'jsonl';
      }
    } catch {
      // Multi-line JSON object
    }
    return 'json';
  }

  const delim = detectCsvDelimiter(cleaned);
  return delim === '\t' ? 'tsv' : 'csv';
}

/**
 * Stateful RFC-4180 CSV parser supporting embedded newlines inside quoted fields
 * and incremental streaming chunks without breaking rows across chunk boundaries.
 */
export class StreamingCsvParser {
  private delimiter: string;
  private inQuotes = false;
  private currentField = '';
  private currentRow: string[] = [];
  private sawFirstChunk = false;
  private pendingRawText = '';

  constructor(delimiter = ',') {
    this.delimiter = delimiter;
  }

  push(chunk: string): string[][] {
    let text = chunk;
    if (!this.sawFirstChunk) {
      text = stripBom(text);
      this.sawFirstChunk = true;
    }

    const completedRows: string[][] = [];
    let lastRowEndIdx = -1;

    for (let i = 0; i < text.length; i++) {
      const ch = text[i];

      if (this.inQuotes) {
        if (ch === '"') {
          if (text[i + 1] === '"') {
            this.currentField += '"';
            i++;
          } else {
            this.inQuotes = false;
          }
        } else {
          this.currentField += ch;
        }
      } else {
        if (ch === '"' && this.currentField.length === 0) {
          this.inQuotes = true;
        } else if (ch === this.delimiter) {
          this.currentRow.push(this.currentField);
          this.currentField = '';
        } else if (ch === '\r') {
          if (text[i + 1] === '\n') i++;
          this.currentRow.push(this.currentField);
          this.currentField = '';
          if (this.currentRow.some((cell) => cell.trim().length > 0)) {
            completedRows.push(this.currentRow);
          }
          this.currentRow = [];
          lastRowEndIdx = i + 1;
        } else if (ch === '\n') {
          this.currentRow.push(this.currentField);
          this.currentField = '';
          if (this.currentRow.some((cell) => cell.trim().length > 0)) {
            completedRows.push(this.currentRow);
          }
          this.currentRow = [];
          lastRowEndIdx = i + 1;
        } else {
          this.currentField += ch;
        }
      }
    }

    if (lastRowEndIdx >= 0) {
      this.pendingRawText = text.slice(lastRowEndIdx);
    } else {
      this.pendingRawText += text;
    }

    return completedRows;
  }

  /**
   * Exact UTF-8 byte length of the trailing incomplete row buffered inside this parser.
   * Subtracting this from the cumulative slice byte offset yields a clean CSV row boundary for resume.
   */
  getPendingByteLength(): number {
    if (!this.pendingRawText) return 0;
    return new TextEncoder().encode(this.pendingRawText).length;
  }

  flush(): string[][] {
    const out: string[][] = [];
    if (this.currentField.length > 0 || this.currentRow.length > 0) {
      this.currentRow.push(this.currentField);
      if (this.currentRow.some((cell) => cell.trim().length > 0)) {
        out.push(this.currentRow);
      }
    }
    this.currentField = '';
    this.currentRow = [];
    this.inQuotes = false;
    this.pendingRawText = '';
    return out;
  }
}

export function estimateTotalRowsFromBytes(
  bytesProcessed: number,
  rowsProcessed: number,
  totalBytes: number
): number {
  if (bytesProcessed <= 0 || rowsProcessed <= 0 || totalBytes <= 0) return 0;
  const avgBytesPerRow = bytesProcessed / rowsProcessed;
  if (avgBytesPerRow <= 0) return 0;
  return Math.max(rowsProcessed, Math.round(totalBytes / avgBytesPerRow));
}

export function formatEtaSeconds(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '—';
  const s = Math.round(seconds);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const remS = s % 60;
  if (m < 60) return `${m}m ${remS}s`;
  const h = Math.floor(m / 60);
  const remM = m % 60;
  return `${h}h ${remM}m`;
}

const HTML_ENTITIES: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&apos;': "'",
  '&nbsp;': ' ',
  '&deg;': '°',
  '&frac12;': '1/2',
  '&frac14;': '1/4',
  '&frac34;': '3/4',
  '&frac13;': '1/3',
  '&frac23;': '2/3',
  '&ndash;': '-',
  '&mdash;': '—',
};

export function cleanTextField(raw: unknown, stripHtml = true): string {
  let str = String(raw ?? '');
  if (!str) return '';
  if (stripHtml) {
    str = str
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|li|div)>/gi, '\n')
      .replace(/<[^>]+>/g, '')
      .replace(/&[a-zA-Z0-9#]+;/g, (entity) => {
        const lower = entity.toLowerCase();
        if (HTML_ENTITIES[lower]) return HTML_ENTITIES[lower];
        const numMatch = /^&#(\d+);$/.exec(entity);
        if (numMatch) {
          const code = Number(numMatch[1]);
          if (code >= 32 && code <= 126) return String.fromCharCode(code);
        }
        return entity;
      });
  }
  return str.replace(/[ \t]+/g, ' ').trim();
}

/**
 * Parses ISO-8601 durations (PT1H30M, PT45M), text ("1 hr 20 mins"), or plain integers.
 */
export function parseDurationMinutes(raw: unknown, fallback: number): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return Math.max(0, Math.min(2880, Math.round(raw)));
  }
  const str = String(raw ?? '').trim();
  if (!str) return fallback;

  // ISO-8601 format e.g. PT1H30M, PT25M, P0DT0H45M
  const iso = /P(?:\d+D)?T(?:(\d+)H)?(?:(\d+)M)?/i.exec(str);
  if (iso && (iso[1] || iso[2])) {
    const hours = Number(iso[1] || 0);
    const mins = Number(iso[2] || 0);
    return Math.max(0, Math.min(2880, hours * 60 + mins));
  }

  // Human text e.g. "1 hr 15 min", "45 minutes"
  const hrMatch = /(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|hour|hours)\b/i.exec(str);
  const minMatch = /(\d+(?:\.\d+)?)\s*(?:m|min|mins|minute|minutes)\b/i.exec(str);
  if (hrMatch || minMatch) {
    const h = hrMatch ? Number(hrMatch[1]) : 0;
    const m = minMatch ? Number(minMatch[1]) : 0;
    return Math.max(0, Math.min(2880, Math.round(h * 60 + m)));
  }

  const num = Number(str.replace(/[^\d.]/g, ''));
  return Number.isFinite(num) && num >= 0 ? Math.min(2880, Math.round(num)) : fallback;
}

/**
 * Massages messy recipe list fields:
 * - JSON arrays: ["1 cup flour", "2 eggs"]
 * - Python single-quoted lists: ['1 cup flour', '2 eggs']
 * - R vector format (Food.com 500k+ CSV): c("1 cup flour", "2 eggs")
 * - Multiline, bulleted, numbered, semicolon, or pipe-separated text
 */
export function massageListField(val: unknown, opts: MassageOptions = {}): string[] {
  const stripHtml = opts.stripHtml !== false;
  const parseArrays = opts.parseArrays !== false;

  if (Array.isArray(val)) {
    return val.map((v) => cleanTextField(v, stripHtml)).filter(Boolean);
  }
  if (typeof val !== 'string') return [];
  const trimmed = cleanTextField(val, stripHtml);
  if (!trimmed) return [];

  if (parseArrays) {
    // 1. R-style c("a", "b") vector (Food.com dataset)
    if (/^c\s*\([\s\S]*\)$/i.test(trimmed)) {
      const inner = trimmed.replace(/^c\s*\(/i, '').replace(/\)$/, '').trim();
      const matches = Array.from(inner.matchAll(/"((?:\\"|[^"])*)"|'((?:\\'|[^'])*)'/g))
        .map((m) => cleanTextField((m[1] ?? m[2] ?? '').replace(/\\"/g, '"').replace(/\\'/g, "'"), stripHtml))
        .filter(Boolean);
      if (matches.length > 0) return matches;
    }

    // 2. JSON or Python bracketed array
    if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) {
          return parsed.map((v) => cleanTextField(v, stripHtml)).filter(Boolean);
        }
      } catch {
        const inner = trimmed.slice(1, -1).trim();
        if (inner) {
          const matches = Array.from(inner.matchAll(/'((?:\\'|[^'])*)'|"((?:\\"|[^"])*)"/g))
            .map((m) => cleanTextField((m[1] ?? m[2] ?? '').replace(/\\'/g, "'").replace(/\\"/g, '"'), stripHtml))
            .filter(Boolean);
          if (matches.length > 0) return matches;
        }
      }
    }
  }

  // 3. Newline / pipe / semicolon split, stripping leading bullet or step numbers
  return trimmed
    .split(/\r?\n|\||;/)
    .map((s) => s.replace(/^\s*(?:[-*•]+|\d+[.)])\s*/, '').trim())
    .filter(Boolean);
}

/**
 * Cleans title formatting quirks common in RecipeNLG & scraped archives
 * (e.g. "Jewell Ball'S Chicken" -> "Jewell Ball's Chicken", "Cups(Candy)" -> "Cups (Candy)").
 */
export function cleanRecipeTitle(raw: unknown, stripHtml = true): string {
  const cleaned = cleanTextField(raw, stripHtml);
  if (!cleaned) return '';
  return cleaned
    .replace(/(['’])S\b/g, '$1s')
    .replace(/([A-Za-z0-9])\(/g, '$1 (')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * Extracts servings count from instruction text like "Makes 8 servings" or "Serves 6"
 * when the CSV lacks a dedicated servings column.
 */
export function inferServingsFromText(instructions: string[]): number | null {
  const joined = instructions.join(' ');
  const m =
    /\b(?:makes?|serves?|yields?|servings?)\s*(?:about\s+|approximately\s+)?(\d{1,2})(?:\s*(?:-|to)\s*\d{1,2})?\s*(?:servings?|portions?|people)?\b/i.exec(
      joined
    );
  if (m) {
    const n = Number(m[1]);
    if (Number.isFinite(n) && n >= 1 && n <= 60) return n;
  }
  return null;
}

/**
 * Extracts an approximate cook/bake duration from instruction text like
 * "Bake at 350° for 1 hour" or "Cook for 25 minutes" when no cook_minutes column exists.
 */
export function inferCookMinutesFromText(instructions: string[]): number | null {
  const joined = instructions.join(' ');
  const m =
    /\b(?:bake|cook|simmer|roast|boil|broil|fry|grill|steam|braise)[^.]{0,55}?\bfor\s+(?:about\s+)?(\d+(?:\.\d+)?|\d+\/\d+)\s*(hours?|hrs?|h|minutes?|mins?|m)\b/i.exec(
      joined
    );
  if (!m) return null;
  let qty = 0;
  if (m[1].includes('/')) {
    const [a, b] = m[1].split('/').map(Number);
    if (b) qty = a / b;
  } else {
    qty = Number(m[1]);
  }
  if (!Number.isFinite(qty) || qty <= 0) return null;
  const isHours = /^h/i.test(m[2]);
  const mins = Math.round(isHours ? qty * 60 : qty);
  return mins >= 1 && mins <= 720 ? mins : null;
}

function normalizeUnitToken(unit: string): string {
  const trimmed = unit.trim();
  const lower = trimmed.toLowerCase().replace(/\.$/, '');
  if (lower === 'c') return 'cup';
  if (lower === 'pkg' || lower === 'pkgs') return lower;
  if (lower === 'tbsp' || trimmed === 'T.' || trimmed === 'T') return 'tbsp';
  if (lower === 'tsp' || trimmed === 't.' || trimmed === 't') return 'tsp';
  return trimmed.replace(/\.$/, '');
}

/**
 * Splits a raw ingredient string like "2 tbsp extra-virgin olive oil",
 * "1 c. tomato juice", or "2 (16 oz.) pkg. frozen corn" into { amount, item }.
 */
export function splitIngredientAmount(line: string): { amount: string; item: string } {
  const clean = line.trim();

  // Pattern 1: Quantity + parenthesized package size + container unit, e.g. "2 (16 oz.) pkg. frozen corn"
  const pkgMatch =
    /^((?:\d+\s+)?\d+\/\d+|\d+(?:\.\d+)?(?:\s*-\s*\d+(?:\.\d+)?)?)\s*(\([^)]{2,24}\))\s*(pkgs?\.?|packages?|cans?|jars?|boxes?|bottles?|bags?|cartons?|env\.?|envelopes?|sticks?|containers?|tubs?)?\s+(?:of\s+)?(.+)$/i.exec(
      clean
    );
  if (pkgMatch && pkgMatch[4] && pkgMatch[4].length >= 2) {
    const parenClean = pkgMatch[2].replace(/\./g, '');
    const unit = pkgMatch[3] ? normalizeUnitToken(pkgMatch[3]) : '';
    const amount = [pkgMatch[1], parenClean, unit].filter(Boolean).join(' ').trim();
    return { amount, item: pkgMatch[4].trim() };
  }

  // Pattern 2: Standard or vintage abbreviation quantity + unit, e.g. "1 1/2 lb. ground beef", "3/4 c. oats"
  const match =
    /^((?:\d+\s+)?\d+\/\d+|\d+(?:\.\d+)?(?:\s*-\s*\d+(?:\.\d+)?)?)\s*(cups?|c\.|tbsp\.?|tablespoons?|tsp\.?|teaspoons?|oz\.?|ounces?|lbs?\.?|pounds?|g|kg|ml|l|qt\.?|quarts?|pt\.?|pints?|gal\.?|gallons?|pkgs?\.?|packages?|env\.?|envelopes?|bushels?|cloves?|cans?|jars?|bottles?|boxes?|bags?|cartons?|sticks?|bunches?|slices?|heads?|sprigs?|pinch(?:es)?|dash(?:es)?|drops?|stalks?|pieces?|loaves?|loaf|medium|large|small)?\s+(?:of\s+)?(.+)$/i.exec(
      clean
    );
  if (match && match[3] && match[3].length >= 2) {
    const unit = match[2] ? normalizeUnitToken(match[2]) : '';
    const amount = [match[1], unit].filter(Boolean).join(' ').trim();
    return { amount, item: match[3].trim() };
  }

  return { amount: '', item: clean };
}

/**
 * Infers baseline lifestyle tags when a raw CSV lacks dietary tags.
 * Pass title + ingredients + instructions so dishes whose main protein/allergen
 * appears in the title or steps aren't misclassified.
 */
export function inferLifestyleTags(
  recipeText: string,
  totalMinutes: number
): string[] {
  const lower = recipeText.toLowerCase();
  const tags: string[] = [];

  const hasMeat =
    /\b(chicken|beef|pork|bacon|sausage|turkey|lamb|veal|ham|steak|brisket|prosciutto|pepperoni|salami|duck|venison|meatloaf|meat\s+loaf|chipped\s+beef|ground\s+meat|chicken\s+gravy|beef\s+broth|chicken\s+broth|gelatin|lard)\b/.test(
      lower
    );
  const hasSeafood =
    /\b(salmon|cod|tuna|shrimp|prawns?|fish|trout|crab|lobster|anchov(?:y|ies)|sardines?|scallops?|clams?|mussels?|oysters?|tilapia|halibut)\b/.test(
      lower
    );
  const hasDairy =
    /\b(milk|buttermilk|butter|cheese|cream|yogurt|ricotta|parmesan|cheddar|mozzarella|whey|ghee|kefir|sour\s+cream|velveeta|cool\s+whip|ice\s+cream|half-and-half|half\s+and\s+half)\b/.test(
      lower
    );
  const hasEggOrHoney = /\b(eggs?|honey|mayonnaise|mayo)\b/.test(lower);
  const hasGluten =
    /\b(flour|breads?|breadcrumbs?|pasta|noodles?|wheat|spaghetti|macaroni|penne|lasagna|baguette|sourdough|barley|rye|couscous|farro|soy\s+sauce|panko|tortillas?|crackers?|graham|pastry|biscuits?|cookies?|cakes?|pie\s+crust|pretzels?|stuffing|gravy|cream\s+of\s+(?:mushroom|chicken|celery))\b/.test(
      lower
    );
  const hasNuts =
    /\b(nuts?|almonds?|walnuts?|pecans?|cashews?|pistachios?|peanuts?|peanut\s+butter|hazelnuts?|macadamia|pine\s+nuts?|chestnuts?|pralines?|reeses|reese's)\b/.test(
      lower
    );
  const hasHeavyCarbs =
    /\b(sugar|honey|maple\s+syrup|corn\s+syrup|molasses|candy|caramel|chocolate|marshmallows?|7-up|sprite|cola|soda|juice|flour|rice|pasta|potato(?:es)?|yams?|breads?|cornstarch|corn|noodles?|oats?|oatmeal|quinoa|beans?|lentils?|chickpeas?|tortillas?|crackers?|graham|cookies?|cakes?|pie|muffins?|pancakes?|waffles?|cereal|grits|polenta|couscous|macaroni|spaghetti|raisins?|bananas?|pineapple|jam|jelly|ketchup|bbq\s+sauce)\b/.test(
      lower
    );

  if (!hasMeat && !hasSeafood) {
    if (!hasDairy && !hasEggOrHoney) {
      tags.push('Plant-Based / Vegan');
    } else {
      tags.push('Vegetarian');
    }
  }
  if (!hasGluten) tags.push('Gluten-Free');
  if (!hasDairy) tags.push('Dairy-Free');
  if (!hasNuts) tags.push('Nut-Free');
  if (!hasHeavyCarbs) tags.push('Keto / Low-Carb');
  if (totalMinutes > 0 && totalMinutes <= 30) tags.push('Quick Weeknight (<30m)');

  return tags;
}
