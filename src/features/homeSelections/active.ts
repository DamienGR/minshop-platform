import type { ThemeHomeSelection } from '../storefront/models';
import { validHomeSelections } from './selections';

/**
 * The home's rows the ACTIVE theme declares (ticket #313), resolved at build
 * time.
 *
 * `selections.ts` is optional — a theme that declares nothing is not changed —
 * and a static import of a file that may not exist does not build. A glob
 * through the `#theme` alias matches the active theme's file or nothing, as
 * for the theme's texts (features/themeTexts/active.ts).
 *
 * Only the valid rows are kept: the suite fails on a bad declaration
 * (test/storefront/homeSelections.test.ts, every theme on disk).
 */
const declarations = Object.values(
  import.meta.glob<{ homeSelections?: unknown }>('#theme/selections.ts', { eager: true }),
);

export const activeHomeSelections: readonly ThemeHomeSelection[] = validHomeSelections(
  declarations[0]?.homeSelections,
);
