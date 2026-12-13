import type { HomeSelectionModel, ProductCardModel, ThemeHomeSelection } from '../storefront/models.ts';
import { t } from '../i18n/index.ts';
import { oneLine } from '../i18n/spaces.ts';

/**
 * The home's selections (ticket #313): rows of products a theme declares in an
 * optional `selections.ts`, which the merchant fills in Admin → Textes du
 * thème with a category or a tag, stored in `home_selections` (migration
 * 0074) and read by the catalogue's batch on the home only.
 *
 * Pure: the declaration, the stored rows and the form arrive as arguments, so
 * the suite holds every theme on disk to the rules the admin applies
 * (test/storefront/homeSelections.test.ts).
 */

/** A home with more rows than this is a catalogue, which it already has. */
export const HOME_SELECTIONS_MAX = 4;
/** A row with more products than this is a page, which a category has. */
export const HOME_SELECTION_LIMIT_MAX = 12;
/** The merchant's title for a row. */
export const HOME_SELECTION_TITLE_MAX = 80;

export type HomeSelectionSort = 'newest' | 'category';

/** The key names form fields: letters and digits, as for the sheet's fields. */
const KEY = /^[a-z][a-zA-Z0-9]*$/;
const KEY_MAX = 40;
const LABEL_MAX = 80;
const HELP_MAX = 300;
/** A tag as `readTags()` keeps it (ticket #159). */
const TAG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const length = (value: string) => [...value].length;

/** One form field of one row: `selection.<key>.source`, `.sort`, `.title`. */
export const homeSelectionInput = (key: string, part: 'source' | 'sort' | 'title') => `selection.${key}.${part}`;

/**
 * What is wrong with a declaration, one sentence per problem, in English: the
 * reader is the theme's developer, in a failing test, not the merchant.
 */
export function homeSelectionProblems(declared: unknown): string[] {
  if (!Array.isArray(declared)) return ['`homeSelections` must be an array of selections.'];
  const problems: string[] = [];
  if (declared.length > HOME_SELECTIONS_MAX) {
    problems.push(`${declared.length} selections; ${HOME_SELECTIONS_MAX} at most.`);
  }
  const seen = new Set<string>();
  declared.forEach((selection, index) => {
    const at = `selection ${index + 1}`;
    if (!selection || typeof selection !== 'object') {
      problems.push(`${at} is not an object.`);
      return;
    }
    const { key, label, help, limit } = selection as Record<string, unknown>;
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
    if (!Number.isInteger(limit) || (limit as number) < 1 || (limit as number) > HOME_SELECTION_LIMIT_MAX) {
      problems.push(`${name}: limit must be an integer from 1 to ${HOME_SELECTION_LIMIT_MAX}.`);
    }
  });
  return problems;
}

/** The selections that pass, the first four at most, so one bad entry cannot
 *  empty the others. The suite fails on any problem; a shop keeps what it can. */
export function validHomeSelections(declared: unknown): ThemeHomeSelection[] {
  if (!Array.isArray(declared)) return [];
  const kept: ThemeHomeSelection[] = [];
  for (const selection of declared) {
    if (kept.length === HOME_SELECTIONS_MAX) break;
    if (homeSelectionProblems([selection]).length > 0) continue;
    if (kept.some((other) => other.key === (selection as ThemeHomeSelection).key)) continue;
    kept.push(selection as ThemeHomeSelection);
  }
  return kept;
}

/** What the merchant chose for one row: a category or a tag, never both. */
export interface HomeSelectionChoice {
  tag: string | null;
  categoryId: number | null;
  sort: HomeSelectionSort;
  title: string | null;
}

/** One write of a save: the choice, or null to clear the row. */
export interface HomeSelectionWrite {
  key: string;
  choice: HomeSelectionChoice | null;
}

/** A source as the form's select spells it: `category:<id>` or `tag:<slug>`. */
export function homeSelectionSourceValue(choice: Pick<HomeSelectionChoice, 'tag' | 'categoryId'> | null): string {
  if (choice?.categoryId != null) return `category:${choice.categoryId}`;
  if (choice?.tag) return `tag:${choice.tag}`;
  return '';
}

/**
 * The form, judged whole before anything is written: a save is all the rows
 * or none. `categoryIds` are the categories that exist (hidden ones included:
 * a row may wait for its category to be shown).
 */
export function parseHomeSelectionsForm(
  form: FormData,
  declared: readonly ThemeHomeSelection[],
  categoryIds: ReadonlySet<number>,
): { writes: HomeSelectionWrite[] } | { error: string } {
  const writes: HomeSelectionWrite[] = [];
  for (const selection of declared) {
    const source = String(form.get(homeSelectionInput(selection.key, 'source')) ?? '').trim();
    if (!source) {
      writes.push({ key: selection.key, choice: null });
      continue;
    }
    const [kind, ...rest] = source.split(':');
    const value = rest.join(':');
    let tag: string | null = null;
    let categoryId: number | null = null;
    if (kind === 'tag' && TAG.test(value)) {
      tag = value;
    } else if (kind === 'category' && /^[1-9][0-9]*$/.test(value) && categoryIds.has(Number(value))) {
      categoryId = Number(value);
    } else {
      return { error: t('admin.homeSelections.error.source', { rangee: selection.label }) };
    }
    // The category's order exists only for a category; a tag lists newest first.
    const sort: HomeSelectionSort =
      categoryId !== null && form.get(homeSelectionInput(selection.key, 'sort')) === 'category' ? 'category' : 'newest';
    const title = oneLine(String(form.get(homeSelectionInput(selection.key, 'title')) ?? '')).trim();
    if (length(title) > HOME_SELECTION_TITLE_MAX) {
      return {
        error: t('admin.homeSelections.error.title', { rangee: selection.label, max: HOME_SELECTION_TITLE_MAX }),
      };
    }
    writes.push({ key: selection.key, choice: { tag, categoryId, sort, title: title || null } });
  }
  return { writes };
}

/** A stored row with the category it names, as the home's batch reads it. */
export interface HomeSelectionRow {
  key: string;
  tag: string | null;
  category_id: number | null;
  sort: string;
  title: string | null;
  category_name: string | null;
  category_slug: string | null;
  /** 1 when the category exists and a visitor can see it (ticket #240). */
  category_visible: number;
}

/** A stored row back as the admin's choice. */
export function homeSelectionChoice(row: HomeSelectionRow | undefined): HomeSelectionChoice | null {
  if (!row || (row.tag === null && row.category_id === null)) return null;
  return {
    tag: row.tag,
    categoryId: row.category_id,
    sort: row.sort === 'category' ? 'category' : 'newest',
    title: row.title,
  };
}

/**
 * Every declared row, by key, as the home receives it: the merchant's title,
 * else the category's name, else the theme's label; the category's page for a
 * « Tout voir » link (none for a tag: no page lists one); and the products the
 * batch read, cut to the row's limit. A row the merchant left empty, or whose
 * category is hidden, arrives with no products, and the theme draws nothing.
 */
export function resolveHomeSelections(
  declared: readonly ThemeHomeSelection[],
  rows: readonly HomeSelectionRow[],
  products: ReadonlyMap<string, ProductCardModel[]>,
): Record<string, HomeSelectionModel> {
  const byKey = new Map(rows.map((row) => [row.key, row]));
  const resolved: Record<string, HomeSelectionModel> = {};
  for (const selection of declared) {
    const row = byKey.get(selection.key);
    const visibleCategory = row?.category_id != null && row.category_visible === 1 ? row : null;
    resolved[selection.key] = {
      title: row?.title || visibleCategory?.category_name || selection.label,
      href: visibleCategory?.category_slug ? `/categories/${encodeURIComponent(visibleCategory.category_slug)}` : null,
      products: row ? (products.get(selection.key) ?? []).slice(0, selection.limit) : [],
    };
  }
  return resolved;
}
