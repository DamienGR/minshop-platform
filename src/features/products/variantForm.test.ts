import { describe, expect, it } from 'vitest';
import { effectiveSecond, readVariantOptionForm, variantOptionsProblem } from './variantForm';

/** The editor's form: rows as [option1, option2], a blank row last, as the page posts it. */
function form(rows: Array<[string, string]>, fields: Record<string, string> = {}, opts: { second?: boolean } = {}) {
  const data = new FormData();
  data.set('variant_group_label', 'Taille');
  if (opts.second !== false) data.set('variant_group2_label', 'Couleur');
  for (const [option1, option2] of [...rows, ['', ''] as [string, string]]) {
    data.append('v_id', '');
    data.append('v_label', option1);
    if (opts.second !== false) data.append('v_option2', option2);
    data.append('v_image_scope', '');
  }
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
}

describe('readVariantOptionForm', () => {
  it('reads the axes, the rows and the generator', () => {
    const read = readVariantOptionForm(form([['M', 'Bleu']], { gen_values1: 'S, M', gen_values2: 'Bleu ; Rouge' }));
    expect(read.first).toBe('Taille');
    expect(read.second).toBe('Couleur');
    expect(read.rows[0]).toMatchObject({ option1: 'M', option2: 'Bleu', removed: false, photoScope: null });
    expect(read.generate).toEqual({ values1: ['S', 'M'], values2: ['Bleu', 'Rouge'] });
  });

  it('tells a form opened before the second axis from one that clears it', () => {
    const before = readVariantOptionForm(form([['M', '']], {}, { second: false }));
    expect(before.second).toBeUndefined();
    expect(before.rows[0]!.option2).toBeUndefined();
    expect(effectiveSecond(before, before.rows[0]!, 'Bleu')).toBe('Bleu');
    const cleared = readVariantOptionForm(form([['M', 'Bleu']], { variant_group2_label: '' }));
    expect(cleared.second).toBeNull();
    expect(effectiveSecond(cleared, cleared.rows[0]!, 'Bleu')).toBeNull();
  });
});

describe('variantOptionsProblem', () => {
  it('passes distinct combinations', () => {
    expect(variantOptionsProblem(readVariantOptionForm(form([['M', 'Bleu'], ['M', 'Rouge'], ['L', 'Bleu']])))).toBeNull();
  });

  it('refuses two rows with the same values, case and spacing aside', () => {
    const problem = variantOptionsProblem(readVariantOptionForm(form([['M', 'Bleu'], ['m', ' bleu ']])));
    expect(problem).toContain('M · Bleu');
  });

  it('keeps accents apart: « Écru » is not « Ecru »', () => {
    expect(variantOptionsProblem(readVariantOptionForm(form([['M', 'Écru'], ['M', 'Ecru']])))).toBeNull();
  });

  it('refuses a generator without the first values or an axis name', () => {
    expect(variantOptionsProblem(readVariantOptionForm(form([], { gen_values2: 'Bleu' })))).toMatch(/premier choix/);
    expect(
      variantOptionsProblem(readVariantOptionForm(form([], { variant_group2_label: '', gen_values1: 'S', gen_values2: 'Bleu' }))),
    ).toMatch(/second choix/);
  });

  it('refuses more combinations than a product holds', () => {
    const thirty = Array.from({ length: 30 }, (_, i) => `T${i + 1}`).join(', ');
    expect(variantOptionsProblem(readVariantOptionForm(form([], { gen_values1: thirty, gen_values2: 'A, B, C, D, E' })))).toMatch(
      /120/,
    );
    expect(variantOptionsProblem(readVariantOptionForm(form([], { gen_values1: thirty, gen_values2: 'A, B, C, D' })))).toBeNull();
  });

  it('refuses a value past its length', () => {
    expect(variantOptionsProblem(readVariantOptionForm(form([['x'.repeat(61), '']])))).toMatch(/60/);
  });
});
