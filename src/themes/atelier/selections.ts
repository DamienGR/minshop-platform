import type { ThemeHomeSelection } from '../../features/storefront/models';

/**
 * Atelier — deux rangées au-dessus du tarif complet (ticket #313).
 *
 * Le témoin des sélections de l'accueil : ce qui vient de sortir de l'atelier,
 * puis les pièces qui n'existent qu'une fois. Le commerçant choisit ce qui les
 * remplit dans Textes du thème ; une rangée qu'il laisse vide n'est pas
 * dessinée, et l'accueil reste le tarif qu'il était.
 */
export const homeSelections = [
  {
    key: 'nouveautes',
    label: 'Nouveautés',
    help: 'Par exemple l’étiquette « nouveau », les plus récents d’abord.',
    limit: 4,
  },
  {
    key: 'pieces',
    label: 'Pièces uniques',
    help: 'Une catégorie ou une étiquette qui réunit les objets faits une seule fois.',
    limit: 8,
  },
] satisfies ThemeHomeSelection[];
