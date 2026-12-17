import type { ThemeProductField } from '../../features/storefront/models';
/**
 * Cave — la fiche d’une bouteille (ticket #309, ADR 0038).
 *
 * Ce qu’un client cherche avant d’acheter du vin, de la bière ou un
 * spiritueux, et que la description noie : d’où il vient, de quoi il est fait,
 * à quel degré, comment le servir, combien de temps le garder, avec quoi le
 * boire. `ProductDetail.astro` le dessine en carte des vins, sous le prix ; un
 * champ vide n’y apparaît pas.
 *
 * Les allergènes ont leur ligne : une vente à distance doit les dire avant
 * l’achat (règlement INCO, art. 14), et le vin contient presque toujours des
 * sulfites.
 *
 * Les libellés et les aides s’affichent dans l’administration : ils parlent au
 * marchand, en français. Le libellé est aussi l’en-tête de la ligne sur la
 * fiche.
 */
export const productFields = [
  {
    key: 'origine',
    label: 'Origine',
    help: 'L’appellation, ou d’où vient la boisson : « AOP Languedoc », « IGP Pays d’Oc », « Brassée à Montpellier ».',
    format: 'text',
    maxLength: 120,
  },
  {
    key: 'composition',
    label: 'Composition',
    help: 'Les cépages d’un vin (« Syrah, grenache »), les céréales et houblons d’une bière, ce que contient un spiritueux.',
    format: 'text',
    maxLength: 200,
  },
  {
    key: 'degre',
    label: 'Degré',
    help: 'Le titre alcoométrique, tel qu’il figure sur l’étiquette : « 13,5 % vol. ».',
    format: 'text',
    maxLength: 30,
  },
  {
    key: 'service',
    label: 'Service',
    help: 'La température, et s’il faut carafer : « 16 à 18 °C, carafé une heure ».',
    format: 'text',
    maxLength: 120,
  },
  {
    key: 'garde',
    label: 'Garde',
    help: 'Combien de temps le garder : « À boire jusqu’en 2027 », « À boire dans l’année ».',
    format: 'text',
    maxLength: 120,
  },
  {
    key: 'accords',
    label: 'Accords',
    help: 'Avec quoi le servir : « Agneau rôti, fromages de brebis ».',
    format: 'text',
    maxLength: 200,
  },
  {
    key: 'allergenes',
    label: 'Allergènes',
    help: 'Obligatoire avant l’achat : « Contient des sulfites », « Contient de l’orge (gluten) ».',
    format: 'text',
    maxLength: 200,
  },
] satisfies ThemeProductField[];
