import type { ThemeProductField } from '../../features/storefront/models';

/**
 * Atelier — la fiche technique (ticket #309, ADR 0038).
 *
 * Deux champs, témoins du contrat : ce que le marchand remplit sur chaque
 * produit, dans « Fiche technique », et que `ProductDetail.astro` dessine en
 * tableau sous la description. Un champ vide n'y apparaît pas ; un produit qui
 * n'en a aucun garde la fiche d'avant, et la signature du thème avec elle.
 *
 * Les libellés et les aides s'affichent dans l'administration : ils parlent au
 * marchand, en français. Le libellé est aussi l'en-tête de la ligne sur la
 * fiche.
 */
export const productFields = [
  {
    key: 'dimensions',
    label: 'Dimensions',
    help: 'Par exemple « 32 × 24 × 12 cm » ou « Ø 18 cm, hauteur 9 cm ».',
    format: 'text',
    maxLength: 120,
  },
  {
    key: 'matieres',
    label: 'Matières',
    help: 'Ce dont l’objet est fait, et d’où cela vient : « Cuir de vachette tanné végétal, doublure lin ».',
    format: 'text',
    maxLength: 240,
  },
] satisfies ThemeProductField[];
