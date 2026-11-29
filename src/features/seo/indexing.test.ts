import { describe, expect, it } from 'vitest';
import { documentIndexing } from './indexing';

describe('documentIndexing', () => {
  it('leaves an ordinary page of an open shop indexable, with its canonical', () => {
    expect(documentIndexing({ storefrontIndexable: true, noindex: false })).toEqual({
      robots: null,
      canonical: true,
    });
  });

  it('keeps a page that asks out of the index, its links followed, and names no canonical', () => {
    expect(documentIndexing({ storefrontIndexable: true, noindex: true })).toEqual({
      robots: 'noindex, follow',
      canonical: false,
    });
  });

  it('keeps every page of a closed shop out of the index, as before, canonical included', () => {
    expect(documentIndexing({ storefrontIndexable: false, noindex: false })).toEqual({
      robots: 'noindex',
      canonical: true,
    });
  });

  it('drops the canonical of a page that asks, even while the shop is closed', () => {
    expect(documentIndexing({ storefrontIndexable: false, noindex: true })).toEqual({
      robots: 'noindex',
      canonical: false,
    });
  });
});
