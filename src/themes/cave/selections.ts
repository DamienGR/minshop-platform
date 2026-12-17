import type { ThemeHomeSelection } from '../../features/storefront/models';
/**
 * Cave — deux rangées au-dessus de la cave entière (ticket #313).
 *
 * Ce qui vient d’arriver (le nouveau millésime, la bière de saison), puis le
 * choix du caviste. Le commerçant choisit ce qui les remplit dans Textes du
 * thème ; une rangée qu’il laisse vide n’est pas dessinée.
 */
export const homeSelections = [
  {
    key: 'nouveautes',
    label: 'Nouveautés',
    help: 'Par exemple l’étiquette « nouveau » : les nouveaux millésimes, les bières de saison.',
    limit: 4,
  },
  {
    key: 'coupsdecoeur',
    label: 'Coups de cœur',
    help: 'Une catégorie ou une étiquette qui réunit les bouteilles que vous conseillez.',
    limit: 4,
  },
] satisfies ThemeHomeSelection[];
