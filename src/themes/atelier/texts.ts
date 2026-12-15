import type { ThemeTextSlot } from '../../features/storefront/models';

/**
 * Atelier — l’accueil ouvre sur l’établi : un panneau couleur terre, la photo
 * du produit mis en avant à fleur du bord, le titre, l’accroche et un bouton.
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
    default: 'Voir la pièce',
    maxLength: 40,
    format: 'text',
  },
] satisfies ThemeTextSlot[];
