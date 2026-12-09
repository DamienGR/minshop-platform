import { describe, expect, it } from 'vitest';
import { BILL_FIELDS, BILL_OTHER_FIELD, billingAddressOf, carriedBillingFields, readBillingDraft } from './billing';

const posted = (values: Record<string, string>) => (name: string) => values[name] ?? '';

const COMPLETE = {
  [BILL_OTHER_FIELD]: 'on',
  [BILL_FIELDS.name]: '  Atelier Durand SARL ',
  [BILL_FIELDS.line1]: '12 rue des Lices',
  [BILL_FIELDS.postal]: '35000',
  [BILL_FIELDS.city]: 'Rennes',
  [BILL_FIELDS.country]: 'fr',
};

describe('the billing address /checkout asks for', () => {
  it('makes an address of a complete draft, trimmed, the country in capitals', () => {
    const draft = readBillingDraft(posted(COMPLETE));
    expect(draft.other).toBe(true);
    expect(billingAddressOf(draft)).toEqual({
      name: 'Atelier Durand SARL',
      line1: '12 rue des Lices',
      line2: null,
      city: 'Rennes',
      state: null,
      postal: '35000',
      country: 'FR',
    });
  });

  it('makes none while a required part is missing, or the country is not one', () => {
    expect(billingAddressOf(readBillingDraft(posted({ ...COMPLETE, [BILL_FIELDS.city]: ' ' })))).toBeNull();
    expect(billingAddressOf(readBillingDraft(posted({ ...COMPLETE, [BILL_FIELDS.country]: 'ZZ' })))).toBeNull();
  });

  it('reads the box unticked when it is not posted', () => {
    expect(readBillingDraft(posted({})).other).toBe(false);
  });

  it('carries a ticked draft to the next step as it was typed, and nothing of an unticked one', () => {
    const draft = readBillingDraft(posted(COMPLETE));
    expect(carriedBillingFields(draft)).toContainEqual({ name: BILL_FIELDS.name, value: 'Atelier Durand SARL' });
    expect(carriedBillingFields(draft)).toContainEqual({ name: BILL_OTHER_FIELD, value: 'on' });
    expect(carriedBillingFields({ ...draft, other: false })).toEqual([]);
  });
});
