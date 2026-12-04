import crypto from 'crypto';
import type { IngredientItem } from '../src/types.ts';

// Precomputed IEEE 802.3 CRC-32 lookup table (fast, zero external dependencies)
const CRC32_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC32_TABLE[i] = c >>> 0;
}

export function crc32Hex(input: string): string {
  const buf = Buffer.from(input, 'utf-8');
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC32_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return ((crc ^ 0xffffffff) >>> 0).toString(16).toUpperCase().padStart(8, '0');
}

function sha256Hex(input: string): string {
  return crypto.createHash('sha256').update(input, 'utf-8').digest('hex');
}

export function generateRecipeUid(): string {
  // Portable globally unique FoodCraft ID: FC-XXXX-XXXX-XXXX
  const raw = crypto.randomBytes(6).toString('hex').toUpperCase();
  return `FC-${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}`;
}

export function normalizeCanonicalText(text: string): string {
  return String(text || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const PREP_NOISE_WORDS = new Set([
  'fresh',
  'freshly',
  'finely',
  'coarsely',
  'roughly',
  'thinly',
  'chopped',
  'minced',
  'diced',
  'sliced',
  'grated',
  'shredded',
  'crushed',
  'ground',
  'melted',
  'softened',
  'divided',
  'optional',
  'to',
  'taste',
  'or',
  'and',
  'of',
  'a',
  'an',
  'the',
  'large',
  'medium',
  'small',
  'whole',
  'boneless',
  'skinless',
  'unsalted',
  'salted',
  'raw',
  'cooked',
  'canned',
  'drained',
  'rinsed',
  'packed',
  'room',
  'temperature',
]);

function normalizeCoreIngredientName(item: string): string {
  const tokens = normalizeCanonicalText(item)
    .split(' ')
    .filter((w) => w.length > 1 && !PREP_NOISE_WORDS.has(w) && !/^\d+$/.test(w));
  return tokens.join(' ');
}

export interface RecipeFingerprint {
  contentHash: string; // Full 64-char SHA-256 of canonical title + ingredients + instructions
  ingredientHash: string; // 32-char SHA-256 of canonical sorted core ingredient set
  titleHash: string; // 16-char SHA-256 of canonical normalized title
  checksum: string; // 8-char uppercase CRC-32 hex checksum
}

export function computeRecipeFingerprint(input: {
  title: string;
  ingredients: Array<IngredientItem | { amount?: string; item: string; notes?: string }>;
  instructions: string[];
}): RecipeFingerprint {
  const normTitle = normalizeCanonicalText(input.title);

  const normIngredientsExact = (input.ingredients || [])
    .map((ing) => normalizeCanonicalText(`${ing.amount || ''} ${ing.item || ''}`))
    .filter(Boolean)
    .sort();

  const normIngredientsCore = Array.from(
    new Set(
      (input.ingredients || [])
        .map((ing) => normalizeCoreIngredientName(ing.item || ''))
        .filter(Boolean)
    )
  ).sort();

  const normSteps = (input.instructions || [])
    .map((step) => normalizeCanonicalText(step))
    .filter(Boolean);

  const canonicalPayload = [
    `T:${normTitle}`,
    `I:${normIngredientsExact.join('|')}`,
    `S:${normSteps.join('|')}`,
  ].join('\n');

  const contentHash = sha256Hex(canonicalPayload);
  const ingredientPayload =
    normIngredientsCore.length > 0
      ? normIngredientsCore.join('|')
      : normIngredientsExact.join('|') || normTitle;
  const ingredientHash = sha256Hex(`ING:${ingredientPayload}`).slice(0, 32);
  const titleHash = sha256Hex(`TITLE:${normTitle}`).slice(0, 16);
  const checksum = crc32Hex(canonicalPayload);

  return {
    contentHash,
    ingredientHash,
    titleHash,
    checksum,
  };
}

export function computeBatchChecksum(contentHashes: string[]): string {
  if (contentHashes.length === 0) return '00000000';
  return crc32Hex([...contentHashes].sort().join('\n'));
}
