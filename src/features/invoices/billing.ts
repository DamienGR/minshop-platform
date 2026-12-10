/**
 * The billing address /checkout asks for while the shop issues invoices
 * (ADR 0036), on the rails whose provider asks none: the bank transfer,
 * Lightning and OpenNode. Stripe's page asks it itself.
 *
 * A basket that is delivered is billed to its delivery address unless the
 * buyer ticks « Adresse de facturation différente » and gives another; a
 * basket that ships nothing (a download, a shop without delivery) has no
 * delivery address, so the address step asks the billing one instead. Either
 * rides the reservation to the order (`bill_address`), which the invoice reads.
 *
 * The fields are posted beside the delivery's and carried across the steps
 * like them. Pure, with no binding: the page reads the form, this judges it.
 */
import type { ShippingAddress } from '../orders/db';
import { isCountryCode } from '../shipping/countries.ts';

/** The box that asks for another address. */
export const BILL_OTHER_FIELD = 'bill_other';

/** The address's fields, by part. */
export const BILL_FIELDS = {
  name: 'bill_name',
  line1: 'bill_line1',
  line2: 'bill_line2',
  postal: 'bill_postal',
  city: 'bill_city',
  country: 'bill_country',
} as const;

/** Longest text kept in one field: an address line, not a letter. */
const MAX_LENGTH = 200;

/** What the buyer typed, trimmed: the form shows it back as it was. */
export interface BillingDraft {
  other: boolean;
  name: string;
  line1: string;
  line2: string;
  postal: string;
  city: string;
  country: string;
}

/** Read the billing fields from a form, through the page's own reader. */
export function readBillingDraft(field: (name: string) => string): BillingDraft {
  const text = (name: string) => field(name).trim().slice(0, MAX_LENGTH);
  return {
    other: field(BILL_OTHER_FIELD) !== '',
    name: text(BILL_FIELDS.name),
    line1: text(BILL_FIELDS.line1),
    line2: text(BILL_FIELDS.line2),
    postal: text(BILL_FIELDS.postal),
    city: text(BILL_FIELDS.city),
    country: text(BILL_FIELDS.country).toUpperCase(),
  };
}

/** The address a draft makes, or null while a required part is missing or the country is not one. */
export function billingAddressOf(draft: Omit<BillingDraft, 'other'>): ShippingAddress | null {
  if (!draft.name || !draft.line1 || !draft.postal || !draft.city || !isCountryCode(draft.country)) return null;
  return {
    name: draft.name,
    line1: draft.line1,
    line2: draft.line2 || null,
    city: draft.city,
    state: null,
    postal: draft.postal,
    country: draft.country.toUpperCase(),
  };
}

/**
 * The hidden fields that carry a draft to the next step: none unless the box
 * is ticked, so an address typed and then unticked goes no further.
 */
export function carriedBillingFields(draft: BillingDraft): Array<{ name: string; value: string }> {
  if (!draft.other) return [];
  return [
    { name: BILL_OTHER_FIELD, value: 'on' },
    ...(Object.keys(BILL_FIELDS) as Array<keyof typeof BILL_FIELDS>).map((part) => ({
      name: BILL_FIELDS[part],
      value: draft[part],
    })),
  ];
}
