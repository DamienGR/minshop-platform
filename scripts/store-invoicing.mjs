#!/usr/bin/env node
/**
 * Whether a shop's build issues invoices, and whether its manifest says the same.
 *
 * Two files describe it (ADR 0036): the manifest's `commerce.invoiceStrategy`,
 * the agency's record of what the merchant's accountant asked for, and
 * `invoicing.enabled` in `src/store.config.ts`, which is what the Worker reads.
 * Nothing at runtime compares them, so a shop declared `invoice` whose build
 * still says nothing would sell without one invoice, and a shop declared
 * `stripe-receipt` whose build switched the module on would number invoices
 * its accountant does not expect. `npm run config:validate` refuses both
 * through `invoicingDisagreement()`, as it refuses a VAT the build would not
 * charge (scripts/store-vat.mjs).
 *
 * The default is off: the core's `src/config.ts` imports `cloudflare:workers`
 * and cannot load here, and the switch has no default but false.
 *
 * Usage:
 *   node scripts/store-invoicing.mjs    → {"enabled":false}
 */
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const STORE_CONFIG = 'src/store.config.ts';

/**
 * The invoicing the build at `root` runs with: `{ enabled }`, from
 * `storeOverrides.invoicing` over the core's default (off). Throws when
 * store.config.ts cannot be loaded in Node.
 *
 * @param {string} [root]
 * @returns {Promise<{ enabled: boolean }>}
 */
export async function builtInvoicing(root = process.cwd()) {
  const { storeOverrides } = await import(pathToFileURL(resolve(root, STORE_CONFIG)).href);
  return { enabled: storeOverrides?.invoicing?.enabled === true };
}

/**
 * Why a manifest and a build disagree on invoicing, or null when they agree.
 * `pending-validation` says nothing yet, and agrees with a build that is off.
 *
 * @param {{ commerce?: { invoiceStrategy?: string } }} manifest a valid manifest
 * @param {{ enabled: boolean }} built what `builtInvoicing()` read
 * @returns {string|null}
 */
export function invoicingDisagreement(manifest, built) {
  const strategy = manifest.commerce?.invoiceStrategy;
  if (strategy === 'invoice' && !built.enabled) {
    return `client/client.yaml declares commerce.invoiceStrategy "invoice" but ${STORE_CONFIG} leaves the invoicing module off: the shop would sell without issuing one invoice. Set invoicing: { enabled: true } in ${STORE_CONFIG} (ADR 0036).`;
  }
  if (strategy !== 'invoice' && built.enabled) {
    return `${STORE_CONFIG} switches the invoicing module on but client/client.yaml declares commerce.invoiceStrategy "${strategy}": the shop would number invoices its record does not announce. Declare commerce.invoiceStrategy: invoice, or remove invoicing.enabled (ADR 0036).`;
  }
  return null;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  console.log(JSON.stringify(await builtInvoicing(process.cwd())));
}
