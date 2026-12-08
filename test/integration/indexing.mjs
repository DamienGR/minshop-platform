/**
 * What the storefront tells search engines and agents, on the built Worker
 * (tickets #273 to #276 and #281).
 *
 * The rules are units (features/seo/indexing.ts, robots.ts, sitemap.ts,
 * features/storefront/showcase.ts, features/http/origin.ts). What only the
 * pipeline shows: that each page passes the layout what it should, that the
 * built theme's declaration reaches `/products` and the sitemap, and that a
 * request over http still gets https addresses when no canonical origin is
 * configured, which is how a production ran before v0.14.0.
 *
 * The shop is open (a real rail: the bank transfer), so the only `noindex`
 * left is the one a page asks for. The theme is the build's: a theme that
 * declares a showcase in its `home.ts` changes what `/products` names. So is
 * the AI policy, `ai` in `src/store.config.ts` (ticket #281): it writes
 * robots.txt's groups and decides whether llms.txt invites agents to buy.
 *
 * Run: node --experimental-strip-types test/integration/indexing.mjs
 * (after a build — `npm run verify` builds first.)
 */
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { startBuiltWorker } from '../helpers/built-worker.mjs';
import { resolveTheme } from '../../scripts/themes.mjs';
import { AGENT_API_PATHS, OPEN_AI_POLICY, agentApiPaths, robotsTxt } from '../../src/features/seo/robots.ts';

const ORIGIN = 'https://store.test';
const SECRETS_KEK = 'indexing-suite-key-encryption-key';
const AUTH_SECRET = 'indexing-suite-auth-secret';

// The build's theme, read the way the build reads it.
const homeFile = join(resolveTheme().dir, 'home.ts');
const showcase = existsSync(homeFile) && (await import(pathToFileURL(homeFile).href)).homeShowcase === true;

// The build's AI policy, as getConfig() merges it: store.config.ts over the
// default, which lives in robots.ts because config.ts cannot load in Node.
const { storeOverrides } = await import(new URL('../../src/store.config.ts', import.meta.url).href);
const ai = {
  ...OPEN_AI_POLICY,
  ...Object.fromEntries(Object.entries(storeOverrides?.ai ?? {}).filter(([, value]) => value !== undefined)),
};
const refused = Object.keys(ai).filter((key) => !ai[key]);

// No CANONICAL_ORIGIN, as every production ran until v0.14.0: the request's
// origin is the one named, never in http.
const worker = await startBuiltWorker({ vars: { SECRETS_KEK, AUTH_SECRET } });

let failures = 0;
const check = async (name, fn) => {
  try {
    await fn();
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failures++;
    console.error(`  ✗ ${name}\n    ${err.message}`);
  }
};

const robotsOf = (html) => html.match(/<meta name="robots" content="([^"]*)"/)?.[1] ?? null;
const canonicalOf = (html) => html.match(/<link rel="canonical" href="([^"]*)"/)?.[1] ?? null;

try {
  const { db, fetch } = worker;
  const setting = (key, value) =>
    db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').bind(key, value).run();
  await setting('setup_complete', '1');
  // A real rail opens the shop to search engines (storefrontIndexable).
  await setting('bank_transfer_holder', 'Atelier Essai SARL');
  await setting('bank_transfer_iban', 'FR7630006000011234567890189');
  const { id: productId } = await db
    .prepare(
      `INSERT INTO products (public_id, name, slug, description, price_cents, currency, stock, active)
       VALUES ('prod_idx0000001', 'Bol en grès', 'bol-en-gres', 'Un bol.', 2400, 'eur', 20, 1) RETURNING id`,
    )
    .first();
  const { id: categoryId } = await db
    .prepare("INSERT INTO categories (public_id, name, slug) VALUES ('cat_idx0000001', 'Vaisselle', 'vaisselle') RETURNING id")
    .first();
  await db.prepare('INSERT INTO product_categories (product_id, category_id) VALUES (?, ?)').bind(productId, categoryId).run();

  const page = async (path, status = 200) => {
    const response = await fetch(path);
    assert.equal(response.status, status, `${path} answered ${response.status}`);
    return response.text();
  };

  console.log(`Indexation (thème ${resolveTheme().id}${showcase ? ', accueil vitrine' : ''})`);

  await check('the cart, the search and a missing page stay out of the index and name no canonical', async () => {
    for (const [path, status] of [['/cart', 200], ['/search', 200], ['/search?q=bol', 200], ['/zz-introuvable', 404]]) {
      const html = await page(path, status);
      assert.equal(robotsOf(html), 'noindex, follow', `${path} robots`);
      assert.equal(canonicalOf(html), null, `${path} names a canonical`);
      assert.ok(!html.includes('property="og:url"'), `${path} names an og:url`);
    }
  });

  await check('the pages that make the shop stay indexable, each under its own address', async () => {
    for (const path of ['/', '/products/bol-en-gres', '/categories/vaisselle']) {
      const html = await page(path);
      assert.equal(robotsOf(html), null, `${path} robots`);
      assert.equal(canonicalOf(html), `${ORIGIN}${path}`, `${path} canonical`);
    }
  });

  await check(
    showcase
      ? 'the list is its own canonical under a showcase home, sorted or not'
      : 'the list names the home as its canonical, sorted or not, where both draw it',
    async () => {
      const expected = showcase ? `${ORIGIN}/products` : `${ORIGIN}/`;
      for (const path of ['/products', '/products?sort=price&dir=asc', '/products?page=1']) {
        assert.equal(canonicalOf(await page(path)), expected, path);
      }
    },
  );

  await check('asks robots not to follow the sort links, and leaves the pages followed', async () => {
    for (const path of ['/products', '/categories/vaisselle']) {
      const links = [...(await page(path)).matchAll(/<a\b[^>]*>/g)].map(([tag]) => tag);
      const sorts = links.filter((tag) => /href="[^"]*sort=/.test(tag) && !/href="[^"]*page=/.test(tag));
      assert.ok(sorts.length > 0, `${path} has no sort link`);
      for (const tag of sorts) assert.match(tag, /\brel="nofollow"/, `${path}: ${tag}`);
    }
  });

  await check(showcase ? 'the sitemap lists / and /products' : 'the sitemap lists / and not /products', async () => {
    const xml = await page('/sitemap.xml');
    assert.ok(xml.includes(`<loc>${ORIGIN}/</loc>`), 'no /');
    assert.equal(xml.includes(`<loc>${ORIGIN}/products</loc>`), showcase, '/products');
    assert.ok(xml.includes(`<loc>${ORIGIN}/products/bol-en-gres</loc>`), 'no product');
  });

  console.log(`Robots et agents${refused.length > 0 ? ` (refusés : ${refused.join(', ')})` : ''}`);

  await check("robots.txt is the one the build's AI policy writes", async () => {
    assert.equal(await page('/robots.txt'), robotsTxt(ORIGIN, { ai }));
  });

  await check(
    ai.agentCheckout
      ? 'robots.txt opens the endpoints llms.txt announces, before shutting the rest of the API'
      : 'llms.txt announces the catalog robots.txt opens, and neither offers the checkout',
    async () => {
      const lines = (await page('/robots.txt')).split('\n');
      const llms = await page('/llms.txt');
      const shut = lines.indexOf('Disallow: /api/');
      assert.ok(shut > 0, 'no Disallow: /api/');
      for (const path of AGENT_API_PATHS) {
        const open = agentApiPaths(ai).includes(path);
        const at = lines.indexOf(`Allow: ${path}`);
        assert.equal(at > 0 && at < shut, open, `Allow: ${path}, before the Disallow`);
        assert.equal(llms.includes(`${ORIGIN}${path}`), open, `llms.txt and ${path}`);
      }
      assert.equal(llms.includes('\n## For agents\n'), ai.agentCheckout, 'the « For agents » section');
      assert.ok(lines.includes('Disallow: /admin'), 'the admin is no longer shut');
    },
  );

  // Served whatever the policy: the remote gates buy through the JSON checkout.
  await check('the agent endpoints stay out of search results', async () => {
    for (const path of ['/api/products', '/api/products/bol-en-gres', '/api/checkout']) {
      const response = await fetch(path);
      assert.equal(response.status, 200, `${path} answered ${response.status}`);
      assert.equal(response.headers.get('x-robots-tag'), 'noindex', path);
    }
  });

  console.log('Une requête en http');

  await check('names the https address in the canonical, the sitemap and robots.txt', async () => {
    const insecure = 'http://store.test';
    const html = await (await fetch(`${insecure}/products/bol-en-gres`)).text();
    assert.equal(canonicalOf(html), `${ORIGIN}/products/bol-en-gres`);
    const xml = await (await fetch(`${insecure}/sitemap.xml`)).text();
    assert.ok(xml.includes(`<loc>${ORIGIN}/</loc>`), xml.slice(0, 300));
    assert.ok(!xml.includes('http://'.concat('store.test')), 'an http address in the sitemap');
    const robots = await (await fetch(`${insecure}/robots.txt`)).text();
    assert.ok(robots.includes(`Sitemap: ${ORIGIN}/sitemap.xml`), robots);
  });
} finally {
  await worker.dispose();
}

if (failures > 0) {
  console.error(`\n${failures} indexing check(s) failed`);
  process.exit(1);
}
console.log('\nindexing: all checks passed');
