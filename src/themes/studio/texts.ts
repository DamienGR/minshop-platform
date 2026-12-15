import type { ThemeTextSlot } from '../../features/storefront/models';

/**
 * Studio — l’accueil ouvre sur un accrochage : un très grand titre, et l’œuvre
 * mise en avant entière dans son passe-partout, avec son cartel.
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
    help: 'En haut de l’accueil, à côté de l’œuvre mise en avant. Laissé vide : le nom de cette œuvre.',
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
    label: 'Lien vers l’œuvre mise en avant',
    default: 'Voir l’œuvre',
    maxLength: 40,
    format: 'text',
  },
] satisfies ThemeTextSlot[];
