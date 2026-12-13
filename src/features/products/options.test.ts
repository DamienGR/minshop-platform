import { describe, expect, it } from 'vitest';
import {
  chosenVariant,
  axisValues,
  composeVariantLabel,
  findVariantByValues,
  missingCombinations,
  parseOptionValues,
  productAxes,
  sameValue,
  swatchAxis,
  swatches,
  variantValues,
  OPTION_VALUES_MAX,
} from './options';

const v = (option1: string, option2: string | null = null, extra: Record<string, unknown> = {}) => ({
  label: composeVariantLabel(option1, option2),
  option1,
  option2,
  ...extra,
});

describe('a variant’s label (ADR 0041)', () => {
  it('is composed of its values in the axes’ order', () => {
    expect(composeVariantLabel('M', 'Bleu')).toBe('M · Bleu');
    expect(composeVariantLabel(' M ', '  ')).toBe('M');
    expect(composeVariantLabel('S')).toBe('S');
  });

  it('reads a row an older core wrote as its first value', () => {
    expect(variantValues({ label: 'Grand', option1: null, option2: null })).toEqual(['Grand', null]);
    expect(variantValues({ label: 'M · Bleu', option1: 'M', option2: 'Bleu' })).toEqual(['M', 'Bleu']);
  });

  it('matches values case and spaces aside, accents not', () => {
    expect(sameValue(' bleu ', 'Bleu')).toBe(true);
    expect(sameValue('Été', 'ete')).toBe(false);
  });
});

describe('the axes of a product', () => {
  const tee = [v('S', 'Bleu'), v('M', 'Bleu'), v('S', 'Rouge'), v('M', 'Rouge')];

  it('lists each axis’s values once, in the variants’ order', () => {
    expect(axisValues(tee, 1)).toEqual(['S', 'M']);
    expect(axisValues(tee, 2)).toEqual(['Bleu', 'Rouge']);
  });

  it('shows the second axis only once it is named and has values', () => {
    expect(productAxes({ first: 'Taille', second: 'Couleur' }, tee)).toEqual([
      { position: 1, name: 'Taille', values: ['S', 'M'] },
      { position: 2, name: 'Couleur', values: ['Bleu', 'Rouge'] },
    ]);
    expect(productAxes({ first: 'Taille', second: null }, tee).map((a) => a.position)).toEqual([1]);
    expect(productAxes({ first: 'Taille', second: 'Couleur' }, [v('S'), v('M')]).map((a) => a.position)).toEqual([1]);
    expect(productAxes({ first: null, second: null }, [v('S')])).toEqual([{ position: 1, name: '', values: ['S'] }]);
    expect(productAxes({ first: 'Taille', second: 'Couleur' }, [])).toEqual([]);
  });

  it('finds the variant a posted pair names', () => {
    expect(findVariantByValues(tee, 'm', 'ROUGE')).toBe(tee[3]);
    expect(findVariantByValues(tee, 'M', null)).toBeNull();
    expect(findVariantByValues(tee, 'XL', 'Bleu')).toBeNull();
    expect(findVariantByValues(tee, '', 'Bleu')).toBeNull();
    // One axis: a stray second value changes nothing.
    const sizes = [v('S'), v('M')];
    expect(findVariantByValues(sizes, 'M', 'Bleu')).toBe(sizes[1]);
  });
});

describe('the generator', () => {
  it('reads the values typed for an axis', () => {
    expect(parseOptionValues('S, M ;L\nM, xl  ')).toEqual({ values: ['S', 'M', 'L', 'xl'] });
    expect(parseOptionValues('  ')).toEqual({ values: [] });
    expect(parseOptionValues('x'.repeat(61))).toEqual({ error: 'too_long' });
    expect(parseOptionValues(Array.from({ length: OPTION_VALUES_MAX + 1 }, (_, i) => `T${i}`).join(','))).toEqual({
      error: 'too_many',
    });
  });

  it('adds the combinations the product lacks, first axis outer', () => {
    expect(missingCombinations([v('S', 'Bleu')], ['S', 'M'], ['Bleu', 'Rouge'])).toEqual([
      ['S', 'Rouge'],
      ['M', 'Bleu'],
      ['M', 'Rouge'],
    ]);
    expect(missingCombinations([v('S')], ['s', 'M'], [])).toEqual([['M', null]]);
    // Moving to two axes: the one-axis rows are not combinations of them.
    expect(missingCombinations([v('S')], ['S'], ['Bleu'])).toEqual([['S', 'Bleu']]);
  });
});

describe('a card’s swatches (ADR 0041, point 7)', () => {
  const photo = (option1: string, option2: string | null, image: string | null, inStock = true) => ({
    ...v(option1, option2),
    image,
    inStock,
  });

  it('stand for the axis whose values carry photos', () => {
    const tee = [
      photo('S', 'Bleu', 'bleu.jpg'),
      photo('M', 'Bleu', 'bleu.jpg', false),
      photo('S', 'Rouge', 'rouge.jpg', false),
      photo('M', 'Rouge', 'rouge.jpg', false),
    ];
    expect(swatchAxis(tee)).toBe(2);
    expect(swatches(tee, 2)).toEqual([
      { label: 'Bleu', inStock: true, image: 'bleu.jpg' },
      { label: 'Rouge', inStock: false, image: 'rouge.jpg' },
    ]);
  });

  it('fall back on the first axis', () => {
    expect(swatchAxis([photo('S', 'Bleu', null), photo('M', 'Bleu', null)])).toBe(1);
    expect(swatchAxis([photo('Or', 'S', 'or.jpg'), photo('Or', 'M', 'or.jpg'), photo('Argent', 'S', 'argent.jpg')])).toBe(1);
    expect(swatchAxis([photo('S', null, 'a.jpg'), photo('M', null, null)])).toBe(1);
  });

  it('keep one per value on a one-axis product, as before', () => {
    expect(swatches([photo('S', null, null), photo('M', null, 'm.jpg')], 1)).toEqual([
      { label: 'S', inStock: true, image: null },
      { label: 'M', inStock: true, image: 'm.jpg' },
    ]);
  });
});

describe('chosenVariant', () => {
  const rows = [
    { public_id: 'var_a', label: 'S · Bleu', option1: 'S', option2: 'Bleu' },
    { public_id: 'var_b', label: 'M · Bleu', option1: 'M', option2: 'Bleu' },
  ];

  it('reads the two values a two-axis page posts, case aside', () => {
    expect(chosenVariant(rows, { variantId: null, option1: 'm', option2: 'BLEU' })?.public_id).toBe('var_b');
  });

  it('lets the values win over a variant id they cannot have moved', () => {
    expect(chosenVariant(rows, { variantId: 'var_a', option1: 'M', option2: 'Bleu' })?.public_id).toBe('var_b');
  });

  it('reads the variant id of a one-axis page, and nothing absent', () => {
    expect(chosenVariant(rows, { variantId: 'var_a' })?.public_id).toBe('var_a');
    expect(chosenVariant(rows, { variantId: null, option1: 'XL', option2: 'Bleu' })).toBeNull();
    expect(chosenVariant(rows, { variantId: 'var_z' })).toBeNull();
  });
});
