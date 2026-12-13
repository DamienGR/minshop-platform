/**
 * A product's variants on two axes (ADR 0041, ticket #314): « Taille » and
 * « Couleur », each variant a combination of one value on each.
 *
 * Pure. A variant stays the unit sold, with its price, stock, SKU and photo;
 * its label is COMPOSED from its values in the axes' order (« M · Bleu ») and
 * stored with them, so everything downstream of the choice reads a label as
 * it always did. What is here: composing and reading the values, matching a
 * posted pair to a variant, the values an axis has, the combinations the
 * admin's generator adds, and the axis a card's swatches stand for.
 */

/** Two axes at most (ADR 0041, point 2). */
export const MAX_OPTION_AXES = 2;
/** What one value or one axis name may hold, in characters. */
export const OPTION_TEXT_MAX = 60;
/** The values one axis may list in the generator. */
export const OPTION_VALUES_MAX = 30;
/** The combinations a product may hold: past it, the generator refuses. */
export const MAX_COMBINATIONS = 120;
/** Between the values of a composed label: « M · Bleu ». */
export const VARIANT_LABEL_SEPARATOR = ' · ';

export type OptionPosition = 1 | 2;

/** A variant's values as stored; `label` stands for the first when an older core wrote it. */
export interface VariantValuesSource {
  label: string;
  option1?: string | null;
  option2?: string | null;
}

/** An axis as the product page and the admin read it: its name and its values, in variant order. */
export interface OptionAxis {
  position: OptionPosition;
  name: string;
  values: string[];
}

/** The label a variant is sold under: its values in the axes' order. */
export function composeVariantLabel(option1: string, option2?: string | null): string {
  const first = option1.trim();
  const second = option2?.trim() ?? '';
  return second ? `${first}${VARIANT_LABEL_SEPARATOR}${second}` : first;
}

/** A variant's two values; a row an older core wrote reads its label as the first. */
export function variantValues(variant: VariantValuesSource): [string, string | null] {
  const first = variant.option1?.trim() || variant.label.trim();
  const second = variant.option2?.trim() || null;
  return [first, second];
}

/** Two values are one when they differ only by case or surrounding spaces. */
export function sameValue(a: string | null | undefined, b: string | null | undefined): boolean {
  const left = a?.trim() ?? '';
  const right = b?.trim() ?? '';
  return left.localeCompare(right, 'fr', { sensitivity: 'accent' }) === 0;
}

/** The distinct values an axis takes, in the variants' order. */
export function axisValues(variants: readonly VariantValuesSource[], position: OptionPosition): string[] {
  const values: string[] = [];
  for (const variant of variants) {
    const value = variantValues(variant)[position - 1];
    if (value && !values.some((known) => sameValue(known, value))) values.push(value);
  }
  return values;
}

/**
 * The axes a product shows: the first whenever it has variants, the second
 * once it is named and a variant carries a value on it. A name left blank
 * reads as null, for the caller's own default (« Option »).
 */
export function productAxes(
  names: { first: string | null; second: string | null },
  variants: readonly VariantValuesSource[],
): Array<OptionAxis & { name: string }> {
  if (variants.length === 0) return [];
  const axes: OptionAxis[] = [{ position: 1, name: names.first?.trim() ?? '', values: axisValues(variants, 1) }];
  const second = axisValues(variants, 2);
  if ((names.second?.trim() ?? '') !== '' && second.length > 0) {
    axes.push({ position: 2, name: names.second!.trim(), values: second });
  }
  return axes;
}

/** The variant a posted pair of values names, or null; the second is ignored on a one-axis product. */
export function findVariantByValues<T extends VariantValuesSource>(
  variants: readonly T[],
  value1: string | null | undefined,
  value2: string | null | undefined,
): T | null {
  if (!value1?.trim()) return null;
  const twoAxes = variants.some((variant) => variantValues(variant)[1] !== null);
  return (
    variants.find((variant) => {
      const [first, second] = variantValues(variant);
      return sameValue(first, value1) && (!twoAxes || sameValue(second, value2));
    }) ?? null
  );
}

/**
 * The variant a product form names (ADR 0041): its two values when it posts
 * them, the radios of a two-axis page, which win over a `variant_id` they
 * cannot have moved; else its `variant_id`, already parsed.
 */
export function chosenVariant<T extends VariantValuesSource & { public_id: string | null }>(
  variants: readonly T[],
  posted: { variantId: string | null; option1?: string | null; option2?: string | null },
): T | null {
  if (posted.option1?.trim()) return findVariantByValues(variants, posted.option1, posted.option2);
  return posted.variantId ? (variants.find((variant) => variant.public_id === posted.variantId) ?? null) : null;
}

export type OptionValuesProblem = 'too_long' | 'too_many';

/**
 * The values typed for one axis in the generator: « S, M, L » or one per
 * line. Trimmed, without duplicates (case aside), in the order typed.
 */
export function parseOptionValues(text: string): { values: string[] } | { error: OptionValuesProblem } {
  const values: string[] = [];
  for (const piece of text.split(/[,;\n]/)) {
    const value = piece.trim().replace(/\s+/g, ' ');
    if (!value) continue;
    if (value.length > OPTION_TEXT_MAX) return { error: 'too_long' };
    if (!values.some((known) => sameValue(known, value))) values.push(value);
  }
  if (values.length > OPTION_VALUES_MAX) return { error: 'too_many' };
  return { values };
}

/**
 * The combinations of `values1` × `values2` the product does not hold yet,
 * in the generator's order (first axis outer). `values2` empty: one axis.
 */
export function missingCombinations(
  variants: readonly VariantValuesSource[],
  values1: readonly string[],
  values2: readonly string[],
): Array<[string, string | null]> {
  const pairs: Array<[string, string | null]> =
    values2.length === 0
      ? values1.map((value) => [value, null])
      : values1.flatMap((first) => values2.map((second): [string, string | null] => [first, second]));
  return pairs.filter(([first, second]) => {
    return !variants.some((variant) => {
      const [held1, held2] = variantValues(variant);
      return sameValue(held1, first) && sameValue(held2, second);
    });
  });
}

/** What a card's swatch is read from: a variant's values, its photo, whether it sells. */
export interface SwatchSource extends VariantValuesSource {
  image: string | null;
  inStock: boolean;
}

/**
 * The axis a card's swatches stand for (ADR 0041, point 7): the first whose
 * values carry photos, a value's variants all showing the same one (a
 * colour); else the first. A t-shirt in four colours and three sizes shows
 * four swatches, not twelve.
 */
export function swatchAxis(variants: readonly SwatchSource[]): OptionPosition {
  const twoAxes = variants.some((variant) => variantValues(variant)[1] !== null);
  if (!twoAxes) return 1;
  for (const position of [1, 2] as const) {
    const photos = new Map<string, Set<string | null>>();
    for (const variant of variants) {
      const value = variantValues(variant)[position - 1] ?? '';
      const key = value.toLocaleLowerCase('fr');
      photos.set(key, (photos.get(key) ?? new Set()).add(variant.image));
    }
    const carries = [...photos.values()].every((set) => set.size === 1 && !set.has(null));
    if (carries) return position;
  }
  return 1;
}

/** One swatch per value of the axis: in stock if one of its variants is, with its first photo. */
export function swatches(
  variants: readonly SwatchSource[],
  position: OptionPosition,
): Array<{ label: string; inStock: boolean; image: string | null }> {
  const out: Array<{ label: string; inStock: boolean; image: string | null }> = [];
  for (const variant of variants) {
    const value = variantValues(variant)[position - 1];
    if (!value) continue;
    const known = out.find((swatch) => sameValue(swatch.label, value));
    if (known) {
      known.inStock ||= variant.inStock;
      known.image ??= variant.image;
    } else {
      out.push({ label: value, inStock: variant.inStock, image: variant.image });
    }
  }
  return out;
}
