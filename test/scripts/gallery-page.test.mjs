/**
 * The gallery page (ticket #325): the manifest of the captures as one static
 * page that works without JavaScript, stays light, and passes the theme on.
 */
import { describe, expect, it } from 'vitest';

import { TEMPLATE_MARKER, chooseUrl, galleryPage, judgeChooseUrl, pageImages } from '../../scripts/gallery/page.mjs';

const view = (theme, id, label, device, width) => ({
  view: id,
  label,
  device,
  file: `${theme}/${id}-${width}.webp`,
  width: width * 2,
  height: 1800,
  thumb: { file: `${theme}/${id}-${width}-vignette.webp`, width: 720, height: 450 },
});

const theme = (id, name, category, categoryName) => ({
  id,
  core: '0.19.0',
  name,
  category,
  categoryName,
  ambiance: 'Dense et net',
  description: 'Pour l’épicerie aux nombreuses références.',
  views: [
    view(id, 'accueil', 'Accueil', 'bureau', 1440),
    view(id, 'produit', 'Fiche produit', 'bureau', 1440),
    view(id, 'accueil', 'Accueil', 'telephone', 390),
  ],
});

const MANIFEST = {
  version: 1,
  core: '0.19.0',
  themes: [theme('atelier', 'Atelier', 1, 'Artisanat d’art et objets faits main'), theme('market', 'Marché & <Cie>', 5, 'Épicerie fine et terroir')],
};
const CHOOSE = 'https://exemple.test/contact/?theme={theme}&nom={nom}';

describe('« Choisir ce thème »', () => {
  it('must pass the theme on, to an address the agency reads', () => {
    expect(judgeChooseUrl(CHOOSE)).toBeNull();
    expect(judgeChooseUrl('mailto:contact@exemple.test?subject=Thème%20{nom}')).toBeNull();
    expect(judgeChooseUrl('https://exemple.test/contact/')).toContain('{theme}');
    expect(judgeChooseUrl('javascript:alert(1)//{theme}')).toContain('http');
  });

  it('carries the id and the name, encoded', () => {
    expect(chooseUrl(CHOOSE, MANIFEST.themes[1])).toBe('https://exemple.test/contact/?theme=market&nom=March%C3%A9%20%26%20%3CCie%3E');
  });
});

describe('the page', () => {
  const html = galleryPage(MANIFEST, { choose: CHOOSE });

  it('stands alone, in French', () => {
    expect(html.startsWith('<!doctype html>\n<html lang="fr">')).toBe(true);
    expect(html).toContain('<h1>Choisissez le thème de votre boutique</h1>');
  });

  it('filters by category without JavaScript', () => {
    expect(html).toContain('<input type="radio" name="galerie-categorie" id="gc-toutes" checked>');
    expect(html).toContain('<label for="gc-5">Épicerie fine et terroir</label>');
    expect(html).toContain('.galerie-themes:has(#gc-5:checked) .galerie-theme:not([data-categorie="5"]){display:none}');
    expect(html).toContain('<article class="galerie-theme" id="theme-market" data-categorie="5">');
  });

  it('links each view to its image, so a click opens it without JavaScript', () => {
    expect(html).toContain('<a href="images/market/produit-1440.webp" data-galerie-vue data-galerie-legende=');
    expect(html).toContain('<a class="galerie-principale" href="images/market/accueil-1440.webp" data-galerie-vue>');
  });

  it('opens a view with the previous and next ones of its theme, and says which it is', () => {
    expect(html).toContain('data-galerie-legende="Marché &amp; &lt;Cie&gt; · Fiche produit, au bureau"');
    expect(html).toContain('<p class="galerie-position" data-galerie-position aria-live="polite"></p>');
    expect(html).toContain('<button type="button" class="galerie-precedente" data-galerie-precedente aria-label="Vue précédente">');
    expect(html).toContain('<button type="button" class="galerie-suivante" data-galerie-suivante aria-label="Vue suivante">');
    expect(html).toContain("querySelectorAll('.galerie-vues a[data-galerie-vue]')");
    expect(html).toContain("event.key === 'ArrowLeft'");
    expect(html).toContain("event.key === 'ArrowRight'");
  });

  it('keeps the page behind still while a view is open', () => {
    expect(html).toContain('html:has(.galerie-dialog[open]){overflow:hidden;scrollbar-gutter:stable}');
    expect(html).toMatch(/\.galerie-dialog\{[^}]*overscroll-behavior:contain/);
  });

  it('stays light: thumbnails with their size, lazy but for the first picture', () => {
    expect(html).toContain('<source media="(max-width: 40rem)" srcset="images/atelier/accueil-390-vignette.webp" width="720" height="450">');
    expect(html.match(/fetchpriority="high"/g)).toHaveLength(1);
    expect(html).toContain('<img src="images/market/accueil-1440-vignette.webp" width="720" height="450" alt="Le thème Marché &amp; &lt;Cie&gt;, accueil, au bureau" loading="lazy" decoding="async">');
    expect(html).not.toMatch(/src="images\/[^"]+-1440\.webp"/);
  });

  it('writes every text escaped, and the choice with the theme', () => {
    expect(html).toContain('<h2>Marché &amp; &lt;Cie&gt;</h2>');
    expect(html).not.toContain('<Cie>');
    expect(html).toContain('href="https://exemple.test/contact/?theme=market&amp;nom=March%C3%A9%20%26%20%3CCie%3E">Choisir ce thème</a>');
  });

  it('loads nothing from elsewhere', () => {
    expect(html).not.toMatch(/<(script|link|img)[^>]+(src|href)="https?:/);
  });

  it('goes into the site’s template where it says, and refuses one that does not say', () => {
    const page = galleryPage(MANIFEST, { choose: CHOOSE, template: `<html><body><header>Site</header>${TEMPLATE_MARKER}<footer>Pied</footer></body></html>` });
    expect(page).toMatch(/^<html><body><header>Site<\/header><section class="galerie-themes">[\s\S]+<\/section><footer>Pied<\/footer><\/body><\/html>$/);
    expect(() => galleryPage(MANIFEST, { choose: CHOOSE, template: '<html></html>' })).toThrow(TEMPLATE_MARKER);
  });

  it('lets a site restyle it with ordinary rules: colours and box at zero specificity, the font its own', () => {
    const page = galleryPage(MANIFEST, { choose: CHOOSE, template: `<main>${TEMPLATE_MARKER}</main>` });
    expect(page).toContain(':where(.galerie-themes){--g-encre:#1f1d1a;');
    expect(page).toContain('.galerie-themes{color:var(--g-encre);background:var(--g-fond);');
    expect(page).not.toMatch(/font(-family)?:[^;}]*system-ui/);
    expect(html).toMatch(/<style>body\{[^}]*font-family:system-ui/);
  });

  it('shows no filter for a single category', () => {
    expect(galleryPage({ ...MANIFEST, themes: [MANIFEST.themes[0]] }, { choose: CHOOSE })).not.toContain('galerie-filtre"><legend>');
  });

  it('copies each view and its thumbnail', () => {
    expect(pageImages(MANIFEST)).toHaveLength(12);
    expect(pageImages(MANIFEST)).toContain('market/accueil-390-vignette.webp');
  });
});
