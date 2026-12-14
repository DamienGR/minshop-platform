# ADR 0042 — Choisir une date et un créneau de retrait ou de livraison locale

- **Statut** : Accepté (Damien, le 2026-12-13)
- **Date** : 2026-12-13
- **Jalon** : après le pilote (ticket #315) ; aucun des jalons 0 à 10

## Contexte

Une boulangerie, un traiteur, un fromager ou un fleuriste (catégories 7 et
10 de l'étude du ticket #322) vend à l'avance : on commande le 20 la bûche
du 24, le bouquet du samedi. Sans date de retrait ou de livraison, la
commande en ligne ne leur sert pas.

Le socle a le retrait sur place (le mode `pickup`), les instructions par
tarif (#237), le statut « Prête à retirer » et son e-mail (#238), et depuis
le ticket #317 la livraison locale, un tarif limité à des codes postaux.
Aucune date ni créneau : ni sur le tarif, ni sur la réservation, ni sur la
commande.

Le précédent existe : le point relais choisi sur `/checkout` voyage sur la
réservation jusqu'à la commande (`relay_point`, ADR 0020), et une carte vers
une zone à relais, à instructions ou à codes postaux passe par `/checkout`
avant Stripe.

## Décision proposée

1. **Un calendrier par tarif** de retrait ou de livraison locale, dans
   Admin → Livraison, dans le document de livraison (une version de plus,
   écrite seulement quand un tarif en a un) : le délai minimal de
   préparation en heures, les jours et heures d'ouverture découpés en
   créneaux d'une durée donnée, les dates fermées, l'horizon (jusqu'à
   combien de jours à l'avance) et le nombre de commandes par créneau. Un
   tarif sans calendrier se commande comme aujourd'hui.
2. **Le délai est celui du tarif** (proposé par le ticket) ; un délai par
   produit (une pièce montée demande 72 h, une baguette 12 h) viendra
   ensuite, le plus long du panier l'emportant.
3. **`/checkout` propose les créneaux libres** du tarif choisi, après le
   tarif et avant le paiement, dans le fuseau de la boutique
   (`features/settings/timeZone.ts`). Une carte vers une zone qui a un tarif
   à calendrier passe par `/checkout`, comme pour un relais. La règle des
   créneaux est pure : un jour, un fuseau, un calendrier, les places prises,
   et l'heure donnée ; aucun `Date` lu dedans.
4. **Le serveur refuse un créneau passé, fermé ou plein** avant de réserver
   le stock, et le JSON le refuse de même (`fulfillment_slot` dans le corps).
5. **Le quota sans course** : la place d'un créneau se compte, elle ne se
   tient pas en compteur, comme l'utilisation d'un code (ADR 0033) : les
   commandes du créneau plus les réservations qui le tiennent encore. La
   réservation l'écrit dans l'instruction qui réserve le stock, gardée par
   une condition sur ce compte ; deux acheteurs du dernier créneau libre
   n'en obtiennent qu'un. Le quota est par créneau seulement (proposé par
   le ticket) ; « 20 bûches par jour » serait un quota par produit, plus
   tard.
6. **La date voyage** sur la réservation puis sur la commande
   (`fulfillment_date`, `fulfillment_slot`, migration additive, un index
   pour le compte du quota). Elle figure sur la page de commande, dans les
   deux e-mails, l'export et la facture ; la liste des commandes la filtre
   et la trie (« À préparer demain »).
7. **Par carte comme par virement**, le créneau est tenu de la même façon :
   un virement tient sa place le temps de sa réservation, comme son stock.

## À valider avant le code

Accepté par Damien le 2026-12-13, avec les trois propositions ci-dessous.

- **Damien**, sur l'ensemble : c'est un nouveau parcours de commande.
- **Le délai par tarif d'abord** (point 2) et **le quota par créneau
  seulement** (point 5), comme le ticket le propose.
- **Le virement** : une réservation de plusieurs jours tient un créneau qui
  peut être passé quand le virement arrive ; proposé, la commande est
  encaissée et l'admin signale le créneau dépassé.

## Mise en oeuvre (v0.20.0, plan §13.59)

Trois écarts au texte ci-dessus, chacun plus étroit que lui :

- **trois colonnes, pas deux** : `fulfillment_rate` (le libellé du tarif)
  s'ajoute à `fulfillment_date` et `fulfillment_slot`. Les places se
  comptent par tarif : un retrait à l'atelier et une livraison locale ont
  chacun leurs créneaux, et l'un ne doit pas remplir l'autre. L'index du
  compte porte sur les trois ;
- **rien sur le paiement en attente** : le règlement recopie le créneau
  depuis la réservation, comme le point relais ; `pending_payments` ne
  change pas ;
- **pas de livraison offerte synthétisée** par un tarif à calendrier :
  l'option « Livraison offerte » n'a pas de calendrier, elle vendrait la
  livraison locale sans créneau. Le seuil propre au tarif (« Offert dès »)
  reste valable.

Précisions prises en codant : le délai est compté en heures d'horloge ; les
jours proposés vont d'aujourd'hui à aujourd'hui + horizon inclus ; une plage
se découpe en créneaux entiers, le reste tombe ; un créneau se nomme
`AAAA-MM-JJ HH:MM-HH:MM` à l'heure de la boutique, dans le formulaire comme
dans `fulfillment_slot` du JSON ; un tarif dont aucun créneau n'est libre
sort de la liste de `/checkout`, au lieu de mener à une étape vide.

## Conséquences

- une version mineure : le document de livraison change de version, deux
  colonnes sur la réservation, la commande et le paiement en attente ;
- une étape de plus à `/checkout` pour un tarif à calendrier, sans
  JavaScript (une liste de créneaux en boutons radio, par jour) ;
- la règle des créneaux est la plus testée : fuseau, changement d'heure,
  date fermée, délai qui franchit un jour fermé, horizon, quota plein ; le
  quota sur un D1 réel avec deux réservations simultanées ; le guide
  « Livraison » et « Commandes », les notes de version.

## Alternatives écartées

- **Un champ libre « date souhaitée »** : rien ne tient le délai ni le
  quota, le commerçant rappelle chaque acheteur.
- **Un service de prise de rendez-vous tiers** : un fournisseur de plus, et
  un créneau que la réservation ne tient pas.
- **Un compteur de places par créneau** : il se corrompt à la première
  course et ne se répare pas ; le compte se relit.
