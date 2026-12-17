# The theme gallery

Detail page of [AGENTS.md](../../AGENTS.md), which holds the loop, the
invariants and the rules that apply everywhere. Read this before working on
`scripts/gallery/`.

The theme library (ticket #322) shows each theme in pictures, photographed
with a shop of its category: a grocery theme with jars and a producer, in
French, never with the core's demo. Three tools make the pictures:

1. **the example sets** (ticket #323): one fictional shop per category, loaded
   in one command into an empty local database;
2. **the captures** (ticket #324): each theme built, served on its set, and
   photographed;
3. **the gallery page** (ticket #325): a static page drawn from the captures.

None of them is in `npm run verify`, and nothing they produce is committed.

## The example sets (ticket #323)

A set lives on Damien's machine only, never in this repository: a shop is a
clone of the core, so a photo committed here would travel into every shop's
repository. The core knows a set by a path. Its backup is a copy of its
folder; lost, it is made again.

One set per category, shared by every theme of that category. The first wave
is categories 1, 2, 5, 6 and 8 (`CATEGORIES` in `scripts/gallery/set.mjs`
numbers the twelve).

### The format

```
epicerie/
  set.json            the complement, below
  catalogue.csv       the contract of `shopctl catalog` (docs/agents/catalogue.md)
  photos/…            the catalogue's photos and the complement's
  pages/la-marque.md  a page's Markdown
```

The catalogue is an ordinary `shopctl catalog` file: products, variants,
categories by slug (created by the load), tags, photos relative to the CSV.
`set.json` holds what the import does not carry:

```json
{
  "category": 5,
  "generator": "<the tool that made the photos, and its commercial-use terms>",
  "catalogue": "catalogue.csv",
  "shop": { "name": "Maison Vernet", "logo": "photos/logo.png" },
  "featured": "miel-chataignier",
  "categories": [
    { "slug": "confitures", "name": "Confitures & gelées", "position": 0,
      "description": "Cuites en chaudron.", "pageText": "…", "image": "photos/c-confitures.jpg" }
  ],
  "pages": [
    { "slug": "la-marque", "title": "La marque", "body": "pages/la-marque.md",
      "model": "marque", "zones": { "accroche": "Depuis 1987." } },
    { "slug": "mentions-legales", "title": "Mentions légales", "text": "Maison Vernet, société fictive." }
  ],
  "menus": {
    "header": [{ "type": "catalog" }, { "type": "category", "slug": "confitures" }, { "type": "page", "slug": "la-marque", "label": "Notre histoire" }],
    "footer": [{ "type": "page", "slug": "mentions-legales" }]
  },
  "themeTexts": { "hero.title": "Le goût du Roussillon" },
  "homeSelections": { "nouveautes": { "tag": "nouveau", "title": "Nouveautés" } },
  "alcohol": { "banner": "photos/bandeau-mineurs.png" }
}
```

- `category` and `generator` are required: every set says which tool made its
  photos, and that tool's terms must allow commercial use. Nothing real is
  named or shown (no brand, product or person).
- A slug names every row the set points at; a slug the catalogue does not
  hold writes nothing, it is not an error.
- A page's photos are paths of the set in its Markdown
  (`![Le verger](photos/verger.jpg "gauche")`): the load sends them, rewrites
  the link to `/images/…` and records the page's use of them. An address is
  left as written.
- The four legal pages of migration 0040 exist as drafts: a set page with
  their slug writes over them and publishes them (`"published": false` keeps
  a page a draft).
- A menu the set describes replaces that menu whole; one it leaves out is
  untouched. `home` and `catalog` take no slug.
- `themeTexts` and `homeSelections` use the keys the theme declares
  (`texts.ts`, `selections.ts`). A key no theme of the category declares is
  stored and never shown.
- `alcohol` says the shop sells alcohol (category 6, ADR 0039). Its `banner`
  is the official banner of the arrêté du 17 octobre 2016, a file of the set
  as it is a file of a real shop's `public/`: the core ships none, and no one
  may redraw it. The load ignores the key; the capture serves the banner
  where the Worker looks for it and switches the shop's `legal.alcohol` on
  (below). A set without it sells nothing that needs one.

### Loading a set

```sh
npm run build
npm run gallery:load -- --set ~/solistashop-jeux/epicerie --persist-to /tmp/jeu-epicerie
npx wrangler dev --config dist/server/wrangler.json --persist-to /tmp/jeu-epicerie
```

`scripts/gallery/load-set.mjs` applies the migrations, then the catalogue
through `shopctl catalog`'s own planner (`createCategories`), then the
complement. A catalogue's `field.<key>` columns are judged by the active
theme's technical sheet, as `shopctl catalog` judges them: prefix the
command with `THEME=<id>` for a set written for a theme other than the
configured one (the capture does it for each theme), and give a set only
the fields every theme of its category declares. The photos go to the BUILT Worker's bucket, the one that will
serve them, in the same state. It refuses `.wrangler/`, the database
`npm run dev` serves: a fictional shop loaded over a developer's data would
mix the two. Loading the same set again changes nothing.

Exit codes: 0 loaded, 2 usage, 3 the set is refused (each problem is listed,
with where it stands), 5 wrangler failed.

The split is the catalogue's: `scripts/gallery/set.mjs` is pure (it judges
`set.json` and turns it into statements and photos to send), the loader is
the only file that reaches wrangler, through `shopctl/src/catalog/store.mjs`
and its `persistTo` option. `test/scripts/gallery-set.test.mjs` holds the
document's rules, and applies a set written at run time to the real
migrations through `node:sqlite` (`test/helpers/gallery-sqlite.mjs`), twice.

## The captures (ticket #324)

A theme is in the library when its folder holds a `gallery.json`, its sheet:

```json
{
  "name": "Marché",
  "category": 5,
  "ambiance": "Dense et chaleureux, prix en grand",
  "description": "Pour l’épicerie aux nombreuses références : …",
  "set": "epicerie"
}
```

`set` names the set's folder inside the sets folder given to the command;
the set must be of the theme's category, put a product forward, describe a
category and publish a `la-marque` page. The five themes the core ships have
one. `theme:check` reads only source files, so the sheet is no part of the
theme's code; `shopctl new --from-theme` leaves it out of the copy, which is
the shop's theme and not the library's. One series per theme: a theme holds
one `tokens.css`, so one ambiance, until the library's « two or three
ambiances per structure » (#322) exists.

```sh
npm run gallery:capture -- --all --sets ~/solistashop-jeux --out ~/solistashop-galerie
npm run gallery:capture -- --theme atelier --sets ~/solistashop-jeux --out ~/solistashop-galerie
```

For each theme, `scripts/gallery/capture.mjs` builds the Worker with
`THEME=<id>`, loads the set into a temporary state (`loadSet()`), serves it
with `wrangler dev`, and photographs six views on a desk (1440 × 900) and a
phone (390 × 844), both at scale 2: the home (first screen and whole page),
the set's first category, the product it puts forward, its brand page, and
the product's page with the cart drawer open. `--no-build` takes `dist/` as
it is, for one theme.
A set that declares `alcohol` is photographed as a cave shows itself: its
banner is copied to the built Worker's static files at the default path
(`legal.alcoholBanner`, `dist/client/legal/…`) for the run and removed after,
and `wrangler dev` gets `ALCOHOL=on`, the value `legal.alcohol` takes under
a store.config.ts that sets nothing (`serveArgs()`). The health message, the
banner and the age box are in the pictures, drawn by the core like on any
shop that sells alcohol. A set whose banner file is missing is refused before
the first build.

The same command run twice writes the same bytes: reduced motion,
animations finished, the caret hidden, lazy images loaded, fonts ready, the
browser's clock fixed. The server's clock is not: a set should hold no dated
sale.

The output, in `--out`:

- `<theme>/<view>-<width>.webp`, encoded by a canvas in the browser itself
  (Playwright writes PNG or JPEG, and no image package is needed). A page
  longer than WebP's 16 383 pixels is scaled down whole;
- `<theme>/<view>-<width>-vignette.webp`, its thumbnail, 720 pixels wide at
  most: the gallery page shows a hundred views, and full captures would make
  it heavy;
- `manifest.json`: per theme its sheet, the core version it was photographed
  on, and each view's file and size. A run replaces the entries of the
  themes it photographed and keeps the others. `scripts/gallery/sheet.mjs`
  holds the views, the sheet's rules and the manifest's shape, held by
  `test/scripts/gallery-capture.test.mjs`.

It rebuilds `dist/` once per theme: the build left behind is the last
theme's.

## The gallery page (ticket #325)

```sh
npm run gallery:page -- --captures ~/solistashop-galerie --out ~/site/themes \
  --choose 'https://<the agency's site>/contact/?theme={theme}' [--template gabarit.html]
```

`scripts/gallery/write-page.mjs` writes `index.html` and copies the images
it shows into `<out>/images/`: a folder to drop into the agency's static
site as it is, again after each series of captures. `scripts/gallery/page.mjs`
renders it, pure, held by `test/scripts/gallery-page.test.mjs`.

- **Without JavaScript**: the category filter is radio buttons and CSS
  (`:has()`; a browser without it shows every theme), each view a link to its
  image. A few lines of script open that image in a `<dialog>` instead, as
  the storefront's lightbox does: it covers the screen, says which theme,
  view and screen it shows (« Atelier · Fiche produit, au bureau · 4 / 10 »),
  and turns to the previous or next view of the same theme by its arrows,
  the keyboard's arrow keys, or a swipe on a phone. A view shows at once:
  its thumbnail first, at the capture's size, then the capture once
  decoded; the views on either side are fetched ahead. The card's picture
  opens the phone's view where the card shows the phone. While it is open
  the page behind does not scroll (`html:has(.galerie-dialog[open])`).
- **One view, not two**: the home's first screen is the top of its whole
  page, pixel for pixel. Where a screen has both, the list and the dialog
  show the whole page only (`shownViews()`), which opens at that first
  screen; the first screen stays the card's picture, and its full-size
  capture is not copied. A series rewritten into the same `--out` keeps the
  images it no longer shows: empty the folder first.
- **Light**: each card shows its theme's home as a thumbnail (the phone's on
  a narrow screen), with its size declared; the other views wait in a closed
  `<details>`, which loads nothing; every image but the first is lazy.
  Nothing comes from another domain.
- **« Choisir ce thème »** goes to `--choose`, an http(s) or mailto address
  that must carry `{theme}` (the theme's id) or `{nom}` (its name): what the
  agency receives. Where it leads (a contact form, a quote, an order) is the
  agency's choice, not the core's.
- **The site's look**: `--template` is a page of the site holding
  `<!-- galerie-themes -->` where the gallery goes, so the page wears the
  site's header, footer and style; the gallery's own style is scoped under
  `.galerie-themes`. Without a template, the page stands alone. A template
  without the marker is refused rather than written without its themes;
  one holding nothing else gives the block alone, for a site that includes
  it in its own page (Eleventy's `{% include %}`).
- **Restyling it**: the gallery takes the site's font, and paints its own
  light background. Its colours (`--g-encre`, `--g-doux`, `--g-fond`,
  `--g-filet`, `--g-accent`) and its box (`max-width`, `margin`,
  `padding`) are declared under `:where()`, so one ordinary rule of the
  site wins, whatever the order:
  `.galerie-themes{--g-encre:#ede9e0;--g-fond:#0d1214;--g-accent:#cba24f;max-width:none}`.
  The rules inside keep their weight: past the colours, restyle with
  selectors that win (`main .galerie-choisir{…}`).
- The offer and its prices are not on this page: they belong beside it, on
  the agency's site.
