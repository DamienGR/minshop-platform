import { describe, expect, it } from 'vitest';
import { displayPrice } from './displayPrice';

describe('displayPrice (ticket #280)', () => {
  it('shows the product price when it has no variant', () => {
    expect(displayPrice({ price_cents: 4500 }, [])).toEqual({ cents: 4500, highCents: 4500, varies: false });
  });

  it('shows the variants’ price, not the base one, when they agree', () => {
    expect(displayPrice({ price_cents: 4500 }, [{ price_cents: 3000 }, { price_cents: 3000 }])).toEqual({
      cents: 3000,
      highCents: 3000,
      varies: false,
    });
  });

  it('shows the lowest and says it varies when they differ', () => {
    expect(
      displayPrice({ price_cents: 4500 }, [{ price_cents: 3300 }, { price_cents: 3000 }, { price_cents: 3500 }]),
    ).toEqual({ cents: 3000, highCents: 3500, varies: true });
  });
});
