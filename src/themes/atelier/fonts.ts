/**
 * La police que la première vue attend (ticket #321) : Crimson Pro, la serif
 * des titres, de l'enseigne et des noms de pièces. Le fichier est celui du
 * thème (`fonts/`, licence OFL à côté), servi par la boutique sous `/_astro/` :
 * aucun service de polices ne voit passer le visiteur. `?url` donne l'adresse
 * que la construction a donnée au fichier, celle que `tokens.css` nomme aussi.
 *
 * Le texte courant reste en faces système : une seule fonte à attendre, 18 Kio.
 */
import crimsonPro from './fonts/crimson-pro-latin-400-normal.woff2?url';

export const preloadFonts = [crimsonPro];
