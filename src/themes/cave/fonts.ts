/**
 * La police que la première vue attend (ticket #321) : le romain d'EB
 * Garamond, celui du titre de l'accueil, des noms et des prix. L'italique des
 * accroches arrive en `swap` : une phrase courte, sa bascule ne déplace rien.
 *
 * Les fichiers sont ceux du thème (`fonts/`, licence OFL à côté), servis par la
 * boutique sous `/_astro/` : aucun service de polices ne voit passer le
 * visiteur. `?url` donne l'adresse que la construction a donnée au fichier,
 * celle que `tokens.css` nomme aussi.
 */
import ebGaramond from './fonts/eb-garamond-latin-500-normal.woff2?url';

export const preloadFonts = [ebGaramond];
