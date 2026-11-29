import { describe, expect, it } from 'vitest';
import { declaresShowcase, homeDeclarationProblem, productsCanonicalPath } from './showcase';

describe('a theme declaring a showcase home (ticket #274)', () => {
  it('accepts true and false, and nothing else', () => {
    expect(homeDeclarationProblem({ homeShowcase: true })).toBeNull();
    expect(homeDeclarationProblem({ homeShowcase: false })).toBeNull();
    for (const value of [undefined, 'true', 1, null]) {
      expect(homeDeclarationProblem({ homeShowcase: value })).toMatch(/homeShowcase/);
    }
  });

  it('makes / a showcase only when it says true', () => {
    expect(declaresShowcase({ homeShowcase: true })).toBe(true);
    expect(declaresShowcase({ homeShowcase: false })).toBe(false);
    expect(declaresShowcase({ homeShowcase: 'true' })).toBe(false);
    expect(declaresShowcase(undefined)).toBe(false);
  });
});

describe('productsCanonicalPath', () => {
  it('defers to / while / renders the same list', () => {
    expect(productsCanonicalPath({ homePage: null, showcase: false })).toBe('/');
    expect(productsCanonicalPath({ homePage: '', showcase: false })).toBe('/');
  });

  it('is its own canonical under a showcase home', () => {
    expect(productsCanonicalPath({ homePage: null, showcase: true })).toBeNull();
  });

  it('is its own canonical once the home page is taken over, as before', () => {
    expect(productsCanonicalPath({ homePage: 'page:3', showcase: false })).toBeNull();
    expect(productsCanonicalPath({ homePage: 'product:9', showcase: true })).toBeNull();
  });
});
