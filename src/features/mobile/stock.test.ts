import { describe, expect, it } from 'vitest';
import type { D1Database } from '@cloudflare/workers-types';
import { applyStockGesture, parseStockGesture } from './stock';

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.append(name, value);
  return data;
}

describe('parseStockGesture', () => {
  it('reads « ajuster » and « compter »', () => {
    expect(parseStockGesture(form({ mode: 'adjust', delta: '+5' }))).toEqual({ gesture: { mode: 'adjust', delta: 5 } });
    expect(parseStockGesture(form({ mode: 'count', counted: '7', shown: '6' }))).toEqual({
      gesture: { mode: 'count', shown: 6, counted: 7 },
    });
    expect(parseStockGesture(form({ mode: 'count', counted: '0', shown: '3' }))).toEqual({
      gesture: { mode: 'count', shown: 3, counted: 0 },
    });
  });

  it('says what is wrong', () => {
    expect(parseStockGesture(form({ mode: 'adjust', delta: '0' }))).toEqual({ error: 'adjustment' });
    expect(parseStockGesture(form({ mode: 'count', counted: '', shown: '3' }))).toEqual({ error: 'count' });
    expect(parseStockGesture(form({ mode: 'count', counted: '-1', shown: '3' }))).toEqual({ error: 'count' });
    // A count without the value it was made against cannot be guarded.
    expect(parseStockGesture(form({ mode: 'count', counted: '4' }))).toEqual({ error: 'shown' });
    expect(parseStockGesture(form({ delta: '1' }))).toEqual({ error: 'mode' });
  });
});

describe('applyStockGesture', () => {
  const untouched = new Proxy({} as D1Database, {
    get() {
      throw new Error('the database was reached');
    },
  });

  it('writes nothing, purges nothing, for a count equal to the stock shown', async () => {
    const purged: string[][] = [];
    const result = await applyStockGesture(
      untouched,
      { row: { kind: 'product', id: 1 }, productPublicId: 'prod_0000000001' },
      { mode: 'count', shown: 4, counted: 4 },
      async (ids) => void purged.push(ids),
    );
    expect(result).toEqual({ status: 'unchanged' });
    expect(purged).toEqual([]);
  });
});
