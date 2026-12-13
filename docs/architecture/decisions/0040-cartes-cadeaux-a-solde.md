# ADR 0040 — Les cartes cadeaux à solde, vendues par la boutique

- **Statut** : Accepté (Damien, le 2026-12-13 ; l'écriture comptable des cartes reste à faire valider par l'expert-comptable, voir « À valider avant le code »)
- **Date** : 2026-12-13
- **Jalon** : après le pilote (ticket #318) ; aucun des jalons 0 à 10
- **Amende** : ADR 0033 (codes promo)

## Contexte

L'étude de la librairie de thèmes par catégorie (ticket #322) relève que
l'artisan, la créatrice de bijoux, la savonnerie et le fleuriste
(catégories 1, 4, 8 et 10) vendent des cartes cadeaux, surtout en fin
d'année : « Offrez 50 € chez nous ». L'acheteur paie la carte en ligne, le
bénéficiaire la dépense en une ou plusieurs fois.

Le socle a une carte cadeau depuis l'ADR 0033 : un code à montant fixe, à
usage unique, **créé par le commerçant** dans Admin → Codes promo ; si la
commande coûte moins, le reste est perdu. L'ADR 0033 renvoyait à ce ticket
sur trois points :

- « le socle ne vend pas de cartes cadeaux » ;
- « une carte à solde demandera un registre de mouvements, pas un compteur » ;
- la TVA : une carte vendue est un bon à usages multiples, la TVA est due sur
  les articles quand la carte est dépensée, et la carte est un moyen de
  paiement, pas une remise. Or `vat_amount_cents` se calcule aujourd'hui sur
  le total payé, remise déduite (ADR 0010).

## Décision proposée

1. **Un produit « carte cadeau »**, marqué comme tel dans le formulaire du
   produit, à montants fixes par ses variantes (25 €, 50 €, 100 €). Il ne se
   livre pas (comme un produit numérique) et ne porte pas de TVA à la vente :
   sa ligne de commande a un taux de 0 et la commande qui ne contient que des
   cartes n'a pas de TVA. Une commande qui mêle cartes et articles garde la
   TVA des articles seuls.
2. **Payée, la carte devient un code à solde**, tiré dans l'alphabet de
   Crockford comme une carte de l'ADR 0033 (60 bits), et envoyé par e-mail
   à l'acheteur, comme un produit numérique (`digitalDelivery`). L'acheteur
   la transmet au bénéficiaire ; le socle ne connaît pas ce dernier.
3. **Un registre de mouvements, jamais un compteur** : `gift_cards` (le code,
   la commande qui l'a émise, la date de fin, l'interrupteur) et
   `gift_card_ledger` (émission, dépense, recrédit ; un montant signé en
   centimes, la commande, la date). Le solde est la somme du registre.
   Migration additive ; aucun déclencheur sur INSERT (`shopctl restore`
   réinsère les lignes).
4. **La dépense se prend dans l'instruction qui réserve le stock**, gardée
   par une condition sur le solde, comme l'utilisation d'un code de l'ADR
   0033 : deux paiements simultanés ne dépensent pas deux fois. La
   réservation tient la dépense ; un paiement abandonné la rend en
   libérant la réservation ; `recordPaidOrder` l'écrit au registre.
5. **À la commande, la carte paie tout ou partie** : le champ « Code promo ou
   carte cadeau » l'accepte. Le reste passe par le moyen de paiement choisi ;
   une commande payée entièrement par carte ne l'appelle pas et devient une
   commande payée dans la même requête. Un code promo et une carte à solde
   peuvent se cumuler ; deux cartes non (un seul champ).
6. **La TVA d'une commande payée par carte se calcule sur le prix plein des
   articles** : la carte est un moyen de paiement, `vat_amount_cents` ne la
   déduit pas. Une remise (code promo, carte de l'ADR 0033) reste déduite
   comme aujourd'hui.
7. **La facture (ADR 0036) distingue ce moyen de paiement** : « Payé par
   carte cadeau » et son montant, sous le total TTC, le reste par le moyen
   choisi.
8. **Le remboursement** d'une commande payée en partie par carte recrédite
   la carte de sa part (un mouvement « recrédit ») ; la part payée par le
   moyen choisi se rembourse comme aujourd'hui (proposé par le ticket).
9. **La validité** : la date de fin d'une carte vendue suit la durée de la
   boutique, `discounts.giftValidityMonths` (ticket #261 ; un an par
   défaut). Passé ce jour, la carte est refusée et son solde reste au
   registre, visible dans l'admin ; le commerçant peut la prolonger.
10. **L'admin** : Admin → Codes promo liste les cartes vendues, leur solde,
    leurs mouvements, et permet de désactiver ou de prolonger une carte. Les
    codes de l'ADR 0033 ne changent pas.

## À valider avant le code

Accepté par Damien le 2026-12-13, sur l'ensemble, la durée de validité et
le cumul tels que proposés ci-dessus. Reste ouvert, sans changer le code :
l'avis de l'expert-comptable sur l'écriture des cartes vendues et du solde
expiré.

- **L'expert-comptable**, sur la TVA (points 1 et 6) et sur l'écriture des
  cartes vendues : l'encaissement d'une carte est-il un produit constaté
  d'avance, et le solde d'une carte expirée un produit de l'exercice ? Le
  rapport trimestriel (ADR 0035) devra peut-être distinguer les cartes
  vendues du chiffre d'affaires.
- **La durée de validité** et le sort du solde à l'échéance (point 9), en
  lien avec #261 ; la loi encadre la mention de la durée sur la carte, à
  vérifier avec le conseil de l'agence.
- **Le cumul** d'un code promo et d'une carte (point 5).
- **Damien**, sur l'ensemble : cet ADR est un nouveau moyen de paiement.

## Hors de cette décision

- **Une carte à montant libre** (« le montant de votre choix ») : des
  variantes à montants fixes suffisent à la première vague.
- **Une carte imprimée ou à envoyer au bénéficiaire** : l'e-mail va à
  l'acheteur, qui la transmet.
- **Les cartes vendues en magasin physique** : le registre le permettrait,
  mais aucun écran ne les émet.

## Conséquences

- une version mineure : deux tables, une colonne de dépense sur la
  réservation et sur la commande, une ligne de plus sur la facture ;
- le passage en caisse JSON accepte la carte comme le code promo ;
- une commande peut être payée sans moyen de paiement : les rapports, les
  exports et `shopctl privacy` la comptent comme payée par carte ;
- les tests : la règle du solde (pure), deux paiements simultanés sur un
  D1 réel, la TVA au prix plein, la facture, le recrédit ; le guide « Codes
  promo » et les notes de version.

## Alternatives écartées

- **Un compteur de solde sur la carte** : il ne dit pas d'où vient le solde,
  se corrompt à la première course et ne se répare pas ; le registre se relit.
- **La carte comme une remise** : la TVA serait calculée sur le total
  réduit, ce que l'ADR 0033 dit faux pour une carte vendue.
- **Des cartes vendues par un service tiers** : un fournisseur de plus, des
  frais, et un solde que la boutique ne voit pas.
