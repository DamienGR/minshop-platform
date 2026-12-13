import { describe, expect, it } from 'vitest';
import type { ThemeProductField } from '../storefront/models';
import {
  PRODUCT_FIELD_MAX_LENGTH,
  PRODUCT_FIELDS_MAX,
  judgeProductFieldValue,
  normalizeProductFieldValue,
  parseProductFieldsForm,
  productFieldInput,
  productFieldProblems,
  readStoredFields,
  resolveProductFields,
  serializeStoredFields,
  storedProductFieldTooLong,
  validProductFields,
} from './fields';

const dimensions: ThemeProductField = { key: 'dimensions', label: 'Dimensions', format: 'text', maxLength: 20 };
const allergens: ThemeProductField = { key: 'allergenes', label: 'Allergènes', format: 'markdown', maxLength: 200 };
const declared = [dimensions, allergens];

const form = (entries: Record<string, string>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(entries)) data.set(name, value);
  return data;
};

describe('a theme’s declaration', () => {
  it('accepts a well-formed one', () => {
    expect(productFieldProblems(declared)).toEqual([]);
    expect(productFieldProblems([])).toEqual([]);
    expect(productFieldProblems([{ ...dimensions, help: 'En centimètres.' }])).toEqual([]);
  });

  it('says what is wrong, field by field', () => {
    expect(productFieldProblems({})).toEqual(['`productFields` must be an array of fields.']);
    expect(productFieldProblems([null])).toEqual(['field 1 is not an object.']);
    // The key is a CSV column too: letters and digits, nothing else.
    for (const key of ['Dimensions', 'dim-ensions', 'dim.x', '1dim', '', 'a'.repeat(41)]) {
      expect(productFieldProblems([{ ...dimensions, key }])[0]).toMatch(/the key must be/);
    }
    expect(productFieldProblems([dimensions, dimensions])).toEqual(['"dimensions" is declared twice.']);
    expect(productFieldProblems([{ ...dimensions, label: ' ' }])[0]).toMatch(/label/);
    expect(productFieldProblems([{ ...dimensions, help: 3 }])[0]).toMatch(/help/);
    expect(productFieldProblems([{ ...dimensions, format: 'html' }])[0]).toMatch(/format/);
    expect(productFieldProblems([{ ...dimensions, maxLength: 0 }])[0]).toMatch(/maxLength/);
    expect(productFieldProblems([{ ...dimensions, maxLength: PRODUCT_FIELD_MAX_LENGTH + 1 }])[0]).toMatch(/maxLength/);
    const many = Array.from({ length: PRODUCT_FIELDS_MAX + 1 }, (_, i) => ({ ...dimensions, key: `f${i}` }));
    expect(productFieldProblems(many)).toEqual([`${PRODUCT_FIELDS_MAX + 1} fields; ${PRODUCT_FIELDS_MAX} at most.`]);
  });

  it('keeps the fields that pass, so one bad entry cannot empty the sheet', () => {
    expect(validProductFields([dimensions, { key: 'x-y' }, dimensions, allergens])).toEqual(declared);
    expect(validProductFields(undefined)).toEqual([]);
  });

  it('names the form field and the catalogue column the same way', () => {
    expect(productFieldInput('dimensions')).toBe('field.dimensions');
  });
});

describe('the stored sheet', () => {
  it('reads leniently: a bad row is an empty sheet, not a broken page', () => {
    expect(readStoredFields(null)).toEqual(new Map());
    expect(readStoredFields('{oops')).toEqual(new Map());
    expect(readStoredFields('["a"]')).toEqual(new Map());
    expect(readStoredFields('{"a":"1","b":2,"c":""}')).toEqual(new Map([['a', '1']]));
  });

  it('is written one way per content: keys sorted, empties dropped, NULL for none', () => {
    expect(serializeStoredFields(new Map([['z', '1'], ['a', '2'], ['m', '']]))).toBe('{"a":"2","z":"1"}');
    expect(serializeStoredFields(new Map())).toBeNull();
    expect(serializeStoredFields(new Map([['a', '']]))).toBeNull();
  });
});

describe('a value', () => {
  it('is normalized as it is stored', () => {
    expect(normalizeProductFieldValue('text', '  32 ×\n 24\tcm ')).toBe('32 × 24 cm');
    // A no-break space typed the French way stays.
    expect(normalizeProductFieldValue('text', '12,5 % vol.')).toBe('12,5 % vol.');
    expect(normalizeProductFieldValue('markdown', '\r\n- lait\r\n- œuf\r\n\r\n')).toBe('- lait\n- œuf');
  });

  it('is refused when too long, counted in characters', () => {
    expect(judgeProductFieldValue(dimensions, '🙂'.repeat(20))).toEqual({ value: '🙂'.repeat(20) });
    // The catalog's narrow no-break spaces, folded so the sentence reads here.
    const refused = judgeProductFieldValue(dimensions, 'x'.repeat(21));
    expect('error' in refused && refused.error.replaceAll(' ', ' ')).toBe(
      '« Dimensions » est trop long : 21 caractères pour 20 au plus. Rien n’a été enregistré.',
    );
  });

  it('takes no image in a Markdown field', () => {
    expect(judgeProductFieldValue(allergens, '![lait](/images/lait.jpg)')).toHaveProperty('error');
    expect(judgeProductFieldValue(allergens, '![x](https://example.com/x.png)')).toHaveProperty('error');
    // Written inside code, it is text.
    expect(judgeProductFieldValue(allergens, '`![x](y)`')).toEqual({ value: '`![x](y)`' });
  });
});

describe('the form', () => {
  it('writes what the merchant typed, and removes an emptied field', () => {
    expect(parseProductFieldsForm(form({ 'field.dimensions': ' 32 × 24 cm ', 'field.allergenes': '' }), declared, null)).toEqual({
      fields: '{"dimensions":"32 × 24 cm"}',
    });
    expect(
      parseProductFieldsForm(form({ 'field.dimensions': '', 'field.allergenes': '' }), declared, '{"dimensions":"1 m"}'),
    ).toEqual({ fields: null });
  });

  it('keeps a key the theme no longer declares, and a field the form did not send', () => {
    const stored = JSON.stringify({ ancien: 'gardé', allergenes: 'Lait' });
    expect(parseProductFieldsForm(form({ 'field.dimensions': '1 m' }), declared, stored)).toEqual({
      fields: '{"allergenes":"Lait","ancien":"gardé","dimensions":"1 m"}',
    });
    // An undeclared field posted anyway is not read.
    expect(parseProductFieldsForm(form({ 'field.ancien': 'remplacé' }), declared, stored)).toEqual({
      fields: '{"allergenes":"Lait","ancien":"gardé"}',
    });
  });

  it('refuses the whole sheet on one bad value', () => {
    expect(parseProductFieldsForm(form({ 'field.dimensions': 'x'.repeat(21) }), declared, null)).toHaveProperty('error');
  });
});

describe('the product page’s fields', () => {
  it('holds every declared key, empty where nothing is written', () => {
    expect(resolveProductFields(declared, '{"allergenes":"Contient du **lait**."}')).toEqual({
      dimensions: { text: '', html: null },
      allergenes: { text: 'Contient du **lait**.', html: '<p>Contient du <strong>lait</strong>.</p>\n' },
    });
    expect(resolveProductFields([], '{"dimensions":"1 m"}')).toEqual({});
  });

  it('renders Markdown without HTML', () => {
    const fields = resolveProductFields(declared, JSON.stringify({ allergenes: '<script>x</script> [x](javascript:alert(1))' }));
    expect(fields.allergenes.html).not.toMatch(/<script>|href="javascript/);
  });

  it('leaves out a value the theme’s maximum has since outgrown, and says so to the admin', () => {
    const stored = JSON.stringify({ dimensions: 'x'.repeat(30) });
    expect(resolveProductFields(declared, stored).dimensions).toEqual({ text: '', html: null });
    expect(storedProductFieldTooLong(dimensions, readStoredFields(stored))).toBe(true);
    expect(storedProductFieldTooLong(allergens, readStoredFields(stored))).toBe(false);
  });
});
