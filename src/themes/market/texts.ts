import type { ThemeTextSlot } from '../../features/storefront/models';

/**
 * Marché — l’accueil ouvre sur un comptoir : un bandeau étroit, pour que les
 * rayons restent en haut de l’écran, avec le produit du moment.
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
    help: 'En haut de l’accueil, au-dessus des rayons. Laissé vide : le nom du produit mis en avant.',
    default: '',
    maxLength: 80,
    format: 'text',
  },
  {
    key: 'hero.intro',
    label: 'Texte d’accroche',
    help: 'Une phrase sous le titre : le bandeau reste étroit.',
    default: '',
    maxLength: 200,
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
