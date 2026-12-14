/**
 * The gallery page (ticket #325), the pure half: the manifest of the
 * captures (#324) as one static HTML page, to drop into the agency's static
 * site with its images. write-page.mjs reads, copies and writes.
 *
 * It works without JavaScript: the category filter is radio buttons and CSS
 * (`:has()`; a browser without it shows every theme), each view is a link to
 * its image. A few lines of script then open that image in a dialog instead,
 * as the storefront's lightbox does (src/features/pages/Lightbox.astro).
 * Light despite a hundred views: thumbnails, declared sizes, lazy loading,
 * and the other views inside a closed `<details>`, which loads nothing.
 */

/** Where the page's block goes in the site's template. */
export const TEMPLATE_MARKER = '<!-- galerie-themes -->';
export const DEFAULT_TITLE = 'Choisissez le thème de votre boutique';

const DEVICE_LABELS = { bureau: 'Au bureau', telephone: 'Au téléphone' };
const DEVICE_ALT = { bureau: 'au bureau', telephone: 'au téléphone' };
/** The first screen of the home, on a desk and a phone: each card's picture. */
const MAIN_VIEW = 'accueil';

export function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/**
 * Judge « Choisir ce thème »'s address: http(s) or mailto, and naming the
 * theme (`{theme}`, its id, or `{nom}`, its name), which is what the agency
 * receives. Its target (a contact form, a quote) is the agency's choice.
 */
export function judgeChooseUrl(template) {
  if (typeof template !== 'string' || !/^(https?:\/\/|mailto:)/.test(template)) {
    return 'une adresse http(s) ou mailto.';
  }
  if (!template.includes('{theme}') && !template.includes('{nom}')) {
    return 'l’adresse doit transmettre le thème : {theme} (son identifiant) ou {nom} (son nom).';
  }
  return null;
}

export function chooseUrl(template, theme) {
  return template.replaceAll('{theme}', encodeURIComponent(theme.id)).replaceAll('{nom}', encodeURIComponent(theme.name));
}

/** Every image the page shows, relative to the captures' folder. */
export function pageImages(manifest) {
  return manifest.themes.flatMap((theme) => theme.views.flatMap((view) => [view.file, view.thumb.file]));
}

const image = (src, width, height, alt, eager = false) =>
  `<img src="${escapeHtml(src)}" width="${width}" height="${height}" alt="${escapeHtml(alt)}" ` +
  `${eager ? 'fetchpriority="high"' : 'loading="lazy"'} decoding="async">`;

const altFor = (theme, view) => `Le thème ${theme.name}, ${view.label.toLocaleLowerCase('fr')}, ${DEVICE_ALT[view.device] ?? view.device}`;

function themeCard(theme, { imagesBase, choose, first }) {
  const desk = theme.views.find((view) => view.view === MAIN_VIEW && view.device === 'bureau') ?? theme.views[0];
  const phone = theme.views.find((view) => view.view === MAIN_VIEW && view.device === 'telephone');
  const src = (file) => `${imagesBase}${file}`;
  const main = desk
    ? `<a class="galerie-principale" href="${escapeHtml(src(desk.file))}" data-galerie-vue>` +
      '<picture>' +
      (phone
        ? `<source media="(max-width: 40rem)" srcset="${escapeHtml(src(phone.thumb.file))}" width="${phone.thumb.width}" height="${phone.thumb.height}">`
        : '') +
      image(src(desk.thumb.file), desk.thumb.width, desk.thumb.height, altFor(theme, desk), first) +
      '</picture></a>'
    : '';
  const devices = [...new Set(theme.views.map((view) => view.device))];
  const lists = devices
    .map(
      (device) =>
        `<h3>${escapeHtml(DEVICE_LABELS[device] ?? device)}</h3><ul>` +
        theme.views
          .filter((view) => view.device === device)
          .map(
            (view) =>
              `<li><a href="${escapeHtml(src(view.file))}" data-galerie-vue>` +
              image(src(view.thumb.file), view.thumb.width, view.thumb.height, altFor(theme, view)) +
              `<span>${escapeHtml(view.label)}</span></a></li>`,
          )
          .join('') +
        '</ul>',
    )
    .join('');
  return (
    `<article class="galerie-theme" id="theme-${escapeHtml(theme.id)}" data-categorie="${theme.category}">` +
    main +
    '<div class="galerie-texte">' +
    `<p class="galerie-categorie">${escapeHtml(theme.categoryName)}</p>` +
    `<h2>${escapeHtml(theme.name)}</h2>` +
    `<p class="galerie-ambiance">${escapeHtml(theme.ambiance)}</p>` +
    `<p>${escapeHtml(theme.description)}</p>` +
    `<details class="galerie-vues"><summary>Toutes les vues (${theme.views.length})</summary>${lists}</details>` +
    `<a class="galerie-choisir" href="${escapeHtml(chooseUrl(choose, theme))}">Choisir ce thème</a>` +
    '</div></article>'
  );
}

/*
 * The block's style follows the site's stylesheet in the page, so a site
 * restyling it with `.galerie-themes{…}` would lose on order. Its colours
 * (the --g-* variables) and its box are therefore declared at zero
 * specificity, under :where(), and any rule of the site wins. The rules
 * inside keep their weight: at zero, a site's `h1`, `img` or `ul` would
 * undo the gallery's layout. The font is the site's (the page alone sets
 * its own), and the block paints its own background, so the default
 * colours stay readable on a dark site.
 */
const STYLE = `
:where(.galerie-themes){--g-encre:#1f1d1a;--g-doux:#5f5a52;--g-fond:#faf8f4;--g-filet:#ddd6ca;--g-accent:#8a3b1f;max-width:72rem;margin:0 auto;padding:2rem 1rem}
.galerie-themes{color:var(--g-encre);background:var(--g-fond);font-size:1rem;line-height:1.5}
.galerie-themes h1{font-size:clamp(1.75rem,4vw,2.5rem);line-height:1.15;margin:0 0 1rem}
.galerie-filtre{border:0;margin:0 0 2rem;padding:0;display:flex;flex-wrap:wrap;gap:.5rem}
.galerie-filtre legend{font-weight:600;margin-bottom:.5rem;width:100%}
.galerie-filtre input{position:absolute;opacity:0;width:1px;height:1px}
.galerie-filtre label{border:1px solid var(--g-filet);border-radius:999px;padding:.35rem .9rem;cursor:pointer;background:var(--g-fond)}
.galerie-filtre input:checked+label{background:var(--g-encre);border-color:var(--g-encre);color:var(--g-fond)}
.galerie-filtre input:focus-visible+label{outline:2px solid var(--g-accent);outline-offset:2px}
.galerie-liste{display:grid;gap:2.5rem;grid-template-columns:repeat(auto-fill,minmax(min(100%,20rem),1fr))}
.galerie-theme{display:flex;flex-direction:column;gap:1rem}
.galerie-theme img{display:block;width:100%;height:auto;border:1px solid var(--g-filet)}
.galerie-principale img{aspect-ratio:16/10;object-fit:cover;object-position:top}
@media (max-width:40rem){.galerie-principale img{aspect-ratio:3/4}}
.galerie-texte h2{font-size:1.5rem;margin:0}
.galerie-texte p{margin:0 0 .5rem}
.galerie-categorie{color:var(--g-accent);font-size:.8rem;letter-spacing:.08em;text-transform:uppercase}
.galerie-ambiance{color:var(--g-doux);font-style:italic}
.galerie-vues{margin:.75rem 0}
.galerie-vues summary{cursor:pointer}
.galerie-vues h3{font-size:.9rem;margin:1rem 0 .5rem}
.galerie-vues ul{list-style:none;margin:0;padding:0;display:grid;gap:.5rem;grid-template-columns:repeat(3,1fr)}
.galerie-vues a{color:inherit;font-size:.8rem;text-decoration:none}
.galerie-vues img{aspect-ratio:3/4;object-fit:cover;object-position:top}
.galerie-choisir{display:inline-block;background:var(--g-encre);color:var(--g-fond);padding:.6rem 1.2rem;text-decoration:none;font-weight:600}
.galerie-choisir:focus-visible,.galerie-themes a:focus-visible{outline:2px solid var(--g-accent);outline-offset:2px}
.galerie-dialog{border:0;padding:0;max-width:min(96vw,90rem);max-height:94vh;overflow:auto;background:var(--g-fond)}
.galerie-dialog::backdrop{background:rgb(0 0 0/.75)}
.galerie-dialog img{display:block;max-width:100%;height:auto}
.galerie-dialog button{position:fixed;top:calc(3vh + .5rem);right:calc(2vw + .5rem);font-size:1.5rem;line-height:1;padding:.25rem .6rem;background:var(--g-encre);color:var(--g-fond);border:0;cursor:pointer}
`;

/** One rule per category present: the others hide while it is chosen. */
function filterStyle(categories) {
  return categories
    .map((category) => `.galerie-themes:has(#gc-${category}:checked) .galerie-theme:not([data-categorie="${category}"]){display:none}`)
    .join('\n');
}

const SCRIPT = `
(() => {
  const dialog = document.querySelector('[data-galerie-dialog]');
  if (!dialog || typeof dialog.showModal !== 'function') return;
  const picture = dialog.querySelector('img');
  let opener = null;
  document.addEventListener('click', (event) => {
    const link = event.target.closest('a[data-galerie-vue]');
    if (!link || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    opener = link;
    picture.src = link.href;
    picture.alt = link.querySelector('img')?.alt ?? '';
    dialog.showModal();
  });
  const close = () => dialog.close();
  dialog.querySelector('[data-galerie-fermer]').addEventListener('click', close);
  dialog.addEventListener('click', (event) => { if (event.target === dialog) close(); });
  dialog.addEventListener('close', () => { picture.removeAttribute('src'); opener?.focus(); });
})();
`;

/** The page's block: its style, its filter, its themes, its dialog. */
export function galleryBlock(manifest, { choose, title = DEFAULT_TITLE, intro = null, imagesBase = 'images/' }) {
  const categories = [...new Map(manifest.themes.map((theme) => [theme.category, theme.categoryName])).entries()].sort((a, b) => a[0] - b[0]);
  const filter =
    categories.length > 1
      ? '<fieldset class="galerie-filtre"><legend>Catégorie</legend>' +
        '<input type="radio" name="galerie-categorie" id="gc-toutes" checked><label for="gc-toutes">Toutes</label>' +
        categories
          .map(([category, name]) => `<input type="radio" name="galerie-categorie" id="gc-${category}"><label for="gc-${category}">${escapeHtml(name)}</label>`)
          .join('') +
        '</fieldset>'
      : '';
  const cards = manifest.themes.map((theme, index) => themeCard(theme, { imagesBase, choose, first: index === 0 })).join('\n');
  return [
    '<section class="galerie-themes">',
    `<style>${STYLE}${filterStyle(categories.map(([category]) => category))}\n</style>`,
    `<h1>${escapeHtml(title)}</h1>`,
    intro ? `<p>${escapeHtml(intro)}</p>` : '',
    filter,
    `<div class="galerie-liste">\n${cards}\n</div>`,
    '<dialog class="galerie-dialog" data-galerie-dialog aria-label="Vue agrandie">' +
      '<button type="button" data-galerie-fermer aria-label="Fermer">×</button><img alt=""></dialog>',
    `<script>${SCRIPT}</script>`,
    '</section>',
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * The whole page: the block in the site's template, where it marks
 * TEMPLATE_MARKER, or in a page of its own. Throws on a template without
 * the marker: a page written without its themes is the error to catch here.
 */
export function galleryPage(manifest, options) {
  const block = galleryBlock(manifest, options);
  if (options.template != null) {
    const at = options.template.indexOf(TEMPLATE_MARKER);
    if (at === -1) throw new Error(`le gabarit ne contient pas ${TEMPLATE_MARKER}, où va la galerie.`);
    return options.template.slice(0, at) + block + options.template.slice(at + TEMPLATE_MARKER.length);
  }
  const title = escapeHtml(options.title ?? DEFAULT_TITLE);
  return [
    '<!doctype html>',
    '<html lang="fr">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${title}</title>`,
    '<style>body{margin:0;font-family:system-ui,sans-serif;background:#faf8f4}</style>',
    '</head>',
    '<body>',
    '<main>',
    block,
    '</main>',
    '</body>',
    '</html>',
    '',
  ].join('\n');
}
