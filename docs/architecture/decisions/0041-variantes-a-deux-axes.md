# ADR 0041 — Des variantes à deux axes : taille et couleur

- **Statut** : Accepté (Damien, le 2026-12-13)
- **Date** : 2026-12-13
- **Jalon** : après le pilote (ticket #314) ; aucun des jalons 0 à 10
- **Amende** : ADR 0007 (périmètre fonctionnel : produits simples et à variantes)

## Contexte

La mode, les bijoux, les cosmétiques et l'enfance (catégories 3, 4, 8 et 12
de l'étude du ticket #322) vendent des produits qui varient selon deux
axes : taille et couleur, taille de bague et métal, contenance et parfum.

Le socle n'a qu'un groupe de variantes par produit : `products.variant_label`
(« Taille ») et des `product_variants` à un libellé chacune (migration
0017), avec leur prix, leur stock, leur référence et leur photo (0018). Le
CSV a une colonne `variant_group` et une colonne `variant`. La fiche reçoit
`variantLabel` et `variants` (`ProductPurchaseModel`), rendus en boutons
radio par `ProductPurchaseForm` ; la carte, les mêmes pour son nuancier
(#161).

Le contournement est une variante par combinaison (« M · Bleu ») : il tient
jusqu'à une dizaine de combinaisons ; au-delà, la liste s'allonge, la fiche
ne peut pas dire qu'une taille est épuisée dans une seule couleur, et le
nuancier montre chaque combinaison au lieu de chaque couleur.

## Décision proposée

1. **Une variante reste une combinaison**, avec son prix, son stock, sa
   référence et sa photo. Le panier, la réservation, la commande, Stripe et
   les e-mails voient toujours une variante et un libellé, composé des
   valeurs dans l'ordre des axes (« M · Bleu ») : rien ne change en aval du
   choix.
2. **Deux axes au plus par produit** (proposé par le ticket ; trois sert peu
   les petites boutiques) : `product_options` (le produit, la position 1 ou
   2, le nom de l'axe), et sur chaque variante une valeur par axe
   (`option1`, `option2`). Le libellé d'une variante est dérivé de ses
   valeurs, jamais saisi à part.
3. **Une migration sans perte** : `variant_label` devient le premier axe,
   chaque libellé sa valeur ; un produit à un axe rend et se commande
   exactement comme avant. `variant_label` reste lu tant qu'un cœur plus
   ancien peut relire la base (migration additive ; ADR 0001).
4. **L'admin génère les combinaisons** à partir des valeurs des deux axes
   (3 tailles × 4 couleurs = 12 variantes), chacune avec le prix et le
   stock du produit à modifier ensuite ; on en retire une combinaison qu'on
   ne fait pas. Ajouter une valeur ajoute ses combinaisons ; retirer une
   valeur désactive les siennes (une variante vendue reste lue par ses
   commandes).
5. **La photo reste par combinaison**, comme aujourd'hui (proposé par le
   ticket), avec un raccourci « même photo pour toutes les tailles de cette
   couleur » dans l'admin : un seul modèle de données, et la fiche suit la
   photo de la combinaison choisie.
6. **La fiche** : un groupe de choix par axe, rendu par `ProductPurchaseForm`
   sans JavaScript (une combinaison est un bouton radio par axe, le serveur
   résout la variante) ; le script désactive une valeur dont la
   combinaison avec la valeur choisie de l'autre axe est absente ou
   épuisée, et la photo suit. `ProductPurchaseModel` gagne `options` (les
   axes et leurs valeurs) ; `variants` reste la liste des combinaisons, ce
   qui garde les thèmes actuels lisibles.
7. **La carte** : le nuancier porte sur un axe, celui que le thème désigne,
   ou le premier dont les valeurs ont des photos ; un t-shirt à 4 couleurs
   montre 4 pastilles, pas 12.
8. **Le CSV** gagne `option1_name`, `option1`, `option2_name`, `option2` ;
   `variant_group` et `variant` restent lues pour les fichiers existants (un
   axe), et écrites par l'export pour un produit à un axe.
9. **Les lots** (proposés par le ticket), un commit chacun : modèle et
   migration ; admin ; fiche et carte ; CSV.

## À valider avant le code

Accepté par Damien le 2026-12-13, avec les propositions ci-dessous.

- **Damien**, sur l'ensemble : le chantier touche le panier, la réservation,
  l'import et Stripe, et amende l'ADR 0007.
- **Deux axes** plutôt que trois (point 2).
- **La photo par combinaison** avec un raccourci, plutôt que par valeur
  d'axe (point 5).

## Mise en oeuvre (v0.21.0, plan §13.60)

Trois écarts au texte ci-dessus :

- **l'axe du nuancier n'est pas désigné par le thème** : aucun thème ne
  dessine encore de nuancier sur ses cartes, et une désignation sans
  lecteur serait un réglage mort. La carte prend le premier axe dont
  chaque valeur porte une photo, sinon le premier
  (`swatchAxis()`, `features/products/options.ts`). Le jour où un thème en
  dessine un, une désignation s'ajoutera sans rien casser ;
- **retirer une variante ne la désactive que si elle a été vendue** :
  jamais vendue, elle est supprimée comme avant (`removeVariant()`, une
  instruction gardée par l'autre). Rajoutée plus tard, à la main ou par le
  générateur, une variante désactivée revient telle quelle, avec son
  identité ; l'éditeur ne liste plus que les variantes en vente ;
- **le CSV n'a pas d'export** : « l'aller-retour » est un réimport sans
  effet, et `variant_group`/`variant` restent lues comme alias d'
  `option1_name`/`option1` (le témoin `pilot-fr` les garde).

Précisions prises en codant : deux valeurs sont la même si elles ne
diffèrent que par la casse ou les espaces (« Écru » et « Ecru » restent
deux) ; 60 caractères au plus par nom ou valeur et 120 variantes par
produit, dans l'admin comme dans le CSV ; le générateur crée les
combinaisons manquantes en un seul lot, au prix et au stock du produit ;
« Appliquer la photo à » est un raccourci appliqué à l'enregistrement, pas
un réglage gardé ; effacer le second axe est refusé si deux variantes
devenaient identiques. Sur la fiche, les combinaisons sont des boutons
radio `variant_id` désactivés et cachés, jamais envoyés : le script les
coche pour que le prix, la réduction, le prix au kilo et la photo suivent
comme sur une fiche à un axe, et le serveur lit les deux groupes. Sans
script, une valeur n'est désactivée que si aucune de ses combinaisons ne se
vend ; avec, le second axe suit le premier, et le premier garde toutes ses
valeurs en vente, pour qu'aucune combinaison ne devienne inatteignable. Le
JSON (`/api/checkout`, `/api/products`) garde `variant_id` et le libellé
composé.

## Conséquences

- une version mineure : une table et deux colonnes, une migration qui
  recopie l'axe existant ; un cœur plus ancien relit encore la base ;
- le contrat des thèmes gagne `options` sur la fiche et l'axe du nuancier
  sur la carte ; `CUSTOMIZING.md` et le témoin `atelier` les montrent ;
- le contrat du catalogue CSV gagne quatre colonnes, son README généré et
  sa porte suivent ;
- les tests : la migration sur un D1 réel (aucun rendu ne change), la
  génération des combinaisons, la fiche qui désactive une combinaison
  épuisée sous chaque thème, un aller-retour CSV ; le guide « Produits » et
  les notes de version.

## Alternatives écartées

- **Des axes sans combinaisons** (un stock par taille, un stock par
  couleur) : un M bleu épuisé ne se dirait pas.
- **Trois axes** : la grille de l'admin et la fiche s'alourdissent pour un
  besoin rare sous 100 produits.
- **Garder le contournement** (une variante par combinaison) : il ne permet
  ni le nuancier par couleur ni la combinaison épuisée.
