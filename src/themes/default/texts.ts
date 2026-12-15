import type { ThemeTextSlot } from '../../features/storefront/models';

/**
 * Papier — l’accueil ouvre sur une page de titre : le titre et l’accroche à
 * gauche, le produit mis en avant à droite, avec sa légende.
 *
 * Le commerçant écrit ces textes dans Admin → Textes du thème (ticket #165) ;
 * la photo est celle du produit qu’il met en avant dans Réglages (ticket #164).
 * Sans titre, le nom de ce produit en tient lieu : une boutique qui vient
 * d’ouvrir n’affiche aucun texte d’exemple.
 */
export const texts = [
  {
    key: 'hero.title',
    label: 'Titre de l’accueil',
    help: 'En haut de l’accueil, à côté du produit mis en avant. Laissé vide : le nom de ce produit.',
    default: '',
    maxLength: 80,
    format: 'text',
  },
  {
    key: 'hero.intro',
    label: 'Texte d’accroche',
    help: 'Une ou deux phrases sous le titre.',
    default: '',
    maxLength: 300,
    format: 'markdown',
  },
  {
    key: 'hero.link',
    label: 'Bouton vers le produit mis en avant',
    default: 'Voir le produit',
    maxLength: 40,
    format: 'text',
  },
] satisfies ThemeTextSlot[];
