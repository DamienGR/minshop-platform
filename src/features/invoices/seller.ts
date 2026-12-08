/**
 * Who sells, as an invoice must say it (ADR 0036): the legal name, the legal
 * form, the address, the SIREN and the register, the VAT number when there is
 * one. Admin → Réglages → Facturation stores it as one JSON setting
 * (`invoice_seller`); every invoice keeps a copy of it as it was on the day.
 *
 * The module is in service only once it is complete (`sellerIsComplete`): an
 * invoice without the seller's SIREN or address is an invoice with a missing
 * mention, fined per mention, and the shop would rather issue none and say so
 * on every admin screen.
 *
 * Pure, with no import: settings/db.ts parses with it, the admin form
 * validates with it, the document copies it.
 */

export interface SellerAddress {
  line1: string;
  line2: string | null;
  postal: string;
  city: string;
  /** ISO 3166-1 alpha-2; the seller of a French shop is 'FR'. */
  country: string;
}

export interface SellerIdentity {
  /** The legal name: a company's « dénomination sociale », or the
   *  entrepreneur's own first and last names. */
  name: string;
  /** « EI » for an entrepreneur individuel (micro-entreprise included),
   *  otherwise the company's form: « SAS », « SARL »… */
  legalForm: string;
  /** A company's share capital as it is to be printed (« 1 000 € »), or null. */
  capital: string | null;
  address: SellerAddress;
  /** Nine digits, checked by their Luhn key. */
  siren: string;
  /** The register and its place: « RCS Rennes », « RNE », « RM 35 »… */
  registration: string;
  /** « FR » + key + SIREN, or null for a seller who has none (franchise en base). */
  vatNumber: string | null;
}

/** The form's fields, as submitted. */
export interface SellerForm {
  name: string;
  legalForm: string;
  capital: string;
  line1: string;
  line2: string;
  postal: string;
  city: string;
  siren: string;
  registration: string;
  vatNumber: string;
}

export type SellerFormError =
  | 'admin.settings.invoicing.error.name'
  | 'admin.settings.invoicing.error.legalForm'
  | 'admin.settings.invoicing.error.address'
  | 'admin.settings.invoicing.error.siren'
  | 'admin.settings.invoicing.error.registration'
  | 'admin.settings.invoicing.error.vatNumber';

/** The longest value a field keeps: a printed line, not a paragraph. */
export const SELLER_FIELD_MAX = 120;

/** The legal forms the form offers, the individual one first. */
export const LEGAL_FORMS = ['EI', 'EURL', 'SARL', 'SASU', 'SAS', 'SA', 'SNC', 'SCOP'] as const;

/** Whether a legal form is the entrepreneur individuel's, which prints « EI » after the name. */
export function isIndividual(legalForm: string): boolean {
  return /^(ei|entrepreneur individuel|entreprise individuelle)$/i.test(legalForm.trim());
}

/** A field folded to one line and trimmed, or '' when nothing is left. */
function line(raw: string | undefined): string {
  return (raw ?? '').replace(/\s+/g, ' ').trim();
}

/** A SIREN with its spaces taken out, as it is stored. */
export function normalizeSiren(raw: string): string {
  return raw.replace(/[\s.]/g, '');
}

/**
 * Whether nine digits are a SIREN: the Luhn key, as INSEE computes it, every
 * second digit from the right doubled. Catches a mistyped or swapped digit,
 * which is what a merchant copying from a Kbis does.
 */
export function isValidSiren(siren: string): boolean {
  if (!/^\d{9}$/.test(siren)) return false;
  let sum = 0;
  for (let index = 0; index < 9; index++) {
    let digit = Number(siren[8 - index]);
    if (index % 2 === 1) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
  }
  return sum % 10 === 0;
}

/** The French VAT number a SIREN is given: « FR », its two-digit key, the SIREN. */
export function frenchVatNumber(siren: string): string {
  const key = (12 + 3 * (Number(siren) % 97)) % 97;
  return `FR${String(key).padStart(2, '0')}${siren}`;
}

/** A VAT number with its spaces taken out and in capitals, as it is stored. */
export function normalizeVatNumber(raw: string): string {
  return raw.replace(/[\s.]/g, '').toUpperCase();
}

/**
 * Parse the form, or say which field is wrong. A French VAT number must be
 * the one the SIREN gives: the two are printed side by side, and a number of
 * another company is the error an inspector sees first.
 */
export function parseSellerForm(
  form: SellerForm,
): { ok: true; value: SellerIdentity } | { ok: false; error: SellerFormError } {
  const name = line(form.name);
  if (!name || name.length > SELLER_FIELD_MAX) return { ok: false, error: 'admin.settings.invoicing.error.name' };
  const legalForm = line(form.legalForm);
  if (!legalForm || legalForm.length > 40) return { ok: false, error: 'admin.settings.invoicing.error.legalForm' };
  const capital = line(form.capital);
  const line1 = line(form.line1);
  const line2 = line(form.line2);
  const postal = line(form.postal);
  const city = line(form.city);
  if (
    !line1 ||
    !postal ||
    !city ||
    [line1, line2, postal, city].some((value) => value.length > SELLER_FIELD_MAX) ||
    !/^\d{5}$/.test(postal)
  ) {
    return { ok: false, error: 'admin.settings.invoicing.error.address' };
  }
  const siren = normalizeSiren(form.siren);
  if (!isValidSiren(siren)) return { ok: false, error: 'admin.settings.invoicing.error.siren' };
  const registration = line(form.registration);
  if (!registration || registration.length > 60) return { ok: false, error: 'admin.settings.invoicing.error.registration' };
  const vatNumber = normalizeVatNumber(form.vatNumber);
  if (vatNumber && vatNumber !== frenchVatNumber(siren)) {
    return { ok: false, error: 'admin.settings.invoicing.error.vatNumber' };
  }
  return {
    ok: true,
    value: {
      name,
      legalForm: isIndividual(legalForm) ? 'EI' : legalForm,
      capital: isIndividual(legalForm) || !capital ? null : capital.slice(0, 40),
      address: { line1, line2: line2 || null, postal, city, country: 'FR' },
      siren,
      registration,
      vatNumber: vatNumber || null,
    },
  };
}

/**
 * The stored identity, or null when there is none or it is not one. Read
 * leniently field by field and judged by `sellerIsComplete`: an identity a
 * later rule would refuse still shows in the form, to be corrected.
 */
export function parseSeller(raw: string | null | undefined): SellerIdentity | null {
  if (!raw) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!value || typeof value !== 'object') return null;
  const record = value as Record<string, unknown>;
  const text = (key: string, from: Record<string, unknown> = record) =>
    typeof from[key] === 'string' ? (from[key] as string) : '';
  const address =
    record.address && typeof record.address === 'object' ? (record.address as Record<string, unknown>) : {};
  return {
    name: text('name'),
    legalForm: text('legalForm'),
    capital: text('capital') || null,
    address: {
      line1: text('line1', address),
      line2: text('line2', address) || null,
      postal: text('postal', address),
      city: text('city', address),
      country: text('country', address) || 'FR',
    },
    siren: text('siren'),
    registration: text('registration'),
    vatNumber: text('vatNumber') || null,
  };
}

/** Whether an identity holds every mention an invoice needs. */
export function sellerIsComplete(seller: SellerIdentity | null): seller is SellerIdentity {
  if (!seller) return false;
  const result = parseSellerForm({
    name: seller.name,
    legalForm: seller.legalForm,
    capital: seller.capital ?? '',
    line1: seller.address.line1,
    line2: seller.address.line2 ?? '',
    postal: seller.address.postal,
    city: seller.address.city,
    siren: seller.siren,
    registration: seller.registration,
    vatNumber: seller.vatNumber ?? '',
  });
  return result.ok;
}

/** The identity as it is stored. */
export function serializeSeller(seller: SellerIdentity): string {
  return JSON.stringify(seller);
}

/**
 * The lines an invoice prints for the seller, top to bottom. « EI » follows
 * an individual's name (Code de commerce, art. R. 526-26) ; a company prints
 * its form and capital under its name.
 */
export function sellerLines(seller: SellerIdentity): string[] {
  const individual = isIndividual(seller.legalForm);
  const lines = [individual ? `${seller.name} EI` : seller.name];
  if (!individual) lines.push(seller.capital ? `${seller.legalForm} au capital de ${seller.capital}` : seller.legalForm);
  lines.push(seller.address.line1);
  if (seller.address.line2) lines.push(seller.address.line2);
  lines.push(`${seller.address.postal} ${seller.address.city}`);
  lines.push(`SIREN ${seller.siren} – ${seller.registration}`);
  if (seller.vatNumber) lines.push(`N° TVA ${seller.vatNumber}`);
  return lines;
}
