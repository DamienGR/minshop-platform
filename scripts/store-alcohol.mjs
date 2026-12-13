#!/usr/bin/env node
/**
 * Whether a shop's build sells alcohol, and whether its manifest says the same.
 *
 * Two files describe it (ADR 0039): the manifest's `commerce.alcohol`, the
 * agency's record, and `legal.alcohol` in `src/store.config.ts`, which is what
 * the Worker reads. Nothing at runtime compares them, so a shop declared as
 * selling alcohol whose build still says nothing would sell without the age
 * box, the banner or the health message, and the reverse would ask every
 * buyer of a candle to certify being of age. `npm run config:validate`
 * refuses both through `alcoholDisagreement()`, as it refuses a VAT the build
 * would not charge (scripts/store-vat.mjs).
 *
 * Switched on, the build also needs the official banner of the arrêté du
 * 17 octobre 2016 among the shop's own files: the core does not ship it, and a
 * page without it would miss an obligation in silence.
 *
 * Usage:
 *   node scripts/store-alcohol.mjs    → {"alcohol":false,"banner":"/legal/interdiction-vente-mineurs.png"}
 */
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { alcoholBannerSrc } from '../src/features/legal/alcohol.ts';

export const STORE_CONFIG = 'src/store.config.ts';

/**
 * What the build at `root` sells under: `{ alcohol, banner, bannerFound }`,
 * from `storeOverrides.legal` over the core's default (off). Throws when
 * store.config.ts cannot be loaded in Node.
 *
 * @param {string} [root]
 * @returns {Promise<{ alcohol: boolean, banner: string, bannerFound: boolean }>}
 */
export async function builtAlcohol(root = process.cwd()) {
  const { storeOverrides } = await import(pathToFileURL(resolve(root, STORE_CONFIG)).href);
  const legal = storeOverrides?.legal ?? {};
  const banner = alcoholBannerSrc(legal);
  return {
    alcohol: legal.alcohol === true,
    banner,
    bannerFound: existsSync(resolve(root, 'public', `.${banner}`)),
  };
}

/**
 * Why a manifest and a build disagree on alcohol, or null when they agree.
 *
 * @param {{ commerce?: { alcohol?: boolean } }} manifest a valid manifest
 * @param {{ alcohol: boolean, banner: string, bannerFound: boolean }} built what `builtAlcohol()` read
 * @returns {string|null}
 */
export function alcoholDisagreement(manifest, built) {
  const declared = manifest.commerce?.alcohol === true;
  if (declared && !built.alcohol) {
    return `client/client.yaml declares commerce.alcohol but ${STORE_CONFIG} leaves legal.alcohol off: the shop would sell alcohol without the age box, the banner or the health message. Set legal: { alcohol: true } in ${STORE_CONFIG} (ADR 0039).`;
  }
  if (!declared && built.alcohol) {
    return `${STORE_CONFIG} sets legal.alcohol but client/client.yaml does not declare commerce.alcohol: every buyer would be asked to certify being of age on a shop whose record sells no alcohol. Declare commerce.alcohol: true, or remove legal.alcohol (ADR 0039).`;
  }
  if (built.alcohol && !built.bannerFound) {
    return `${STORE_CONFIG} sets legal.alcohol but public${built.banner} is missing: the banner of the arrêté du 17 octobre 2016 must stand on the home and payment pages, unaltered. Put the official file there, or name its path in legal.alcoholBanner (ADR 0039).`;
  }
  return null;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const { alcohol, banner } = await builtAlcohol(process.cwd());
  console.log(JSON.stringify({ alcohol, banner }));
}
