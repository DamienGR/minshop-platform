import { describe, expect, it } from 'vitest';
import type { D1Database } from '@cloudflare/workers-types';
import { countStock, readShownStock } from './stockCount';

describe('readShownStock', () => {
  it('reads the stock a form showed', () => {
    expect(readShownStock('5')).toBe(5);
    expect(readShownStock(' 0 ')).toBe(0);
  });

  it('answers null when the form showed none: a new variant, or a page opened before the rule', () => {
    for (const raw of [undefined, null, '', '  ', '-1', '2.5', 'cinq', '1e400']) {
      expect(readShownStock(raw)).toBeNull();
    }
  });
});

describe('countStock', () => {
  /** A database that fails the test if it is asked anything. */
  const untouched = new Proxy({} as D1Database, {
    get() {
      throw new Error('the database was reached');
    },
  });

  it('writes nothing when the stock typed is the stock shown', async () => {
    expect(await countStock(untouched, { kind: 'product', id: 1 }, 5, 5)).toEqual({ status: 'unchanged' });
    expect(await countStock(untouched, { kind: 'variant', id: 1 }, 0, 0)).toEqual({ status: 'unchanged' });
  });
});
