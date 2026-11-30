/**
 * What the shop says about itself to search engines (ticket #279), beyond
 * what it already knows: its pages elsewhere, how long it takes to prepare a
 * parcel, and what it accepts back. Admin → Réglages → Référencement stores
 * them; the structured data of every page and every product says them
 * (features/seo/structuredData.ts).
 *
 * Each is optional, and unset says nothing: a missing field costs a rich
 * result, a wrong one teaches the engine to distrust the rest.
 *
 * Pure, with no import: settings/db.ts parses with it, and the admin form
 * validates with it.
 */

/** Its pages on other sites (`sameAs`): at most this many. */
export const MAX_SAME_AS = 10;

/** A delay in days, from… to… */
export interface DayRange {
  min: number;
  max: number;
}

/** The longest preparation the form takes, in working days. */
export const MAX_HANDLING_DAYS = 60;

/** Who pays to send an article back. */
export type ReturnFees = 'customer' | 'free';

export interface ReturnPolicy {
  /** Days the buyer has to return an article. */
  days: number;
  fees: ReturnFees;
}

/**
 * The shortest window the form takes: the legal withdrawal period of a
 * distance sale in France (Code de la consommation, art. L221-18). A shorter
 * one would announce a policy the shop cannot hold to.
 */
export const MIN_RETURN_DAYS = 14;
export const MAX_RETURN_DAYS = 365;

export interface MerchantInfo {
  sameAs: string[];
  handlingDays: DayRange | null;
  returnPolicy: ReturnPolicy | null;
}

const wholeNumber = (raw: string | undefined): number | null =>
  raw !== undefined && /^\d{1,4}$/.test(raw) ? Number(raw) : null;

/** One https address, normalised, or null. */
function httpsUrl(raw: string): string | null {
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

/** The stored list: one https address per line. Anything else is dropped. */
export function parseSameAs(raw: string | null | undefined): string[] {
  const urls: string[] = [];
  for (const line of (raw ?? '').split('\n')) {
    const url = httpsUrl(line.trim());
    if (url && !urls.includes(url)) urls.push(url);
  }
  return urls.slice(0, MAX_SAME_AS);
}

/** The stored value: `min,max`, e.g. `1,3`. */
export function serializeDayRange(range: DayRange): string {
  return `${range.min},${range.max}`;
}

export function parseDayRange(raw: string | null | undefined, maxDays = MAX_HANDLING_DAYS): DayRange | null {
  const [a, b, ...rest] = (raw ?? '').split(',');
  const min = wholeNumber(a?.trim());
  const max = wholeNumber(b?.trim());
  if (rest.length > 0 || min === null || max === null || min > max || max > maxDays) return null;
  return { min, max };
}

/** The stored value: `days,fees`, e.g. `14,customer`. */
export function serializeReturnPolicy(policy: ReturnPolicy): string {
  return `${policy.days},${policy.fees}`;
}

export function parseReturnPolicy(raw: string | null | undefined): ReturnPolicy | null {
  const match = /^(\d{1,3}),(customer|free)$/.exec((raw ?? '').trim());
  if (!match) return null;
  const days = Number(match[1]);
  if (days < MIN_RETURN_DAYS || days > MAX_RETURN_DAYS) return null;
  return { days, fees: match[2] as ReturnFees };
}

export type MerchantFormError =
  | 'admin.settings.seo.merchant.error.sameAs'
  | 'admin.settings.seo.merchant.error.sameAsCount'
  | 'admin.settings.seo.merchant.error.handling'
  | 'admin.settings.seo.merchant.error.returnDays';

export interface MerchantForm {
  sameAs: string;
  handlingMin: string;
  handlingMax: string;
  returnDays: string;
  returnFees: string;
}

/**
 * The form, checked whole: an address that is not one, a delay that ends
 * before it starts or a window shorter than the law's is refused, rather than
 * quietly dropped. An empty field clears its setting.
 */
export function parseMerchantForm(
  form: MerchantForm,
): { ok: true; value: MerchantInfo } | { ok: false; error: MerchantFormError } {
  const lines = form.sameAs
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const sameAs: string[] = [];
  for (const line of lines) {
    const url = httpsUrl(line);
    if (!url) return { ok: false, error: 'admin.settings.seo.merchant.error.sameAs' };
    if (!sameAs.includes(url)) sameAs.push(url);
  }
  if (sameAs.length > MAX_SAME_AS) return { ok: false, error: 'admin.settings.seo.merchant.error.sameAsCount' };

  const handlingMin = form.handlingMin.trim();
  const handlingMax = form.handlingMax.trim();
  let handlingDays: DayRange | null = null;
  if (handlingMin || handlingMax) {
    // One figure given is a delay of exactly that many days.
    handlingDays = parseDayRange(`${handlingMin || handlingMax},${handlingMax || handlingMin}`);
    if (!handlingDays) return { ok: false, error: 'admin.settings.seo.merchant.error.handling' };
  }

  const returnDays = form.returnDays.trim();
  let returnPolicy: ReturnPolicy | null = null;
  if (returnDays) {
    const fees: ReturnFees = form.returnFees === 'free' ? 'free' : 'customer';
    returnPolicy = parseReturnPolicy(`${returnDays},${fees}`);
    if (!returnPolicy) return { ok: false, error: 'admin.settings.seo.merchant.error.returnDays' };
  }

  return { ok: true, value: { sameAs, handlingDays, returnPolicy } };
}
