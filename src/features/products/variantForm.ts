/**
 * The variant editor's two axes, as the product form posts them (ADR 0041,
 * ticket #314). Pure: read and judged here, written by `applyVariantForm()`.
 *
 *   variant_group_label      the first axis's name (« Taille »)
 *   variant_group2_label     the second's (« Couleur »), blank for none;
 *                            absent from a form opened before ADR 0041
 *   v_label[] / v_option2[]  each row's value on each axis
 *   v_image_scope[]          '' this variant, '1' or '2': every variant with
 *                            this row's value on that axis takes its photo
 *   gen_values1, gen_values2 the generator: « S, M, L » × « Bleu, Rouge »
 *   remove_value1[], remove_value2[]  a value whose variants all go
 *
 * Every row emits every array, so they stay aligned with `v_id`.
 */
import { t } from '../i18n/index.ts';
import {
  MAX_COMBINATIONS,
  OPTION_TEXT_MAX,
  OPTION_VALUES_MAX,
  composeVariantLabel,
  missingCombinations,
  parseOptionValues,
  sameValue,
  type OptionPosition,
} from './options.ts';

export interface VariantOptionRow {
  /** The row's place in the posted arrays. */
  index: number;
  option1: string;
  /** undefined: not posted (a form opened before ADR 0041), the stored value kept. */
  option2: string | null | undefined;
  removed: boolean;
  /** The axis whose value shares this row's photo, or null for the row alone. */
  photoScope: OptionPosition | null;
}

export interface VariantOptionForm {
  first: string | null;
  /** undefined: not posted, the stored second axis kept. */
  second: string | null | undefined;
  rows: VariantOptionRow[];
  generate: { values1: string[]; values2: string[] } | { error: string };
  removeValues: Record<OptionPosition, string[]>;
}

const text = (value: FormDataEntryValue | null | undefined) => String(value ?? '').trim().replace(/\s+/g, ' ');

function generatorValues(raw: string, which: string): { values: string[] } | { error: string } {
  const parsed = parseOptionValues(raw);
  if ('values' in parsed) return parsed;
  return {
    error:
      parsed.error === 'too_many'
        ? t('admin.products.error.generateTooMany', { choix: which, max: OPTION_VALUES_MAX })
        : t('admin.products.error.optionTooLong', { max: OPTION_TEXT_MAX }),
  };
}

/** The axes, the rows' values, the generator and the values to remove, as posted. */
export function readVariantOptionForm(form: FormData): VariantOptionForm {
  const first = text(form.get('variant_group_label')) || null;
  const second = form.has('variant_group2_label') ? text(form.get('variant_group2_label')) || null : undefined;
  const ids = form.getAll('v_id').map((v) => String(v));
  const removed = new Set(form.getAll('v_remove').map((v) => String(v)));
  const labels = form.getAll('v_label').map((v) => text(v));
  const seconds = form.has('v_option2') ? form.getAll('v_option2').map((v) => text(v)) : null;
  const scopes = form.getAll('v_image_scope').map((v) => String(v));
  const rows = labels.map((option1, index): VariantOptionRow => {
    const scope = scopes[index];
    return {
      index,
      option1,
      option2: seconds === null ? undefined : seconds[index] || null,
      removed: ids[index] !== undefined && ids[index] !== '' && removed.has(ids[index]!),
      photoScope: scope === '1' ? 1 : scope === '2' ? 2 : null,
    };
  });
  const values1 = generatorValues(String(form.get('gen_values1') ?? ''), first ?? t('admin.products.variants.firstAxis'));
  const values2 = generatorValues(String(form.get('gen_values2') ?? ''), second ?? t('admin.products.variants.secondAxis'));
  const generate =
    'error' in values1
      ? values1
      : 'error' in values2
        ? values2
        : { values1: values1.values, values2: values2.values };
  const removeValues = {
    1: form.getAll('remove_value1').map((v) => text(v)).filter(Boolean),
    2: form.getAll('remove_value2').map((v) => text(v)).filter(Boolean),
  };
  return { first, second, rows, generate, removeValues };
}

/** A row's second value once written: none without a second axis. */
export function effectiveSecond(read: VariantOptionForm, row: VariantOptionRow, stored: string | null): string | null {
  if (read.second === null) return null;
  return row.option2 === undefined ? stored : row.option2;
}

/**
 * What stops the editor's axes from being written, before anything is: a text
 * too long, two rows with the same values, a generator without its axis's
 * name, or more combinations than a product holds. `stored` gives an existing
 * row's second value by index, for a form that did not post them.
 */
export function variantOptionsProblem(read: VariantOptionForm, stored: (index: number) => string | null = () => null): string | null {
  const tooLong = (value: string | null | undefined) => (value?.length ?? 0) > OPTION_TEXT_MAX;
  if (tooLong(read.first) || tooLong(read.second ?? null)) {
    return t('admin.products.error.optionTooLong', { max: OPTION_TEXT_MAX });
  }
  const kept = read.rows.filter((row) => !row.removed && row.option1 !== '');
  if (kept.some((row) => tooLong(row.option1) || tooLong(row.option2 ?? null))) {
    return t('admin.products.error.optionTooLong', { max: OPTION_TEXT_MAX });
  }
  const pairs = kept.map((row) => ({ option1: row.option1, option2: effectiveSecond(read, row, stored(row.index)) }));
  for (let i = 0; i < pairs.length; i++) {
    for (let j = i + 1; j < pairs.length; j++) {
      if (sameValue(pairs[i]!.option1, pairs[j]!.option1) && sameValue(pairs[i]!.option2, pairs[j]!.option2)) {
        return t('admin.products.error.variantDuplicate', {
          valeurs: composeVariantLabel(pairs[i]!.option1, pairs[i]!.option2),
        });
      }
    }
  }
  if ('error' in read.generate) return read.generate.error;
  const { values1, values2 } = read.generate;
  if (values2.length > 0 && values1.length === 0) return t('admin.products.error.generateSecondAlone');
  if (values1.length > 0 && !read.first) {
    return t('admin.products.error.generateNeedsName', { choix: t('admin.products.variants.firstAxis') });
  }
  const second = read.second === undefined ? null : read.second;
  if (values2.length > 0 && !second) {
    return t('admin.products.error.generateNeedsName', { choix: t('admin.products.variants.secondAxis') });
  }
  const added = missingCombinations(
    pairs.map((pair) => ({ label: pair.option1, ...pair })),
    values1,
    values2,
  ).length;
  if (pairs.length + added > MAX_COMBINATIONS) {
    return t('admin.products.error.tooManyCombinations', { max: MAX_COMBINATIONS });
  }
  return null;
}
