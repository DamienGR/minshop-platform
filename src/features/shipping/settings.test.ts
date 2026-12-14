import { describe, it, expect } from 'vitest';
import { FREE_SHIPPING_LABEL, type ShippingConfig } from './calculator';
import { formatWeightValue } from './weight';
import {
  SHIPPING_SCHEMA_VERSION,
  documentToForm,
  effectiveShippingConfig,
  fingerprintRawConfig,
  legacyZoneName,
  migrationCandidate,
  parseRuntimeShippingConfig,
  parseShippingForm,
  serializeRuntimeShippingConfig,
  shippingSchemaFor,
  validateBuildTimeShipping,
  validateShippingDocument,
  type RuntimeShippingConfig,
} from './settings';

const buildTime: ShippingConfig = {
  enabled: true,
  zones: [
    {
      countries: ['US'],
      rates: [
        { label: 'Standard', amountCents: 500 },
        { label: 'Express', amountCents: 1500 },
      ],
      freeOverCents: 5000,
    },
  ],
};

const doc = (over: Partial<RuntimeShippingConfig> = {}): RuntimeShippingConfig => ({
  schema: SHIPPING_SCHEMA_VERSION,
  revision: 1,
  enabled: true,
  packageWeightGrams: 0,
  zones: [
    {
      name: '\u00c9tats-Unis',
      countries: ['US'],
      rates: [{ label: 'Standard', pricing: { type: 'flat', amountCents: 600 } }],
      freeOverCents: null,
    },
  ],
  ...over,
});

describe('parseRuntimeShippingConfig', () => {
  it('reports an absent row', () => {
    expect(parseRuntimeShippingConfig(null)).toEqual({ status: 'absent' });
    expect(parseRuntimeShippingConfig('')).toEqual({ status: 'absent' });
  });
  it('accepts a valid document', () => {
    const parsed = parseRuntimeShippingConfig(serializeRuntimeShippingConfig(doc()));
    expect(parsed.status).toBe('valid');
  });
  it('keeps the raw value for repair when the JSON is broken', () => {
    const parsed = parseRuntimeShippingConfig('{ not json');
    expect(parsed.status).toBe('invalid');
    if (parsed.status === 'invalid') expect(parsed.raw).toBe('{ not json');
  });
  it('rejects an unsupported schema version', () => {
    const parsed = parseRuntimeShippingConfig(JSON.stringify(doc({ schema: 99 })));
    expect(parsed.status).toBe('invalid');
  });
  it('rejects a document with no usable revision', () => {
    const parsed = parseRuntimeShippingConfig(JSON.stringify({ ...doc(), revision: 'x' }));
    expect(parsed.status).toBe('invalid');
  });
  it('rejects a schema 2 document with a non-boolean enabled', () => {
    // Coercing this to `false` would read as "the merchant switched shipping off"
    // and bypass checkout entirely — the opposite of failing closed.
    const parsed = parseRuntimeShippingConfig(JSON.stringify({ ...doc(), enabled: 'yes' }));
    expect(parsed.status).toBe('invalid');
  });
  it('rejects a schema 2 document with malformed zones or rates', () => {
    expect(parseRuntimeShippingConfig(JSON.stringify({ ...doc(), zones: 'US' })).status).toBe('invalid');
    const badZone = doc({ zones: [{ ...doc().zones[0]!, countries: [1, 2] } as never] });
    expect(parseRuntimeShippingConfig(JSON.stringify(badZone)).status).toBe('invalid');
    const badRate = doc({ zones: [{ ...doc().zones[0]!, rates: [{ label: 'X' }] as never }] });
    expect(parseRuntimeShippingConfig(JSON.stringify(badRate)).status).toBe('invalid');
  });
  it('rejects a schema 2 document with an invalid packaging weight', () => {
    const parsed = parseRuntimeShippingConfig(
      JSON.stringify({ ...doc(), packageWeightGrams: '40' }),
    );
    expect(parsed.status).toBe('invalid');
  });
  it('normalizes a schema 1 flat rate in memory', () => {
    const legacy = {
      schema: 1,
      revision: 3,
      enabled: true,
      zones: [
        {
          name: '\u00c9tats-Unis',
          countries: ['US'],
          rates: [{ label: 'Standard', amountCents: 500 }],
          freeOverCents: null,
        },
      ],
    };
    const parsed = parseRuntimeShippingConfig(JSON.stringify(legacy));
    expect(parsed.status).toBe('valid');
    if (parsed.status === 'valid') {
      expect(parsed.config.zones[0]!.rates[0]!.pricing).toEqual({ type: 'flat', amountCents: 500 });
      expect(parsed.config.packageWeightGrams).toBe(0);
    }
  });
});

describe('effectiveShippingConfig', () => {
  it('inherits build-time zones and the legacy enabled override when absent', () => {
    const off = effectiveShippingConfig(buildTime, { status: 'absent' }, false);
    expect(off.source).toBe('build-time');
    expect(off.config.enabled).toBe(false);
    expect(off.config.zones).toHaveLength(1);
    const on = effectiveShippingConfig(buildTime, { status: 'absent' }, null);
    expect(on.config.enabled).toBe(true);
  });
  it('lets a valid document replace build-time configuration entirely', () => {
    const parsed = parseRuntimeShippingConfig(
      serializeRuntimeShippingConfig(doc({ packageWeightGrams: 40 })),
    );
    const effective = effectiveShippingConfig(buildTime, parsed, false);
    expect(effective.source).toBe('admin');
    // The document owns `enabled`; the legacy override must not leak back in.
    expect(effective.config.enabled).toBe(true);
    expect(effective.config.packageWeightGrams).toBe(40);
    expect(effective.config.zones[0]!.name).toBe('\u00c9tats-Unis');
  });
  it('fails closed on an invalid document instead of restoring build-time rates', () => {
    const effective = effectiveShippingConfig(
      buildTime,
      { status: 'invalid', raw: 'x', error: 'broken' },
      null,
    );
    expect(effective.config.zones).toEqual([]);
    // Enabled must stay true: checkout bypasses shipping when disabled, so
    // flipping this would turn corrupt configuration into free shipping.
    expect(effective.config.enabled).toBe(true);
    expect(effective.issue).toEqual({ source: 'admin', reason: 'broken' });
  });
  it('fails closed on an over-cap build-time configuration', () => {
    const overCap: ShippingConfig = {
      enabled: true,
      zones: [
        {
          countries: ['US'],
          rates: [
            { label: 'A', amountCents: 100 },
            { label: 'B', amountCents: 200 },
            { label: 'C', amountCents: 300 },
            { label: 'D', amountCents: 400 },
            { label: 'E', amountCents: 500 },
          ],
          // Free shipping synthesizes a sixth option — one past Stripe's maximum.
          freeOverCents: 1000,
        },
      ],
    };
    expect(validateBuildTimeShipping(overCap)).toMatch(/au maximum 5 options/i);
    const effective = effectiveShippingConfig(overCap, { status: 'absent' }, null);
    expect(effective.config.zones).toEqual([]);
    expect(effective.issue?.source).toBe('build-time');
  });
  it('accepts a legacy threshold-only zone with no rates', () => {
    // The calculator has always synthesized free shipping for these; the Admin
    // editor requires a rate, but that rule must not retire a working store.
    const thresholdOnly: ShippingConfig = {
      enabled: true,
      zones: [{ countries: ['US'], rates: [], freeOverCents: 5000 }],
    };
    expect(validateBuildTimeShipping(thresholdOnly)).toBeNull();
    const effective = effectiveShippingConfig(thresholdOnly, { status: 'absent' }, null);
    expect(effective.issue).toBeNull();
    expect(effective.config.zones).toHaveLength(1);
  });
  it('still rejects a build-time zone with neither rates nor a threshold', () => {
    // Such a zone can ship nothing; the threshold-only exemption must not widen
    // into accepting it.
    const empty: ShippingConfig = {
      enabled: true,
      zones: [{ countries: ['US'], rates: [], freeOverCents: null }],
    };
    expect(validateBuildTimeShipping(empty)).toMatch(/au moins un tarif de livraison/i);
  });
  it('accepts an ordinary build-time configuration', () => {
    expect(validateBuildTimeShipping(buildTime)).toBeNull();
  });
  it('allows a disabled store with no zones', () => {
    expect(validateBuildTimeShipping({ enabled: false, zones: [] })).toBeNull();
  });
});

const messages = (config: RuntimeShippingConfig) =>
  validateShippingDocument(config).map((e) => e.message);

describe('validateShippingDocument', () => {
  it('accepts a well-formed document', () => {
    expect(validateShippingDocument(doc())).toEqual([]);
  });
  it('requires a zone and rate before enabling', () => {
    expect(messages(doc({ zones: [] }))).toContain(
      'Ajoutez au moins une zone avec un tarif avant d’activer la livraison.',
    );
  });
  it('rejects a country appearing in two zones', () => {
    const two = doc({
      zones: [
        { ...doc().zones[0]!, name: 'A' },
        { ...doc().zones[0]!, name: 'B' },
      ],
    });
    expect(messages(two).some((m) => /déjà dans une autre zone/.test(m))).toBe(true);
  });
  it('rejects duplicate zone names case-insensitively', () => {
    const two = doc({
      zones: [
        { ...doc().zones[0]!, name: 'Home' },
        { ...doc().zones[0]!, name: 'HOME', countries: ['CA'] },
      ],
    });
    expect(messages(two)).toContain('Une autre zone porte déjà ce nom.');
  });
  it('rejects an unknown country code', () => {
    expect(messages(doc({ zones: [{ ...doc().zones[0]!, countries: ['ZZ'] }] }))).toContain(
      'ZZ n’est pas un code pays.',
    );
  });
  it('keeps the catch-all alone and last', () => {
    const mixed = doc({ zones: [{ ...doc().zones[0]!, countries: ['*', 'US'] }] });
    expect(messages(mixed)).toContain(
      '«\u202fReste du monde\u202f» ne peut pas être combiné avec des pays précis.',
    );
    const notLast = doc({
      zones: [
        { ...doc().zones[0]!, name: 'World', countries: ['*'] },
        { ...doc().zones[0]!, name: 'US', countries: ['US'] },
      ],
    });
    expect(messages(notLast)).toContain('«\u202fReste du monde\u202f» doit être la dernière zone.');
  });
  it('rejects duplicate rate labels within a zone', () => {
    const dupe = doc({
      zones: [
        {
          ...doc().zones[0]!,
          rates: [
            { label: 'Standard', pricing: { type: 'flat', amountCents: 100 } },
            { label: 'standard', pricing: { type: 'flat', amountCents: 200 } },
          ],
        },
      ],
    });
    expect(messages(dupe)).toContain('Un autre tarif de cette zone porte déjà ce libellé.');
  });
  it('reserves the free-shipping label while a threshold is set', () => {
    const collide = doc({
      zones: [
        {
          ...doc().zones[0]!,
          freeOverCents: 5000,
          rates: [{ label: FREE_SHIPPING_LABEL, pricing: { type: 'flat', amountCents: 0 } }],
        },
      ],
    });
    expect(messages(collide).some((m) => /réservé/.test(m))).toBe(true);
  });
  it('enforces the five-option ceiling with the synthesized free option', () => {
    const rates = ['A', 'B', 'C', 'D', 'E'].map((label) => ({
      label,
      pricing: { type: 'flat' as const, amountCents: 100 },
    }));
    expect(messages(doc({ zones: [{ ...doc().zones[0]!, rates }] }))).toEqual([]);
    const withFree = doc({ zones: [{ ...doc().zones[0]!, rates, freeOverCents: 1000 }] });
    expect(messages(withFree).some((m) => /au maximum 5 options/i.test(m))).toBe(true);
  });
  it('requires strictly increasing band maxima', () => {
    const bands = doc({
      zones: [
        {
          ...doc().zones[0]!,
          rates: [
            {
              label: 'By weight',
              pricing: {
                type: 'weight',
                bands: [
                  { upToGrams: 1000, amountCents: 500 },
                  { upToGrams: 500, amountCents: 800 },
                ],
              },
            },
          ],
        },
      ],
    });
    expect(messages(bands)).toContain(
      'Le maximum de chaque tranche doit dépasser celui de la tranche précédente.',
    );
  });
  it('allows no maximum only on the final band', () => {
    const bands = doc({
      zones: [
        {
          ...doc().zones[0]!,
          rates: [
            {
              label: 'By weight',
              pricing: {
                type: 'weight',
                bands: [
                  { upToGrams: null, amountCents: 500 },
                  { upToGrams: 1000, amountCents: 800 },
                ],
              },
            },
          ],
        },
      ],
    });
    expect(messages(bands)).toContain('Seule la dernière tranche peut être sans maximum.');
  });
  it('accepts a pickup rate and validates its fee like a flat price', () => {
    const pickup = doc({
      zones: [
        {
          ...doc().zones[0]!,
          rates: [{ label: 'Local pickup', pricing: { type: 'pickup', amountCents: 0 } }],
        },
      ],
    });
    expect(validateShippingDocument(pickup)).toEqual([]);
    const bad = doc({
      zones: [
        {
          ...doc().zones[0]!,
          rates: [{ label: 'Local pickup', pricing: { type: 'pickup', amountCents: -1 } }],
        },
      ],
    });
    expect(messages(bad)).toContain('Indiquez un prix.');
  });
  it('accepts a relay rate priced like a home rate, and checks its offer’s shape', () => {
    const relay = (pricing: unknown) =>
      doc({
        zones: [
          {
            ...doc().zones[0]!,
            rates: [{ label: 'Mondial Relay', pricing: pricing as RuntimeShippingConfig['zones'][number]['rates'][number]['pricing'] }],
          },
        ],
      });
    const flat = { type: 'flat', amountCents: 390 };
    expect(validateShippingDocument(relay({ type: 'relay', offer: 'MONR-CpourToi', price: flat }))).toEqual([]);
    expect(
      validateShippingDocument(
        relay({ type: 'relay', offer: 'CHRP-ChronoRelais', price: { type: 'weight', bands: [{ upToGrams: null, amountCents: 590 }] } }),
      ),
    ).toEqual([]);
    // A code this core does not list is still well formed: checkout drops it.
    expect(validateShippingDocument(relay({ type: 'relay', offer: 'ABCD-Retired', price: flat }))).toEqual([]);
    expect(messages(relay({ type: 'relay', offer: 'MONRCpourToi', price: flat }))).toContain(
      'Choisissez une offre de point relais.',
    );
    expect(messages(relay({ type: 'relay', offer: 'MONR-CpourToi', price: { type: 'pickup', amountCents: 0 } }))).toContain(
      'Choisissez un mode de tarification.',
    );
    expect(messages(relay({ type: 'relay', offer: 'MONR-CpourToi', price: { type: 'flat', amountCents: -1 } }))).toContain(
      'Indiquez un prix.',
    );
  });
  it('reads a document an older core saved, and refuses one from a newer core', () => {
    expect(parseRuntimeShippingConfig(serializeRuntimeShippingConfig(doc({ schema: 3 }))).status).toBe('valid');
    expect(parseRuntimeShippingConfig(serializeRuntimeShippingConfig(doc({ schema: 4 }))).status).toBe('valid');
    expect(parseRuntimeShippingConfig(serializeRuntimeShippingConfig(doc({ schema: 5 }))).status).toBe('valid');
    expect(parseRuntimeShippingConfig(serializeRuntimeShippingConfig(doc({ schema: 6 }))).status).toBe('valid');
    expect(parseRuntimeShippingConfig(serializeRuntimeShippingConfig(doc({ schema: 7 }))).status).toBe('valid');
    expect(SHIPPING_SCHEMA_VERSION).toBe(8);
    expect(parseRuntimeShippingConfig(serializeRuntimeShippingConfig(doc({ schema: 9 }))).status).toBe('invalid');
  });
  it('requires at least one band on a weight rate', () => {
    const empty = doc({
      zones: [
        {
          ...doc().zones[0]!,
          rates: [{ label: 'By weight', pricing: { type: 'weight', bands: [] } }],
        },
      ],
    });
    expect(messages(empty)).toContain('Ajoutez au moins une tranche de poids.');
  });
});

describe('a rate offered from a threshold (ticket #220)', () => {
  const offered = (freeOverCents: unknown, pricing: RuntimeShippingConfig['zones'][number]['rates'][number]['pricing'] = {
    type: 'relay',
    offer: 'MONR-CpourToi',
    price: { type: 'flat', amountCents: 390 },
  }) =>
    doc({
      zones: [
        {
          name: 'France',
          countries: ['FR'],
          rates: [
            { label: 'Colissimo', pricing: { type: 'flat', amountCents: 690 } },
            { label: 'Mondial Relay', pricing, freeOverCents: freeOverCents as number },
          ],
          freeOverCents: null,
        },
      ],
    });
  const messages = (d: RuntimeShippingConfig) => validateShippingDocument(d).map((e) => e.message);

  it('is written as version 5, and only then', () => {
    expect(shippingSchemaFor(offered(6000))).toBe(5);
    // Without one, the document reads the same under v4: a rollback keeps it.
    expect(shippingSchemaFor(offered(null))).toBe(4);
    expect(shippingSchemaFor(doc())).toBe(4);
  });

  it('reads back whole from a version 5 document', () => {
    const parsed = parseRuntimeShippingConfig(serializeRuntimeShippingConfig(offered(6000)));
    expect(parsed.status).toBe('valid');
    if (parsed.status === 'valid') expect(parsed.config.zones[0]!.rates[1]!.freeOverCents).toBe(6000);
  });

  it('is refused in an older document, which a rollback would read without it', () => {
    const parsed = parseRuntimeShippingConfig(serializeRuntimeShippingConfig({ ...offered(6000), schema: 4 }));
    expect(parsed.status).toBe('invalid');
    if (parsed.status === 'invalid') expect(parsed.error).toBe('La configuration de livraison contient un tarif mal formé.');
    expect(parseRuntimeShippingConfig(serializeRuntimeShippingConfig(offered('60'))).status).toBe('invalid');
  });

  it('must be an amount above zero', () => {
    expect(messages(offered(6000))).toEqual([]);
    expect(messages(offered(0))).toContain('Indiquez un montant supérieur à zéro.');
    expect(messages(offered(-100))).toContain('Indiquez un montant supérieur à zéro.');
    expect(messages(offered(12.5))).toContain('Indiquez un montant supérieur à zéro.');
  });

  it('never stands on a pickup rate', () => {
    expect(messages(offered(6000, { type: 'pickup', amountCents: 200 }))).toEqual([
      'Un retrait sur place ne s’offre pas dès un montant\u202f: indiquez ses frais, 0 pour gratuit.',
    ]);
  });

  it('adds no option to the five a zone may resolve', () => {
    const five = doc({
      zones: [
        {
          name: 'France',
          countries: ['FR'],
          rates: ['A', 'B', 'C', 'D', 'E'].map((label) => ({
            label,
            pricing: { type: 'flat' as const, amountCents: 500 },
            freeOverCents: 3000,
          })),
          freeOverCents: null,
        },
      ],
    });
    expect(messages(five)).toEqual([]);
  });

  it('is checked in build-time configuration like in a saved one', () => {
    const buildTimeOffer: ShippingConfig = {
      enabled: true,
      zones: [
        {
          countries: ['FR'],
          rates: [{ label: 'Retrait', pricing: { type: 'pickup', amountCents: 0 }, freeOverCents: 3000 }],
          freeOverCents: null,
        },
      ],
    };
    expect(validateBuildTimeShipping(buildTimeOffer)).toBe(
      'Un retrait sur place ne s’offre pas dès un montant\u202f: indiquez ses frais, 0 pour gratuit.',
    );
  });

  it('round-trips through the editor', () => {
    const [, rate] = documentToForm(offered(6000), 'eur', 'g', formatWeightValue).zones[0]!.rates;
    expect(rate).toMatchObject({ mode: 'relay', amountValue: '3.9', freeOverValue: '60' });
    const [home] = documentToForm(offered(6000), 'eur', 'g', formatWeightValue).zones[0]!.rates;
    expect(home!.freeOverValue).toBe('');
  });

  it('is parsed from « Offert dès » on a delivery rate, and dropped from a pickup', () => {
    const form = (mode: string, freeOver: string) =>
      new TestForm()
        .set('enabled', '1')
        .set('revision', '1')
        .set('zone_order', 'z_a')
        .set('zone[z_a][name]', 'France')
        .set('zone[z_a][countries][]', 'FR')
        .set('zone[z_a][rate_order]', 'r_1')
        .set('zone[z_a][rate][r_1][label]', 'Mondial Relay')
        .set('zone[z_a][rate][r_1][mode]', mode)
        .set('zone[z_a][rate][r_1][relay_offer]', 'MONR-CpourToi')
        .set('zone[z_a][rate][r_1][relay_pricing]', 'flat')
        .set('zone[z_a][rate][r_1][amount]', '3.90')
        .set('zone[z_a][rate][r_1][free_over]', freeOver);
    const options = { currency: 'eur', unit: 'g' as const, relayOffers: ['MONR-CpourToi'] };

    const relay = parseShippingForm(form('relay', '60'), options);
    expect(relay.errors).toEqual([]);
    expect(relay.document.zones[0]!.rates[0]).toEqual({
      label: 'Mondial Relay',
      pricing: { type: 'relay', offer: 'MONR-CpourToi', price: { type: 'flat', amountCents: 390 } },
      freeOverCents: 6000,
    });
    expect(relay.model.zones[0]!.rates[0]!.freeOverValue).toBe('60');

    // Blank: never offered, and nothing written — the document stays a v4 one.
    const blank = parseShippingForm(form('relay', ''), options);
    expect(blank.document.zones[0]!.rates[0]).not.toHaveProperty('freeOverCents');

    const pickup = parseShippingForm(form('pickup', '60'), options);
    expect(pickup.errors).toEqual([]);
    expect(pickup.document.zones[0]!.rates[0]).not.toHaveProperty('freeOverCents');

    for (const typed of ['0', '-5', 'beaucoup']) {
      const refused = parseShippingForm(form('flat', typed), options);
      expect(refused.errors.filter((e) => e.field === 'freeOver').map((e) => [e.rateIndex, e.message])).toEqual([
        [0, 'Indiquez un montant supérieur à zéro.'],
      ]);
    }
  });
});

describe('a rate’s instructions for the buyer (ticket #237)', () => {
  const said = (instructions: unknown, over: Partial<RuntimeShippingConfig['zones'][number]['rates'][number]> = {}) =>
    doc({
      zones: [
        {
          name: 'France',
          countries: ['FR'],
          rates: [
            { label: 'Colissimo', pricing: { type: 'flat', amountCents: 690 } },
            {
              label: 'Retrait à l’atelier',
              pricing: { type: 'pickup', amountCents: 0 },
              instructions: instructions as string,
              ...over,
            },
          ],
          freeOverCents: null,
        },
      ],
    });
  const messages = (d: RuntimeShippingConfig) => validateShippingDocument(d).map((e) => e.message);
  const TEXT = '12 rue des Lilas, Rennes.\n\n- le mercredi, 14 h – 18 h\n- sinon, [écrivez-nous](/pages/contact)';

  it('is written as version 6, and only then', () => {
    expect(shippingSchemaFor(said(TEXT))).toBe(6);
    expect(shippingSchemaFor(said(TEXT, { pricing: { type: 'flat', amountCents: 500 }, freeOverCents: 6000 }))).toBe(6);
    // Without any, a shop's document stays the one an older core reads.
    expect(shippingSchemaFor(said(null))).toBe(4);
    expect(shippingSchemaFor(said(undefined, { pricing: { type: 'flat', amountCents: 500 }, freeOverCents: 6000 }))).toBe(5);
  });

  it('reads back whole from a version 6 document, and reaches the calculator', () => {
    const parsed = parseRuntimeShippingConfig(serializeRuntimeShippingConfig(said(TEXT)));
    expect(parsed.status).toBe('valid');
    if (parsed.status !== 'valid') return;
    expect(parsed.config.zones[0]!.rates[1]!.instructions).toBe(TEXT);
    expect(parsed.config.zones[0]!.rates[0]).not.toHaveProperty('instructions');
    const { config } = effectiveShippingConfig(buildTime, parsed, null);
    expect(config.zones[0]!.rates[1]).toMatchObject({ instructions: TEXT });
  });

  it('is refused in an older document, which a rollback would read without it', () => {
    const parsed = parseRuntimeShippingConfig(serializeRuntimeShippingConfig({ ...said(TEXT), schema: 5 }));
    expect(parsed.status).toBe('invalid');
    if (parsed.status === 'invalid') expect(parsed.error).toBe('La configuration de livraison contient un tarif mal formé.');
    expect(parseRuntimeShippingConfig(serializeRuntimeShippingConfig(said(42))).status).toBe('invalid');
  });

  it('stands on any mode, at most 500 characters, without an image', () => {
    expect(messages(said(TEXT))).toEqual([]);
    expect(messages(said(TEXT, { pricing: { type: 'flat', amountCents: 500 } }))).toEqual([]);
    expect(messages(said('x'.repeat(500)))).toEqual([]);
    expect(messages(said('x'.repeat(501)))).toEqual(['Les instructions ne doivent pas dépasser 500 caractères.']);
    expect(messages(said('Voici l’atelier :\n\n![la porte](/images/porte.jpg)'))).toEqual([
      'Les instructions ne prennent pas d’image\u202f: décrivez le lieu, ou mettez un lien vers une page qui le montre.',
    ]);
    // Raw HTML is text, not an image: the page renders it escaped.
    expect(messages(said('<img src="/images/porte.jpg">'))).toEqual([]);
  });

  it('is checked in build-time configuration like in a saved one', () => {
    const buildTimeSaid: ShippingConfig = {
      enabled: true,
      zones: [
        {
          countries: ['FR'],
          rates: [{ label: 'Retrait', pricing: { type: 'pickup', amountCents: 0 }, instructions: '![x](/x.png)' }],
          freeOverCents: null,
        },
      ],
    };
    expect(validateBuildTimeShipping(buildTimeSaid)).toBe(
      'Les instructions ne prennent pas d’image\u202f: décrivez le lieu, ou mettez un lien vers une page qui le montre.',
    );
  });

  it('round-trips through the editor, trimmed, with Windows line ends folded', () => {
    expect(documentToForm(said(TEXT), 'eur', 'g', formatWeightValue).zones[0]!.rates.map((r) => r.instructionsValue)).toEqual([
      '',
      TEXT,
    ]);
    const form = (instructions: string) =>
      new TestForm()
        .set('enabled', '1')
        .set('revision', '1')
        .set('zone_order', 'z_a')
        .set('zone[z_a][name]', 'France')
        .set('zone[z_a][countries][]', 'FR')
        .set('zone[z_a][rate_order]', 'r_1')
        .set('zone[z_a][rate][r_1][label]', 'Retrait à l’atelier')
        .set('zone[z_a][rate][r_1][mode]', 'pickup')
        .set('zone[z_a][rate][r_1][amount]', '0')
        .set('zone[z_a][rate][r_1][instructions]', instructions);
    const options = { currency: 'eur', unit: 'g' as const };

    const parsed = parseShippingForm(form('  12 rue des Lilas\r\nle mercredi  \r\n'), options);
    expect(parsed.errors).toEqual([]);
    expect(parsed.document.zones[0]!.rates[0]).toMatchObject({ instructions: '12 rue des Lilas\nle mercredi' });
    expect(shippingSchemaFor(parsed.document)).toBe(6);

    // Blank: nothing written, and the document stays the one it was.
    const blank = parseShippingForm(form('   \r\n '), options);
    expect(blank.document.zones[0]!.rates[0]).not.toHaveProperty('instructions');
    expect(shippingSchemaFor(blank.document)).toBe(4);

    // Refused text is kept in the field for the merchant to correct.
    const refused = parseShippingForm(form('x'.repeat(501)), options);
    expect(refused.errors.map((e) => [e.field, e.rateIndex])).toEqual([['instructions', 0]]);
    expect(refused.model.zones[0]!.rates[0]!.instructionsValue).toBe('x'.repeat(501));
  });
});

describe('legacy migration', () => {
  it('names zones deterministically', () => {
    expect(legacyZoneName(['US'], 0)).toBe('\u00c9tats-Unis');
    expect(legacyZoneName(['*'], 1)).toBe('Reste du monde');
    expect(legacyZoneName(['US', 'CA'], 2)).toBe('Zone 3');
  });
  it('builds an editable candidate from raw build-time values', () => {
    const model = migrationCandidate(buildTime, null, 'usd');
    expect(model.revision).toBe(0);
    expect(model.zones[0]!.name).toBe('\u00c9tats-Unis');
    expect(model.zones[0]!.rates.map((r) => r.amountValue)).toEqual(['5', '15']);
    expect(model.zones[0]!.freeOverValue).toBe('50');
  });
  it('shows offending legacy values even when the storefront fails closed', () => {
    const broken: ShippingConfig = {
      enabled: true,
      zones: [{ countries: ['US', 'ZZ'], rates: [{ label: 'Std', amountCents: 500 }], freeOverCents: null }],
    };
    expect(effectiveShippingConfig(broken, { status: 'absent' }, null).config.zones).toEqual([]);
    // Admin still renders the bad code so the merchant can fix it.
    expect(migrationCandidate(broken, null, 'usd').zones[0]!.countries).toEqual(['US', 'ZZ']);
  });
});

describe('documentToForm', () => {
  it('round-trips amounts and weights into editable strings', () => {
    const model = documentToForm(
      doc({
        packageWeightGrams: 40,
        zones: [
          {
            name: '\u00c9tats-Unis',
            countries: ['US'],
            rates: [
              {
                label: 'By weight',
                pricing: {
                  type: 'weight',
                  bands: [
                    { upToGrams: 500, amountCents: 500 },
                    { upToGrams: null, amountCents: 2500 },
                  ],
                },
              },
            ],
            freeOverCents: 5000,
          },
        ],
      }),
      'usd',
      'g',
      formatWeightValue,
    );
    expect(model.packageWeightValue).toBe('40');
    expect(model.zones[0]!.freeOverValue).toBe('50');
    const bands = model.zones[0]!.rates[0]!.bands;
    expect(bands[0]).toMatchObject({ upToValue: '500', noMax: false, amountValue: '5' });
    expect(bands[1]).toMatchObject({ upToValue: '', noMax: true, amountValue: '25' });
  });
});

class TestForm {
  private data = new Map<string, string[]>();
  set(name: string, value: string) {
    this.data.set(name, [...(this.data.get(name) ?? []), value]);
    return this;
  }
  get(name: string) {
    return this.data.get(name)?.[0] ?? null;
  }
  getAll(name: string) {
    return this.data.get(name) ?? [];
  }
}

describe('parseShippingForm', () => {
  const submitted = () =>
    new TestForm()
      .set('enabled', '1')
      .set('revision', '3')
      .set('package_weight', '40')
      .set('zone_order', 'z_a,z_b')
      .set('zone[z_a][name]', '\u00c9tats-Unis')
      .set('zone[z_a][countries][]', 'us')
      .set('zone[z_a][rate_order]', 'r_1,r_2')
      .set('zone[z_a][rate][r_1][label]', 'Standard')
      .set('zone[z_a][rate][r_1][mode]', 'flat')
      .set('zone[z_a][rate][r_1][amount]', '6.00')
      .set('zone[z_a][rate][r_2][label]', 'By weight')
      .set('zone[z_a][rate][r_2][mode]', 'weight')
      .set('zone[z_a][rate][r_2][band_order]', 'b_1,b_2')
      .set('zone[z_a][rate][r_2][band][b_1][up_to]', '500')
      .set('zone[z_a][rate][r_2][band][b_1][amount]', '5')
      .set('zone[z_a][rate][r_2][band][b_2][no_max]', '1')
      .set('zone[z_a][rate][r_2][band][b_2][amount]', '25')
      .set('zone[z_a][free_over]', '50')
      .set('zone[z_b][name]', 'Rest of world')
      .set('zone[z_b][countries][]', '*')
      .set('zone[z_b][rate_order]', 'r_3')
      .set('zone[z_b][rate][r_3][label]', 'International')
      .set('zone[z_b][rate][r_3][mode]', 'flat')
      .set('zone[z_b][rate][r_3][amount]', '30');

  it('parses a complete submission into a valid document', () => {
    const { document, revision, errors } = parseShippingForm(submitted(), {
      currency: 'usd',
      unit: 'g',
    });
    expect(errors).toEqual([]);
    expect(revision).toBe(3);
    expect(document.enabled).toBe(true);
    expect(document.packageWeightGrams).toBe(40);
    expect(document.zones[0]!.countries).toEqual(['US']);
    expect(document.zones[0]!.rates[0]!.pricing).toEqual({ type: 'flat', amountCents: 600 });
    expect(document.zones[0]!.rates[1]!.pricing).toEqual({
      type: 'weight',
      bands: [
        { upToGrams: 500, amountCents: 500 },
        { upToGrams: null, amountCents: 2500 },
      ],
    });
    expect(document.zones[1]!.rates[0]!.pricing).toEqual({ type: 'flat', amountCents: 3000 });
  });
  it('preserves order and ignores unreferenced rows', () => {
    const form = submitted().set('zone[z_ghost][name]', 'Nowhere');
    const { document } = parseShippingForm(form, { currency: 'usd', unit: 'g' });
    expect(document.zones.map((z) => z.name)).toEqual(['\u00c9tats-Unis', 'Rest of world']);
  });
  it('parses a pickup rate from the editor', () => {
    const form = new TestForm()
      .set('enabled', '1')
      .set('revision', '1')
      .set('zone_order', 'z_a')
      .set('zone[z_a][name]', 'US')
      .set('zone[z_a][countries][]', 'US')
      .set('zone[z_a][rate_order]', 'r_1')
      .set('zone[z_a][rate][r_1][label]', 'Local pickup')
      .set('zone[z_a][rate][r_1][mode]', 'pickup')
      .set('zone[z_a][rate][r_1][amount]', '0');
    const { document, errors } = parseShippingForm(form, { currency: 'usd', unit: 'g' });
    expect(errors).toEqual([]);
    expect(document.zones[0]!.rates[0]!.pricing).toEqual({ type: 'pickup', amountCents: 0 });
  });
  it('parses a relay rate from the editor, flat or by weight, on an offer it can buy', () => {
    const relayForm = (pricing: 'flat' | 'weight', offer = 'MONR-CpourToi') =>
      new TestForm()
        .set('enabled', '1')
        .set('revision', '1')
        .set('zone_order', 'z_a')
        .set('zone[z_a][name]', 'France')
        .set('zone[z_a][countries][]', 'FR')
        .set('zone[z_a][rate_order]', 'r_1')
        .set('zone[z_a][rate][r_1][label]', 'Point relais')
        .set('zone[z_a][rate][r_1][mode]', 'relay')
        .set('zone[z_a][rate][r_1][relay_offer]', offer)
        .set('zone[z_a][rate][r_1][relay_pricing]', pricing)
        .set('zone[z_a][rate][r_1][amount]', '3.90')
        .set('zone[z_a][rate][r_1][band_order]', 'b_1')
        .set('zone[z_a][rate][r_1][band][b_1][no_max]', '1')
        .set('zone[z_a][rate][r_1][band][b_1][amount]', '4.90');
    const options = { currency: 'eur', unit: 'g' as const, relayOffers: ['MONR-CpourToi'] };

    const flat = parseShippingForm(relayForm('flat'), options);
    expect(flat.errors).toEqual([]);
    expect(flat.document.zones[0]!.rates[0]!.pricing).toEqual({
      type: 'relay',
      offer: 'MONR-CpourToi',
      price: { type: 'flat', amountCents: 390 },
    });
    expect(flat.model.zones[0]!.rates[0]).toMatchObject({ mode: 'relay', relayOffer: 'MONR-CpourToi', relayPricing: 'flat' });

    const weight = parseShippingForm(relayForm('weight'), options);
    expect(weight.errors).toEqual([]);
    expect(weight.document.zones[0]!.rates[0]!.pricing).toEqual({
      type: 'relay',
      offer: 'MONR-CpourToi',
      price: { type: 'weight', bands: [{ upToGrams: null, amountCents: 490 }] },
    });

    // An offer outside the catalogue is refused on save, once; a blank one too.
    for (const offer of ['UPSE-StandardAP', '']) {
      const refused = parseShippingForm(relayForm('flat', offer), options);
      expect(refused.errors.filter((e) => e.field === 'offer').map((e) => e.message)).toEqual([
        'Choisissez une offre de point relais.',
      ]);
    }
  });
  it('round-trips a relay rate through the editor model', () => {
    const relayDoc = doc({
      zones: [
        {
          ...doc().zones[0]!,
          rates: [
            {
              label: 'Chrono Relais',
              pricing: {
                type: 'relay',
                offer: 'CHRP-ChronoRelais',
                price: { type: 'weight', bands: [{ upToGrams: 1000, amountCents: 590 }] },
              },
            },
          ],
        },
      ],
    });
    const [rate] = documentToForm(relayDoc, 'eur', 'g', formatWeightValue).zones[0]!.rates;
    expect(rate).toMatchObject({
      mode: 'relay',
      relayOffer: 'CHRP-ChronoRelais',
      relayPricing: 'weight',
      amountValue: '',
      bands: [{ upToValue: '1000', noMax: false, amountValue: '5.9' }],
    });
  });
  it('scales amounts by the currency, not by a hardcoded 100', () => {
    const { document } = parseShippingForm(submitted(), { currency: 'jpy', unit: 'g' });
    expect(document.zones[0]!.rates[0]!.pricing).toEqual({ type: 'flat', amountCents: 6 });
  });
  it('reports a band weight the merchant mistyped', () => {
    const bad = new TestForm()
      .set('enabled', '1')
      .set('revision', '1')
      .set('zone_order', 'z_a')
      .set('zone[z_a][name]', 'US')
      .set('zone[z_a][countries][]', 'US')
      .set('zone[z_a][rate_order]', 'r_1')
      .set('zone[z_a][rate][r_1][label]', 'By weight')
      .set('zone[z_a][rate][r_1][mode]', 'weight')
      .set('zone[z_a][rate][r_1][band_order]', 'b_1')
      .set('zone[z_a][rate][r_1][band][b_1][up_to]', 'heavy')
      .set('zone[z_a][rate][r_1][band][b_1][amount]', '5');
    const { errors } = parseShippingForm(bad, { currency: 'usd', unit: 'g' });
    expect(errors.some((e) => e.field === 'upTo')).toBe(true);
  });
});

describe('fingerprintRawConfig', () => {
  it('is stable for the same bytes and differs for a repair', async () => {
    const a = await fingerprintRawConfig('{ broken');
    expect(await fingerprintRawConfig('{ broken')).toBe(a);
    expect(await fingerprintRawConfig('{ broken ')).not.toBe(a);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('a rate limited to postal codes (ticket #317)', () => {
  type Rate = RuntimeShippingConfig['zones'][number]['rates'][number];
  const local = (postalCodes: unknown, over: Partial<Rate> = {}) =>
    doc({
      zones: [
        {
          name: 'France',
          countries: ['FR'],
          rates: [
            { label: 'Colissimo', pricing: { type: 'flat', amountCents: 690 } },
            {
              label: 'Livraison à Figeac',
              pricing: { type: 'flat', amountCents: 500 },
              postalCodes: postalCodes as string[],
              ...over,
            },
          ],
          freeOverCents: null,
        },
      ],
    });
  const messages = (d: RuntimeShippingConfig) => validateShippingDocument(d).map((e) => e.message);

  it('is written as version 7, and only then', () => {
    expect(shippingSchemaFor(local(['46', '12700']))).toBe(7);
    expect(shippingSchemaFor(local(['46'], { instructions: 'Le mardi.' }))).toBe(7);
    expect(shippingSchemaFor(local(null))).toBe(4);
    expect(shippingSchemaFor(local([]))).toBe(4);
    expect(shippingSchemaFor(local(null, { instructions: 'Le mardi.' }))).toBe(6);
  });

  it('reads back whole from a version 7 document, and reaches the calculator', () => {
    const parsed = parseRuntimeShippingConfig(serializeRuntimeShippingConfig(local(['46', '12700'])));
    expect(parsed.status).toBe('valid');
    if (parsed.status !== 'valid') return;
    expect(parsed.config.zones[0]!.rates[1]!.postalCodes).toEqual(['46', '12700']);
    expect(parsed.config.zones[0]!.rates[0]).not.toHaveProperty('postalCodes');
    const { config } = effectiveShippingConfig(buildTime, parsed, null);
    expect(config.zones[0]!.rates[1]).toMatchObject({ postalCodes: ['46', '12700'] });
  });

  it('is refused in an older document, which a rollback would offer to the whole zone', () => {
    const older = parseRuntimeShippingConfig(serializeRuntimeShippingConfig({ ...local(['46']), schema: 6 }));
    expect(older.status).toBe('invalid');
    if (older.status === 'invalid') expect(older.error).toBe('La configuration de livraison contient un tarif mal formé.');
    expect(parseRuntimeShippingConfig(serializeRuntimeShippingConfig(local('46'))).status).toBe('invalid');
    expect(parseRuntimeShippingConfig(serializeRuntimeShippingConfig(local(['46 100']))).status).toBe('invalid');
  });

  it('stands on a home rate alone, flat or by weight', () => {
    expect(messages(local(['46']))).toEqual([]);
    expect(messages(local(['46'], { pricing: { type: 'weight', bands: [{ upToGrams: null, amountCents: 900 }] } }))).toEqual([]);
    const mode = 'Seule une livraison à domicile se limite à des codes postaux\u202f: un retrait n’envoie rien, et un point relais n’est pas l’adresse.';
    expect(messages(local(['46'], { pricing: { type: 'pickup', amountCents: 0 } }))).toEqual([mode]);
    expect(
      messages(local(['46'], { pricing: { type: 'relay', offer: 'MONR-CpourToi', price: { type: 'flat', amountCents: 390 } } })),
    ).toEqual([mode]);
    expect(messages(local(['46!']))).toEqual(['Les codes postaux de ce tarif sont mal formés (100 au plus, chiffres et lettres).']);
  });

  it('is checked in build-time configuration like in a saved one', () => {
    const buildTimeLocal: ShippingConfig = {
      enabled: true,
      zones: [
        {
          countries: ['FR'],
          rates: [{ label: 'Retrait', pricing: { type: 'pickup', amountCents: 0 }, postalCodes: ['46'] }],
          freeOverCents: null,
        },
      ],
    };
    expect(validateBuildTimeShipping(buildTimeLocal)).toMatch(/^Seule une livraison à domicile/);
  });

  it('round-trips through the editor, normalized, and only on a home rate', () => {
    expect(documentToForm(local(['46', '12700']), 'eur', 'g', formatWeightValue).zones[0]!.rates.map((r) => r.postalCodesValue)).toEqual([
      '',
      '46, 12700',
    ]);
    const form = (codes: string, mode = 'flat') =>
      new TestForm()
        .set('enabled', '1')
        .set('revision', '1')
        .set('zone_order', 'z_a')
        .set('zone[z_a][name]', 'France')
        .set('zone[z_a][countries][]', 'FR')
        .set('zone[z_a][rate_order]', 'r_1')
        .set('zone[z_a][rate][r_1][label]', 'Livraison à Figeac')
        .set('zone[z_a][rate][r_1][mode]', mode)
        .set('zone[z_a][rate][r_1][amount]', '5')
        .set('zone[z_a][rate][r_1][postal_codes]', codes);
    const options = { currency: 'eur', unit: 'g' as const };

    const parsed = parseShippingForm(form('46 ; 12700, 46'), options);
    expect(parsed.errors).toEqual([]);
    expect(parsed.document.zones[0]!.rates[0]).toMatchObject({ postalCodes: ['46', '12700'] });
    expect(shippingSchemaFor(parsed.document)).toBe(7);

    // Blank: the whole zone, and the document an older core reads.
    const blank = parseShippingForm(form('  '), options);
    expect(blank.document.zones[0]!.rates[0]).not.toHaveProperty('postalCodes');
    expect(shippingSchemaFor(blank.document)).toBe(4);

    // A pickup shows no field: a value left from another mode goes.
    const pickup = parseShippingForm(form('46', 'pickup'), options);
    expect(pickup.errors).toEqual([]);
    expect(pickup.document.zones[0]!.rates[0]).not.toHaveProperty('postalCodes');

    // Refused text is kept in the field for the merchant to correct.
    const refused = parseShippingForm(form('46, Figeac!'), options);
    expect(refused.errors.map((e) => [e.field, e.rateIndex, e.message])).toEqual([
      ['postalCodes', 0, '«\u202fFigeac!\u202f» n’est pas un code postal\u202f: des chiffres et des lettres, sans espace ni autre signe, les codes séparés par des virgules.'],
    ]);
    expect(refused.model.zones[0]!.rates[0]!.postalCodesValue).toBe('46, Figeac!');
  });
});

describe('a rate with a calendar (ADR 0042)', () => {
  type Rate = RuntimeShippingConfig['zones'][number]['rates'][number];
  const calendar = {
    leadHours: 24,
    slotMinutes: 60,
    week: [['09:00-12:00', '14:00-18:00'], [], [], [], [], ['09:00-12:00'], []],
    closed: ['2026-12-25'],
    horizonDays: 14,
    perSlot: 4,
  };
  const booked = (over: Partial<Rate> = {}, cal: unknown = calendar) =>
    doc({
      zones: [
        {
          name: 'France',
          countries: ['FR'],
          rates: [
            { label: 'Colissimo', pricing: { type: 'flat', amountCents: 690 } },
            {
              label: 'Retrait à l’atelier',
              pricing: { type: 'pickup', amountCents: 0 },
              calendar: cal as Rate['calendar'],
              ...over,
            },
          ],
          freeOverCents: null,
        },
      ],
    });
  const messages = (d: RuntimeShippingConfig) => validateShippingDocument(d).map((e) => e.message);

  it('is written as version 8, and only then', () => {
    expect(shippingSchemaFor(booked())).toBe(8);
    expect(shippingSchemaFor(booked({}, null))).toBe(4);
  });

  it('reads back whole from a version 8 document, and reaches the calculator', () => {
    const parsed = parseRuntimeShippingConfig(serializeRuntimeShippingConfig(booked()));
    expect(parsed.status).toBe('valid');
    if (parsed.status !== 'valid') return;
    expect(parsed.config.zones[0]!.rates[1]!.calendar).toEqual(calendar);
    expect(parsed.config.zones[0]!.rates[0]).not.toHaveProperty('calendar');
    const { config } = effectiveShippingConfig(buildTime, parsed, null);
    expect(config.zones[0]!.rates[1]).toMatchObject({ calendar });
  });

  it('is refused in an older document, which a rollback would sell without a slot', () => {
    const older = parseRuntimeShippingConfig(serializeRuntimeShippingConfig({ ...booked(), schema: 7 }));
    expect(older.status).toBe('invalid');
  });

  it('stands on a pickup, or on a local delivery, never on a carrier', () => {
    expect(messages(booked())).toEqual([]);
    expect(messages(booked({ pricing: { type: 'flat', amountCents: 500 }, postalCodes: ['46'] }))).toEqual([]);
    const mode = 'Seuls un retrait et une livraison locale (limitée à des codes postaux) font choisir un créneau : un transporteur ne passe pas à l’heure choisie.';
    expect(messages(booked({ pricing: { type: 'flat', amountCents: 500 } }))).toEqual([mode]);
    expect(
      messages(booked({ pricing: { type: 'relay', offer: 'MONR-CpourToi', price: { type: 'flat', amountCents: 390 } } })),
    ).toEqual([mode]);
  });

  it('is held to its limits', () => {
    expect(messages(booked({}, { ...calendar, slotMinutes: 50 }))).toEqual(['Choisissez une durée de créneau, en quarts d’heure.']);
    expect(messages(booked({}, { ...calendar, week: [[], [], [], [], [], [], []] }))).toEqual([
      'Indiquez au moins une plage d’ouverture assez longue pour un créneau.',
    ]);
    expect(messages(booked({}, { ...calendar, perSlot: 0 }))).toEqual([
      'Indiquez un nombre de commandes par créneau entre 1 et 999, ou laissez vide.',
    ]);
    expect(messages(booked({}, { ...calendar, leadHours: 24 * 20 }))).toEqual([
      'Le délai de préparation dépasse le dernier jour proposé : aucun créneau ne serait jamais libre.',
    ]);
  });

  it('is checked in build-time configuration like in a saved one', () => {
    const buildTimeBooked: ShippingConfig = {
      enabled: true,
      zones: [
        {
          countries: ['FR'],
          rates: [{ label: 'Colissimo', pricing: { type: 'flat', amountCents: 690 }, calendar }],
          freeOverCents: null,
        },
      ],
    };
    expect(validateBuildTimeShipping(buildTimeBooked)).toMatch(/^Seuls un retrait/);
  });

  it('round-trips through the editor, and a relay rate shows none', () => {
    const model = documentToForm(booked(), 'eur', 'g', formatWeightValue).zones[0]!.rates[1]!;
    expect(model.calendarOn).toBe(true);
    expect(model.calendar.weekValues[0]).toBe('9h-12h, 14h-18h');
    expect(model.calendar.closedValue).toBe('25/12/2026');
    const form = (mode = 'pickup', hours = '9h-12h, 14h-18h') =>
      new TestForm()
        .set('enabled', '1')
        .set('revision', '1')
        .set('zone_order', 'z_a')
        .set('zone[z_a][name]', 'France')
        .set('zone[z_a][countries][]', 'FR')
        .set('zone[z_a][rate_order]', 'r_1')
        .set('zone[z_a][rate][r_1][label]', 'Retrait à l’atelier')
        .set('zone[z_a][rate][r_1][mode]', mode)
        .set('zone[z_a][rate][r_1][amount]', '0')
        .set('zone[z_a][rate][r_1][calendar][on]', '1')
        .set('zone[z_a][rate][r_1][calendar][lead]', '24')
        .set('zone[z_a][rate][r_1][calendar][slot]', '60')
        .set('zone[z_a][rate][r_1][calendar][day0]', hours)
        .set('zone[z_a][rate][r_1][calendar][day5]', '9h à 12h')
        .set('zone[z_a][rate][r_1][calendar][closed]', '25/12/2026')
        .set('zone[z_a][rate][r_1][calendar][horizon]', '14')
        .set('zone[z_a][rate][r_1][calendar][per_slot]', '4');
    const options = { currency: 'eur', unit: 'g' as const };

    const parsed = parseShippingForm(form(), options);
    expect(parsed.errors).toEqual([]);
    expect(parsed.document.zones[0]!.rates[0]!.calendar).toEqual(calendar);
    expect(shippingSchemaFor(parsed.document)).toBe(8);

    // A relay rate keeps its point's hours: a calendar left from another mode goes.
    const relay = parseShippingForm(form('relay'), options);
    expect(relay.document.zones[0]!.rates[0]).not.toHaveProperty('calendar');

    // Refused text is kept in the field for the merchant to correct.
    const refused = parseShippingForm(form('pickup', '9h-midi'), options);
    expect(refused.errors.map((e) => [e.field, e.message])).toEqual([
      ['calendar', 'Lundi : « 9h-midi » n’est pas une plage horaire. Écrivez par exemple « 8h-12h30, 14h-19h ».'],
    ]);
    expect(refused.model.zones[0]!.rates[0]!.calendar.weekValues[0]).toBe('9h-midi');
  });
});
