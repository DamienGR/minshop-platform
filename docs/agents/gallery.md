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
  "homeSelections": { "nouveautes": { "tag": "nouveau", "title": "Nouveautés" } }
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

### Loading a set

```sh
npm run build
npm run gallery:load -- --set ~/solistashop-jeux/epicerie --persist-to /tmp/jeu-epicerie
npx wrangler dev --config dist/server/wrangler.json --persist-to /tmp/jeu-epicerie
```

`scripts/gallery/load-set.mjs` applies the migrations, then the catalogue
through `shopctl catalog`'s own planner (`createCategories`), then the
complement. The photos go to the BUILT Worker's bucket, the one that will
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
