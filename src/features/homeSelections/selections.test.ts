import { describe, expect, it } from 'vitest';
import {
  HOME_SELECTION_LIMIT_MAX,
  HOME_SELECTION_TITLE_MAX,
  homeSelectionChoice,
  homeSelectionInput,
  homeSelectionProblems,
  homeSelectionSourceValue,
  parseHomeSelectionsForm,
  resolveHomeSelections,
  validHomeSelections,
  type HomeSelectionRow,
} from './selections.ts';
import type { ProductCardModel, ThemeHomeSelection } from '../storefront/models.ts';

const declared: ThemeHomeSelection[] = [
  { key: 'coffrets', label: 'Coffrets', limit: 2 },
  { key: 'pieces', label: 'Pièces uniques', help: 'Une catégorie.', limit: 8 },
];

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
};

const row = (fields: Partial<HomeSelectionRow>): HomeSelectionRow => ({
  key: 'coffrets',
  tag: null,
  category_id: null,
  sort: 'newest',
  title: null,
  category_name: null,
  category_slug: null,
  category_visible: 0,
  ...fields,
});

const card = (id: string) => ({ id, name: id }) as unknown as ProductCardModel;

describe('a theme’s home selections', () => {
  it('accepts up to four rows of up to twelve products', () => {
    expect(homeSelectionProblems(declared)).toEqual([]);
    expect(homeSelectionProblems([])).toEqual([]);
  });

  it('names every problem for the theme’s developer', () => {
    const problems = homeSelectionProblems([
      { key: 'Coffrets', label: 'Coffrets', limit: 4 },
      { key: 'pieces', label: '', limit: 4 },
      { key: 'pieces', label: 'Encore', limit: HOME_SELECTION_LIMIT_MAX + 1 },
      { key: 'aide', label: 'Aide', help: 3, limit: 1 },
      'rangée',
    ]);
    expect(problems).toEqual([
      '5 selections; 4 at most.',
      '"Coffrets": the key must be a lowercase letter, then letters or digits (40 at most).',
      '"pieces": the label must be a non-empty string of 80 characters at most.',
      '"pieces" is declared twice.',
      `"pieces": limit must be an integer from 1 to ${HOME_SELECTION_LIMIT_MAX}.`,
      '"aide": the help must be a string of 300 characters at most.',
      'selection 5 is not an object.',
    ]);
    expect(homeSelectionProblems({})).toEqual(['`homeSelections` must be an array of selections.']);
  });

  it('keeps the valid rows, four at most, so one bad entry empties nothing else', () => {
    const rows = Array.from({ length: 6 }, (_, i) => ({ key: `r${i}`, label: `R${i}`, limit: 1 }));
    expect(validHomeSelections([{ key: 'x', label: '', limit: 1 }, ...rows]).map((r) => r.key)).toEqual([
      'r0',
      'r1',
      'r2',
      'r3',
    ]);
    expect(validHomeSelections(undefined)).toEqual([]);
  });
});

describe('the merchant’s choices', () => {
  const categories = new Set([3, 7]);

  it('reads a tag, a category with its order, a title, and an empty row', () => {
    const parsed = parseHomeSelectionsForm(
      form({
        [homeSelectionInput('coffrets', 'source')]: 'tag:coffret-noel',
        [homeSelectionInput('coffrets', 'sort')]: 'category',
        [homeSelectionInput('coffrets', 'title')]: '  Coffrets de Noël ',
        [homeSelectionInput('pieces', 'source')]: 'category:7',
        [homeSelectionInput('pieces', 'sort')]: 'category',
      }),
      declared,
      categories,
    );
    expect(parsed).toEqual({
      writes: [
        // A tag has no order of its own: newest first, whatever was posted.
        // Trimmed, its no-break space kept (`oneLine`, features/i18n/spaces.ts).
        { key: 'coffrets', choice: { tag: 'coffret-noel', categoryId: null, sort: 'newest', title: 'Coffrets\u00a0de Noël' } },
        { key: 'pieces', choice: { tag: null, categoryId: 7, sort: 'category', title: null } },
      ],
    });
    expect(parseHomeSelectionsForm(form({}), declared, categories)).toEqual({
      writes: [
        { key: 'coffrets', choice: null },
        { key: 'pieces', choice: null },
      ],
    });
  });

  it('refuses the whole form for a source that names nothing, or a title too long', () => {
    for (const source of ['category:9', 'category:abc', 'tag:Noël', 'page:3']) {
      const parsed = parseHomeSelectionsForm(form({ [homeSelectionInput('pieces', 'source')]: source }), declared, categories);
      expect(parsed).toEqual({
        error: 'La rangée « Pièces uniques » désigne une catégorie ou une étiquette qui n’existe pas. Rien n’a été enregistré.',
      });
    }
    const parsed = parseHomeSelectionsForm(
      form({
        [homeSelectionInput('coffrets', 'source')]: 'category:3',
        [homeSelectionInput('coffrets', 'title')]: 'x'.repeat(HOME_SELECTION_TITLE_MAX + 1),
      }),
      declared,
      categories,
    );
    expect('error' in parsed && parsed.error).toContain('« Coffrets »');
  });

  it('spells a stored row back for the form', () => {
    expect(homeSelectionSourceValue(homeSelectionChoice(row({ category_id: 7, sort: 'category' })))).toBe('category:7');
    expect(homeSelectionSourceValue(homeSelectionChoice(row({ tag: 'nouveau' })))).toBe('tag:nouveau');
    expect(homeSelectionSourceValue(homeSelectionChoice(undefined))).toBe('');
    expect(homeSelectionChoice(row({ category_id: 7, sort: 'odd' }))?.sort).toBe('newest');
  });
});

describe('the rows the home receives', () => {
  it('has every declared key, an unfilled row with no products', () => {
    const resolved = resolveHomeSelections(declared, [], new Map([['coffrets', [card('a')]]]));
    expect(resolved).toEqual({
      coffrets: { title: 'Coffrets', href: null, products: [] },
      pieces: { title: 'Pièces uniques', href: null, products: [] },
    });
  });

  it('titles a row by the merchant, else its category, else the label, and cuts it to its limit', () => {
    const resolved = resolveHomeSelections(
      declared,
      [
        row({ key: 'coffrets', category_id: 3, category_name: 'Coffrets cadeaux', category_slug: 'coffrets', category_visible: 1 }),
        row({ key: 'pieces', tag: 'unique', title: 'Une seule fois' }),
      ],
      new Map([
        ['coffrets', [card('a'), card('b'), card('c')]],
        ['pieces', [card('d')]],
      ]),
    );
    expect(resolved.coffrets.title).toBe('Coffrets cadeaux');
    expect(resolved.coffrets.href).toBe('/categories/coffrets');
    expect(resolved.coffrets.products.map((p) => p.id)).toEqual(['a', 'b']);
    expect(resolved.pieces).toEqual({ title: 'Une seule fois', href: null, products: [card('d')] });
  });

  it('gives a hidden category no link and none of its name', () => {
    const resolved = resolveHomeSelections(
      declared,
      [row({ key: 'coffrets', category_id: 3, category_name: 'Secret', category_slug: 'secret', category_visible: 0 })],
      new Map(),
    );
    expect(resolved.coffrets).toEqual({ title: 'Coffrets', href: null, products: [] });
  });
});
