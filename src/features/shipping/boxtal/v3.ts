/**
 * Boxtal API v3: relay-point search, shipments, documents and tracking
 * (ADR 0020, amended by ADR 0021). The price comes from the v1 quote
 * (./quote.ts); everything else lives here.
 *
 * Plain fetch + HTTP Basic (the v3 application's access and secret keys), no
 * SDK. The payload/parse helpers are pure and exported: their tests replay the
 * responses recorded in Boxtal's sandbox (test/fixtures/boxtal/), not the
 * OpenAPI file, which the recorded answers contradict in places.
 *
 * What the sandbox established, and this module relies on:
 * - no idempotency: posting the same shipment twice buys two (`16`). A lost
 *   answer to `purchase` is `uncertain`, never retried here;
 * - no read-back of a point by its code: `search` is the only way in;
 * - a cancel is refused once the carrier has the parcel (`25`);
 * - a document URL is signed for 31 days and re-signed on every read (`24`).
 */

import { t, type MessageKey } from '../../i18n/index.ts';
import { toMajorUnits, toMinorUnits } from '../../../money.ts';
import type {
  LabelProvider,
  LabelResult,
  OpeningHours,
  PackageTracking,
  PickupPoint,
  PickupPointProvider,
  PickupPointQuery,
  Shipment,
  ShipmentDocument,
  ShipmentParty,
  ShipmentRequest,
  ShipmentStatus,
  TrackingEvent,
  Weekday,
} from '../provider.ts';
import { pointsForWeight } from '../relay.ts';

export const BOXTAL_V3_BASE = {
  sandbox: 'https://api.boxtal.build',
  live: 'https://api.boxtal.com',
} as const;

export interface BoxtalKeys {
  accessKey: string;
  secretKey: string;
}

export interface BoxtalOptions {
  keys: BoxtalKeys;
  /** Sandbox keys only open the sandbox, and live keys only production. */
  sandbox: boolean;
  /** Injected by tests; the Worker's own fetch otherwise. */
  fetch?: typeof fetch;
}

/** Package `externalId` for the n-th parcel of an attempt (one per attempt today). */
export function packageReference(reference: string, index = 0): string {
  return `${reference}-${index + 1}`;
}

// ── Texts ────────────────────────────────────────────────────────────────────

/**
 * Boxtal refuses a name, a street, a city or a second address line holding a
 * character outside its alphabet: 422, `ValidationException.InvalidValue`, no
 * field named (`53`, #306). The sandbox took the whole of Latin-1 and a few
 * signs past it (`’`, `œ`, `€`, emoji), and refused the rest (`•`, `–`, `“`,
 * `Œ`, the narrow no-break space…; `56`). Production refused `•` the same way.
 * The rule kept is the prudent one: printable Latin-1, nothing past it.
 */
const KEPT = /^[\x20-\x7E\xA1-\xFF]$/;

/** Signs a phone or a word processor types, mapped to what Boxtal takes. */
const TYPOGRAPHIC: Readonly<Record<string, string>> = {
  '\u2018': "'", // ‘
  '\u2019': "'", // ’, the apostrophe of every phone keyboard
  '\u201A': "'", // ‚
  '\u201B': "'", // ‛
  '\u02BC': "'", // ʼ
  '\u2032': "'", // ′
  '\u201C': '"', // “
  '\u201D': '"', // ”
  '\u201E': '"', // „
  '\u2033': '"', // ″
  '\u2010': '-', // ‐
  '\u2011': '-', // non-breaking hyphen
  '\u2012': '-', // ‒
  '\u2013': '-', // –
  '\u2014': '-', // —
  '\u2015': '-', // ―
  '\u2212': '-', // −
  '\u2022': ' ', // •, the character of #306
  '\u00B7': ' ', // ·
  '\u2027': ' ', // ‧
  '\u2219': ' ', // ∙
  '\u2026': '...', // …
  '\u0152': 'OE', // Œ, refused where œ is taken
  '\u0153': 'oe', // œ
  '\u0141': 'L', // Ł, no decomposition
  '\u0142': 'l', // ł
  '\u0110': 'D', // Đ
  '\u0111': 'd', // đ
  '\u0131': 'i', // ı
};

/** Invisible characters: they go, without leaving a space. */
const INVISIBLE = /[\u00AD\u200B-\u200D\u2060\uFEFF]/g;

const allKept = (text: string) => [...text].every((char) => KEPT.test(char));

function boxtalChar(char: string): string {
  // First: `·` is Latin-1, but a separator in an address all the same.
  const mapped = TYPOGRAPHIC[char];
  if (mapped !== undefined) return mapped;
  if (KEPT.test(char)) return char;
  // `ﬁ` → `fi`, `Ａ` → `A`, `№` → `No`.
  const compatible = char.normalize('NFKC');
  if (allKept(compatible)) return compatible;
  // `ą` → `a`, `ș` → `s`, `Ÿ` → `Y`: the letter without its mark.
  const bare = char.normalize('NFKD').replace(/\p{M}/gu, '');
  if (bare && allKept(bare)) return bare;
  // Another script, an emoji, a control character: nothing Boxtal could print.
  return '';
}

/**
 * A name or an address line as Boxtal takes it (#306). The order keeps what
 * the buyer typed; only the copy sent to Boxtal changes. An ASCII text comes
 * out as it went in, spaces folded. Pure.
 */
export function boxtalText(value: string): string {
  return [...value.normalize('NFC').replace(INVISIBLE, '').replace(/\s/g, ' ')]
    .map(boxtalChar)
    .join('')
    .replace(/ {2,}/g, ' ')
    .trim();
}

/** Boxtal refuses a text past 255 characters (sandbox, 2026-12-17). */
export const BOXTAL_TEXT_MAX = 255;

const optional = (value: string | null | undefined) => (value ? boxtalText(value) || null : null);

/** A party with every text Boxtal validates made acceptable to it. Pure. */
export function boxtalParty(party: ShipmentParty): ShipmentParty {
  return {
    ...party,
    firstName: boxtalText(party.firstName),
    lastName: boxtalText(party.lastName),
    company: optional(party.company),
    street: boxtalText(party.street),
    number: optional(party.number),
    extra: optional(party.extra),
    city: boxtalText(party.city),
  };
}

const PARTY_TEXTS = [
  ['firstName', 'contact.firstName', true],
  ['lastName', 'contact.lastName', true],
  ['company', 'contact.company', false],
  ['street', 'location.street', true],
  ['number', 'location.number', false],
  ['city', 'location.city', true],
  ['extra', 'additionalInformation', false],
] as const;

/**
 * Why Boxtal would refuse this request's texts once cleaned, in the shop's
 * words, or null. A required text left empty (a name in another script) or
 * one past the length Boxtal takes is refused here rather than by a 422 that
 * names nothing. Pure.
 */
export function shipmentTextProblem(request: ShipmentRequest): string | null {
  for (const [side, party] of [
    ['fromAddress', request.from],
    ['toAddress', request.to],
  ] as const) {
    const clean = boxtalParty(party);
    for (const [key, path, required] of PARTY_TEXTS) {
      const value = clean[key] ?? '';
      const champ = fieldName(`shipment.${side}.${path}`);
      if (required && !value) return t('admin.shipping.boxtal.textEmpty', { champ });
      if (value.length > BOXTAL_TEXT_MAX) {
        return t('admin.shipping.boxtal.textTooLong', { champ, max: BOXTAL_TEXT_MAX });
      }
    }
    // Boxtal reads the number and the street as one address line.
    const line = [clean.number, clean.street].filter(Boolean).join(' ');
    if (line.length > BOXTAL_TEXT_MAX) {
      const champ = fieldName(`shipment.${side}.location.street`);
      return t('admin.shipping.boxtal.textTooLong', { champ, max: BOXTAL_TEXT_MAX });
    }
  }
  return null;
}

// ── Payloads ─────────────────────────────────────────────────────────────────

interface BoxtalAddress {
  type: 'BUSINESS' | 'RESIDENTIAL';
  contact: { firstName: string; lastName: string; company?: string; email: string; phone: string };
  location: {
    number?: string;
    street: string;
    city: string;
    postalCode: string;
    countryIsoCode: string;
  };
  additionalInformation?: string;
}

function address(raw: ShipmentParty): BoxtalAddress {
  const party = boxtalParty(raw);
  return {
    type: party.kind === 'business' ? 'BUSINESS' : 'RESIDENTIAL',
    contact: {
      firstName: party.firstName,
      lastName: party.lastName,
      ...(party.company && { company: party.company }),
      email: party.email,
      phone: party.phone,
    },
    location: {
      ...(party.number && { number: party.number }),
      street: party.street,
      city: party.city,
      postalCode: party.postalCode,
      countryIsoCode: party.country.toUpperCase(),
    },
    ...(party.extra && { additionalInformation: party.extra }),
  };
}

/**
 * The create-shipment body. Pure, so tests pin the wire shape against the
 * bodies Boxtal accepted (`10`, `11`, `54`). Names and address lines go
 * through `boxtalText()`.
 *
 * `PDF_10x15` is asked for the thermal printers merchants use; the sandbox
 * answered with A4 anyway, which the campaign checks on a real account.
 */
export function buildShipmentPayload(request: ShipmentRequest): Record<string, unknown> {
  const { parcel } = request;
  return {
    shippingOfferCode: request.offerCode,
    labelType: 'PDF_10x15',
    shipment: {
      externalId: request.reference,
      packages: [
        {
          type: 'PARCEL',
          // Grams are the shop's unit; Boxtal weighs in kilograms.
          weight: parcel.weightGrams / 1000,
          // Whole centimetres in the spec; rounding up never under-declares.
          length: Math.ceil(parcel.lengthCm),
          width: Math.ceil(parcel.widthCm),
          height: Math.ceil(parcel.heightCm),
          value: {
            value: toMajorUnits(parcel.valueCents, parcel.currency),
            currency: parcel.currency.toUpperCase(),
          },
          content: { id: parcel.contentCode, description: parcel.contentDescription },
          externalId: packageReference(request.reference),
        },
      ],
      fromAddress: address(request.from),
      toAddress: address(request.to),
      ...(request.pickupPointCode && { pickupPointCode: request.pickupPointCode }),
      ...(request.dropoffPointCode && { dropoffPointCode: request.dropoffPointCode }),
    },
  };
}

// ── Parsers ──────────────────────────────────────────────────────────────────

const WEEKDAYS: readonly Weekday[] = [
  'MONDAY',
  'TUESDAY',
  'WEDNESDAY',
  'THURSDAY',
  'FRIDAY',
  'SATURDAY',
  'SUNDAY',
];

/**
 * A point's network list says what it takes. Colissimo caps by weight
 * (`POFR_UP_TO_20_KG_NETWORK`): a point takes up to its HIGHEST cap. A point
 * whose networks carry no cap says nothing, and Boxtal judges the parcel when
 * the label is bought.
 */
export function pointMaxWeightGrams(networks: readonly string[]): number | null {
  let max: number | null = null;
  for (const network of networks) {
    const match = /_UP_TO_(\d+)_KG_NETWORK$/.exec(network);
    if (match) max = Math.max(max ?? 0, Number(match[1]) * 1000);
  }
  return max;
}

/** Mondial Relay lists its lockers in the relay network: `…_LOCKERS_ONLY_NETWORK`. */
export function isLocker(networks: readonly string[]): boolean {
  return networks.some((network) => network.includes('_LOCKERS_ONLY_'));
}

interface BoxtalSlot {
  openingTime?: string;
  closingTime?: string;
}

function parseHours(raw: unknown): OpeningHours | null {
  if (!raw || typeof raw !== 'object') return null;
  const days = raw as Partial<Record<Weekday, BoxtalSlot[] | null>>;
  const hours = {} as OpeningHours;
  for (const day of WEEKDAYS) {
    hours[day] = (days[day] ?? []).flatMap((slot) =>
      slot.openingTime && slot.closingTime ? [{ opens: slot.openingTime, closes: slot.closingTime }] : [],
    );
  }
  return hours;
}

interface BoxtalPointEntry {
  distanceFromSearchLocation?: number;
  parcelPoint?: {
    code?: string;
    name?: string;
    compatibleNetworks?: string[];
    location?: {
      street?: string;
      city?: string;
      postalCode?: string;
      countryIsoCode?: string;
      position?: { latitude?: number; longitude?: number };
    };
    openingDays?: unknown;
  };
}

/** Points of a search answer, nearest first as Boxtal sorts them. Pure. */
export function parsePickupPoints(content: unknown): PickupPoint[] {
  if (!Array.isArray(content)) return [];
  return (content as BoxtalPointEntry[]).flatMap((entry) => {
    const point = entry.parcelPoint;
    const location = point?.location;
    if (!point?.code || !point.name || !location?.street || !location.city || !location.postalCode) {
      return [];
    }
    const networks = point.compatibleNetworks ?? [];
    return [
      {
        code: point.code,
        name: point.name,
        street: location.street,
        city: location.city,
        postalCode: location.postalCode,
        country: (location.countryIsoCode ?? '').toUpperCase(),
        latitude: location.position?.latitude ?? null,
        longitude: location.position?.longitude ?? null,
        distanceMeters: entry.distanceFromSearchLocation ?? null,
        hours: parseHours(point.openingDays),
        locker: isLocker(networks),
        maxWeightGrams: pointMaxWeightGrams(networks),
      },
    ];
  });
}

const SHIPMENT_STATUSES: readonly ShipmentStatus[] = ['PENDING', 'REQUESTED', 'CONFIRMED', 'CANCELLED'];

interface BoxtalShipment {
  id?: string;
  status?: string;
  deliveryPriceExclTax?: { value?: number; currency?: string } | null;
  expectedTakingOverDate?: string | null;
  estimatedDeliveryDate?: string | null;
}

/** A shipment from an order, a read-back or a cancel answer; null if malformed. Pure. */
export function parseShipment(content: unknown): Shipment | null {
  const raw = content as BoxtalShipment | null;
  if (!raw?.id || !SHIPMENT_STATUSES.includes(raw.status as ShipmentStatus)) return null;
  const price = raw.deliveryPriceExclTax;
  const currency = price?.currency ? price.currency.toUpperCase() : null;
  return {
    id: raw.id,
    status: raw.status as ShipmentStatus,
    priceExclTaxCents:
      currency && typeof price?.value === 'number' ? toMinorUnits(price.value, currency) : null,
    currency,
    expectedTakingOverDate: raw.expectedTakingOverDate ?? null,
    estimatedDeliveryDate: raw.estimatedDeliveryDate ?? null,
  };
}

/** Documents of a shipment; an entry without a URL is dropped. Pure. */
export function parseDocuments(content: unknown): ShipmentDocument[] {
  if (!Array.isArray(content)) return [];
  return (content as Array<{ type?: string; format?: string; url?: string }>).flatMap((doc) =>
    doc.url ? [{ type: doc.type ?? 'LABEL', format: doc.format ?? '', url: doc.url }] : [],
  );
}

interface BoxtalTrackingEvent {
  trackingDateTime?: string;
  status?: string;
  message?: string;
  location?: string | null;
  isFinal?: boolean;
}

interface BoxtalPackageTracking extends BoxtalTrackingEvent {
  packageExternalId?: string | null;
  trackingNumber?: string;
  packageTrackingUrl?: string | null;
  history?: BoxtalTrackingEvent[];
}

function trackingEvent(raw: BoxtalTrackingEvent): TrackingEvent {
  return {
    status: raw.status ?? '',
    message: raw.message ?? '',
    at: raw.trackingDateTime ?? '',
    location: raw.location ?? null,
    isFinal: raw.isFinal === true,
  };
}

/**
 * Tracking per package. The head fields are the current state: the history is
 * newest first, but two events can share a second in any order (`22`), so the
 * rank of a status is never used to sort them. Pure.
 */
export function parseTracking(content: unknown): PackageTracking[] {
  if (!Array.isArray(content)) return [];
  return (content as BoxtalPackageTracking[]).flatMap((pkg) => {
    if (!pkg.trackingNumber || !pkg.status) return [];
    const history = (pkg.history ?? []).map(trackingEvent);
    const head = trackingEvent(pkg);
    // The head carries no location; the matching history entry does.
    const same = history.find((event) => event.at === head.at && event.status === head.status);
    return [
      {
        reference: pkg.packageExternalId ?? null,
        trackingNumber: pkg.trackingNumber,
        trackingUrl: pkg.packageTrackingUrl ?? null,
        current: { ...head, location: same?.location ?? null },
        history,
      },
    ];
  });
}

/**
 * Whether a shipment's tracking proves it belongs to this attempt: its package
 * carries the reference the shop sent. The only check a pasted Boxtal id gets
 * before it settles an uncertain purchase (ADR 0021).
 */
export function trackingMatchesReference(tracking: readonly PackageTracking[], reference: string): boolean {
  return tracking.length > 0 && tracking.every((pkg) => pkg.reference === packageReference(reference));
}

// ── Errors ───────────────────────────────────────────────────────────────────

interface BoxtalErrorParameter {
  code?: string;
  field?: string | null;
  /** Boxtal's own text, often the refused value: read to match, never copied. */
  value?: unknown;
}

interface BoxtalErrorBody {
  errors?: Array<{ code?: string; parameters?: BoxtalErrorParameter[] }>;
}

/** Every error and parameter code of an error answer, for matching. Pure. */
export function errorCodes(body: unknown): string[] {
  const errors = (body as BoxtalErrorBody | null)?.errors;
  if (!Array.isArray(errors)) return [];
  return errors.flatMap((error) => [
    ...(error.code ? [error.code] : []),
    ...(error.parameters ?? []).flatMap((p) => (p.code ? [p.code] : [])),
  ]);
}

/** The fields of an address Boxtal names, under `shipment.fromAddress.` or `shipment.toAddress.`. */
const ADDRESS_FIELDS: Readonly<Record<string, MessageKey>> = {
  'contact.firstName': 'admin.shipping.boxtal.field.firstName',
  'contact.lastName': 'admin.shipping.boxtal.field.lastName',
  'contact.company': 'admin.shipping.boxtal.field.company',
  'contact.email': 'admin.shipping.boxtal.field.email',
  'contact.phone': 'admin.shipping.boxtal.field.phone',
  'location.number': 'admin.shipping.boxtal.field.number',
  'location.street': 'admin.shipping.boxtal.field.street',
  'location.city': 'admin.shipping.boxtal.field.city',
  'location.postalCode': 'admin.shipping.boxtal.field.postalCode',
  'location.countryIsoCode': 'admin.shipping.boxtal.field.country',
  additionalInformation: 'admin.shipping.boxtal.field.extra',
};

const PARTIES: Readonly<Record<string, MessageKey>> = {
  fromAddress: 'admin.shipping.boxtal.party.from',
  toAddress: 'admin.shipping.boxtal.party.to',
};

const SHIPMENT_FIELDS: Readonly<Record<string, MessageKey>> = {
  shippingOfferCode: 'admin.shipping.boxtal.field.offer',
  'shipment.pickupPointCode': 'admin.shipping.boxtal.field.pickupPoint',
  'shipment.dropoffPointCode': 'admin.shipping.boxtal.field.dropoffPoint',
};

/**
 * A field Boxtal names, as the merchant reads it: « le téléphone du
 * destinataire ». A path this list does not know stays as Boxtal wrote it:
 * a schema name, never a customer's data (#305). Pure.
 */
export function fieldName(path: string): string {
  const known = SHIPMENT_FIELDS[path];
  if (known) return t(known);
  const match = /^shipment\.(fromAddress|toAddress)\.(.+)$/.exec(path);
  const field = match ? ADDRESS_FIELDS[match[2]] : undefined;
  return match && field ? t('admin.shipping.boxtal.fieldOf', { champ: t(field), partie: t(PARTIES[match[1]]) }) : path;
}

/**
 * A refused character names no field (`53`, `55`): Boxtal's text names the
 * part, in English, and only the first part refused. Matched on this closed
 * list, never copied: the rest of the text is the buyer's characters.
 */
const CHARACTER_PARTS: Readonly<Record<string, MessageKey>> = {
  Firstname: 'admin.shipping.boxtal.characters.firstName',
  Lastname: 'admin.shipping.boxtal.characters.lastName',
  Company: 'admin.shipping.boxtal.characters.company',
  Address: 'admin.shipping.boxtal.characters.address',
  City: 'admin.shipping.boxtal.characters.city',
};

function refusedPart(parameter: BoxtalErrorParameter): string | null {
  if (parameter.field) return fieldName(parameter.field);
  if (typeof parameter.value !== 'string') return null;
  const match = /^(\w+) contains invalid characters\b/.exec(parameter.value);
  const part = match ? CHARACTER_PARTS[match[1]] : undefined;
  return part ? t(part) : null;
}

/**
 * The codes of an error answer, each parameter with the field it names, for
 * the operator: `ValidationException.Null sur le téléphone du destinataire`
 * (#305). Pure.
 */
export function errorSummary(body: unknown): string[] {
  const errors = (body as BoxtalErrorBody | null)?.errors;
  if (!Array.isArray(errors)) return [];
  return errors.flatMap((error) => [
    ...(error.code ? [error.code] : []),
    ...(error.parameters ?? []).flatMap((parameter) => {
      if (!parameter.code) return [];
      const champ = refusedPart(parameter);
      return [champ ? t('admin.shipping.boxtal.codeOnField', { code: parameter.code, champ }) : parameter.code];
    }),
  ]);
}

// ── Client ───────────────────────────────────────────────────────────────────

type Call =
  | { ok: true; status: number; content: unknown }
  | { ok: false; status: number | null; error: string; uncertain: boolean; codes: string[] };

// Every error here reaches the operator: the order route shows it and keeps it
// in `shipping_labels.error`, an Admin note, so it is French. Boxtal's own
// messages are never copied in, only its error codes and the fields they name:
// a field's path is a schema name, never a customer's data (#305).
async function call(
  options: BoxtalOptions,
  method: 'GET' | 'POST' | 'DELETE',
  path: string,
  body?: unknown,
): Promise<Call> {
  const base = options.sandbox ? BOXTAL_V3_BASE.sandbox : BOXTAL_V3_BASE.live;
  const credentials = btoa(`${options.keys.accessKey}:${options.keys.secretKey}`);
  let res: Response;
  try {
    res = await (options.fetch ?? fetch)(`${base}${path}`, {
      method,
      headers: {
        authorization: `Basic ${credentials}`,
        accept: 'application/json',
        ...(body != null && { 'content-type': 'application/json' }),
      },
      ...(body != null && { body: JSON.stringify(body) }),
    });
  } catch {
    // The request may or may not have arrived — ambiguous by definition.
    return { ok: false, status: null, error: t('admin.shipping.boxtal.unreachable'), uncertain: true, codes: [] };
  }
  if (res.status === 401 || res.status === 403) {
    return { ok: false, status: res.status, error: t('admin.shipping.boxtal.keysRejected'), uncertain: false, codes: [] };
  }
  let json: unknown;
  try {
    json = await res.json();
  } catch {
    return {
      ok: false,
      status: res.status,
      error: t('admin.shipping.boxtal.unreadable', { statut: res.status }),
      uncertain: res.ok || res.status >= 500,
      codes: [],
    };
  }
  if (!res.ok) {
    const codes = errorCodes(json);
    return {
      ok: false,
      status: res.status,
      error: codes.length
        ? t('admin.shipping.boxtal.answeredCodes', { statut: res.status, codes: errorSummary(json).join(', ') })
        : t('admin.shipping.boxtal.answered', { statut: res.status }),
      // 4xx = judged and refused; 5xx = who knows what committed first.
      uncertain: res.status >= 500,
      codes,
    };
  }
  return { ok: true, status: res.status, content: (json as { content?: unknown }).content };
}

function failure(result: Extract<Call, { ok: false }>, error = result.error): LabelResult<never> {
  return { ok: false, error, uncertain: result.uncertain };
}

const orderPath = (id: string) => `/shipping/v3.1/shipping-order/${encodeURIComponent(id)}`;

/** The relay-point port, on Boxtal's search by offer. */
export function boxtalPickupPoints(options: BoxtalOptions): PickupPointProvider {
  return {
    async search(query: PickupPointQuery) {
      // The search took every character tried (2026-12-17); the label's rule
      // applies all the same, so that both calls read the same city.
      const city = query.city ? boxtalText(query.city) : '';
      const params = new URLSearchParams({
        countryIsoCode: query.country.toUpperCase(),
        postalCode: query.postalCode,
        ...(city && { city }),
        shippingOfferCode: query.offerCode,
        operationType: 'ARRIVAL',
      });
      const result = await call(options, 'GET', `/shipping/v3.2/parcel-point-by-shipping-offer?${params}`);
      if (!result.ok) {
        return result.codes.includes('ValidationException.ValidShippingOfferCode')
          ? failure(result, t('admin.shipping.boxtal.unknownOffer', { offre: query.offerCode }))
          : failure(result);
      }
      // An unknown postcode is a 200 with no point (`05`): "none here", not a failure.
      return { ok: true, value: pointsForWeight(parsePickupPoints(result.content), query.weightGrams) };
    },
  };
}

/** The label port, on Boxtal's shipping orders. */
export function boxtalLabels(options: BoxtalOptions): LabelProvider {
  const shipmentOf = (result: Extract<Call, { ok: true }>): LabelResult<Shipment> => {
    const shipment = parseShipment(result.content);
    return shipment
      ? { ok: true, value: shipment }
      : { ok: false, error: t('admin.shipping.boxtal.unexpected'), uncertain: true };
  };

  return {
    async purchase(request: ShipmentRequest) {
      // Refused before the call: nothing is bought, nothing is uncertain.
      const problem = shipmentTextProblem(request);
      if (problem) return { ok: false, error: problem, uncertain: false };
      const result = await call(options, 'POST', '/shipping/v3.1/shipping-order', buildShipmentPayload(request));
      if (!result.ok) {
        if (result.codes.includes('ValidationException.PickupPointCode')) {
          return failure(result, t('admin.shipping.boxtal.pickupPointRefused'));
        }
        if (result.codes.includes('ValidationException.ValidShippingOfferCode')) {
          return failure(result, t('admin.shipping.boxtal.unknownOffer', { offre: request.offerCode }));
        }
        return failure(result);
      }
      // A 200 that does not read as a shipment may still have bought one.
      return shipmentOf(result);
    },

    async get(id: string) {
      const result = await call(options, 'GET', orderPath(id));
      if (!result.ok) {
        // A definite "no such shipment" is an answer, not a failure (`18`).
        return result.codes.includes('ShippingOrderNotFoundException')
          ? { ok: true, value: null }
          : failure(result);
      }
      const shipment = parseShipment(result.content);
      return shipment ? { ok: true, value: shipment } : { ok: false, error: t('admin.shipping.boxtal.unexpected') };
    },

    async cancel(id: string) {
      const result = await call(options, 'DELETE', orderPath(id));
      if (!result.ok) {
        if (result.codes.includes('ShippingOrderNotFoundException')) {
          return failure(result, t('admin.shipping.boxtal.orderNotFound'));
        }
        // The only refusal recorded: the carrier already has the parcel (`25`).
        if (result.status === 422 && result.codes.includes('InvalidRequestException')) {
          return failure(result, t('admin.shipping.boxtal.notCancellable'));
        }
        return failure(result);
      }
      return shipmentOf(result);
    },

    async documents(id: string) {
      const result = await call(options, 'GET', `${orderPath(id)}/shipping-document`);
      if (!result.ok) return failure(result);
      return { ok: true, value: parseDocuments(result.content) };
    },

    async tracking(id: string) {
      const result = await call(options, 'GET', `${orderPath(id)}/tracking`);
      if (!result.ok) return failure(result);
      return { ok: true, value: parseTracking(result.content) };
    },
  };
}
