import type { ThemeProductField, ThemeText } from '../storefront/models.ts';
import { markdownHasImage, renderMarkdown } from '../pages/markdown.ts';
import { t } from '../i18n/index.ts';
import { oneLine } from '../i18n/spaces.ts';

/**
 * A product's technical sheet (ticket #309, ADR 0038): the fields a theme
 * declares in an optional `productFields.ts`, the values the merchant writes
 * on each product, stored as one JSON object in `products.fields`
 * (migration 0071).
 *
 * Pure: the declaration, the stored JSON and the form arrive as arguments, so
 * the suite holds every theme on disk to the rules the admin applies
 * (test/storefront/productFields.test.ts), and `shopctl catalog` judges an
 * imported cell with this same code (shopctl/src/catalog/themeFields.mjs).
 */

/** The longest value a field may declare: an INCI list, an allergen notice. */
export const PRODUCT_FIELD_MAX_LENGTH = 5000;
/** A theme with more fields than this wants a description, not a sheet. */
export const PRODUCT_FIELDS_MAX = 30;

/** Letters and digits only: the key is also a CSV column, `field.<key>`. */
const KEY = /^[a-z][a-zA-Z0-9]*$/;
const KEY_MAX = 40;
const LABEL_MAX = 80;
const HELP_MAX = 300;

/** Length as the merchant counts it: characters, not UTF-16 units. */
const length = (value: string) => [...value].length;

/** The form field of one key, and the catalogue column: `field.<key>`. The
 *  key's alphabet needs no escaping. */
export const productFieldInput = (key: string) => `field.${key}`;

/**
 * What is wrong with a declaration, one sentence per problem, in English: the
 * reader is the theme's developer, in a failing test, not the merchant.
 */
export function productFieldProblems(declared: unknown): string[] {
  if (!Array.isArray(declared)) return ['`productFields` must be an array of fields.'];
  const problems: string[] = [];
  if (declared.length > PRODUCT_FIELDS_MAX) problems.push(`${declared.length} fields; ${PRODUCT_FIELDS_MAX} at most.`);
  const seen = new Set<string>();
  declared.forEach((field, index) => {
    const at = `field ${index + 1}`;
    if (!field || typeof field !== 'object') {
      problems.push(`${at} is not an object.`);
      return;
    }
    const { key, label, help, maxLength, format } = field as Record<string, unknown>;
    const name = typeof key === 'string' ? `"${key}"` : at;
    if (typeof key !== 'string' || !KEY.test(key) || key.length > KEY_MAX) {
      problems.push(`${name}: the key must be a lowercase letter, then letters or digits (${KEY_MAX} at most).`);
    } else if (seen.has(key)) {
      problems.push(`${name} is declared twice.`);
    } else {
      seen.add(key);
    }
    if (typeof label !== 'string' || !label.trim() || length(label) > LABEL_MAX) {
      problems.push(`${name}: the label must be a non-empty string of ${LABEL_MAX} characters at most.`);
    }
    if (help !== undefined && (typeof help !== 'string' || length(help) > HELP_MAX)) {
      problems.push(`${name}: the help must be a string of ${HELP_MAX} characters at most.`);
    }
    if (format !== 'text' && format !== 'markdown') problems.push(`${name}: the format must be "text" or "markdown".`);
    if (!Number.isInteger(maxLength) || (maxLength as number) < 1 || (maxLength as number) > PRODUCT_FIELD_MAX_LENGTH) {
      problems.push(`${name}: maxLength must be an integer from 1 to ${PRODUCT_FIELD_MAX_LENGTH}.`);
    }
  });
  return problems;
}

/** The fields that pass, so one bad entry in a theme cannot empty the others.
 *  The suite fails on any problem; a running shop keeps what it can read. */
export function validProductFields(declared: unknown): ThemeProductField[] {
  if (!Array.isArray(declared)) return [];
  const kept: ThemeProductField[] = [];
  for (const field of declared.slice(0, PRODUCT_FIELDS_MAX)) {
    if (productFieldProblems([field]).length > 0) continue;
    if (kept.some((other) => other.key === (field as ThemeProductField).key)) continue;
    kept.push(field as ThemeProductField);
  }
  return kept;
}

/**
 * The stored object, read leniently: a value that is not a string, or a row
 * written by hand that is not an object, reads as nothing rather than breaking
 * the page. A key the theme no longer declares is kept here — the sheet keeps
 * it, as a page keeps the zones of a model it left (ADR 0031) — and simply
 * not shown.
 */
export function readStoredFields(stored: string | null | undefined): Map<string, string> {
  if (!stored) return new Map();
  let parsed: unknown;
  try {
    parsed = JSON.parse(stored);
  } catch {
    return new Map();
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return new Map();
  return new Map(
    Object.entries(parsed as Record<string, unknown>).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1] !== '',
    ),
  );
}

/**
 * The object as it is stored: keys sorted, empty values dropped, NULL for
 * none. One spelling per content, so a save that changes nothing writes the
 * same string and moves no date (migration 0067); `shopctl catalog` writes
 * the same (`serializeFields()` in shopctl/src/catalog/plan.mjs, pinned in
 * test/scripts/catalog.test.mjs).
 */
export function serializeStoredFields(values: ReadonlyMap<string, string>): string | null {
  const entries = [...values].filter(([, value]) => value !== '').sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return entries.length > 0 ? JSON.stringify(Object.fromEntries(entries)) : null;
}

/** A value as it is stored: line endings unified and trimmed, and for a
 *  one-line text every run of breaking whitespace a single space. A no-break
 *  space is kept where it was typed (« 12,5 % vol. »). */
export function normalizeProductFieldValue(format: ThemeProductField['format'], value: string): string {
  return format === 'text' ? oneLine(value) : value.replace(/\r\n?/g, '\n').trim();
}

/**
 * One value, judged: normalized, or the sentence that refuses it. '' is a
 * value — the field emptied. A Markdown field takes no image: the media
 * library would not count it as used (invariant 10), and a sheet is text.
 */
export function judgeProductFieldValue(
  field: ThemeProductField,
  raw: string,
): { value: string } | { error: string } {
  const value = normalizeProductFieldValue(field.format, raw);
  if (length(value) > field.maxLength) {
    return {
      error: t('admin.products.fields.error.tooLong', { libelle: field.label, max: field.maxLength, longueur: length(value) }),
    };
  }
  if (field.format === 'markdown' && markdownHasImage(value)) {
    return { error: t('admin.products.fields.error.image', { libelle: field.label }) };
  }
  return { value };
}

/**
 * The « Fiche technique » of the product form, judged whole before anything is
 * written. Starts from what is stored, so a key the theme no longer declares
 * survives the save, and a field the form did not send is left alone; an
 * emptied field is removed.
 */
export function parseProductFieldsForm(
  form: FormData,
  declared: readonly ThemeProductField[],
  stored: string | null | undefined,
): { fields: string | null } | { error: string } {
  const values = readStoredFields(stored);
  for (const field of declared) {
    const raw = form.get(productFieldInput(field.key));
    if (typeof raw !== 'string') continue;
    const judged = judgeProductFieldValue(field, raw);
    if ('error' in judged) return judged;
    if (judged.value === '') values.delete(field.key);
    else values.set(field.key, judged.value);
  }
  return { fields: serializeStoredFields(values) };
}

/** What the merchant wrote for a field, when the theme still accepts it. A
 *  value stored before the theme lowered its maximum arrives empty rather than
 *  overflowing the layout; the admin form says so. */
export function storedProductField(field: ThemeProductField, values: ReadonlyMap<string, string>): string {
  const value = values.get(field.key) ?? '';
  return length(value) > field.maxLength ? '' : value;
}

/** Whether a stored value is now too long for its field (the admin's notice). */
export function storedProductFieldTooLong(field: ThemeProductField, values: ReadonlyMap<string, string>): boolean {
  return length(values.get(field.key) ?? '') > field.maxLength;
}

/** Every declared key, resolved for the product page. */
export function resolveProductFields(
  declared: readonly ThemeProductField[],
  stored: string | null | undefined,
  { baseUrl = '' }: { baseUrl?: string } = {},
): Record<string, ThemeText> {
  if (declared.length === 0) return {};
  const values = readStoredFields(stored);
  const fields: Record<string, ThemeText> = {};
  for (const field of declared) {
    const text = storedProductField(field, values);
    fields[field.key] = { text, html: field.format === 'markdown' && text ? renderMarkdown(text, { baseUrl }) : null };
  }
  return fields;
}
