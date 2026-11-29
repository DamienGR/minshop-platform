import { declaresShowcase, type HomeDeclaration } from './showcase';

/**
 * Whether the ACTIVE theme draws a showcase at `/` (ticket #274), resolved at
 * build time.
 *
 * `home.ts` is optional, and a static import of a file that may not exist does
 * not build. A glob through the `#theme` alias matches the active theme's file
 * or nothing, as for the theme's title codes (features/titleMarks/active.ts).
 */
const declarations = Object.values(import.meta.glob<HomeDeclaration>('#theme/home.ts', { eager: true }));

export const activeHomeShowcase: boolean = declaresShowcase(declarations[0]);
