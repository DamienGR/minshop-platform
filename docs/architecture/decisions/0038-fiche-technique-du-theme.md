# ADR 0038 — La fiche technique d'un produit, aux champs déclarés par le thème

- **Statut** : Proposé
- **Date** : 2026-12-13
- **Jalon** : après le pilote (plan §13.46) ; aucun des jalons 0 à 10

## Contexte

L'étude de la librairie de thèmes par catégorie (ticket #322, 2026-12-13)
retient douze catégories de commerce. Presque toutes ont des caractéristiques
qu'un acheteur cherche d'un coup d'œil et qu'un thème veut présenter en
tableau : allergènes et conservation (épicerie, boulangerie), appellation,
cépages et millésime (vins), liste INCI (cosmétiques), dimensions et matières
(artisanat, déco, art), auteur et ISBN (librairie), âge conseillé et
avertissements (jouets). Pour certaines, c'est une obligation : les mentions
d'une denrée vendue à distance, allergènes compris, sont lisibles avant l'achat
(règlement (UE) 1169/2011, art. 14), les avertissements d'un jouet aussi
(décret 2010-166, art. 4). Le ticket #309 en fait un manque du socle.

Ce que le socle savait (v0.15.0) :

- un produit n'a qu'un texte libre, sa description en Markdown, rendue en
  `descriptionHtml` : un thème ne peut ni en extraire une valeur, ni la mettre
  en tableau ;
- les étiquettes (ADR 0026) sont des mots sans valeur : elles disent oui ou
  rien, pas « 12,5 % vol. » ;
- les textes du thème (ADR 0027) valent pour la boutique, pas pour un produit ;
- les champs changent d'une catégorie à l'autre : le socle ne peut pas les
  fixer, et un thème appartient à la boutique, qui seule sait lesquels montrer.

## Décision

**Les champs sont déclarés par le thème**, comme ses textes (ADR 0027) et ses
modèles de page (ADR 0031) : un fichier facultatif,
`src/themes/<id>/productFields.ts`, qui exporte `productFields`. Pour chaque
champ une clé, un libellé et une aide (en français, pour le marchand), un
format, `text` (une ligne) ou `markdown`, et une longueur maximale (5 000
caractères au plus). Trente champs au plus. La clé est une minuscule suivie de
lettres et de chiffres : elle sert aussi de colonne au catalogue. Le type
`ThemeProductField` est dans les modèles de vitrine. Le socle lit le fichier
du thème actif par un glob sur l'alias `#theme`
(`src/features/productFields/active.ts`) : un thème sans fichier ne change
rien, ni à l'admin ni à la vitrine.

**Les valeurs sont gardées sur le produit**, dans une colonne
`products.fields` (migration 0071) : un objet JSON, clés triées, valeurs vides
omises, NULL pour une fiche vide. Une écriture par contenu, pour qu'un
enregistrement sans changement n'avance pas la date de la page (migration
0067) ; un déclencheur à part avance cette date quand la fiche change. Une clé
que le thème ne déclare plus reste dans l'objet, n'est plus montrée, et revient
si la clé revient, comme une zone de modèle de page.

**L'admin** montre une section « Fiche technique » sur la fiche produit, un
champ par clé déclarée, absente sans déclaration. La section est jugée entière
avant toute écriture : une valeur trop longue, ou une image dans un champ
Markdown, refuse l'enregistrement avec un message qui nomme le champ. Une
fiche est du texte : une photo va dans la galerie, où la médiathèque la compte
(invariant 10).

**La fiche produit reçoit `model.fields`** : chaque clé déclarée,
`{ text, html }` comme un texte du thème, `{ text: '', html: null }` pour un
champ vide, que le gabarit choisit de ne pas imprimer. Le Markdown passe par
`renderMarkdown()` sans HTML (invariant 11). Une valeur enregistrée avant que
le thème abaisse sa limite arrive vide, et l'admin le signale.

**Le catalogue CSV** porte une colonne par champ, `field.<clé>`, de portée
produit, avec la règle des étiquettes : colonne absente, la valeur de la
boutique reste ; cellule vide, elle est retirée. `shopctl catalog` lit la
déclaration du thème actif et juge chaque cellule par le module du socle
(`src/features/productFields/fields.ts`), dans un Node enfant à typage retiré,
comme `shopctl admin` le fait pour le hachage : la règle n'existe qu'une fois.
Une colonne que le thème ne déclare pas est refusée.

**Ce que la décision laisse dehors**, choisi pour ce premier pas :

- un champ vaut pour le produit, pas pour une variante (une contenance, un
  millésime) ;
- la carte d'une liste ne porte aucun champ : la lecture des listes reste
  celle d'aujourd'hui ;
- les données structurées (JSON-LD) et `/api/products` ne publient pas les
  champs ;
- aucun filtre du catalogue ne lit les champs.

Chacun est une extension du même modèle, pas une nouvelle décision.

## Conséquences

- un thème de la librairie présente les caractéristiques de sa catégorie en
  tableau, et le marchand les remplit produit par produit, dans l'admin ou dans
  son tableur ;
- le développeur du thème choisit les champs, leur forme et leur longueur ; le
  gabarit décide où et comment ils s'affichent, en important sa propre
  déclaration pour l'ordre et les libellés ;
- une clé renommée est une valeur gardée et plus montrée : `CUSTOMIZING.md`
  demande de garder une clé une fois que des marchands y ont écrit ;
- changer de thème change la fiche : les valeurs restent en base, et le nouveau
  thème ne montre que les clés qu'il déclare ;
- le socle ne vérifie pas qu'une mention obligatoire est remplie : le guide le
  rappelle, la responsabilité reste au vendeur ;
- `shopctl catalog` a besoin des `node_modules` de la boutique pour un fichier
  qui porte des colonnes `field.` : un fichier sans fiche n'en demande pas.

## Alternatives écartées

- **Des champs fixés par le socle** (dimensions, allergènes, ISBN…) : une liste
  pour douze catégories, dont chaque boutique n'utiliserait qu'une poignée, et
  qu'il faudrait élargir à chaque nouveau commerce.
- **Une table de valeurs, une ligne par produit et par clé** : une jointure de
  plus à chaque fiche, pour des valeurs qui ne sont jamais lues ailleurs que
  sur la fiche de leur produit. L'objet JSON se lit avec la ligne du produit.
- **Des étiquettes à valeur** (`degre:12,5`) : mêle ce que le thème compare et
  ce qu'il affiche, et une étiquette ne dit ni libellé, ni longueur, ni format.
- **Une description découpée par titres** : fragile, et le marchand ne verrait
  pas quels intertitres le thème attend.
- **Recopier la règle d'une valeur dans la CLI** : deux copies d'une règle
  finissent par diverger, et la CLI accepterait ce que l'admin refuse.

## Vérification

- `src/features/productFields/fields.test.ts` fixe les règles de déclaration,
  la lecture tolérante et l'écriture unique de l'objet, la normalisation, le
  refus d'une valeur trop longue ou d'une image, la fusion qui garde une clé
  retirée, le rendu sans HTML ;
- `test/storefront/productFields.test.ts` tient chaque thème du disque aux
  règles, vérifie que le thème actif est celui qui est lu, que les thèmes sans
  déclaration ne dessinent rien de `fields`, et que celui qui en déclare
  imprime chaque champ et rien pour une fiche vide ;
- `test/storefront/productDetailLoader.test.ts` : `model.fields` porte chaque
  clé déclarée, vide ou rendue ;
- `test/scripts/catalog.test.mjs` : colonnes lues, refusées, jugées, de portée
  produit ; un import réel qui écrit, s'en tient là au réimport et ne touche que
  les colonnes du fichier ; l'écriture de l'objet identique des deux côtés ; la
  déclaration du thème lue par le module du socle.
