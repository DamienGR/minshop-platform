import { describe, expect, it } from 'vitest';
import { LLMS_DESCRIPTION_LENGTH, llmsProductLine } from './llms';

const ORIGIN = 'https://store.test';
// json_array(id, label, price_cents, stock, position, image_key, image_alt),
// as the listing aggregates a row's active variants (cardVariants.ts).
const variants = (...prices: number[]) =>
  JSON.stringify(prices.map((price, i) => [i + 1, `V${i + 1}`, price, 3, i, null, null]));
const product = (fields: Partial<Parameters<typeof llmsProductLine>[0]> = {}) => ({
  name: 'Sac banane',
  slug: 'sac-banane',
  description: null,
  price_cents: 4500,
  card_variants: null,
  ...fields,
});

describe('llmsProductLine (ticket #280)', () => {
  it('says the product price when it has no variant', () => {
    expect(llmsProductLine(product(), ORIGIN, 'eur')).toBe(
      `- [Sac banane](${ORIGIN}/products/sac-banane): 45,00 €`,
    );
  });

  it('says the price the page shows, never the base price under variants', () => {
    const line = llmsProductLine(product({ card_variants: variants(3300, 3000, 3500) }), ORIGIN, 'eur');
    expect(line).toBe(`- [Sac banane](${ORIGIN}/products/sac-banane): from 30,00 €`);
    expect(line).not.toContain('45,00');
  });

  it('says no « from » when every variant has one price', () => {
    expect(llmsProductLine(product({ card_variants: variants(3000, 3000) }), ORIGIN, 'eur')).toBe(
      `- [Sac banane](${ORIGIN}/products/sac-banane): 30,00 €`,
    );
  });

  it('cuts a long description on a word, never inside one', () => {
    const description = `${'Sa taille ajustable porte le sac en bandoulière ou à la ceinture. '.repeat(4)}Fin.`;
    const line = llmsProductLine(product({ description }), ORIGIN, 'eur');
    const desc = line.split(' — ')[1];
    expect(desc.length).toBeLessThanOrEqual(LLMS_DESCRIPTION_LENGTH);
    expect(desc.endsWith('…')).toBe(true);
    const words = desc.slice(0, -1).split(' ');
    expect(description.split(' ')).toContain(words[words.length - 1]);
  });

  it('writes the description as plain text', () => {
    const line = llmsProductLine(product({ description: 'Un **sac** en\n\ncoton.' }), ORIGIN, 'eur');
    expect(line.endsWith(' — Un sac en coton.')).toBe(true);
  });
});
