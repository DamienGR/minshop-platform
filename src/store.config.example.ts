import type { DeepPartial, SiteConfig } from './config';

/**
 * Copy this file to `store.config.ts` and edit it — that's the only config file
 * you touch. Its values are deep-merged on top of the defaults in `config.ts`,
 * so list ONLY what you change; anything omitted keeps its default. Arrays
 * (shipping rates, allowed countries) replace wholesale.
 *
 * Store identity, feature switches, integrations, and provider credentials are
 * configured at runtime in Admin → Réglages and do not belong in this file.
 */
export const storeOverrides: DeepPartial<SiteConfig> = {
  // currency: 'usd',                // ISO 4217, lowercase
  //
  // features: { accounts: false },  // magic-link customer login
  //
  // features: { relayPoints: true }, // relay rates (Boxtal), plan §13.3: only on a
  //                                  // core tag that passed the relay campaign;
  //                                  // staging and production build it alike
  //
  // images: { maxWidth: 1000 },      // optimization on/off lives in Admin
  //
  // discounts: { giftValidityMonths: 6 }, // a gift card's life, in months (ticket #261,
  //                                  // ADR 0040): the end « Nouvelle carte cadeau »
  //                                  // proposes, and every card the shop sells.
  //                                  // 12 by default; 0 = no end date
  //
  // orderNumber: { offset: 1000, step: 1, randomStep: 0 },
  //                                  // LEGACY ONLY (ticket #85): the number of an
  //                                  // order older than the ord_ references. A
  //                                  // new order shows its ord_ reference, so
  //                                  // this cannot make numbering start at 1000
  //
  // Terms of sale and VAT (ADR 0010). `termsVersion` is stamped on every order
  // that accepts them — BUMP IT whenever the wording changes in a way a
  // customer would have to re-accept; it is what a dispute reads to know which
  // text was agreed. The consent checkbox appears, and the server starts
  // refusing a checkout without it, when the page at `termsSlug` is published;
  // a new shop carries it as a draft until the merchant finishes writing it.
  // `vatRateBps` is BASIS POINTS (2000 = 20 %, 550 = 5,5 %) and describes the
  // tax already INSIDE a price, never a surcharge.
  //
  // legal: { termsVersion: '2', vatRateBps: 2000 },
  //
  // A seller in franchise en base de TVA (art. 293 B du CGI, ADR 0024) charges
  // none: every order then records no VAT and its page and e-mails say « TVA
  // non applicable, art. 293 B du CGI ». The manifest declares the same thing
  // (`commerce.vatExemption: franchise` in place of `defaultVatRate`), and
  // `npm run config:validate` refuses the two when they disagree.
  //
  // legal: { vatExemption: 'franchise' },
  //
  // A shop that sells alcohol (ADR 0039): the cart, /checkout and Buy now ask
  // « Je certifie avoir 18 ans révolus » and the server refuses without it,
  // every page prints the health message, and the home and payment pages the
  // banner of the arrêté du 17 octobre 2016, which the core draws (no file to
  // provide). The manifest declares `commerce.alcohol: true`, and `npm run
  // config:validate` refuses the two when they disagree.
  //
  // legal: { alcohol: true },
  //
  // The numbered invoice (ADR 0036): every paid order gets its invoice, every
  // refund its credit note, numbered by the shop (F-2027-000001). Off by
  // default. Switched on with the merchant's accountant, and declared in the
  // manifest too (`commerce.invoiceStrategy: invoice`): `npm run
  // config:validate` refuses the one without the other. The seller's identity
  // then goes in Admin → Réglages → Facturation.
  //
  // invoicing: { enabled: true },
  //
  // The map of a place in a page (```carte, ADR 0029) draws OpenStreetMap's
  // tiles, relayed by the shop. Another keyless `{z}/{x}/{y}` server takes its
  // own attribution, printed on every map:
  //
  // maps: {
  //   tileUrl: 'https://tile.example.org/{z}/{x}/{y}.png',
  //   attribution: { text: 'Example Maps', href: 'https://example.org/copyright' },
  // },
  //
  // The Admin's footer offers « Vous rencontrez un problème ou une difficulté ? »,
  // an e-mail to whoever supports the shop: by default the address the deploy
  // passes (MINSHOP_SUPPORT_EMAIL, the agency's, in no file). Set one here only
  // for a shop that someone else supports, never in Admin; '' hides the link.
  //
  // admin: { supportEmail: 'support@agence.example' },
  //
  // An e-mail to a customer ends with one discreet line, « Boutique créée avec
  // SolistaShop », a small icon and a link to the product's page (ticket #350).
  // The agency switches it off here for a shop that asks, never in Admin. The
  // admin and the e-mails to the merchant keep the mark either way.
  //
  // brand: { poweredBy: false },
  //
  // What AI robots may do with the shop (ticket #281), all three open by
  // default: `answerEngines` (read it to answer a question and cite it),
  // `training` (collect its text and photos to train a model), `agentCheckout`
  // (buy through the JSON checkout or the MCP endpoint). Refusing answer
  // engines or training writes that family's group and a Content-Signal line
  // in robots.txt; refusing `agentCheckout` takes the checkout and the MCP
  // endpoint out of robots.txt and llms.txt. Cloudflare's AI Crawl Control
  // says the same at the door: align it at the Deploy that brings the change
  // (docs/operations/mise-en-ligne.md, section 4).
  //
  // ai: { training: false, agentCheckout: false },
  //
  // Shipping (zones, rates, weight bands, free-over thresholds) is managed in
  // Admin → Livraison. The block that used to live here is only the default for a
  // brand-new store; editing it after the first Admin save has no effect.
};
