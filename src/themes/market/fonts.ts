/**
 * Les polices que la première vue attend (ticket #321), deux au plus : la
 * coupe des titres et des prix, la plus grande sur la page, et celle du texte
 * courant, dont les paragraphes changeraient de coupure de ligne en basculant.
 * La troisième coupe d'Archivo, celle des noms et des boutons (600), arrive
 * en `swap` : ce sont des lignes courtes, sa bascule ne déplace rien.
 *
 * Les fichiers sont ceux du thème (`fonts/`, licence OFL à côté), servis par la
 * boutique sous `/_astro/` : aucun service de polices ne voit passer le
 * visiteur. `?url` donne l'adresse que la construction a donnée au fichier,
 * celle que `tokens.css` nomme aussi.
 */
import archivoText from './fonts/archivo-latin-400-normal.woff2?url';
import archivoTitle from './fonts/archivo-latin-800-normal.woff2?url';

export const preloadFonts = [archivoTitle, archivoText];
