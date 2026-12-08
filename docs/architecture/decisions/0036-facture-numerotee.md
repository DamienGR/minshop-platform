# ADR 0036 — La facture numérotée, émise par le socle, activable par boutique

- **Statut** : Proposé
- **Date** : 2026-12-08
- **Jalon** : après le pilote (plan §13.38) ; aucun des jalons 0 à 10
- **Amende** : l'[ADR 0010](0010-tva-facturation-et-consentement.md), qui ne
  prévoit qu'un reçu et renvoie la facture numérotée à « un livrable distinct,
  à ouvrir après validation »

## Contexte

Damien demande le 2026-12-08 un système de facturation dans le socle. Une
étude de cadrage (« Facturation dans le socle minshop : cadrage et
questions », 2026-12-08) a vérifié les règles en vigueur et posé dix-huit
questions ; Damien a retenu les dix-huit recommandations le même jour, et
ajouté une exigence : **le module reste activable ou non pour chaque
boutique**.

Ce que la loi demande, au 8 décembre 2026 :

- pour une vente de biens à un particulier en France, une facture n'est due
  qu'à sa demande, ou pour une vente à distance vers un autre État de l'Union
  (service-public F23208, BOFiP BOI-TVA-DECLA-30-20-10) ; à un professionnel,
  toujours ;
- une facture émise porte toutes ses mentions (vendeur, client, date, numéro,
  lignes au prix unitaire HT, taux et montant de TVA, totaux, exonération), un
  numéro unique pris dans une séquence chronologique et continue, ne se
  corrige plus que par un avoir numéroté qui la cite, et se garde dix ans ;
- la réforme de la facturation électronique ne touche pas les factures aux
  particuliers : leurs ventes seront déclarées en agrégats quotidiens
  (e-reporting) par la plateforme agréée du commerçant, à partir du
  1er septembre 2027 pour les micro-entreprises et PME ; une facture à un
  professionnel français devra alors être électronique et passer par cette
  plateforme.

Ce que le socle savait (v0.15.0) :

- `commerce.invoiceStrategy` vaut `pending-validation`, `stripe-receipt` ou
  `invoice`, et rien n'implémente la troisième ; `shopctl certify` refuse la
  première, et `docs/operations/mise-en-ligne.md` interdit de vendre avec ;
- tous les moyens de paiement aboutissent à `recordPaidOrder`, qui écrit la
  commande payée en un lot D1 ; la TVA y est figée (ADR 0010, ADR 0024) ;
- la référence `ord_…` n'est ni chronologique ni continue ;
- les remboursements ont un registre (`refunds`, migration 0025), et aucun
  avoir n'est émis ;
- l'identité du vendeur n'existe que dans le texte de ses mentions légales ;
- une restauration de D1 ramène la base à la sauvegarde de la nuit, et
  `shopctl destroy` efface une boutique entière.

## Décision

**Un interrupteur par boutique, éteint par défaut.** Le module est allumé
quand le manifeste porte `commerce.invoiceStrategy: invoice` **et**
`src/store.config.ts` porte `invoicing: { enabled: true }`. `npm run
config:validate` refuse l'un sans l'autre (`scripts/store-invoicing.mjs`),
comme il refuse un régime de TVA que la configuration contredit (ADR 0024).
L'agence le règle, pas le commerçant : allumer ou éteindre engage la
comptabilité du vendeur et se décide avec son expert-comptable. Éteindre
arrête l'émission et ne touche à rien de ce qui a été émis ; les factures
restent lisibles, et un remboursement d'une commande facturée fait toujours
son avoir : l'avoir suit sa facture, pas l'interrupteur.

**La facture n'est émise que lorsque le module est en service** : allumé, et
l'identité du vendeur complète dans Admin → Réglages → Facturation. Allumé sans
identité complète, la boutique vend sans facturer, et chaque écran de
l'administration le dit, comme il dit qu'aucun moyen de paiement n'est ouvert.
Le paiement n'attend jamais la facture.

**Chaque commande payée reçoit sa facture, au paiement, dans le lot de
`recordPaidOrder`** : la commande et sa facture sont écrites ensemble ou pas
du tout. Tous les moyens de paiement (Stripe, virement, Lightning, OpenNode)
passent par là ; une commande de démonstration n'est jamais facturée. Les
commandes payées avant l'ouverture ne le sont pas non plus, ni d'office ni à
la demande : une facture rétroactive porterait une date d'émission loin de la
vente et un remboursement à déduire.

**Le numéro est alloué dans le même lot**, au plus grand numéro de sa série
plus un, sous une contrainte d'unicité (série, rang) : deux règlements
concurrents ne peuvent ni partager un numéro ni en sauter un. Une série par
type et par année d'émission, l'année prise dans le fuseau de la boutique :
`F-2027-000001` pour les factures, `AV-2027-000001` pour les avoirs. Les deux
préfixes se règlent dans Admin → Réglages → Facturation tant qu'aucune facture
n'existe, puis se figent. Hors production (`MINSHOP_ENV` différent de
`production`), le préfixe est `TEST-F` et le document porte « SPÉCIMEN — sans
valeur » : une recette ne consomme jamais la séquence réelle.

**La facture est un document figé** : une ligne de `invoices` (migration 0068)
porte son numéro, sa date d'émission, ses totaux, et `document`, le JSON de
tout ce qu'elle dit — l'identité du vendeur et celle de l'acheteur telles
qu'elles étaient, la date de la vente, les lignes, le port, la remise, la
ventilation de TVA, la mention d'exonération, le moyen et la date du
paiement — avec son empreinte SHA-256. Rien n'est relu ailleurs au moment de
la rendre : ni les réglages du jour, ni le catalogue, ni la commande, que
l'effacement RGPD anonymise. Des déclencheurs SQLite refusent toute
modification et tout effacement d'une facture ; seule `archived_at` passe une
fois de vide à une date.

**Les prix HT ligne par ligne sont indicatifs** : chaque ligne porte son prix
unitaire TTC, son prix unitaire HT arrondi au centime et le taux ; les totaux
TTC, TVA et HT sont ceux de la commande, tirés une fois du total payé (ADR
0010), et la facture le dit (« TVA calculée sur le total »). La somme des HT
de lignes peut s'écarter d'un centime du total HT ; la facture, la commande et
l'export disent les mêmes totaux. En franchise, HT et TTC sont égaux.

**La désignation est le nom du produit tel qu'il a été vendu**, variante
comprise, jamais le texte de personnalisation ni le commentaire de
l'acheteur : ce qui reste dix ans dans une facture ne doit pas être ce qu'un
effacement doit pouvoir retirer. Une ligne de fichier téléchargeable est un
service ; la facture dit la nature de l'opération (biens, services, ou les
deux).

**L'identité du vendeur se saisit dans Admin → Réglages → Facturation** :
dénomination, forme juridique (une société donne son capital, un entrepreneur
individuel porte « EI »), adresse, SIREN (contrôlé par sa clé de Luhn),
immatriculation (« RCS Rennes », « RNE »…), numéro de TVA s'il y en a un
(contrôlé contre le SIREN). Chaque facture en garde une copie. Le régime de TVA
reste où l'ADR 0024 l'a mis.

**L'acheteur est identifié par son adresse de facturation**, demandée à la
caisse : obligatoire dans Stripe Checkout, une case « Adresse de facturation
différente » sur `/checkout`, nom et adresse pour un produit numérique ou un
retrait. Elle voyage sur la réservation comme l'adresse de livraison ; la
facture porte aussi l'adresse de livraison quand elle diffère. Une commande
qui n'a pas d'adresse de facturation (avant ce changement) prend l'adresse de
livraison.

**Le document est un PDF écrit par le Worker**, sans dépendance : police
standard Helvetica, encodage WinAnsi (é, è, ç, œ, € y sont ; l'espace fine
insécable devient une espace insécable), une page A4 et ses suites. Le rendu
est déterministe : le même JSON donne les mêmes octets. Il est écrit une fois,
avec son JSON, sous `invoices/` dans le bucket privé `FILES` ; `shopctl
provision` y pose un verrou de bucket R2 de dix ans. Une copie qui échoue est
reprise par le balayage du cron (`archived_at` vide).

**L'acheteur reçoit sa facture en pièce jointe de l'e-mail de confirmation**,
et un lien sur la page de commande. Le port `EmailProvider` apprend les pièces
jointes ; un fournisseur qui ne les porte pas envoie le lien. L'avoir part de
même avec l'e-mail de remboursement.

**Le commerçant a une section Admin → Factures** : factures et avoirs dans
l'ordre des numéros, filtre par période, PDF, téléchargement d'une période
(archive ZIP des PDF et journal), et la facture de chaque commande sur sa
fiche. Aucune action ne modifie un document.

**Un avoir naît de chaque remboursement réussi d'une commande facturée** : du
montant remboursé, qui cite la facture d'origine, la TVA au prorata et la
mention d'exonération de la facture. Un remboursement partiel fait un avoir
global ; la correction d'une saisie de remboursement (`manual_reversal`) fait
une facture rectificative du montant annulé. Un avoir par ligne du registre,
sous une contrainte d'unicité : un remboursement rejoué n'en fait pas deux.

**Le journal des ventes** est un second export, par exception à l'ADR 0010 :
une ligne par facture ou avoir, dans l'ordre des numéros (date, numéro, type,
client, commande, HT, TVA, TTC, exonération, moyen et date de paiement). Il
décrit des documents, pas des commandes ; un avoir y tombe dans la période où
il est né. C'est la forme du livre des recettes d'un micro-entrepreneur.
L'export des commandes gagne une colonne « Invoice », en dernier.

**Une facture ne s'efface pas à la demande de l'acheteur.** Le RGPD (art. 17,
§ 3, b) n'oblige pas à effacer ce qu'une loi impose de garder. `shopctl privacy
anonymize` anonymise la commande comme avant et laisse ses factures ; `privacy
export` les joint ; la carte des données personnelles déclare leurs colonnes
gardées.

**Une restauration ne rouvre jamais un numéro.** `shopctl restore` relit
l'archive `invoices/` de R2, réimporte les factures émises après la sauvegarde
restaurée, et refuse de rendre la main si une série a un trou. `shopctl
destroy` et la procédure de sortie remettent l'archive au commerçant avant
tout ; le bucket verrouillé ne se détruit pas avant l'échéance de son verrou.

**Pas de liaison avec un logiciel externe dans cette version.** Le commerçant
ou son expert-comptable importe le journal. L'émission vit dans
`src/features/invoices/` derrière une frontière nette — un document construit
en pur, un numéro et une écriture dans le lot — pour qu'un adaptateur
(Henrri, par son API) puisse un jour prendre la place de l'écriture sans
toucher au règlement.

**Les acheteurs professionnels et l'e-reporting sont un lot suivant, avant
l'été 2027** : des champs facultatifs « Société, SIREN, n° de TVA » à la
caisse, portés par la facture du socle jusqu'au 31 août 2027 ; à partir du
1er septembre 2027, une commande professionnelle n'a plus de facture du socle
et l'administration la signale « Facture électronique à émettre dans votre
plateforme ». Et un export des agrégats quotidiens que le commerçant dépose
sur sa plateforme agréée.

## Conséquences

- `invoiceStrategy: invoice` est construit ; une boutique dont l'expert-
  comptable demande une facture peut vendre, une fois le module allumé et son
  spécimen validé ;
- la séquence s'ouvre à la première commande payée en production après
  l'allumage ; une erreur de modèle découverte ensuite se corrige pour les
  factures suivantes, jamais sur celles émises ;
- chaque remboursement d'une commande facturée fait un avoir, même de
  quelques euros ;
- les factures gardent dix ans le nom et l'adresse de l'acheteur, hors de
  portée de l'effacement : la réponse à une demande d'effacement le dit ;
- un bucket verrouillé survit dix ans à la sortie d'une boutique ; l'ADR 0015
  et la procédure de sortie le disent ;
- un verrou de bucket se retire par un administrateur du compte : ce n'est pas
  un coffre-fort à valeur probante, c'est une protection contre l'erreur ;
- la mention de franchise change au 1er janvier 2027 (TVA transférée au Code
  des impositions sur les biens et services, article L. 233-3 ; l'ancienne
  référence admise jusqu'au 30 juin 2028) : chaque facture garde la mention en
  vigueur le jour de son émission, et le changement de `vat.exemption.franchise`
  est un ticket à part ;
- la migration 0068 est à lister dans les notes de la version qui la porte.

## Alternatives écartées

- **Une facture seulement à la demande** : deux documents (reçu, facture), une
  vente vers l'Union à facturer d'office quand même, et un acheteur qui doit
  garder l'accès à sa page de commande.
- **Le reçu comme seul document** (`shop-receipt`) : chaque demande devient
  un travail manuel, et ni le professionnel ni l'avoir n'ont de réponse.
- **Les factures de Stripe après paiement** (0,4 %, au plus 2 $ par facture) :
  ne couvrent ni le virement ni Lightning, donc deux séquences ; les mentions
  passent par des champs libres ; les factures restent chez Stripe.
- **Le logiciel du commerçant comme émetteur (Henrri)** : un adaptateur par
  logiciel, une clé par commerçant qui expire tous les six mois, des crédits à
  chaque finalisation, et une commande sans facture quand l'API est en panne.
- **La facture à l'expédition** : dépend d'un geste du commerçant, et une
  commande mixte aurait deux moments.
- **Un interrupteur dans l'administration** : le commerçant pourrait couper
  la facturation en cours d'année sans que son expert-comptable le sache ; le
  manifeste et la configuration se relisent en pull request.
- **Une seule séquence pour les factures et les avoirs, ou sans année** : un
  avoir ne se distingue plus par son numéro, ou l'année ne se lit plus.
- **La TVA recalculée ligne par ligne sur la facture** : la facture
  contredirait la commande, l'e-mail et l'export d'un centime.
- **Une page HTML sans PDF** : le rendu suivrait le gabarit du jour, et il n'y
  aurait pas de pièce jointe ; **une bibliothèque PDF** : plusieurs centaines de
  Kio dans un Worker plafonné à 1 024 Kio ; **le rendu de navigateur de
  Cloudflare** : dix minutes par jour et par compte au plan gratuit, partagées
  par la flotte ; **Factur-X** : inutile pour un particulier.
- **Une chaîne d'empreintes entre factures** : la précédente n'est pas connue
  dans le lot où la suivante est numérotée, et deux règlements concurrents la
  feraient bifurquer ; l'unicité (série, rang), les déclencheurs et la copie
  verrouillée tiennent la continuité et l'intégrité.
- **Anonymiser la facture avec la commande** : c'est l'altération que la loi
  interdit.
- **Un FEC ou des écritures comptables** : le plan de comptes appartient à
  l'expert-comptable de chaque commerçant, et un micro-entrepreneur n'en a pas
  besoin.

## Vérification

- `src/features/invoices/*.test.ts` : le SIREN et le numéro de TVA, le
  document figé (lignes, HT indicatif, franchise, port, remise, nature), les
  numéros et l'année dans le fuseau de la boutique, le PDF déterministe et son
  encodage, l'avoir au prorata ;
- `test/scripts/manifest.test.mjs` : l'interrupteur refusé quand le manifeste
  et `store.config.ts` ne disent pas la même chose ;
- `test/integration/invoices.mjs`, contre un vrai D1 et le Worker construit :
  une facture par commande payée, aucune pour la démonstration ni module
  éteint, des numéros continus sous règlements concurrents, les déclencheurs
  qui refusent modification et effacement, le spécimen hors production, la
  copie dans R2, l'avoir d'un remboursement et son unicité, l'anonymisation
  qui laisse la facture intacte ;
- `test/integration/history-reads.mjs` : la liste des factures et le journal
  lisent par index.
