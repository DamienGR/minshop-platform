# ADR 0039 — La vente d'alcool : la case de majorité, le bandeau et le message sanitaire

- **Statut** : Proposé
- **Date** : 2026-12-13
- **Jalon** : après le pilote (plan §13.48) ; aucun des jalons 0 à 10

## Contexte

L'étude de la librairie de thèmes par catégorie (ticket #322) range les
domaines, cavistes et brasseries dans la catégorie 6. Ils vendent à distance
sous trois obligations, que résume le guide pratique de l'UGVC et de Vin &
Société (29 octobre 2021) :

- la vente aux mineurs est interdite, et le vendeur exige la preuve de la
  majorité (code de la santé publique, art. L3342-1). En ligne, la pratique
  admise est une case à cocher à la commande : les CGV seules ne suffisent pas ;
- le bandeau d'interdiction de vente aux mineurs, modèle de l'annexe 4 de
  l'arrêté du 17 octobre 2016 (art. 4), figure sur la page d'accueil et sur la
  page de paiement, sur toute leur largeur ; il est fixe, visible, et son
  contenu ne peut être altéré ;
- « L'abus d'alcool est dangereux pour la santé, à consommer avec
  modération. » figure sur les pages qui montrent les produits et sur la page
  de paiement (loi Evin, art. L3323-4 : un site qui présente des boissons
  alcooliques est une publicité).

Le socle savait exiger une case avant de réserver le stock, celle des CGV
(`features/legal/terms.ts`), et faire voyager l'acceptation de la réservation
à la commande. Rien pour la majorité, aucun emplacement pour le bandeau, et le
message sanitaire ne pouvait passer que par un texte du thème, que le
commerçant peut vider (ticket #311).

## Décision

1. **Un interrupteur de build, tenu par le manifeste.** `legal.alcohol: true`
   dans `src/store.config.ts`, et `commerce.alcohol: true` au manifeste.
   `config:validate` refuse les deux quand ils divergent
   (`scripts/store-alcohol.mjs`), comme la franchise de TVA (ADR 0024) et la
   facture (ADR 0036). Éteint, rien ne change : ni case, ni mention, ni
   bandeau.

2. **La case de majorité est une seconde case, sur le principe de celle des
   CGV.** « Je certifie avoir 18 ans révolus. » s'ajoute sur les trois
   formulaires qui mènent au paiement (le panier, `/checkout`, l'achat
   immédiat). Un seul prédicat (`features/legal/alcohol.ts`) décide de la case
   et du refus ; le serveur refuse avant de réserver le stock, sur le chemin du
   formulaire comme sur celui du JSON. L'horodatage voyage sur la réservation
   jusqu'à la commande (`age_confirmed_at`, migration 0073) et sort dans
   l'export des commandes.

3. **Les mentions viennent du socle, pas du thème.** Le message sanitaire est
   une clé du catalogue, rendue par `Layout.astro` sous le contenu de chaque
   page de la boutique, paiement compris : le thème ne l'écrit pas et ne peut
   pas l'oublier.

4. **Le bandeau est l'image officielle, fournie par la boutique.** L'arrêté
   fixe un modèle dont le contenu ne peut être altéré : une reproduction en
   texte n'en est pas une. Le socle ne le livre pas (le texte de l'arrêté et
   ses annexes n'ont pas pu être relus avec leurs images au moment de cette
   décision) ; la boutique dépose le fichier officiel sous `public/` (par
   défaut `public/legal/interdiction-vente-mineurs.png`, chemin réglable par
   `legal.alcoholBanner`), et `config:validate` refuse l'interrupteur allumé
   sans lui. `Layout.astro` le rend sur toute la largeur, sous l'en-tête, sur
   l'accueil et sur les pages qui précèdent la saisie du paiement : le panier,
   `/checkout`, l'achat immédiat et la page de paiement Lightning.

## Hors de cette décision

- **Le filtre d'âge à l'entrée du site** (« Avez-vous 18 ans ? ») : c'est
  l'engagement déontologique de l'ARPP, pas l'obligation légale, et il coûte du
  JavaScript et un cookie sur chaque visite. Un thème peut l'ajouter.
- **Les éthylotests**, que les vendeurs en ligne proposent depuis le
  1er juillet 2021, sauf les producteurs qui vendent leur propre récolte : un
  produit du catalogue comme un autre, et le bandeau de la sécurité routière
  sur la page de paiement relèvent de la boutique. Le guide le rappelle.
- **Les CGV types** de la migration 0040 ne changent pas (une migration
  appliquée ne se réécrit pas) : le guide dit quelle clause y ajouter.

## Conséquences

- Une boutique d'alcool déclare `commerce.alcohol: true`, règle
  `legal.alcohol: true` et dépose le bandeau officiel : trois gestes, que
  `config:validate` vérifie ensemble.
- Une commande garde la preuve de la case cochée, à la seconde, comme celle
  des CGV.
- La catégorie 6 de la librairie de thèmes peut ouvrir sans que ses thèmes
  aient rien à écrire de légal.
