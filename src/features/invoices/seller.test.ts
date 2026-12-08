import { describe, expect, it } from 'vitest';
import {
  frenchVatNumber,
  isValidSiren,
  parseSeller,
  parseSellerForm,
  sellerIsComplete,
  sellerLines,
  serializeSeller,
  type SellerForm,
} from './seller';

const FORM: SellerForm = {
  name: 'Marie Durand',
  legalForm: 'EI',
  capital: '',
  line1: '12 rue des Lilas',
  line2: '',
  postal: '35000',
  city: 'Rennes',
  siren: '123 456 782',
  registration: 'RNE',
  vatNumber: '',
};

describe('the SIREN', () => {
  it('takes nine digits whose Luhn key holds', () => {
    expect(isValidSiren('123456782')).toBe(true);
    expect(isValidSiren('732829320')).toBe(true);
  });

  it('refuses a mistyped or swapped digit, and anything but nine digits', () => {
    expect(isValidSiren('123456789')).toBe(false);
    expect(isValidSiren('213456782')).toBe(false);
    expect(isValidSiren('12345678')).toBe(false);
    expect(isValidSiren('12345678A')).toBe(false);
  });

  it('gives the French VAT number its key', () => {
    expect(frenchVatNumber('123456782')).toBe('FR11123456782');
    expect(frenchVatNumber('732829320')).toBe('FR44732829320');
  });
});

describe('the seller form', () => {
  it('stores an entrepreneur individuel without capital, the SIREN without its spaces', () => {
    const result = parseSellerForm({ ...FORM, capital: '1 000 €' });
    expect(result).toEqual({
      ok: true,
      value: {
        name: 'Marie Durand',
        legalForm: 'EI',
        capital: null,
        address: { line1: '12 rue des Lilas', line2: null, postal: '35000', city: 'Rennes', country: 'FR' },
        siren: '123456782',
        registration: 'RNE',
        vatNumber: null,
      },
    });
  });

  it('keeps a company’s form and capital', () => {
    const result = parseSellerForm({ ...FORM, name: 'Atelier Durand', legalForm: 'SAS', capital: '5 000 €', registration: 'RCS Rennes' });
    expect(result.ok && result.value).toMatchObject({ legalForm: 'SAS', capital: '5 000 €' });
  });

  it('takes the VAT number the SIREN gives, and only that one', () => {
    expect(parseSellerForm({ ...FORM, vatNumber: 'fr 11 123456782' })).toMatchObject({ ok: true, value: { vatNumber: 'FR11123456782' } });
    expect(parseSellerForm({ ...FORM, vatNumber: 'FR44732829320' })).toEqual({ ok: false, error: 'admin.settings.invoicing.error.vatNumber' });
  });

  it('says which field is missing or wrong', () => {
    expect(parseSellerForm({ ...FORM, name: ' ' })).toEqual({ ok: false, error: 'admin.settings.invoicing.error.name' });
    expect(parseSellerForm({ ...FORM, legalForm: '' })).toEqual({ ok: false, error: 'admin.settings.invoicing.error.legalForm' });
    expect(parseSellerForm({ ...FORM, city: '' })).toEqual({ ok: false, error: 'admin.settings.invoicing.error.address' });
    expect(parseSellerForm({ ...FORM, postal: '3500' })).toEqual({ ok: false, error: 'admin.settings.invoicing.error.address' });
    expect(parseSellerForm({ ...FORM, siren: '123456789' })).toEqual({ ok: false, error: 'admin.settings.invoicing.error.siren' });
    expect(parseSellerForm({ ...FORM, registration: '' })).toEqual({ ok: false, error: 'admin.settings.invoicing.error.registration' });
  });
});

describe('the stored identity', () => {
  const stored = parseSellerForm(FORM);
  if (!stored.ok) throw new Error('fixture');

  it('reads back what it stored, and is complete', () => {
    const read = parseSeller(serializeSeller(stored.value));
    expect(read).toEqual(stored.value);
    expect(sellerIsComplete(read)).toBe(true);
  });

  it('reads nothing from nothing, and an incomplete identity is not complete', () => {
    expect(parseSeller(null)).toBeNull();
    expect(parseSeller('not json')).toBeNull();
    expect(sellerIsComplete(parseSeller('{"name":"Marie"}'))).toBe(false);
    expect(sellerIsComplete(null)).toBe(false);
  });

  it('prints « EI » after an individual’s name, the form and capital under a company’s', () => {
    expect(sellerLines(stored.value)).toEqual([
      'Marie Durand EI',
      '12 rue des Lilas',
      '35000 Rennes',
      'SIREN 123456782 – RNE',
    ]);
    expect(
      sellerLines({ ...stored.value, name: 'Atelier Durand', legalForm: 'SAS', capital: '5 000 €', vatNumber: 'FR11123456782' }),
    ).toEqual(['Atelier Durand', 'SAS au capital de 5 000 €', '12 rue des Lilas', '35000 Rennes', 'SIREN 123456782 – RNE', 'N° TVA FR11123456782']);
  });
});
