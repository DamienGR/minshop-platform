import { describe, it, expect } from 'vitest';
import {
  bandFor,
  zonesRequireWeight,
  computeShipping,
  quoteShipping,
  shippingZoneFor,
  allowedCountries,
  hasCatchAllZone,
  normalizeRate,
  zoneOffersRelay,
  zoneHasInstructions,
  zoneHasLocalRates,
  zoneHasCalendars,
  deliveryMethodOf,
  parseDeliveryMethod,
  FREE_SHIPPING_LABEL,
  type ShippingConfig,
  type WeightBand,
} from './calculator';

const cfg: ShippingConfig = {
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
    { countries: ['CA', 'MX'], rates: [{ label: 'Standard', amountCents: 1500 }], freeOverCents: null },
    { countries: ['*'], rates: [{ label: 'International', amountCents: 3000 }], freeOverCents: null },
  ],
};

const labels = (config: ShippingConfig, subtotal: number, country: string, grams: number | null) =>
  quoteShipping(config, { subtotalCents: subtotal, country, itemWeightGrams: grams }).options.map(
    (o) => o.label,
  );

const BANDS: WeightBand[] = [
  { upToGrams: 500, amountCents: 500 },
  { upToGrams: 1000, amountCents: 800 },
  { upToGrams: 5000, amountCents: 1500 },
  { upToGrams: null, amountCents: 2500 },
];

const weightCfg: ShippingConfig = {
  enabled: true,
  packageWeightGrams: 1,
  zones: [
    {
      name: 'United States',
      countries: ['US'],
      rates: [{ label: 'Standard', pricing: { type: 'weight', bands: BANDS } }],
      freeOverCents: null,
    },
  ],
};

describe('shippingZoneFor', () => {
  it('matches an exact country (case-insensitive)', () => {
    expect(normalizeRate(shippingZoneFor('us', cfg.zones)!.rates[0]!).label).toBe('Standard');
    const ca = normalizeRate(shippingZoneFor('CA', cfg.zones)!.rates[0]!).pricing;
    expect(ca).toEqual({ type: 'flat', amountCents: 1500 });
  });
  it('falls back to the catch-all zone', () => {
    expect(normalizeRate(shippingZoneFor('GB', cfg.zones)!.rates[0]!).label).toBe('International');
  });
  it('returns null when no zone matches and there is no catch-all', () => {
    const noCatch: ShippingConfig = {
      enabled: true,
      zones: [{ countries: ['US'], rates: [], freeOverCents: null }],
    };
    expect(shippingZoneFor('GB', noCatch.zones)).toBeNull();
  });
});

describe('computeShipping (legacy wrapper)', () => {
  it('returns the matching zone rates', () => {
    expect(computeShipping(1000, 'US', cfg).map((o) => o.label)).toEqual(['Standard', 'Express']);
  });
  it('prepends a free option once the subtotal qualifies', () => {
    const opts = computeShipping(5000, 'US', cfg);
    expect(opts[0]).toEqual({ label: FREE_SHIPPING_LABEL, amountCents: 0 });
    expect(opts).toHaveLength(3);
  });
  it('names the free option in the storefront language', () => {
    // Stripe's hosted page shows it beside the merchant's own French rates, and
    // the order keeps it: an English label here reached French buyers (étape 4).
    expect(FREE_SHIPPING_LABEL).toBe('Livraison offerte');
  });
  it('does not offer free below the threshold', () => {
    expect(computeShipping(4999, 'US', cfg).some((o) => o.amountCents === 0)).toBe(false);
  });
  it('uses the catch-all for unlisted countries', () => {
    expect(computeShipping(1000, 'JP', cfg)).toEqual([{ label: 'International', amountCents: 3000 }]);
  });
  it('returns [] when shipping is disabled', () => {
    expect(computeShipping(1000, 'US', { ...cfg, enabled: false })).toEqual([]);
  });
  it('returns [] for an unshippable destination (no catch-all)', () => {
    const dom: ShippingConfig = {
      enabled: true,
      zones: [{ countries: ['US'], rates: [{ label: 'Std', amountCents: 500 }], freeOverCents: null }],
    };
    expect(computeShipping(1000, 'GB', dom)).toEqual([]);
  });
});

describe('legacy rate normalization', () => {
  it('reads a flat-rate-era rate unchanged', () => {
    expect(normalizeRate({ label: 'Standard', amountCents: 500 })).toEqual({
      label: 'Standard',
      pricing: { type: 'flat', amountCents: 500 },
    });
  });
  it('leaves an already-normalized rate alone', () => {
    const rate = { label: 'Standard', pricing: { type: 'flat' as const, amountCents: 500 } };
    expect(normalizeRate(rate)).toBe(rate);
  });
});

describe('weight bands', () => {
  it('selects the band at its exact boundary', () => {
    // 499 g + 1 g packaging === the 500 g band's maximum.
    const quote = quoteShipping(weightCfg, {
      subtotalCents: 1000,
      country: 'US',
      itemWeightGrams: 499,
    });
    expect(quote.shipmentWeightGrams).toBe(500);
    expect(quote.options).toEqual([{ label: 'Standard', amountCents: 500 }]);
  });
  it('moves to the next band one gram above a boundary', () => {
    const quote = quoteShipping(weightCfg, {
      subtotalCents: 1000,
      country: 'US',
      itemWeightGrams: 500,
    });
    expect(quote.shipmentWeightGrams).toBe(501);
    expect(quote.options).toEqual([{ label: 'Standard', amountCents: 800 }]);
  });
  it('uses the unlimited final band for a heavy order', () => {
    expect(bandFor(9_000, BANDS)).toEqual({ upToGrams: null, amountCents: 2500 });
  });
  it('omits a service heavier than its finite final band', () => {
    const capped: ShippingConfig = {
      ...weightCfg,
      zones: [
        {
          ...weightCfg.zones[0]!,
          rates: [
            {
              label: 'Standard',
              pricing: { type: 'weight', bands: [{ upToGrams: 1000, amountCents: 500 }] },
            },
          ],
        },
      ],
    };
    const quote = quoteShipping(capped, {
      subtotalCents: 1000,
      country: 'US',
      itemWeightGrams: 2000,
    });
    expect(quote.options).toEqual([]);
    expect(quote.omitted).toEqual([{ label: 'Standard', reason: 'overweight' }]);
  });
  it('adds the package allowance exactly once', () => {
    const twoRates: ShippingConfig = {
      ...weightCfg,
      packageWeightGrams: 100,
      zones: [
        {
          ...weightCfg.zones[0]!,
          rates: [
            { label: 'A', pricing: { type: 'weight', bands: BANDS } },
            { label: 'B', pricing: { type: 'weight', bands: BANDS } },
          ],
        },
      ],
    };
    const quote = quoteShipping(twoRates, {
      subtotalCents: 0,
      country: 'US',
      itemWeightGrams: 400,
    });
    expect(quote.shipmentWeightGrams).toBe(500);
  });
  it('treats zero weight and zero-priced bands as valid', () => {
    const free: ShippingConfig = {
      enabled: true,
      zones: [
        {
          countries: ['US'],
          rates: [
            { label: 'Letter', pricing: { type: 'weight', bands: [{ upToGrams: 50, amountCents: 0 }] } },
          ],
          freeOverCents: null,
        },
      ],
    };
    const quote = quoteShipping(free, { subtotalCents: 0, country: 'US', itemWeightGrams: 0 });
    expect(quote.options).toEqual([{ label: 'Letter', amountCents: 0 }]);
  });
});

describe('local pickup', () => {
  const pickupZone: ShippingConfig = {
    enabled: true,
    zones: [
      {
        countries: ['US'],
        rates: [
          { label: 'By weight', pricing: { type: 'weight', bands: [{ upToGrams: 1000, amountCents: 500 }] } },
          { label: 'Local pickup', pricing: { type: 'pickup', amountCents: 0 } },
        ],
        freeOverCents: null,
      },
    ],
  };
  it('survives an unknown weight — the shopper carries it', () => {
    const quote = quoteShipping(pickupZone, { subtotalCents: 0, country: 'US', itemWeightGrams: null });
    expect(quote.options).toEqual([{ label: 'Local pickup', amountCents: 0, pickup: true }]);
    expect(quote.omitted).toEqual([{ label: 'By weight', reason: 'missing_weight' }]);
  });
  it('survives an order heavier than every carrier band', () => {
    const quote = quoteShipping(pickupZone, { subtotalCents: 0, country: 'US', itemWeightGrams: 99_999 });
    expect(quote.options).toEqual([{ label: 'Local pickup', amountCents: 0, pickup: true }]);
  });
  it('may charge a packing fee', () => {
    const feeZone: ShippingConfig = {
      enabled: true,
      zones: [
        { countries: ['US'], rates: [{ label: 'Pickup', pricing: { type: 'pickup', amountCents: 200 } }], freeOverCents: null },
      ],
    };
    const quote = quoteShipping(feeZone, { subtotalCents: 0, country: 'US', itemWeightGrams: 100 });
    expect(quote.options).toEqual([{ label: 'Pickup', amountCents: 200, pickup: true }]);
  });
  it('never lets a free-over threshold conjure a delivery in a pickup-only zone', () => {
    // "Free shipping" is a delivery promise; a merchant who configured only
    // pickup has no way to fulfil it.
    const pickupOnly: ShippingConfig = {
      enabled: true,
      zones: [
        {
          countries: ['US'],
          rates: [{ label: 'Local pickup', pricing: { type: 'pickup', amountCents: 0 } }],
          freeOverCents: 1000,
        },
      ],
    };
    const quote = quoteShipping(pickupOnly, { subtotalCents: 5000, country: 'US', itemWeightGrams: 100 });
    expect(quote.options).toEqual([{ label: 'Local pickup', amountCents: 0, pickup: true }]);
  });
  it('does not offer free delivery when the only delivery rate was omitted', () => {
    const quote = quoteShipping(
      { ...pickupZone, zones: [{ ...pickupZone.zones[0]!, freeOverCents: 1000 }] },
      { subtotalCents: 5000, country: 'US', itemWeightGrams: null },
    );
    // Pickup survives; the weight rate is omitted; free DELIVERY must not appear.
    expect(quote.options).toEqual([{ label: 'Local pickup', amountCents: 0, pickup: true }]);
    expect(quote.omitted).toEqual([{ label: 'By weight', reason: 'missing_weight' }]);
  });
  it('still offers free shipping when a real delivery rate resolved beside pickup', () => {
    const mixed: ShippingConfig = {
      enabled: true,
      zones: [
        {
          countries: ['US'],
          rates: [
            { label: 'Standard', pricing: { type: 'flat', amountCents: 500 } },
            { label: 'Local pickup', pricing: { type: 'pickup', amountCents: 0 } },
          ],
          freeOverCents: 1000,
        },
      ],
    };
    const labels = quoteShipping(mixed, { subtotalCents: 5000, country: 'US', itemWeightGrams: null }).options.map((o) => o.label);
    expect(labels).toEqual([FREE_SHIPPING_LABEL, 'Standard', 'Local pickup']);
  });
  it('counts as a non-weight fallback, so weights stay optional', () => {
    expect(zonesRequireWeight(pickupZone)).toBe(false);
  });
});

describe('relay points', () => {
  const relayZone: ShippingConfig = {
    enabled: true,
    zones: [
      {
        countries: ['FR'],
        rates: [
          { label: 'Colissimo', pricing: { type: 'flat', amountCents: 690 } },
          {
            label: 'Mondial Relay',
            pricing: { type: 'relay', offer: 'MONR-CpourToi', price: { type: 'flat', amountCents: 390 } },
          },
          {
            label: 'Chrono Relais',
            pricing: {
              type: 'relay',
              offer: 'CHRP-ChronoRelais',
              price: { type: 'weight', bands: [{ upToGrams: 1000, amountCents: 590 }] },
            },
          },
        ],
        freeOverCents: 6000,
      },
    ],
  };
  const quote = (subtotalCents: number, itemWeightGrams: number | null, relayOffers?: string[]) =>
    quoteShipping(relayZone, { subtotalCents, country: 'FR', itemWeightGrams, relayOffers });

  it('are never quoted to a caller that cannot let the shopper pick a point', () => {
    expect(quote(0, 500).options).toEqual([{ label: 'Colissimo', amountCents: 690 }]);
    // Nor for an offer the caller does not serve, a retired one included.
    expect(quote(0, 500, ['UPSE-StandardAP']).options).toEqual([{ label: 'Colissimo', amountCents: 690 }]);
  });

  it('carry their offer, priced flat or by weight like a home rate', () => {
    expect(quote(0, 500, ['MONR-CpourToi', 'CHRP-ChronoRelais']).options).toEqual([
      { label: 'Colissimo', amountCents: 690 },
      { label: 'Mondial Relay', amountCents: 390, relayOffer: 'MONR-CpourToi' },
      { label: 'Chrono Relais', amountCents: 590, relayOffer: 'CHRP-ChronoRelais' },
    ]);
    const heavy = quote(0, 2000, ['MONR-CpourToi', 'CHRP-ChronoRelais']);
    expect(heavy.omitted).toEqual([{ label: 'Chrono Relais', reason: 'overweight' }]);
    const unknown = quote(0, null, ['MONR-CpourToi', 'CHRP-ChronoRelais']);
    expect(unknown.omitted).toEqual([{ label: 'Chrono Relais', reason: 'missing_weight' }]);
  });

  it('never unlock the free option, which is a home delivery', () => {
    const relayOnly: ShippingConfig = {
      enabled: true,
      zones: [{ ...relayZone.zones[0]!, rates: [relayZone.zones[0]!.rates[1]!] }],
    };
    const options = quoteShipping(relayOnly, {
      subtotalCents: 9000,
      country: 'FR',
      itemWeightGrams: 500,
      relayOffers: ['MONR-CpourToi'],
    }).options;
    expect(options).toEqual([{ label: 'Mondial Relay', amountCents: 390, relayOffer: 'MONR-CpourToi' }]);
    // Beside a home rate, the free home option appears and the relay keeps its price.
    expect(quote(9000, 500, ['MONR-CpourToi']).options.map((o) => [o.label, o.amountCents])).toEqual([
      [FREE_SHIPPING_LABEL, 0],
      ['Colissimo', 690],
      ['Mondial Relay', 390],
    ]);
  });

  it('need a weight only when priced by weight', () => {
    const only = (rate: ShippingConfig['zones'][number]['rates'][number]): ShippingConfig => ({
      enabled: true,
      zones: [{ countries: ['FR'], rates: [rate], freeOverCents: null }],
    });
    expect(zonesRequireWeight(only(relayZone.zones[0]!.rates[2]!))).toBe(true);
    expect(zonesRequireWeight(only(relayZone.zones[0]!.rates[1]!))).toBe(false);
  });

  it('send a card payment through /checkout only where the zone holds one', () => {
    const twoZones: ShippingConfig = {
      enabled: true,
      zones: [relayZone.zones[0]!, { countries: ['*'], rates: [{ label: 'Monde', amountCents: 1500 }], freeOverCents: null }],
    };
    expect(zoneOffersRelay(twoZones, 'FR')).toBe(true);
    expect(zoneOffersRelay(twoZones, 'fr')).toBe(true);
    expect(zoneOffersRelay(twoZones, 'BE')).toBe(false);
    expect(zoneOffersRelay({ ...twoZones, enabled: false }, 'FR')).toBe(false);
  });

  it('record their delivery as data, read back strictly', () => {
    expect(deliveryMethodOf({ label: 'Mondial Relay', amountCents: 390, relayOffer: 'MONR-CpourToi' })).toBe('relay');
    expect(deliveryMethodOf({ label: 'Retrait', amountCents: 0, pickup: true })).toBe('pickup');
    expect(deliveryMethodOf({ label: 'Point relais', amountCents: 690 })).toBe('shipping');
    expect(parseDeliveryMethod('relay')).toBe('relay');
    expect(parseDeliveryMethod('RELAY')).toBeNull();
    expect(parseDeliveryMethod(null)).toBeNull();
  });
});

describe('a rate offered from a threshold (ticket #220)', () => {
  // The case of the ticket: home delivery paid, the relay offered from 60 €.
  const offered: ShippingConfig = {
    enabled: true,
    zones: [
      {
        countries: ['FR'],
        rates: [
          { label: 'Colissimo', pricing: { type: 'flat', amountCents: 690 } },
          {
            label: 'Mondial Relay',
            pricing: { type: 'relay', offer: 'MONR-CpourToi', price: { type: 'flat', amountCents: 390 } },
            freeOverCents: 6000,
          },
        ],
        freeOverCents: null,
      },
    ],
  };
  const options = (config: ShippingConfig, subtotalCents: number, itemWeightGrams: number | null = 500) =>
    quoteShipping(config, {
      subtotalCents,
      country: 'FR',
      itemWeightGrams,
      relayOffers: ['MONR-CpourToi', 'CHRP-ChronoRelais'],
    }).options;

  it('costs nothing from the threshold on, the home rate keeping its price', () => {
    expect(options(offered, 6000)).toEqual([
      { label: 'Colissimo', amountCents: 690 },
      { label: 'Mondial Relay', amountCents: 0, relayOffer: 'MONR-CpourToi' },
    ]);
    expect(options(offered, 9000)[1]).toEqual({ label: 'Mondial Relay', amountCents: 0, relayOffer: 'MONR-CpourToi' });
  });

  it('keeps every price below it', () => {
    expect(options(offered, 5999)).toEqual([
      { label: 'Colissimo', amountCents: 690 },
      { label: 'Mondial Relay', amountCents: 390, relayOffer: 'MONR-CpourToi' },
    ]);
  });

  it('adds no option and synthesizes no free home delivery', () => {
    expect(options(offered, 9000).map((o) => o.label)).toEqual(['Colissimo', 'Mondial Relay']);
  });

  it('is not quoted where a point cannot be picked, offered or not', () => {
    expect(
      quoteShipping(offered, { subtotalCents: 9000, country: 'FR', itemWeightGrams: 500 }).options,
    ).toEqual([{ label: 'Colissimo', amountCents: 690 }]);
  });

  it('works on a home rate too, flat or by weight', () => {
    const home: ShippingConfig = {
      enabled: true,
      zones: [
        {
          countries: ['FR'],
          rates: [
            { label: 'Lettre suivie', pricing: { type: 'flat', amountCents: 490 }, freeOverCents: 3000 },
            { label: 'Colissimo', pricing: { type: 'weight', bands: BANDS }, freeOverCents: 8000 },
          ],
          freeOverCents: null,
        },
      ],
    };
    expect(
      quoteShipping(home, { subtotalCents: 2999, country: 'FR', itemWeightGrams: 700 }).options.map((o) => [
        o.label,
        o.amountCents,
      ]),
    ).toEqual([
      ['Lettre suivie', 490],
      ['Colissimo', 800],
    ]);
    expect(
      quoteShipping(home, { subtotalCents: 3000, country: 'FR', itemWeightGrams: 700 }).options.map((o) => [
        o.label,
        o.amountCents,
      ]),
    ).toEqual([
      ['Lettre suivie', 0],
      ['Colissimo', 800],
    ]);
    expect(
      quoteShipping(home, { subtotalCents: 8000, country: 'FR', itemWeightGrams: 700 }).options.map((o) => [
        o.label,
        o.amountCents,
      ]),
    ).toEqual([
      ['Lettre suivie', 0],
      ['Colissimo', 0],
    ]);
  });

  it('never bypasses a carrier maximum or an unknown weight', () => {
    const byWeight: ShippingConfig = {
      enabled: true,
      zones: [
        {
          countries: ['FR'],
          rates: [
            {
              label: 'Chrono Relais',
              pricing: {
                type: 'relay',
                offer: 'CHRP-ChronoRelais',
                price: { type: 'weight', bands: [{ upToGrams: 1000, amountCents: 590 }] },
              },
              freeOverCents: 3000,
            },
          ],
          freeOverCents: null,
        },
      ],
    };
    const heavy = quoteShipping(byWeight, {
      subtotalCents: 9000,
      country: 'FR',
      itemWeightGrams: 2000,
      relayOffers: ['CHRP-ChronoRelais'],
    });
    expect(heavy.options).toEqual([]);
    expect(heavy.omitted).toEqual([{ label: 'Chrono Relais', reason: 'overweight' }]);
    const unknown = quoteShipping(byWeight, {
      subtotalCents: 9000,
      country: 'FR',
      itemWeightGrams: null,
      relayOffers: ['CHRP-ChronoRelais'],
    });
    expect(unknown.options).toEqual([]);
    expect(unknown.omitted).toEqual([{ label: 'Chrono Relais', reason: 'missing_weight' }]);
  });

  it('stands beside the zone threshold, which is read as before', () => {
    const both: ShippingConfig = {
      enabled: true,
      zones: [{ ...offered.zones[0]!, freeOverCents: 10000 }],
    };
    expect(options(both, 6000).map((o) => [o.label, o.amountCents])).toEqual([
      ['Colissimo', 690],
      ['Mondial Relay', 0],
    ]);
    expect(
      quoteShipping(both, {
        subtotalCents: 10000,
        country: 'FR',
        itemWeightGrams: 500,
        relayOffers: ['MONR-CpourToi'],
      }).options.map((o) => [o.label, o.amountCents]),
    ).toEqual([
      [FREE_SHIPPING_LABEL, 0],
      ['Colissimo', 690],
      ['Mondial Relay', 0],
    ]);
  });
});

describe('a rate’s instructions for the buyer (ticket #237)', () => {
  const said: ShippingConfig = {
    enabled: true,
    zones: [
      {
        countries: ['FR'],
        rates: [
          { label: 'Colissimo', pricing: { type: 'flat', amountCents: 690 } },
          {
            label: 'Mondial Relay',
            pricing: { type: 'relay', offer: 'MONR-CpourToi', price: { type: 'flat', amountCents: 390 } },
            instructions: 'Choisissez un point près de chez vous.',
          },
          {
            label: 'Retrait à l’atelier',
            pricing: { type: 'pickup', amountCents: 0 },
            instructions: '12 rue des Lilas, le mercredi.',
          },
        ],
        freeOverCents: 5000,
      },
      { countries: ['BE'], rates: [{ label: 'bpost', pricing: { type: 'flat', amountCents: 900 } }], freeOverCents: null },
    ],
  };

  it('rides each option of its rate, whatever its mode', () => {
    const { options } = quoteShipping(said, {
      subtotalCents: 1000,
      country: 'FR',
      itemWeightGrams: 500,
      relayOffers: ['MONR-CpourToi'],
    });
    expect(options).toEqual([
      { label: 'Colissimo', amountCents: 690 },
      {
        label: 'Mondial Relay',
        amountCents: 390,
        relayOffer: 'MONR-CpourToi',
        instructions: 'Choisissez un point près de chez vous.',
      },
      { label: 'Retrait à l’atelier', amountCents: 0, pickup: true, instructions: '12 rue des Lilas, le mercredi.' },
    ]);
  });

  it('never stands on the zone’s free shipping, which is no rate of the merchant’s', () => {
    const { options } = quoteShipping(said, { subtotalCents: 6000, country: 'FR', itemWeightGrams: 500 });
    const free = options.find((o) => o.label === FREE_SHIPPING_LABEL);
    expect(free).toBeDefined();
    expect(free).not.toHaveProperty('instructions');
  });

  it('sends the card of the zone through /checkout, and only that zone’s', () => {
    expect(zoneHasInstructions(said, 'FR')).toBe(true);
    expect(zoneHasInstructions(said, 'fr')).toBe(true);
    expect(zoneHasInstructions(said, 'BE')).toBe(false);
    expect(zoneHasInstructions(said, 'US')).toBe(false);
    expect(zoneHasInstructions({ ...said, enabled: false }, 'FR')).toBe(false);
    expect(zoneHasInstructions(cfg, 'US')).toBe(false);
  });
});

describe('unknown weight', () => {
  it('omits only the weight-priced services', () => {
    const mixed: ShippingConfig = {
      enabled: true,
      zones: [
        {
          countries: ['US'],
          rates: [
            { label: 'Flat', amountCents: 700 },
            { label: 'By weight', pricing: { type: 'weight', bands: BANDS } },
          ],
          freeOverCents: null,
        },
      ],
    };
    const quote = quoteShipping(mixed, {
      subtotalCents: 0,
      country: 'US',
      itemWeightGrams: null,
      missingWeight: [{ productId: 12, variantId: null, name: 'Cast iron pan' }],
    });
    expect(quote.options).toEqual([{ label: 'Flat', amountCents: 700 }]);
    expect(quote.omitted).toEqual([{ label: 'By weight', reason: 'missing_weight' }]);
    expect(quote.missingWeight[0]!.name).toBe('Cast iron pan');
    expect(quote.shipmentWeightGrams).toBeNull();
  });
  it('blocks when every service is weight-priced', () => {
    const quote = quoteShipping(weightCfg, {
      subtotalCents: 0,
      country: 'US',
      itemWeightGrams: null,
    });
    expect(quote.options).toEqual([]);
    expect(quote.omitted).toEqual([{ label: 'Standard', reason: 'missing_weight' }]);
  });
  it('reports an unsupported destination with an empty omitted set', () => {
    const quote = quoteShipping(weightCfg, {
      subtotalCents: 0,
      country: 'JP',
      itemWeightGrams: 100,
    });
    expect(quote.options).toEqual([]);
    expect(quote.omitted).toEqual([]);
  });
});

describe('free shipping eligibility', () => {
  const withFree = (rates: ShippingConfig['zones'][number]['rates']): ShippingConfig => ({
    enabled: true,
    packageWeightGrams: 0,
    zones: [{ countries: ['US'], rates, freeOverCents: 5000 }],
  });

  it('cannot bypass an overweight weight-priced service', () => {
    const cappedRate = {
      label: 'Standard',
      pricing: { type: 'weight' as const, bands: [{ upToGrams: 1000, amountCents: 500 }] },
    };
    expect(labels(withFree([cappedRate]), 9999, 'US', 5000)).toEqual([]);
  });
  it('cannot bypass an unknown weight', () => {
    const rate = { label: 'Standard', pricing: { type: 'weight' as const, bands: BANDS } };
    expect(labels(withFree([rate]), 9999, 'US', null)).toEqual([]);
  });
  it('is offered when a weight service is still eligible', () => {
    const rate = { label: 'Standard', pricing: { type: 'weight' as const, bands: BANDS } };
    expect(labels(withFree([rate]), 9999, 'US', 100)).toEqual([FREE_SHIPPING_LABEL, 'Standard']);
  });
  it('still synthesizes for a legacy threshold-only flat zone with no rates', () => {
    expect(labels(withFree([]), 9999, 'US', null)).toEqual([FREE_SHIPPING_LABEL]);
  });
});

describe('band coverage (property)', () => {
  // Hand-written boundary cases miss gaps and overlaps; walking the whole range
  // proves every gram selects exactly one band or none.
  const arrays: WeightBand[][] = [
    BANDS,
    [{ upToGrams: 1, amountCents: 100 }, { upToGrams: null, amountCents: 200 }],
    [{ upToGrams: 250, amountCents: 100 }, { upToGrams: 1000, amountCents: 200 }],
  ];
  it('selects exactly one band or none for every gram', () => {
    for (const bands of arrays) {
      const finite = bands.filter((b) => b.upToGrams != null);
      const last = bands[bands.length - 1]!;
      const ceiling = (last.upToGrams ?? finite[finite.length - 1]?.upToGrams ?? 0) + 1;
      for (let grams = 0; grams <= ceiling; grams += 1) {
        const matches = bands.filter(
          (b, i) =>
            (b.upToGrams == null || grams <= b.upToGrams) &&
            bands.slice(0, i).every((prev) => prev.upToGrams != null && grams > prev.upToGrams),
        );
        expect(matches.length).toBeLessThanOrEqual(1);
        expect(bandFor(grams, bands)).toEqual(matches[0] ?? null);
      }
    }
  });
});

describe('allowedCountries', () => {
  it('collects explicit codes and drops the catch-all', () => {
    expect(allowedCountries(cfg).sort()).toEqual(['CA', 'MX', 'US']);
  });
  it('reports a catch-all zone so providers can expand it', () => {
    expect(hasCatchAllZone(cfg)).toBe(true);
    expect(hasCatchAllZone(weightCfg)).toBe(false);
  });
});

describe('a rate limited to postal codes (ticket #317)', () => {
  const local: ShippingConfig = {
    enabled: true,
    zones: [
      {
        countries: ['FR'],
        rates: [
          { label: 'Colissimo', pricing: { type: 'flat', amountCents: 690 } },
          { label: 'Livraison à Figeac', pricing: { type: 'flat', amountCents: 500 }, postalCodes: ['46', '12700'] },
          {
            label: 'Tournée lourde',
            pricing: { type: 'weight', bands: [{ upToGrams: 5000, amountCents: 900 }] },
            postalCodes: ['46'],
          },
        ],
        freeOverCents: 8000,
      },
      {
        countries: ['BE'],
        rates: [{ label: 'Bruxelles', pricing: { type: 'flat', amountCents: 400 }, postalCodes: ['1000'] }],
        freeOverCents: 8000,
      },
    ],
  };
  const quote = (postalCode: string | undefined, over: { subtotalCents?: number; country?: string; itemWeightGrams?: number | null } = {}) =>
    quoteShipping(local, {
      subtotalCents: over.subtotalCents ?? 3000,
      country: over.country ?? 'FR',
      itemWeightGrams: over.itemWeightGrams === undefined ? 1000 : over.itemWeightGrams,
      ...(postalCode !== undefined && { postalCode }),
    });
  const labels = (q: { options: { label: string }[] }) => q.options.map((o) => o.label);

  it('is quoted to an address in a listed code, and priced as any other', () => {
    expect(quote('46100').options).toEqual([
      { label: 'Colissimo', amountCents: 690 },
      { label: 'Livraison à Figeac', amountCents: 500 },
      { label: 'Tournée lourde', amountCents: 900 },
    ]);
    expect(labels(quote('12700'))).toEqual(['Colissimo', 'Livraison à Figeac']);
  });

  it('is left out elsewhere in the zone, and said so', () => {
    const toulouse = quote('31000');
    expect(labels(toulouse)).toEqual(['Colissimo']);
    expect(toulouse.omitted).toEqual([
      { label: 'Livraison à Figeac', reason: 'postal_code' },
      { label: 'Tournée lourde', reason: 'postal_code' },
    ]);
  });

  it('is never quoted without an address: the cart, Stripe’s fixed list', () => {
    expect(labels(quote(undefined))).toEqual(['Colissimo']);
    expect(labels(quote(''))).toEqual(['Colissimo']);
  });

  it('keeps the other reasons a rate drops out', () => {
    expect(quote('46100', { itemWeightGrams: null }).omitted).toEqual([{ label: 'Tournée lourde', reason: 'missing_weight' }]);
    expect(quote('46100', { itemWeightGrams: 6000 }).omitted).toEqual([{ label: 'Tournée lourde', reason: 'overweight' }]);
  });

  it('opens the zone’s free shipping only where it delivers', () => {
    expect(labels(quote('1000', { country: 'BE', subtotalCents: 9000 }))).toEqual([FREE_SHIPPING_LABEL, 'Bruxelles']);
    const liege = quote('4000', { country: 'BE', subtotalCents: 9000 });
    expect(liege.options).toEqual([]);
    expect(liege.omitted).toEqual([{ label: 'Bruxelles', reason: 'postal_code' }]);
  });

  it('behaves as before on a rate without codes, or with an empty list', () => {
    const empty: ShippingConfig = {
      enabled: true,
      zones: [{ countries: ['FR'], rates: [{ label: 'Colissimo', pricing: { type: 'flat', amountCents: 690 }, postalCodes: [] }], freeOverCents: null }],
    };
    expect(quoteShipping(empty, { subtotalCents: 3000, country: 'FR', itemWeightGrams: null }).options).toEqual([
      { label: 'Colissimo', amountCents: 690 },
    ]);
    expect(zoneHasLocalRates(empty, 'FR')).toBe(false);
  });

  it('sends the card of the zone through /checkout, and only that zone’s', () => {
    expect(zoneHasLocalRates(local, 'FR')).toBe(true);
    expect(zoneHasLocalRates(local, 'be')).toBe(true);
    expect(zoneHasLocalRates(local, 'US')).toBe(false);
    expect(zoneHasLocalRates({ ...local, enabled: false }, 'FR')).toBe(false);
    expect(zoneHasLocalRates(cfg, 'US')).toBe(false);
  });
});

describe('a rate with a calendar (ADR 0042)', () => {
  const calendar = {
    leadHours: 24,
    slotMinutes: 60,
    week: [['09:00-12:00'], [], [], [], [], ['09:00-12:00'], []],
    closed: [],
    horizonDays: 14,
    perSlot: 4,
  };
  const booked: ShippingConfig = {
    enabled: true,
    zones: [
      {
        countries: ['FR'],
        rates: [
          { label: 'Colissimo', pricing: { type: 'flat', amountCents: 690 } },
          { label: 'Retrait à l’atelier', pricing: { type: 'pickup', amountCents: 0 }, calendar },
          { label: 'Livraison à Figeac', pricing: { type: 'flat', amountCents: 500 }, postalCodes: ['46'], calendar },
        ],
        freeOverCents: 8000,
      },
      {
        countries: ['BE'],
        rates: [{ label: 'Bruxelles', pricing: { type: 'flat', amountCents: 400 }, postalCodes: ['1000'], calendar }],
        freeOverCents: 3000,
      },
    ],
  };
  const quote = (over: { slots?: boolean; postalCode?: string; subtotalCents?: number; country?: string } = {}) =>
    quoteShipping(booked, {
      subtotalCents: over.subtotalCents ?? 3000,
      country: over.country ?? 'FR',
      itemWeightGrams: 1000,
      postalCode: over.postalCode ?? '46100',
      ...(over.slots !== undefined && { slots: over.slots }),
    });

  it('is quoted with its calendar to a caller that asks the slot', () => {
    expect(quote({ slots: true }).options).toEqual([
      { label: 'Colissimo', amountCents: 690 },
      { label: 'Retrait à l’atelier', amountCents: 0, pickup: true, calendar },
      { label: 'Livraison à Figeac', amountCents: 500, calendar },
    ]);
  });

  it('is left out, and said so, where nothing can ask the slot: Stripe’s page, an agent', () => {
    const q = quote();
    expect(q.options.map((o) => o.label)).toEqual(['Colissimo']);
    expect(q.omitted).toEqual([
      { label: 'Retrait à l’atelier', reason: 'calendar' },
      { label: 'Livraison à Figeac', reason: 'calendar' },
    ]);
  });

  it('keeps the postal code first: an address outside it is told so, not about a slot', () => {
    expect(quote({ slots: true, postalCode: '31000' }).omitted).toEqual([{ label: 'Livraison à Figeac', reason: 'postal_code' }]);
  });

  it('never opens the zone’s free option, which has no calendar', () => {
    const brussels = quoteShipping(booked, {
      subtotalCents: 9000,
      country: 'BE',
      itemWeightGrams: 1000,
      postalCode: '1000',
      slots: true,
    });
    expect(brussels.options).toEqual([{ label: 'Bruxelles', amountCents: 400, calendar }]);
    // Beside a carrier, the free option stands as before.
    expect(quote({ slots: true, subtotalCents: 9000 }).options[0]).toEqual({ label: FREE_SHIPPING_LABEL, amountCents: 0 });
  });

  it('sends the card of the zone through /checkout, and only that zone’s', () => {
    expect(zoneHasCalendars(booked, 'FR')).toBe(true);
    expect(zoneHasCalendars(booked, 'be')).toBe(true);
    expect(zoneHasCalendars(booked, 'US')).toBe(false);
    expect(zoneHasCalendars({ ...booked, enabled: false }, 'FR')).toBe(false);
    expect(zoneHasCalendars(cfg, 'US')).toBe(false);
  });
});
