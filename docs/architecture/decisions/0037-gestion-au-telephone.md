# ADR 0037 — La gestion au téléphone, une section de l'administration installable

- **Statut** : Accepté (fusion de la PR #295 par Damien, le 2026-12-10)
- **Date** : 2026-12-09
- **Jalon** : après le pilote (plan §13.41) ; aucun des jalons 0 à 10

## Contexte

Damien demande le 2026-12-09 une application mobile pour la gestion
quotidienne de la boutique. Elle sert d'abord à ajouter et modifier des
produits, surtout leurs photos et leur stock : prendre un objet en photo et
l'ajouter à un produit, nouveau ou existant. Ses réponses du même jour
fixent la première version :

- les commerçants ont des iPhone comme des Android : la version vise le pire
  des deux ;
- pas de travail hors ligne dans cette version ;
- les produits à déclinaisons sont fréquents ;
- pas de lecture de code-barres.

Ce que le socle sait déjà (v0.15.0) :

- `POST /api/admin/media` range une photo dans la bibliothèque et répond en
  JSON à qui le demande ; `POST /api/admin/products/:id/images` la rattache à
  un produit (`_action=attach`, par son `med_`), par une écriture gardée
  (invariant 10) ;
- `features/products/filter.ts` cherche un produit par son nom, son statut et
  son niveau de stock ;
- un produit inactif n'a pas besoin de poids, même quand toutes les zones
  tarifent au poids (`parseProductForm`) : un brouillon peut l'attendre ;
- une déclinaison a son prix complet, son stock, sa référence et une photo de
  la galerie (`image_id`, migration 0018) ;
- l'administration s'ouvre par un mot de passe, puis une session de 7 jours
  (`admin/login.astro`) ; la porte de `src/middleware.ts` couvre `/admin` et
  `/api/admin`, et une soumission de formulaire d'une autre origine est
  refusée (`formOrigin.ts`).

Ce qui gêne au téléphone :

- **le poids des photos.** Le serveur refuse au-delà de 5 Mo
  (`media/upload.ts`) et ne connaît que JPEG, PNG, WebP et GIF (`sniff.ts`).
  Une photo de 48 mégapixels dépasse les 5 Mo, et les envoyer telles quelles
  en 4G est lent ;
- **la position dans les photos.** Une photo de téléphone porte ses
  métadonnées, souvent la position GPS. Sans « Optimiser les images à
  l'import », éteint par défaut (`config.ts`), l'original est rangé tel quel
  puis servi publiquement par `/images/[...key]`. Pour un commerçant qui
  photographie chez lui, c'est son adresse. C'est déjà vrai aujourd'hui pour
  une photo de téléphone envoyée depuis l'ordinateur ;
- **l'écriture du stock.** Le formulaire de produit écrit `stock = ?`
  (`updateProduct`), et celui des déclinaisons réécrit tout leur ensemble,
  pendant que la commande décrémente le stock de son côté
  (`orders/reservations.ts`). Une fiche ouverte avant une vente et
  enregistrée après fait revenir l'unité vendue ;
- **la page d'édition.** Elle porte tout dans un formulaire : déclinaisons en
  tableaux alignés, personnalisation, référencement, fichier numérique. Au
  téléphone, elle est longue et fragile.

Ce que le pire des deux impose, d'après le comportement connu de Safari et
de Chrome, à confirmer sur appareil à la recette :

- Safari sur iOS ne propose pas d'installer une page : le commerçant passe
  par Partager, puis « Sur l'écran d'accueil » ;
- une page installée sur iOS ne partage pas toujours les cookies de Safari :
  il faut pouvoir se connecter dans l'application elle-même ;
- Safari n'encode pas le WebP depuis un canevas, et iOS limite la surface d'un
  canevas (environ 16,7 millions de pixels) : une photo de 48 mégapixels ne
  se dessine pas en pleine taille ;
- iOS peut recharger la page au retour de l'appareil photo quand la mémoire
  manque, et `beforeunload` n'y est pas fiable : ce qui n'est que dans la page
  peut se perdre ;
- `capture="environment"` ouvre l'appareil photo sur les deux systèmes ; sans
  lui, le choix proposé (photothèque, appareil photo, fichiers) dépend du
  système et de sa version ;
- Safari décode le HEIC des iPhone, Chrome sur Android non.

## Décision

**Une section de l'administration, pas une application des stores.** La
gestion au téléphone est une section « Mobile » de l'administration
(`/admin/mobile`), pensée pour l'écran d'un téléphone. Ses pages vivent sous
`src/pages/admin/mobile/` et ses routes sous `src/pages/api/admin/mobile/`,
derrière la même porte, avec la même session, sur la même origine. Elles
appellent les fonctions qui existent (`uploadMedia`, `attachMediaToProduct`,
`syncPrimaryImage`, la purge du cache), sans en écrire une seconde version.
Elle arrive dans chaque boutique avec la version du socle qui la porte.

**Installable sur l'écran d'accueil.** Un manifeste (`display: standalone`,
`start_url: /admin/mobile`, `scope: /admin/`, le nom de la boutique) est lié
depuis les pages de l'administration, jamais depuis la vitrine. Le manifeste
est une route du socle, `/admin.webmanifest`, hors de la porte : il ne dit que
le nom de la boutique, et un navigateur le demande sans cookie. Ses icônes
sont des fichiers du socle (`src/features/mobile/icons/`, devenu
`src/features/brand/` avec le ticket #350) que la construction
publie sous `/_astro/`, comme les autres ressources, et non sous `public/`,
qui appartient à la boutique. L'icône est une icône PNG générique du socle,
car iOS ne prend pas de SVG pour l'écran d'accueil ; une icône propre à
chaque boutique viendra plus tard. (Depuis le ticket #350, c'est l'icône
SolistaShop, le carré plein du kit.) Pas de service worker dans cette version :
rien à mettre en cache, rien de périmé à afficher.

**Trois tâches courtes.**

1. **Photographier, puis choisir le produit.** Le commerçant prend une ou
   plusieurs photos, puis choisit « Nouveau produit » ou « Produit existant ».
2. **Nouveau produit.** Nom, prix et stock. Pour un produit à déclinaisons
   (« variantes » dans l'administration) : le nom du groupe de variantes
   (« Couleur »), puis chaque variante avec son libellé, son stock, son prix
   (celui du produit par défaut) et sa photo. Le produit
   est créé **inactif**, comme un brouillon, puis complété sur l'ordinateur
   (description, catégories, poids, référencement). La section liste les
   produits inactifs les plus récents, à compléter. Aucune migration : un
   brouillon est un produit inactif.
3. **Produit existant.** Recherche par nom (`filter.ts`), puis les photos
   rejoignent la galerie. Pour un produit à variantes, la section demande
   « Pour quelle variante ? » et la photo devient celle de la variante. Le
   commerçant choisit la photo principale et peut rendre le
   produit actif ou inactif.

**Le stock, en deux gestes qui ne réécrivent pas une vente.** Pour le produit
ou pour chacune de ses déclinaisons :

- **ajuster** (« +5 reçus », « −1 cassé », et deux boutons −1 et +1) :
  `stock = MAX(0, stock + ?)` en une seule écriture, jamais une lecture suivie
  d'une écriture ; la lecture qui l'accompagne, dans le même lot D1, ne sert
  qu'à dire l'ancien niveau (`features/products/stockAdjust.ts`) ;
- **compter** (« j'en ai 7 ») : la valeur n'est écrite que si le stock est
  encore celui affiché (`… SET stock = ? WHERE id = ? AND stock = ?`), par le
  `countStock()` du ticket #292. Si une vente est passée entre-temps, aucune
  ligne ne change : l'écran montre la nouvelle valeur et redemande.

Le cache de la fiche est purgé quand le niveau visible change
(`visibleStockChanged`), comme après une vente.

**Les photos sont préparées sur le téléphone.** Avant l'envoi, la page
redessine la photo sur un canevas : 2048 pixels sur le plus grand côté, sans
jamais agrandir, en JPEG de qualité 0,85. Ce dessin :

- applique l'orientation de la photo, que le navigateur respecte en la
  dessinant ;
- laisse toutes les métadonnées derrière lui, position GPS comprise ;
- tient sous la limite de 5 Mo, en quelques centaines de kilo-octets ;
- fait d'une photo HEIC que Safari sait lire un JPEG.

Le JPEG, parce que Safari n'encode pas le WebP depuis un canevas ;
« Optimiser les images à l'import » s'applique ensuite au serveur quand la
boutique l'a allumé. Une photo que le navigateur ne sait pas lire (du HEIC
sur Chrome Android) est refusée sur le téléphone, avec un message qui dit
comment régler l'appareil photo en JPEG.

**Deux boutons, pas un.** « Prendre une photo » (`capture="environment"`)
ouvre l'appareil photo ; « Choisir dans la galerie » (sans `capture`, plusieurs
à la fois) ouvre la photothèque. Le même écran marche ainsi quel que soit ce
que le système propose par défaut.

**Chaque photo part dès qu'elle est prise.** Une à la fois, dans la
bibliothèque (`POST /api/admin/media`), avant même que le produit soit choisi.
Chaque photo affiche son état (en cours, envoyée, échec avec « Réessayer »).
Les `med_` de la prise en cours sont gardés sur le téléphone (stockage local)
jusqu'à leur rattachement : un rechargement par iOS ne perd que la photo en
vol. Une photo jamais rattachée reste dans Médias, inutilisée. Il n'y a pas
de file d'envoi hors ligne (Damien, 2026-12-09) : une photo en échec reste à
l'écran jusqu'à ce qu'elle soit renvoyée ou abandonnée.

**La même porte.** Pas de jeton, pas d'appairage, pas de nouvelle page
anonyme sous `/admin` : la session de 7 jours ne change pas, et dans
l'application installée le commerçant se connecte une fois, mot de passe et
Turnstile compris. La page de connexion reconnaît qu'elle est ouverte depuis
l'écran d'accueil (`display-mode: standalone`) et mène alors à
`/admin/mobile` plutôt qu'au tableau de bord : une destination fixe, jamais
une adresse reçue en paramètre.

**Un préalable côté serveur.** La section retire les métadonnées de ses
propres photos, mais une photo envoyée depuis l'ordinateur les garde. Retirer
la position de tout JPEG reçu, quel que soit l'écran, sans perdre son
orientation, est un ticket à part, à livrer avant la section : avec elle,
les photos de téléphone deviennent la règle. C'est le ticket #291, livré
avant elle (PR #293).

## Conséquences

- chaque boutique la reçoit par `shopctl core upgrade`, sans store, sans
  compte développeur Apple ou Google, et sans version d'application à garder
  en phase avec celles du socle dans la flotte ;
- sur iPhone, le commerçant installe la page lui-même (Partager, « Sur l'écran
  d'accueil ») : le chapitre du guide le dit, pas à pas ;
- les photos prises au téléphone sont rangées à 2048 pixels : plus légères
  que l'original, qui n'est jamais envoyé et ne se retrouve pas ;
- sans réseau, rien ne part : une photo non envoyée reste à l'écran, et le
  commerçant attend le réseau ;
- la session expire au bout de 7 jours : le mot de passe se ressaisit chaque
  semaine au téléphone ;
- la section vit dans les limites du navigateur : ni notification, ni
  lecture de code-barres. Si elles deviennent nécessaires, une coquille
  native pourra envelopper les mêmes pages, et les routes JSON de la section
  lui serviront ;
- l'administration porte un peu plus de JavaScript (canevas, envois) :
  l'invariant 1 vise la vitrine, et l'administration en a déjà (glisser-
  déposer, sélecteur de médias) ;
- le formulaire de bureau garde son écriture absolue du stock ; lui appliquer
  le geste « compter » est un ticket à part (#292, livré avant la section par
  la PR #293) ;
- une nouvelle section : ses textes dans `src/features/i18n/admin/mobile.ts`,
  une entrée de navigation dans `AdminLayout`, son chapitre
  `src/features/adminGuide/chapters/mobile.md` dans `CORE_CHAPTERS`, et les
  notes de la version qui la porte (« ## Guide administrateur ») ;
- la porte de sécurité dérive les nouvelles routes de l'administration
  d'elle-même ; le manifeste est une route publique de plus, qu'elle connaît
  comme anonyme, et les icônes des fichiers de la construction.

## Alternatives écartées

- **Une application native** (Swift et Kotlin, ou React Native) : ce qu'elle
  apporterait (prises en rafale, file hors ligne, lecture de code-barres,
  notifications) est hors de cette version. Ce qu'elle coûterait : une
  nouvelle authentification, puisqu'elle ne porte pas le cookie de
  l'administration (un jeton par téléphone, son appairage, sa révocation) ;
  une API versionnée et compatible avec chaque version du socle présente dans
  la flotte ; deux stores, un compte développeur et une revue à chaque
  correction ; et une application pour plusieurs boutiques, qui doit savoir
  laquelle elle sert.
- **Une coquille native autour de ces pages** (Capacitor) : les mêmes stores
  et la même authentification. C'est la suite naturelle si les notifications
  ou le hors ligne deviennent nécessaires.
- **Rendre la page d'édition actuelle confortable au téléphone** : elle porte
  tout en un formulaire et écrit le stock en absolu, alors qu'une tâche au
  téléphone dure trente secondes. Les pages de bureau restent utilisables au
  téléphone, comme aujourd'hui.
- **Envoyer l'original et le réduire au serveur** : 3 à 15 Mo par photo en 4G,
  une limite de 5 Mo à relever, une position GPS qui traverse le réseau, et
  une réduction qui dépend d'« Optimiser les images à l'import » et de son
  quota (5 000 transformations par mois sur l'offre gratuite d'Images).
- **Du WebP produit au téléphone** : Safari ne l'encode pas depuis un canevas.
- **Un service worker et une file hors ligne dès cette version** : écartés par
  Damien ; pour une administration, un cache ajoute en plus le risque
  d'afficher un stock périmé.
- **Garder la prise en cours dans la page jusqu'à l'enregistrement** : iOS
  peut recharger la page au retour de l'appareil photo, et tout serait perdu.

## Vérification

- tests unitaires de la logique pure : les dimensions cibles (plus grand
  côté, jamais d'agrandissement), la lecture d'un ajustement (« +5 », « −1 »,
  zéro et non-entier refusés), la décision d'un comptage en conflit ;
- `test/integration/` : ajuster et compter contre un vrai D1, en même temps
  qu'une réservation (`reservations.ts`) : l'unité vendue ne revient pas, un
  comptage dont le stock a changé est refusé, le cache est purgé quand le
  niveau visible change ;
- `test/integration/security.mjs` : les routes de la section refusent sans
  session ; le manifeste et les icônes sont anonymes et ne disent rien de
  plus que le nom de la boutique ;
- `test/browser/`, projet téléphone : les trois tâches, une photo posée par
  `setInputFiles`, un JPEG envoyé sans métadonnées (une photo témoin avec
  position GPS en entrée, aucune en sortie) et dans le bon sens ;
- `test/i18n/admin-language.test.mjs` et `guide.test.ts` : les textes de la
  section et son chapitre ;
- la porte des navigateurs ne lance que Chromium : la recette se fait aussi
  sur un iPhone (Safari et page installée) et un Android (Chrome et page
  installée). Elle couvre l'installation, la connexion dans l'application,
  l'appareil photo, la photothèque, une photo de 48 mégapixels, une photo
  HEIC, une coupure de réseau pendant un envoi et un retour de l'appareil
  photo après rechargement.
