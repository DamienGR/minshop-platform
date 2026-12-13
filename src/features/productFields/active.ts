import type { ThemeProductField } from '../storefront/models';
import { validProductFields } from './fields';

/**
 * The technical-sheet fields the ACTIVE theme declares (ticket #309),
 * resolved at build time.
 *
 * `productFields.ts` is optional — a theme that declares nothing is not
 * changed — and a static import of a file that may not exist does not build.
 * A glob through the `#theme` alias matches the active theme's file or
 * nothing, as for the theme's texts (features/themeTexts/active.ts).
 *
 * Only the valid fields are kept: the suite fails on a bad declaration
 * (test/storefront/productFields.test.ts, every theme on disk).
 */
const declarations = Object.values(
  import.meta.glob<{ productFields?: unknown }>('#theme/productFields.ts', { eager: true }),
);

export const activeProductFields: readonly ThemeProductField[] = validProductFields(declarations[0]?.productFields);
