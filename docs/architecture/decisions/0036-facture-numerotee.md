# ADR 0036 — La facture numérotée, émise par le socle, activable par boutique

- **Statut** : Accepté (fusion de la PR #288 par Damien, le 2026-12-08)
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
concurrents ne peuvent ni partager un numéro ni en sauter un. Une table de
planchers (`invoice_floors`) peut porter, pour une série, un rang sous lequel
on ne numérote plus : c'est ce qu'une restauration pose quand des documents
ont été émis après sa sauvegarde (plus bas). Une série par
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
caisse : Stripe Checkout la rend obligatoire dès que le module est en service,
et la commande la garde (`bill_address`, migration 0068). La réservation porte
la même colonne, et l'oublie avec l'adresse de livraison. Une commande sans
adresse de facturation prend l'adresse de livraison ; la facture porte les
deux quand elles diffèrent. Le virement, Lightning et OpenNode, dont la page
ne demande rien, la demandent sur `/checkout` (lot du 2026-12-09) : sous
l'adresse de livraison, la case « Adresse de facturation différente » ouvre
le nom ou la raison sociale, l'adresse et le pays ; cochée, ils sont exigés,
suivent les étapes en champs cachés et partent avec la réservation. Un panier
sans livraison payé par ces moyens passe lui aussi par `/checkout` tant que le
module est en service : l'étape de l'adresse y demande l'adresse de
facturation, dans n'importe quel pays, et passe la commande, sans tarif après
elle. La démonstration n'est jamais facturée et ne demande rien. La commande
passée par l'API JSON n'a pas de `bill_to` : sa facture prend l'adresse
`ship_to`, et celle d'un panier sans livraison ne nomme l'acheteur que par son
e-mail.

**Le document est un PDF écrit par le Worker**, sans dépendance : police
standard Helvetica, encodage WinAnsi (é, è, ç, œ, € y sont ; l'espace fine
insécable devient une espace insécable), une page A4 et ses suites. Le rendu
est déterministe : le même JSON donne les mêmes octets. Il est écrit une fois,
avec son JSON, sous `invoices/` dans le bucket privé `FILES`, par le cron
(toutes les cinq minutes, dix documents par passage, `archived_at` vide) ; un
objet déjà là n'est jamais réécrit. En production d'une boutique dont le
manifeste dit `invoice`, `shopctl provision` pose sur ce préfixe un verrou de
bucket R2 de 3 653 jours (règle `shopctl-invoices`) ; une règle de ce nom qui
dit autre chose est signalée, jamais changée ni retirée.

**L'acheteur reçoit sa facture en pièce jointe de l'e-mail de confirmation**,
et un lien sur la page de commande. Le port `EmailProvider` apprend les pièces
jointes, que Resend et l'envoi de Cloudflare portent tous deux ; un document
qui ne se dessine pas n'empêche jamais l'e-mail. L'avoir part de même avec
l'e-mail de remboursement : les documents d'un remboursement sont émis avant
l'avis qui l'annonce.

**Le commerçant a une section Admin → Factures** : factures et avoirs du plus
récent au plus ancien, cinquante par page, le PDF de chacun, le journal des
ventes de l'année en cours et de la précédente, et les documents de chaque
commande sur sa fiche. Aucune action ne modifie un document. Le filtre par
période et l'archive ZIP d'une période ne sont pas construits : le journal
annuel et l'archive R2 couvrent ce que l'expert-comptable demande, et ils
viendront s'il en demande plus.

**Un avoir naît de chaque remboursement réussi d'une commande facturée** : du
montant remboursé, qui cite la facture d'origine, la TVA au prorata et la
mention d'exonération de la facture ; le dernier avoir prend le reste, de sorte
que les avoirs d'une commande remboursée en entier rendent sa TVA au centime.
Un remboursement entier reprend les lignes de la facture ; un partiel fait un
avoir global. La correction d'une saisie de remboursement (`manual_reversal`)
fait une facture (série `F`) qui annule l'avoir de la saisie et le cite. Un
document par ligne du registre, sous une contrainte d'unicité : un
remboursement rejoué n'en fait pas deux.

Les remboursements ont plusieurs chemins (webhook, actions de
l'administration, reprise d'un événement) : l'avoir n'est donc pas écrit dans
leur lot, mais juste après, par un balayage qui suit le registre (curseur
`refund-documents`), lancé par chacun de ces chemins et par le cron. Un
remboursement encore en attente arrête le balayage, qui reprend au passage
suivant.

**Le journal des ventes** est un second export, par exception à l'ADR 0010 :
un CSV par année d'émission, une ligne par facture ou avoir, dans l'ordre des
numéros série par série (numéro, type, date, commande, acheteur, HT, TVA, TTC,
devise, taux, exonération, document corrigé, moyen de paiement, spécimen,
empreinte ; en-têtes en anglais comme l'export des commandes). Les montants
d'un avoir y sont négatifs. Il décrit des documents, pas des commandes ; un
avoir y tombe dans l'année où il est né. C'est la forme du livre des recettes
d'un micro-entrepreneur. L'export des commandes gagne une colonne « Invoice »,
en dernier.

**Une facture ne s'efface pas à la demande de l'acheteur.** Le RGPD (art. 17,
§ 3, b) n'oblige pas à effacer ce qu'une loi impose de garder. `shopctl privacy
anonymize` anonymise la commande comme avant et laisse ses factures ; `privacy
export` les joint ; la carte des données personnelles déclare leurs colonnes
gardées.

**Une restauration ne rouvre jamais un numéro.** `shopctl restore` refuse une
base qui porte déjà une facture, `--overwrite` ou non : il n'écrit que dans
une base vierge. Une sauvegarde s'arrête à sa nuit ; les documents émis depuis
sont chez leurs acheteurs et dans `invoices/` du bucket qui les a archivés.
La boutique relit ce bucket elle-même (lot du 2026-12-09), parce que wrangler
ne liste pas un bucket et que son Worker le peut : `restore` pose dans les
réglages une demande (`invoice_floors_pending`), et le Worker, avant de
numéroter quoi que ce soit (facture, avoir, passage du cron), liste
`invoices/` et pose dans `invoice_floors` le dernier rang de chaque série qu'il
y trouve, puis retire la demande dans le même lot. Tant que cette lecture
échoue, une commande payée est enregistrée sans facture, le journal le dit
(`Invoice floors not read from the archive`) et Admin → Factures aussi.
`restore` rend aussi les factures sans date d'archivage : le cron réécrit
chaque document dans le bucket de la boutique restaurée (une copie déjà là
reste telle quelle). Restaurée dans un autre compte, c'est ainsi que l'archive
le suit, la sortie du compte mutualisé comprise ; les PDF se redessinent à
l'octet près depuis les lignes. Seuls les documents émis après la sauvegarde
restent alors dans l'ancien bucket : `restore` le rappelle, et le runbook
« base corrompue » dit comment poser leur plancher à la main, comme après un
retour par Time Travel, qui ne passe pas par `restore` et pose la demande par
une commande. Le bucket verrouillé ne se vide
pas avant l'échéance de son verrou : `shopctl destroy` s'arrête sur lui comme
sur tout bucket non vide, et la procédure de sortie remet l'archive au
commerçant.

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
- la migration 0068 est à lister dans les notes de la version qui la porte ;
- avant d'allumer le module dans une production, le spécimen est relu par
  l'expert-comptable.

## Ce qui reste

La PR #288 a construit la décision ; l'adresse de facturation de `/checkout`
et la relecture de l'archive après une restauration l'ont suivie le
2026-12-09. Restent :

- la mention de franchise du Code des impositions sur les biens et services
  (1er janvier 2027), en ticket à part ;
- un `bill_to` pour l'API JSON de `/api/checkout` ;
- le filtre par période et l'archive ZIP d'Admin → Factures (le journal
  annuel en tient lieu) ;
- les acheteurs professionnels et l'e-reporting (plus haut).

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
  encodage (`pdf/render.test.ts`), l'avoir au prorata et la facture
  d'annulation (`credit.test.ts`), le journal (`journal.test.ts`) ;
- `src/features/email/*.test.ts` : les pièces jointes des deux adaptateurs,
  la facture jointe au seul e-mail de confirmation, l'avoir nommé dans l'avis
  de remboursement ;
- `test/scripts/provision.test.mjs` : le verrou posé en production d'une
  boutique qui facture, gardé s'il est là, signalé et laissé s'il diffère ;
  `privacy.test.mjs` : la facture gardée et signalée à l'effacement ;
  `restore.test.mjs` : les factures rendues sans date d'archivage, la
  demande de relecture posée pour une boutique qui facture et pour elle
  seule ;
- `test/scripts/manifest.test.mjs` : l'interrupteur refusé quand le manifeste
  et `store.config.ts` ne disent pas la même chose ;
- `test/integration/invoices.mjs`, contre un vrai D1 et le Worker construit :
  une facture par commande payée, aucune pour la démonstration ni module
  éteint, des numéros continus sous règlements concurrents, les déclencheurs
  qui refusent modification et effacement, le spécimen hors production, la
  copie dans R2 écrite une fois, l'avoir d'un remboursement et son unicité, la
  facture qui annule un avoir, la pièce jointe, le plancher d'une série, la
  relecture de l'archive après une restauration (`floors.ts`) ;
- `test/integration/checkout-billing.mjs`, contre le Worker construit :
  l'adresse de facturation de `/checkout` jusqu'à la réservation, la commande
  et sa facture, celle d'un panier sans livraison, et rien de demandé quand le
  module n'est pas en service ;
- `test/integration/history-reads.mjs` : les documents d'une commande, la
  recherche par numéro et une page d'Admin → Factures lisent par index, quel
  que soit le nombre de commandes.
