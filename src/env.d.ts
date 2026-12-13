/// <reference types="astro/client" />

// Raw .sql imports (Vite `?raw`) — used to run seed files at runtime (see
// src/features/seed/demo.ts). `types` in tsconfig.json overrides the default
// lib set, so declare it explicitly rather than relying on vite/client.
declare module '*.sql?raw' {
  const content: string;
  export default content;
}

// Cloudflare extends the browser CacheStorage surface with the colo-local
// default cache. The DOM lib does not declare it, so merge only that property.
interface CacheStorage {
  readonly default: Cache;
}

// Astro 7 + @astrojs/cloudflare v14: bindings are accessed via
//   import { env } from 'cloudflare:workers'
// and `env` is typed as Cloudflare.Env. Declare the shape here.
// Minimal shape of the Cloudflare Images binding — just what transformForStorage
// uses (features/media/transform.ts: at upload, and « Optimiser » in Médias).
interface ImagesBindingMin {
  input(stream: ReadableStream): {
    transform(opts: { width?: number; height?: number }): {
      output(opts: { format: string; quality?: number }): Promise<{ response(): Response }>;
    };
  };
}

// Set by src/middleware.ts after verifying a Cloudflare Access JWT (Layer 2).
// Extends the adapter Runtime so `locals.cfContext` (the ExecutionContext) is
// typed — used for ctx.waitUntil edge-caching in src/pages/images/[...key].ts.
type CloudflareRuntime = import('@astrojs/cloudflare').Runtime;
declare namespace App {
  interface Locals extends CloudflareRuntime {
    adminEmail?: string;
    /** Runtime settings overlay (store name etc.), loaded once per request. */
    settings?: import('./features/settings/db').StoreSettings;
    /** Resolved header/footer navigation, batched with settings so uncached
     *  routes (/cart, /checkout, /account) pay no extra round trip. */
    menus?: import('./features/navigation/db').Menus;
    /** What the merchant wrote over the theme's texts, read in the same batch
     *  and only for a theme that declares some (ticket #225). Templates get
     *  them resolved, through `requestThemeTexts()`. */
    themeTexts?: Map<string, string>;
  }
}

declare namespace Cloudflare {
  interface Env {
    DB: import('@cloudflare/workers-types').D1Database;
    BUCKET: import('@cloudflare/workers-types').R2Bucket;
    FILES: import('@cloudflare/workers-types').R2Bucket;
    // Native edge counters for anonymous credential and paid-provider abuse.
    // Optional in the type so an older custom config fails open during upgrade;
    // the provisioning template and active project config declare them.
    AUTH_RATE_LIMITER?: import('@cloudflare/workers-types').RateLimit;
    CHECKOUT_RATE_LIMITER?: import('@cloudflare/workers-types').RateLimit;
    SEARCH_RATE_LIMITER?: import('@cloudflare/workers-types').RateLimit;
    CONTACT_RATE_LIMITER?: import('@cloudflare/workers-types').RateLimit;
    // Cloudflare Images binding for upload optimization. wrangler.template.jsonc
    // declares it on every shop; still optional here because a configuration can
    // lack it (one rendered before the template declared it), and then uploads
    // are stored as-is (imageOptimize.ts guards + falls back).
    IMAGES?: ImagesBindingMin;
    // Semantic search (config.search.provider='vector'). Present only when bound:
    // AI = Workers AI (embeddings); VECTORIZE = the Vectorize index. Both optional
    // so the default FTS path needs neither.
    AI?: import('@cloudflare/workers-types').Ai;
    VECTORIZE?: import('@cloudflare/workers-types').VectorizeIndex;
    // Search backend selector (overrides config.search.provider): 'fts' | 'vector'.
    SEARCH_PROVIDER?: string;
    STORE_NAME: string;
    // Fallback IANA time zone; setup/admin settings store the runtime override.
    TIME_ZONE?: string;
    // The admin footer's help address (ticket #186), which `shopctl deploy`
    // passes from the MINSHOP_SUPPORT_EMAIL of the environment that deploys; no
    // file renders it. Absent = no help link, unless store.config.ts sets
    // admin.supportEmail.
    MINSHOP_SUPPORT_EMAIL?: string;
    // 'on' switches relay points on when the shop's store.config.ts leaves
    // config.features.relayPoints unset. Local runs and tests only: the wrangler
    // template renders no such var, so a deployed environment takes the build's
    // switch (plan §13.3, lot 6).
    RELAY_POINTS?: string;
    // 'on' switches the numbered invoice (ADR 0036) on when the shop's
    // store.config.ts leaves config.invoicing.enabled unset. Tests of the built
    // Worker only, like RELAY_POINTS: the wrangler template renders no such var.
    INVOICING?: string;
    // 'on' switches the sale of alcohol (ADR 0039) on when store.config.ts
    // leaves config.legal.alcohol unset. Tests of the built Worker only.
    ALCOHOL?: string;
    // Absolute base URL for product images (e.g. an R2 custom domain) so they
    // bypass the Worker's /images route. Absent = serve via /images.
    IMAGE_BASE_URL?: string;
    /** This store's MCP endpoint, advertised in llms.txt. Unset = not advertised. */
    MCP_URL?: string;
    // The environment this Worker was rendered for — 'production', 'staging', or
    // empty for a render that reaches no account. It decides which Stripe mode
    // the shop takes payments in (features/payments/stripeMode.ts).
    MINSHOP_ENV?: string;
    // Stable HTTPS origin for absolute URLs embedded in public cached responses.
    // Set when a custom domain is the sole ingress; fresh workers.dev instances
    // omit it and use their request origin until a custom domain is attached.
    CANONICAL_ORIGIN?: string;
    // Admin auth (src/middleware.ts): the password is set in the first-run setup
    // wizard and stored as a PBKDF2 hash in D1 — there is no ADMIN_PASSWORD env var.
    // Until one is set the wizard is reachable to create it (bootstrap); Cloudflare
    // Access is the recommended production protection.
    // Required together to enable fail-closed Cloudflare Access mode
    // (src/middleware.ts + src/features/auth/access.ts).
    // Non-secret — set both in wrangler.jsonc `vars` to enable forge-proof checks.
    CF_ACCESS_TEAM_DOMAIN?: string; // https://<team>.cloudflareaccess.com
    CF_ACCESS_AUD?: string; // the Access application's Audience (AUD) tag
    // Cloudflare Turnstile (bot protection on admin login + customer sign-in) is configured
    // in Admin → Réglages → Protection anti-robots: enabled + sitekey are D1 settings, the
    // secret is in the encrypted vault. No env vars.
    //
    // ALL provider keys (Stripe, OpenNode, Lightning, Resend, Turnstile) and their
    // config (default rail, Lightning backend + node URLs) are set in the admin
    // dashboard now — keys in the encrypted D1 vault, config in D1 settings.
    // There are NO provider env vars; two Worker secrets are required below and
    // the cache-purge secret between them is optional.
    //
    // Customer accounts (config.features.accounts) + admin sessions: signs the
    // magic-link login token + session cookies (HMAC). Set via wrangler secret;
    // never commit the value.
    AUTH_SECRET?: string;
    // Optional dedicated secret for the signed post-deploy cache purge. Prefer
    // this on long-lived instances so deploy access never requires distributing
    // or rotating AUTH_SECRET. The deploy command accepts AUTH_SECRET as a
    // compatibility fallback.
    CACHE_PURGE_SECRET?: string;
    // Key-encryption key (KEK) for the at-rest payment-key vault in D1
    // (src/features/secrets). REQUIRED to store/use any provider key — without it
    // the vault is dormant and the store runs demo-only. The KEK itself NEVER goes
    // in D1 — set it with `wrangler secret put SECRETS_KEK` (e.g.
    // `openssl rand -base64 32`); provision-cf/-local set it automatically.
    SECRETS_KEK?: string;
    // Cloudflare Email Sending binding — present only when a sender domain is
    // onboarded (Workers paid plan). Optional so getEmailProvider() can no-op.
    // (The Resend API key is NOT an env var — it's set in the admin dashboard and
    // stored in the encrypted D1 vault. See features/secrets/store.ts.)
    EMAIL?: import('./features/email/cloudflare').EmailBinding;
  }
}
