# Runbook — un moyen de paiement « momentanément indisponible »

**Déclencheurs** : un client ou le commerçant signale, au moment de payer,
« Ce moyen de paiement est momentanément indisponible. Réessayez dans un
instant, ou choisissez-en un autre. » (« Lightning est momentanément
indisponible… » pour Lightning) ; des commandes par virement là où la carte
était attendue, surtout avec un code promo.

**Ce qu'il faut savoir** : `/checkout` affiche ce message quand le prestataire
refuse de créer le paiement : pour Stripe, la session ou le coupon d'un code
promo ou d'une carte cadeau. Le stock tenu est rendu aussitôt, et le Worker
écrit une ligne `checkout_create_failed` (`lightning_invoice_failed` pour
Lightning) avec le message du prestataire, passé par `logSafe()`. Aucun
paiement n'existe chez le prestataire : rien à rembourser, rien à réconcilier.

## 1. Constater (5 minutes)

Le motif des échecs, dans la base de production, sans donnée personnelle :

```sh
npx wrangler d1 execute minshop-<slug>-production-db --remote --command "SELECT payment_method, status, discount_code IS NOT NULL AS avec_code, COUNT(*) AS n, MIN(created_at) AS debut, MAX(created_at) AS fin FROM checkout_reservations WHERE created_at >= date('now', '-7 days') GROUP BY 1, 2, 3"
```

- des réservations `released` sur un moyen, et aucune `settled` : il échoue à
  chaque fois ;
- des échecs avec `avec_code = 1` seulement, et des paiements par carte sans
  code qui passent : c'est le coupon, aller à « 403 » ci-dessous.

Combien de clients : une réservation libérée perd l'adresse et le commentaire,
mais garde son panier (`items` : produits, déclinaisons, quantités). Des
réservations au même panier, à quelques secondes ou minutes d'écart, sont une
même personne qui réessaie ; une commande par virement au même panier, juste
après, est la même qui a changé de moyen.

L'erreur exacte, au choix :

- Stripe, mode live → Développeurs → Journaux, filtré sur les échecs : la
  requête refusée et son message ;
- le tableau de bord Cloudflare, le Worker `minshop-<slug>-production` →
  Observabilité, en cherchant `checkout_create_failed` ;
- `npx wrangler tail minshop-<slug>-production --format pretty` pendant
  qu'on reproduit.

## 2. Réparer

- **403, « does not have the required permissions »** : la clé restreinte n'a
  pas un des droits dont le socle a besoin, que le message nomme
  (`rak_coupon_write` : Coupons en écriture). La liste :
  [comptes et accès, §1](../../certification/comptes-et-acces.md#1-stripe).
  Stripe → Développeurs → Clés API → la clé → Modifier : cocher le droit,
  enregistrer. La valeur de la clé ne change pas : rien à ressaisir, rien à
  déployer, le paiement suivant passe. Une clé saisie depuis `v0.22.1` est
  refusée à l'enregistrement s'il lui manque un droit : ce cas ne vient plus
  que d'une clé plus ancienne, ou d'un droit qu'une version du socle ajoute ;
- **401, « Invalid API Key »** : la clé a été supprimée ou a expiré (une
  rotation). En créer une avec les droits de la liste et la saisir dans
  Réglages → Paiements → Carte (Stripe) ;
- **un compte Stripe restreint** (vérification en attente, paiements
  suspendus) : le tableau de bord de Stripe l'annonce en bandeau. C'est au
  commerçant, titulaire du compte, de répondre à Stripe (ADR 0002) ;
- **5xx ou délai dépassé** : une panne chez le prestataire
  (status.stripe.com). Rien à faire côté boutique : le message invite déjà à
  réessayer ;
- **Lightning** : le nœud ne répond pas. Son URL et sa clé dans Réglages →
  Paiements, puis le nœud lui-même.

Tant que la réparation attend, le moyen en panne se désactive dans Réglages →
Paiements, pour que les clients ne le choisissent plus.

## 3. Après

- les clients qui ont renoncé ne laissent aucune coordonnée dans la base :
  seul celui qui l'a signalé peut être recontacté ;
- une note datée dans le registre d'incidents de la boutique : premier échec
  (`debut` de la requête), heure de la réparation, nombre de clients touchés,
  cause ;
- un droit Stripe que le socle n'avait pas listé : il entre dans
  [comptes et accès, §1](../../certification/comptes-et-acces.md#1-stripe),
  dans `STRIPE_KEY_RIGHTS` (`src/features/payments/stripeKeyRights.ts`) et
  dans les notes de la version, qui le font ajouter à chaque boutique.
