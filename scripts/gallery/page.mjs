/**
 * The gallery page (ticket #325), the pure half: the manifest of the
 * captures (#324) as one static HTML page, to drop into the agency's static
 * site with its images. write-page.mjs reads, copies and writes.
 *
 * It works without JavaScript: the category filter is radio buttons and CSS
 * (`:has()`; a browser without it shows every theme), each view is a link to
 * its image. A few lines of script then open that image in a dialog instead,
 * as the storefront's lightbox does (src/features/pages/Lightbox.astro), with
 * the previous and next views of its theme, while the page behind stays still.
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
/** The whole home, whose top is that first screen, pixel for pixel. */
const FULL_VIEW = 'accueil-complet';
/** Where a card shows its phone picture, and its picture opens the phone's view. */
const NARROW = '(max-width: 40rem)';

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

/**
 * The views a theme's list and dialog show, in the manifest's order. Where a
 * screen has both, the whole home stands for its first screen: opened, it
 * shows that same screen first, and the two side by side read as one view
 * twice. The first screen stays the card's picture, a thumbnail.
 */
export function shownViews(theme) {
  const whole = new Set(theme.views.filter((view) => view.view === FULL_VIEW).map((view) => view.device));
  return theme.views.filter((view) => !(view.view === MAIN_VIEW && whole.has(view.device)));
}

/** The card's pictures (the first screen) and the views they open, per screen. */
function cardViews(theme) {
  const shown = shownViews(theme);
  const opens = (device) => shown.find((view) => view.device === device && (view.view === FULL_VIEW || view.view === MAIN_VIEW));
  const desk = theme.views.find((view) => view.view === MAIN_VIEW && view.device === 'bureau') ?? theme.views[0];
  const phone = theme.views.find((view) => view.view === MAIN_VIEW && view.device === 'telephone');
  return { desk, phone, deskOpens: opens('bureau') ?? desk, phoneOpens: opens('telephone') ?? phone };
}

/** Every image the page shows, relative to the captures' folder. */
export function pageImages(manifest) {
  return [
    ...new Set(
      manifest.themes.flatMap((theme) => {
        const { desk, phone } = cardViews(theme);
        return [desk?.thumb.file, phone?.thumb.file, ...shownViews(theme).flatMap((view) => [view.file, view.thumb.file])].filter(Boolean);
      }),
    ),
  ];
}

const image = (src, width, height, alt, eager = false) =>
  `<img src="${escapeHtml(src)}" width="${width}" height="${height}" alt="${escapeHtml(alt)}" ` +
  `${eager ? 'fetchpriority="high"' : 'loading="lazy"'} decoding="async">`;

const altFor = (theme, view) => `Le thème ${theme.name}, ${view.label.toLocaleLowerCase('fr')}, ${DEVICE_ALT[view.device] ?? view.device}`;
/** What the dialog says above a view: which theme, which view, which screen. */
const legendFor = (theme, view) => `${theme.name} · ${view.label}, ${DEVICE_ALT[view.device] ?? view.device}`;

function themeCard(theme, { imagesBase, choose, first }) {
  const { desk, phone, deskOpens, phoneOpens } = cardViews(theme);
  const shown = shownViews(theme);
  const src = (file) => `${imagesBase}${file}`;
  const main = desk
    ? `<a class="galerie-principale" href="${escapeHtml(src(deskOpens.file))}" data-galerie-vue` +
      (phoneOpens ? ` data-galerie-etroit="${escapeHtml(src(phoneOpens.file))}">` : '>') +
      '<picture>' +
      (phone
        ? `<source media="${NARROW}" srcset="${escapeHtml(src(phone.thumb.file))}" width="${phone.thumb.width}" height="${phone.thumb.height}">`
        : '') +
      image(src(desk.thumb.file), desk.thumb.width, desk.thumb.height, altFor(theme, desk), first) +
      '</picture></a>'
    : '';
  const devices = [...new Set(shown.map((view) => view.device))];
  const lists = devices
    .map(
      (device) =>
        `<h3>${escapeHtml(DEVICE_LABELS[device] ?? device)}</h3><ul>` +
        shown
          .filter((view) => view.device === device)
          .map(
            (view) =>
              `<li><a href="${escapeHtml(src(view.file))}" data-galerie-vue data-galerie-legende="${escapeHtml(legendFor(theme, view))}" ` +
              `data-galerie-largeur="${view.width}" data-galerie-hauteur="${view.height}">` +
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
    `<details class="galerie-vues"><summary>Toutes les vues (${shown.length})</summary>${lists}</details>` +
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
 *
 * The open view covers the screen, opaque as the storefront's lightbox: the
 * page's words showing through would sit under its legend. White on #111
 * whatever the site, since a capture is seen best on a dark ground.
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
.galerie-dialog{box-sizing:border-box;width:100vw;height:100vh;height:100dvh;max-width:none;max-height:none;margin:0;border:0;padding:4rem .75rem 4.5rem;overflow:auto;overscroll-behavior:contain;background:#111;color:#fff}
.galerie-dialog::backdrop{background:transparent}
.galerie-dialog [hidden]{display:none}
html:has(.galerie-dialog[open]){overflow:hidden;scrollbar-gutter:stable}
.galerie-dialog[open]{display:flex;flex-direction:column}
.galerie-dialog img{display:block;flex:none;max-width:min(100%,90rem);height:auto;margin:auto;background:rgb(255 255 255/.06)}
.galerie-position{position:fixed;top:0;left:0;right:0;margin:0;padding:.75rem 4.5rem .75rem 1rem;background:#111;font-size:.875rem;line-height:1.3}
.galerie-dialog button{position:fixed;display:grid;place-items:center;width:2.75rem;height:2.75rem;padding:0;border:0;border-radius:999px;background:rgb(255 255 255/.16);color:#fff;cursor:pointer}
.galerie-dialog button:focus-visible{outline:2px solid #fff;outline-offset:2px}
.galerie-dialog svg{width:1.5rem;height:1.5rem;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
.galerie-fermer{top:.5rem;right:.75rem}
.galerie-precedente,.galerie-suivante{bottom:.75rem}
.galerie-precedente{left:.75rem}
.galerie-suivante{right:.75rem}
@media (min-width:40rem){.galerie-dialog{padding:3.5rem 4.5rem}.galerie-precedente,.galerie-suivante{top:50%;bottom:auto;transform:translateY(-50%)}}
`;

/** The dialog's buttons, drawn as the storefront's lightbox draws them. */
const icon = (path) => `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="${path}"/></svg>`;
const ICONS = { fermer: icon('M6 6l12 12M18 6L6 18'), precedente: icon('M15 5l-7 7 7 7'), suivante: icon('M9 5l7 7-7 7') };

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
  let picture = dialog.querySelector('img');
  const position = dialog.querySelector('[data-galerie-position]');
  const previous = dialog.querySelector('[data-galerie-precedente]');
  const next = dialog.querySelector('[data-galerie-suivante]');
  const narrow = matchMedia(${JSON.stringify(NARROW)});
  // The views of the theme being shown, in the order of its list, and which one is on screen.
  let row = [];
  let current = 0;
  let opener = null;
  // A capture fetched and decoded once, so that turning to it shows it at once.
  const fetched = new Map();
  const decoded = new Set();
  const fetchView = (link) => {
    if (!fetched.has(link.href)) {
      const image = new Image();
      image.src = link.href;
      fetched.set(link.href, image.decode().then(() => { decoded.add(link.href); return true; }, () => false));
    }
    return fetched.get(link.href);
  };
  const show = (index) => {
    current = (index + row.length) % row.length;
    const link = row[current];
    const thumb = link.querySelector('img');
    // A new image each time: a reused one would show the last view until the next one arrives.
    const shown = document.createElement('img');
    shown.alt = thumb?.alt ?? '';
    if (link.dataset.galerieLargeur) {
      shown.width = Number(link.dataset.galerieLargeur);
      shown.height = Number(link.dataset.galerieHauteur);
    }
    // Until the capture is there, its thumbnail holds its place, at its size.
    shown.src = decoded.has(link.href) || !thumb ? link.href : thumb.src;
    picture.replaceWith(shown);
    picture = shown;
    if (!decoded.has(link.href)) {
      fetchView(link).then((ok) => { if (ok && dialog.open && picture === shown) shown.src = link.href; });
    }
    const alone = row.length < 2;
    previous.hidden = alone;
    next.hidden = alone;
    position.textContent = (link.dataset.galerieLegende ?? '') + (alone ? '' : ' · ' + (current + 1) + '\\u00a0/\\u00a0' + row.length);
    dialog.scrollTop = 0;
    // The views on either side, fetched ahead.
    if (!alone) {
      fetchView(row[(current + 1) % row.length]);
      fetchView(row[(current - 1 + row.length) % row.length]);
    }
  };
  document.addEventListener('click', (event) => {
    const link = event.target.closest('a[data-galerie-vue]');
    if (!link || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    // The card's picture opens its view in the theme's list: the phone's where the card shows the phone.
    const target = link.dataset.galerieEtroit && narrow.matches ? new URL(link.dataset.galerieEtroit, document.baseURI).href : link.href;
    const views = [...(link.closest('.galerie-theme')?.querySelectorAll('.galerie-vues a[data-galerie-vue]') ?? [])];
    const at = views.findIndex((view) => view.href === target);
    row = at === -1 ? [link] : views;
    opener = link;
    show(Math.max(at, 0));
    dialog.showModal();
  });
  const close = () => dialog.close();
  dialog.querySelector('[data-galerie-fermer]').addEventListener('click', close);
  previous.addEventListener('click', () => show(current - 1));
  next.addEventListener('click', () => show(current + 1));
  dialog.addEventListener('keydown', (event) => {
    if (row.length < 2) return;
    if (event.key === 'ArrowLeft') show(current - 1);
    else if (event.key === 'ArrowRight') show(current + 1);
    else return;
    event.preventDefault();
  });
  // On a phone, a swipe sideways turns the view; one finger only, so a pinch still zooms.
  let startX = null;
  let startY = 0;
  dialog.addEventListener('touchstart', (event) => {
    startX = event.touches.length === 1 ? event.touches[0].clientX : null;
    startY = event.touches.length === 1 ? event.touches[0].clientY : 0;
  }, { passive: true });
  dialog.addEventListener('touchend', (event) => {
    // Zoomed in, the finger moves around the picture: it turns nothing.
    if (startX === null || row.length < 2 || (window.visualViewport?.scale ?? 1) > 1) return;
    const touch = event.changedTouches[0];
    const dx = touch.clientX - startX;
    const dy = touch.clientY - startY;
    startX = null;
    if (Math.abs(dx) < 50 || Math.abs(dx) < 2 * Math.abs(dy)) return;
    show(current + (dx < 0 ? 1 : -1));
  }, { passive: true });
  // The dialog covers the screen: a click beside the picture closes it, as a backdrop would.
  dialog.addEventListener('click', (event) => { if (event.target === dialog) close(); });
  dialog.addEventListener('close', () => { picture.removeAttribute('src'); opener?.focus(); opener = null; });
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
      '<p class="galerie-position" data-galerie-position aria-live="polite"></p>' +
      `<button type="button" class="galerie-fermer" data-galerie-fermer aria-label="Fermer">${ICONS.fermer}</button>` +
      '<img alt="">' +
      `<button type="button" class="galerie-precedente" data-galerie-precedente aria-label="Vue précédente">${ICONS.precedente}</button>` +
      `<button type="button" class="galerie-suivante" data-galerie-suivante aria-label="Vue suivante">${ICONS.suivante}</button>` +
      '</dialog>',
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
