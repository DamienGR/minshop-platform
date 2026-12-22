# Plan d'implémentation du pilote Minshop

## Suivi d'avancement

- [x] tâche terminée et vérifiée dans le dépôt ou l'environnement local ;
- [ ] tâche restant à réaliser ou à valider dans le contexte du pilote.

Une fonctionnalité déjà présente dans Minshop n'est cochée que lorsqu'elle a été
explicitement validée pour l'architecture et les boutiques du pilote.

## 1. Finalité du pilote

Le pilote doit valider la viabilité technique, opérationnelle et économique d'une
offre industrialisée de création de petites boutiques e-commerce sur mesure.

Il doit livrer :

- [ ] une boutique française fonctionnelle, réaliste et déployée ;
- [ ] un socle Minshop français versionné ;
- [ ] une architecture permettant de gérer plusieurs clients ;
- [ ] une CLI de génération et d'exploitation ;
- [ ] des procédures testées de mise à jour, sauvegarde, restauration et sortie —
  mise à jour (jalon 9), sauvegarde et restauration (jalon 8) sont éprouvées ;
  la sortie d'un client reste à écrire ;
- [ ] une campagne de certification réutilisable pour chaque nouvelle boutique.

L'architecture est multi-client au niveau du code et de l'exploitation, mais
chaque boutique reste mono-tenant à l'exécution.

## 2. Périmètre de référence

### 2.1 Inclus dans le pilote

- B2C France ;
- langue `fr-FR` ;
- fuseau `Europe/Paris` ;
- devise EUR ;
- prix TTC ;
- checkout invité ;
- moins de 100 produits ;
- produits simples et variantes ;
- gestion de stock ;
- catégories et recherche FTS ;
- Stripe Checkout ;
- livraison fixe, par poids et franco ;
- codes promotionnels Stripe ;
- e-mails de confirmation et d'expédition ;
- pages éditoriales et légales ;
- export des commandes ;
- sauvegarde et restauration ;
- administration protégée par Cloudflare Access et Turnstile.

Après le pilote, l'[ADR 0020](architecture/decisions/0020-expeditions-par-boxtal.md)
ajoute à l'offre deux options par Boxtal : l'achat d'étiquettes avec le suivi,
et les points relais. Le pilote ne les couvre pas ; elles entrent dans le
périmètre certifié avec leur propre campagne (§13.3).

### 2.2 Hors périmètre

- multilingue ;
- multidevise ;
- abonnements ;
- marketplace ;
- B2B avancé ;
- points relais, devenus une option de l'offre après le pilote (ADR 0020) ;
- tarifs transporteur en temps réel ;
- ERP, caisse ou comptabilité synchronisés ;
- automatisation marketing ;
- personnalisation produit complexe ; un texte libre par champ est entré dans
  l'offre après le pilote (ADR 0022) ;
- recherche sémantique ;
- Lightning, OpenNode et MCP.

### 2.3 Jeux de données témoins

Deux boutiques fictives doivent exister dès le début du développement :

#### `pilot-fr`

- [x] vingt produits ;
- [x] plusieurs catégories ;
- [x] produits simples et variantes ;
- [x] états en stock, stock faible et épuisé ;
- [ ] livraison fixe, par poids et gratuite au seuil ;
- [x] thème entièrement personnalisé — `atelier`, jalon 5 ;
- [ ] pages légales fictives clairement identifiées comme telles.

#### `canary-minimal`

- [x] cinq produits — `catalogue/catalog.csv`, la contre-épreuve du format : le
  fichier du pilote remplit les quatorze colonnes, donc un import devenu
  exigeant sur l'une des dix facultatives y resterait vert et casserait sur le
  premier fichier du marchand suivant. Celui-ci remplit les trois obligatoires
  et la seule dont sa boutique a une opinion — aucune catégorie, aucune image,
  aucune variante, aucun poids ;
- [x] thème différent ;
- [x] fonctionnalités minimales ;
- [x] utilisée pour vérifier l'absence de configuration codée en dur pour le pilote.

Les manifestes des deux boutiques existent depuis le jalon 1
(`test/fixtures/clients/`) et la CI construit les deux. Ce qui manque tient au
catalogue (jalon 4) et au thème propre du pilote (jalon 5).

## 3. Architecture multi-client

### 3.1 Plan de contrôle

Le plan de contrôle comprend :

- [x] le fork du socle `minshop-platform`, avec l'historique Minshop conservé,
  en dépôt privé ;
- [x] la CLI `shopctl` — `new`, `doctor` et `config validate` au jalon 2
  (`shopctl/`, [ADR 0009](architecture/decisions/0009-forme-de-la-cli-shopctl.md)) ;
  provisioning, catalogue, déploiement, sauvegarde et flotte aux jalons suivants ;
- [x] les schémas de configuration ;
- [x] les templates de boutique — trois designs livrés par le socle, plus le
  thème propre à une boutique que `pilot-fr` démontre depuis le jalon 5 ;
- [x] le registre privé de flotte — `fleet.json`, déclaré dans l'espace de
  travail de l'agence ([ADR 0016](architecture/decisions/0016-registre-et-mise-a-niveau-de-la-flotte.md)) ;
- [x] les workflows de mise à jour — `shopctl core upgrade`,
  `shopctl fleet upgrade`, et le workflow `Release` qui publie les tags ;
- [x] les tests génériques propres à la plateforme multi-client —
  `npm run test:tenant-isolation` monte les deux boutiques témoins dans un
  seul compte Cloudflare et une seule forge, et tient les sept premières
  lignes du §8.3. Toutes les autres suites du dépôt éprouvent **une**
  boutique ; le défaut visé ici est celui d'une boutique juste seule et
  fausse à côté d'une autre.

Il ne contient aucune donnée de commande et aucun secret client.

### 3.2 Plan de données

Chaque boutique dispose de ses propres :

- [x] Worker Cloudflare ;
- [x] base D1 ;
- [x] bucket R2 d'images ;
- [x] bucket R2 de fichiers privés ;
- [x] secrets ;
- [x] sauvegardes ;
- [x] domaine ;
- [ ] comptes Stripe et Resend.

Créés par ressource et par environnement au jalon 6, sous la souche
`minshop-<slug>-<env>` ([ADR 0013](architecture/decisions/0013-environnements-de-deploiement.md)).
Les sauvegardes sont un livrable du jalon 8 (§5.6, `shopctl backup` /
`shopctl restore`) ; les comptes Stripe et Resend restent des opérations
humaines, listées par `shopctl doctor`.

Les boutiques européennes utilisent la juridiction Cloudflare `eu` pour D1 et
R2.

- [x] Faire vérifier la juridiction après le provisioning par la CLI.
  Pour R2 le contrôle est à deux faces — présent en juridiction `eu`, absent de
  la juridiction par défaut — parce qu'une reprise ratée peut laisser deux
  buckets de même nom dans deux juridictions. Pour D1, quand l'API ne publie pas
  le champ en retour, le rapport dit « non vérifié » plutôt que « conforme ».

### 3.3 Propriété des fichiers

Les fichiers doivent être divisés en trois catégories :

| Catégorie | Propriétaire | Exemples |
|---|---|---|
| Cœur | Socle agence | paiement, stock, auth, migrations |
| Client | Boutique | thème, manifeste, contenus, assets |
| Généré | Outils | configuration Wrangler, rapports, index |

La CI doit refuser qu'une modification présentée comme une simple
personnalisation client touche un fichier du cœur sans approbation explicite.

- [x] Implémenter ce contrôle de propriété des chemins dans la CI.
  `scripts/path-ownership.mjs` porte la liste des règles ; `.github/CODEOWNERS`
  en est **généré**, parce que deux copies écrites à la main divergent et que
  cette divergence est invisible — CODEOWNERS n'est lu que par GitHub, au moment
  de la revue, sur la pull request de quelqu'un d'autre. Le job « File
  ownership » exécute la porte à chaque pull request. Elle n'a de dents que dans
  une boutique — un arbre qui contient `client/client.yaml` — car ici toute pull
  request touche le cœur ; une porte qui se déclenche à chaque fois n'apprend
  qu'à passer outre. Une boutique lève la porte par le label `core-change` ou un
  trailer `Approves-core-change:`, deux actes délibérés qui restent dans
  l'historique : ce qui est refusé n'est pas la modification du cœur, c'est la
  modification tue.

### 3.4 Stratégie Git

Chaque boutique est créée en clonant un tag du socle, avec son historique Git.

Remotes :

```text
origin  -> dépôt de la boutique
core    -> dépôt agency-minshop-core
```

Une version du socle est un tag immuable. Une boutique ne suit jamais une
branche flottante comme `main`.

Une mise à niveau :

1. [x] récupère un tag ;
2. [x] crée une branche ;
3. [x] merge le tag ;
4. [x] exécute les tests ;
5. [ ] déploie en staging ;
6. [x] ouvre une pull request ;
7. [x] attend une validation humaine avant la production.

Les six étapes cochées sont `shopctl core upgrade --to <tag> --open-pr`
(jalon 9). La cinquième reste une commande qu'un humain tape — `shopctl deploy
--env staging` —, listée dans la checklist que porte la pull request :
l'automatiser reviendrait à déployer sans approbation, ce que le critère de
sortie du jalon 9 interdit.

## 4. Configuration d'une boutique

Le fichier `client/client.yaml` est la source de vérité non sensible.

```yaml
schemaVersion: 1
coreVersion: 0.1.0

client:
  slug: pilot-fr
  displayName: Boutique Pilote
  locale: fr-FR
  timezone: Europe/Paris
  currency: EUR

commerce:
  market: FR
  pricesIncludeTax: true
  checkoutMode: guest
  defaultVatRate: 20
  invoiceStrategy: pending-validation

features:
  customerAccounts: false
  semanticSearch: false
  digitalProducts: false
  promoCodes: true
  shipping: true

cloudflare:
  jurisdiction: eu
  workerName: minshop-pilot-fr
  productionDomain: pilote.example.fr

email:
  provider: resend
  from: commandes@pilote.example.fr

theme:
  id: atelier  # src/themes/atelier/
```

Ce bloc est la copie lisible d'un fichier qui existe :
`test/fixtures/clients/pilot-fr/client.yaml`. En cas de désaccord entre les deux,
c'est la fixture qui a raison — elle est validée à chaque `npm run verify`, ce
bloc ne l'est pas. `coreVersion` y suit la version du socle, donc la valeur
montrée ici vieillit ; c'est le seul champ dont il ne faut pas recopier la
valeur.

Un JSON Schema versionné contrôle :

- [x] les champs obligatoires ;
- [x] les valeurs autorisées ;
- [x] les combinaisons incompatibles ;
- [x] la forme du slug ;
- [x] la convention des noms de ressources ;
- [x] la compatibilité entre la version du manifeste et celle du socle.

La spécification est `scripts/manifest-schema.mjs` ; `schemas/client-1.schema.json`
en est généré et contrôlé contre la dérive. Un seul point d'autorité : deux
documents écrits à la main finissent par annoncer à l'éditeur un champ que le
validateur refuse, et c'est l'éditeur que le commerçant croit. Les règles qu'un
JSON Schema ne peut pas exprimer — le nom du Worker suit le slug, un checkout
invité n'affiche pas de comptes client, la France vend TTC, le domaine de
production est celui du commerçant — sont nommées et vérifiées par
`validateManifest()`, et listées dans le schéma publié sous `x-crossFieldRules`
pour qu'un validateur générique ne soit pas pris pour la porte.

Les énumérations n'acceptent aujourd'hui qu'une valeur pour `locale`,
`currency`, `market` et `jurisdiction`. C'est délibéré : élargir l'une d'elles
est une décision de version de schéma avec des notes de migration, ce qui est
exactement la différence entre un marché supporté et un marché non testé.

Le format, l'autorité de la spécification et la dérivation des noms de
ressources sont consignés dans
l'[ADR 0008](architecture/decisions/0008-format-du-manifeste-client.md), avec
les alternatives écartées.

Les clés API et secrets sont interdits dans le manifeste.

- [x] Faire appliquer cette interdiction par le schéma et les contrôles de CI.
  Le schéma est fermé (`additionalProperties: false` à tous les niveaux), donc un
  champ `stripeKey:` inventé est refusé d'office ; la règle `no-credentials`
  couvre l'autre forme, un secret collé dans un champ autorisé. Le manifeste
  étant committé, une valeur qui arrive là est publiée à tous les clones.

## 5. CLI `shopctl`

### 5.1 Technologie

- [x] Node.js 22 ;
- [x] JavaScript ESM annoté JSDoc, sans étape de build ;
- [x] dépendances minimales — aucune ;
- [x] appels à Wrangler encapsulés ;
- [x] sortie humaine par défaut ;
- [x] sortie machine avec `--json` ;
- [x] codes d'erreur stables ;
- [x] journalisation structurée sans secret.

Ce plan annonçait « TypeScript ». Le jalon 2 a mis l'annonce à l'épreuve et
l'a corrigée : le `tsconfig.json` du dépôt cible le storefront — il inclut tout
l'arbre, épingle `types` aux types Cloudflare Workers et n'embarque pas
`@types/node` —, si bien qu'un fichier `.ts` d'outillage échoue à `astro check`
faute de déclarations pour `node:fs`. C'est déjà pourquoi `scripts/` et
`test/scripts/` sont en `.mjs`. Passer la CLI en TypeScript demanderait un
second `tsconfig`, une dépendance de types et soit une étape de build, soit
`--experimental-strip-types` à chaque invocation — pour un outil qui doit
tourner **avant** qu'il n'existe un `node_modules` quelque part. La contrainte
réelle est le `tsconfig` unique du storefront, pas le langage ; le motif complet
et les alternatives sont dans
l'[ADR 0009](architecture/decisions/0009-forme-de-la-cli-shopctl.md).

### 5.2 Commandes de création

```bash
shopctl new <slug>
shopctl doctor
shopctl config validate
```

`config validate` existe déjà sous la forme de `npm run config:validate`
(`scripts/check-manifest.mjs`), livré au jalon 1 et exécuté par `verify` : il
valide les manifestes, refuse deux boutiques sur un même identifiant de
ressource, contrôle la dérive du schéma publié et vérifie qu'aucune valeur
client n'est écrite dans le cœur. La commande l'**enveloppe**, elle ne le
réimplémente pas — sans quoi la CI et la CLI finiraient par répondre
différemment à la même question, et c'est la CLI que l'exploitant croit. Sous
`--json`, elle relaie le document de la porte tel quel, et un test compare les
deux sorties : la divergence est impossible, pas seulement improbable.

Deux défauts appartiennent à l'**agence** et pas au **socle**, et vivent donc
dans l'environnement plutôt que dans le code : `MINSHOP_DOMAIN_SUFFIX` fait de
`--domain` un `<slug>.<suffixe>`, et `CLOUDFLARE_ACCOUNT_ID` sert de `--account`.
Les écrire en dur serait impossible de toute façon — `config:validate` échoue sur
tout fichier du cœur contenant le domaine d'une boutique — et ce serait surtout
un socle qui connaît une agence, donc invendable à la seconde. L'adresse du
support suit la même règle, au déploiement plutôt qu'à la création :
`MINSHOP_SUPPORT_EMAIL` (§13.12).

`shopctl new` s'appelle aussi **sans cloner le socle**, ce qui est la forme que
prend la toute première boutique d'une machine :

```bash
npx --package=github:<owner>/<socle>#v1.0.0 shopctl new <slug>
```

`--package=` est obligatoire — le paquet et la commande n'ont pas le même nom —
et le `#<tag>` répond à la même question que `--core`, ce qui est exactement la
propriété d'ADR 0009 : la CLI qui écrit le manifeste est celle que le tag cloné
transporte. npm livre un **tarball**, sans remote `origin` : le défaut de
`--from` retombe alors sur le champ `repository` du `package.json` du socle. Un
arbre cloné garde la priorité, parce qu'une bifurcation ou un miroir est le
socle devant lequel l'exploitant se tient.

`shopctl new` doit :

1. [x] valider le slug et les options ;
2. [x] sélectionner un tag précis du socle ;
3. [x] cloner ce tag avec son historique ;
4. [x] renommer le remote du socle en `core` ;
5. [x] configurer le futur remote `origin` si fourni ;
6. [x] créer le manifeste ;
7. [x] générer un thème client à partir de la référence choisie ;
8. [x] générer le répertoire `imports/` — sans exemple de catalogue : le format
   CSV contractuel est un livrable du jalon 4, et un gabarit inventé avant lui
   serait recopié dans chaque boutique générée d'ici là, puis rempli par le
   commerçant ;
9. [x] installer les dépendances sauf option contraire ;
10. [x] exécuter une vérification minimale — les portes que la **boutique**
    transporte (`check-manifest.mjs`, `check-paths.mjs`), pas celles du socle
    hôte, et sans `node_modules` ;
11. [x] présenter les prochaines actions ;
12. [x] écrire le compte Cloudflare attendu, depuis `--account` ou
    `CLOUDFLARE_ACCOUNT_ID` ; le rapport dit laquelle des deux a répondu ;
13. [x] créer le dépôt GitHub, ses environnements et leurs secrets sur
    `--create-repo` — voir §5.2 bis.

### 5.2 bis Forge

```bash
shopctl repo
shopctl repo --reviewer <login>
shopctl new <slug> --account <id> --create-repo --reviewer <login>
```

Ajouté au jalon 6, hors du plan initial, parce que la question « combien de
gestes manuels pour une nouvelle boutique » a une réponse mesurable et qu'elle
était de neuf. `shopctl repo` crée ou confirme :

- [x] le dépôt GitHub, **privé** par défaut, déduit en `<owner>/shop-<slug>`
  quand ni `--origin` ni le remote de l'arbre ne le nomment ;
- [x] la branche sur le remote ;
- [x] les environnements `staging` et `production` ;
- [x] leurs secrets `CLOUDFLARE_API_TOKEN` et `CLOUDFLARE_ACCOUNT_ID` ;
- [x] les relecteurs obligatoires en production, quand le plan GitHub les permet.

Rejouable comme `provision` : chaque étape interroge GitHub avant d'écrire, un
second passage ne crée rien et ne pousse rien.

La commande **enveloppe `gh`**, et ce n'est pas une préférence
([ADR 0014](architecture/decisions/0014-automatisation-de-la-forge.md)) : un
secret d'environnement GitHub est chiffré en sealed box libsodium — X25519,
Blake2b, XSalsa20-Poly1305 — et Node 22 ne fournit pas le dernier. Une CLI sans
dépendance ne peut donc pas chiffrer un secret pour GitHub ; `gh secret set` le
fait déjà correctement.

### 5.3 Provisioning

```bash
shopctl provision --env staging --dry-run
shopctl provision --env staging
shopctl provision --env production
```

Le provisioning crée ou vérifie :

```text
minshop-{slug}-{env}
minshop-{slug}-{env}-db
minshop-{slug}-{env}-images
minshop-{slug}-{env}-files
```

Il doit :

- [x] vérifier `wrangler whoami` ;
- [x] comparer l'account ID au manifeste ou à l'état attendu ;
- [x] vérifier l'activation préalable de R2 ;
- [x] créer D1 et R2 avec la juridiction `eu` ;
- [x] garder le bucket de fichiers privé ;
- [x] générer les secrets internes avec une source cryptographique ;
- [x] transmettre les secrets à Wrangler par entrée standard ;
- [x] ne jamais les écrire sur disque ou dans les logs ;
- [x] appliquer les migrations ;
- [x] produire un rapport des ressources créées ;
- [x] reprendre proprement après une interruption.

Livré au jalon 6. Le compte attendu n'est jamais deviné : il vient du manifeste
(`cloudflare.accountId`), de `--account` ou de `CLOUDFLARE_ACCOUNT_ID`, deux
sources qui divergent arrêtent l'exécution, et aucune source du tout l'arrête
aussi — un jeton qui n'atteint qu'un compte aujourd'hui en atteindra deux au
client suivant. La reprise ne repose sur aucun fichier d'état : chaque étape
interroge le compte, si bien qu'un second passage ne crée rien et qu'un passage
interrompu reprend sans option particulière.

La création de comptes, l'invitation des utilisateurs et l'activation de Stripe
restent des opérations humaines dans la première version.

- [x] Faire détecter ces prérequis par `shopctl doctor` et fournir une checklist.
  `doctor` sépare trois niveaux : ce qui bloque maintenant (toolchain, `git`,
  identité Git), ce qui bloquera le provisioning (`wrangler` absent ou non
  authentifié) et ce qui reste humain — propriété du compte, activation de R2,
  invitations, activation Stripe, domaines. Prétendre vérifier la dernière
  catégorie serait pire que la nommer.

### 5.4 Catalogue

```bash
shopctl catalog validate ./imports/catalog.csv
shopctl catalog import ./imports/catalog.csv --dry-run
shopctl catalog import ./imports/catalog.csv
shopctl catalog report
```

L'import doit être :

- [x] validé avant toute écriture ;
- [x] idempotent par SKU ;
- [x] capable de reprendre ;
- [x] explicite sur les créations et mises à jour ;
- [x] capable de traiter les images ;
- [x] capable de refuser un changement destructif non demandé.

Livré au jalon 4. Trois options portent les changements que l'import refuse
autrement : `--allow-slug-change`, `--allow-remove-variants` et
`--create-categories`. `--remote` vise la base déployée ; l'omission vise la base
locale, jamais l'inverse.

### 5.5 Vérification et déploiement

```bash
shopctl verify --env staging
shopctl deploy --env staging
shopctl deploy --env production
```

Le déploiement production suit cet ordre :

1. [x] vérification complète ;
2. [x] sauvegarde ou bookmark ;
3. [x] migrations additives ;
4. [x] upload d'une nouvelle version ;
5. [ ] smoke test avant promotion lorsque possible ;
6. [x] promotion ;
7. [x] smoke test public ;
8. [x] rollback du code en cas d'échec.

- [x] Vérifier que les migrations restent compatibles avec la version applicative
  précédente.

`shopctl deploy --env production --yes` exécute cette séquence, et l'ordre y est
une décision plutôt qu'une habitude. Le bookmark Time Travel est pris **avant**
les migrations, seul moment où il décrit encore l'état d'où le déploiement est
parti ; c'est un filet court terme et le rapport le dit, la sauvegarde de
référence restant applicative (ADR 0005). Les migrations passent **avant**
l'upload : il existe entre les deux une fenêtre où l'ancien code tourne sur le
nouveau schéma, ce qui est exactement la fenêtre que la règle additive d'ADR 0006
rend sûre.

L'étape 5 — smoke test **avant** promotion — reste ouverte, et le plan la
formule déjà ainsi (« lorsque possible ») : elle demande un déploiement en
version non promue avec une URL de prévisualisation, donc les déploiements
graduels de Cloudflare. Ce que le jalon 6 livre est le smoke test **public**,
après promotion, qui fait échouer la commande et nomme la version vers laquelle
revenir — commande complète, identifiant déjà résolu. Le rollback n'est pas
automatique : il se déclencherait aussi sur un contrôle qui a échoué parce que
le réseau n'atteignait pas le site, et défairait un déploiement sain.

La compatibilité ascendante des migrations est tenue par
`test/scripts/migrations-remote-safe.test.mjs` et par la politique d'ADR 0006 :
une migration n'ajoute jamais que du facultatif, ce qui est précisément ce qui
rend l'ordre ci-dessus sûr.

### 5.6 Sauvegarde et restauration

```bash
shopctl backup --env production
shopctl backup list
shopctl backup verify <backup-id>
shopctl restore --env staging --from <backup-id>
```

Une restauration vers la production nécessite une option dédiée et une
confirmation saisie par l'opérateur.

- [x] Exiger cette option et cette confirmation, sans jamais faire de la
  production le comportement par défaut. La même posture s'applique déjà au
  déploiement : `shopctl deploy --env production` refuse de s'exécuter sans
  `--yes`, et la production n'est le défaut de rien. `restore --env production`
  exige `--allow-production` **et** `--confirm <slug>` ; une base où la boutique
  a déjà écrit exige `--overwrite` en plus.

Deux commandes s'ajoutent à celles du plan initial, parce que l'ADR 0005 les
appelle sans les nommer :

```bash
shopctl backup keygen            # la clé, écrite une fois, jamais affichée
shopctl backup prune             # la politique de conservation, appliquée
```

### 5.6 bis Droits des personnes

```bash
shopctl privacy export --env production --email <adresse>
shopctl privacy anonymize --env production --email <adresse> --confirm <slug>
```

Deux droits du RGPD s'exercent contre la base de la boutique : l'accès et la
portabilité (articles 15 et 20), l'effacement (article 17). Le second entre en
conflit avec les dix ans de conservation qu'impose le Code de commerce à une
commande payée, et c'est ce conflit qui donne sa forme à la commande.

- [x] **Un effacement est une anonymisation.** Les montants, la TVA, les dates
  et l'identifiant public d'une commande restent ; l'identité est remplacée.
  Le pseudonyme est tiré au hasard, une valeur par ligne, et rien ne conserve
  la correspondance — un condensat de l'adresse se réidentifie par énumération.
  La seule ligne supprimée est un jeton d'accès invité, qui ouvre encore la
  page d'une commande anonymisée.
- [x] **L'export est en clair, en JSON, et destiné à la personne.** C'est le
  format que l'article 20 demande. Il ne porte ni jeton, ni identité d'opérateur
  de la boutique : un export est une divulgation.
- [x] **La carte des colonnes personnelles est déclarée et gatée** ; la
  découverte des lignes est dérivée des clés étrangères. Voir
  [ADR 0017](architecture/decisions/0017-effacement-et-portabilite.md).

### 5.7 Gestion du socle et de la flotte

```bash
shopctl core status
shopctl core upgrade --to v1.1.0
shopctl fleet status
shopctl fleet verify
shopctl fleet upgrade --to v1.1.0 --open-pr
shopctl fleet report --format json
```

Livrées au jalon 9. La flotte est déclarée dans un `fleet.json` de l'espace de
travail de l'agence — jamais découverte par balayage — et une mise à niveau
fusionne un tag sur une branche puis ouvre une pull request : elle ne déploie
rien ([ADR 0016](architecture/decisions/0016-registre-et-mise-a-niveau-de-la-flotte.md)).
Côté socle, `npm run check:release` tient d'accord la version, les manifestes
témoins et les notes de migration, et le workflow `Release` pose le tag après la
suite complète.

## 6. Jalons détaillés

### Jalon 0 — Baseline reproductible

Durée indicative : 2 jours.

#### Livrables

- [x] fork privé de Minshop (`DamienGR/minshop-platform`, visibilité privée
  confirmée le 2026-08-28) ;
- [x] référence upstream enregistrée ;
- [x] versions Node et npm imposées (`engines` racine et `mcp/`,
  `engine-strict`, `.nvmrc` lu par la CI, `npm run check:toolchain`) ;
- [x] lockfiles conservés pour l'application et le Worker MCP ;
- [x] CI minimale héritée de Minshop ;
- [x] inventaire des dépendances et fonctionnalités
  ([`docs/architecture/baseline-inventory.md`](architecture/baseline-inventory.md)) ;
- [x] premiers ADR dans `docs/architecture/decisions/`.

ADR initiaux :

- [x] modèle d'isolation ;
- [x] propriété des comptes ;
- [x] versionnement du socle ;
- [x] localisation des données ;
- [x] stratégie de sauvegarde ;
- [x] politique des migrations ;
- [x] périmètre fonctionnel de l'offre.

#### Tests

- [x] `npm ci` avec Node 22 ;
- [x] contrôles composant `npm run verify` ;
- [x] `npm run build` ;
- [x] `npx wrangler deploy --dry-run` pour le storefront
  (`npm run check:deploy`, inclus dans `npm run verify`).

Ajouter :

- [x] scan de secrets (`npm run check:secrets`) ;
- [x] audit npm des dépendances racine et MCP sans vulnérabilité connue ;
- [x] contrôle de la taille du bundle (budgets Worker et JS client dans
  `scripts/check-deploy.mjs`) ;
- [x] construction depuis un clone vierge (`npm run check:clean-clone`, job CI
  dédié).

#### Critère de sortie

- [ ] Le fork non personnalisé se construit, passe les tests Minshop et peut être
  déployé dans un compte Cloudflare de test.

État : la construction et la déployabilité sont vérifiées automatiquement
(`npm run verify` et le job « Build from a clean clone » couvrent `npm ci`, le
build, le dry run de déploiement, les budgets de taille et le scan de secrets).
Des deux points qui restaient ouverts, un seul subsiste :

- [x] **un déploiement réel dans un compte Cloudflare de test**, effectué le
  2026-08-29 sur l'instance `minshop-test`, vérifié puis détruit. Voir
  « Déploiement de validation » ci-dessous ;
- [ ] **la fiabilité de l'intégration D1 en CI n'est pas encore établie**. La
  mitigation est appliquée ; il reste à l'observer sur la durée. Voir « Défaut de
  baseline connu » ci-dessous.

#### Déploiement de validation sur l'instance `minshop-test`

`scripts/provision-cf.sh minshop-test` a produit une instance complète sur un
compte Cloudflare personnel, en plan gratuit, sans intervention manuelle :

| Ressource | Vérification |
| --- | --- |
| Worker `minshop-test` | déployé ; `/` redirige vers `/admin/setup`, qui répond 200 |
| D1 `minshop-test-db` | 40 migrations sur 40 appliquées, région WEUR |
| R2 | `minshop-test-images` et `minshop-test-files` créés |
| KV | `minshop-test-session` auto-provisionné par l'adaptateur, sous le nom qu'attend `destroy-cf.sh` |
| Secrets | `AUTH_SECRET` et `SECRETS_KEK` posés |
| Bindings déployés | `DB`, `BUCKET`, `FILES`, `SESSION`, les trois rate limiters, `ASSETS` |
| Cron | `*/5 * * * *` enregistré |
| Observabilité | logs et traces actifs, échantillonnage à 100 % |

`scripts/destroy-cf.sh minshop-test` a ensuite tout retiré du compte : Worker,
base D1, les deux buckets et le namespace KV. Le fichier de métadonnées de
l'instance a été supprimé, ce que le script ne fait que si le bucket de fichiers
privés a bien pu être détruit.

Un défaut du script a été trouvé à cette occasion. `wrangler d1 create` et
`wrangler r2 bucket create` proposent désormais d'inscrire eux-mêmes le binding
créé dans le fichier de configuration, avec « oui » par défaut dès qu'un
terminal répond. La sauvegarde de `wrangler.jsonc` était prise à l'étape [3/5],
donc après les créations : elle capturait une configuration déjà modifiée, que
le `trap` de sortie restaurait ensuite fidèlement. Le `wrangler.jsonc` committé,
celui que lisent le bouton « Deploy to Cloudflare » et `astro dev`, s'est
retrouvé avec deux buckets d'instance en trop. Le déploiement, lui, n'a jamais
été affecté : l'étape [5/5] part de la configuration rendue depuis
`wrangler.template.jsonc`, et le Worker a bien reçu les seuls bindings attendus.
Corrigé par [PR #10](https://github.com/DamienGR/minshop-platform/pull/10) :
sauvegarde déplacée avant le premier appel distant, et `--update-config=false`
sur les trois créations pour refuser la proposition à la source.

#### Défaut de baseline connu — intégration D1 instable en CI

`npm run verify` passe en local et échouait une fois sur deux dans GitHub
Actions, toujours au même endroit : la requête qui suit le POST de purge de
cache (`assert_cache_control /product/sample-tee`,
`test/integration/d1-integration.sh:376`) n'atteint jamais le Worker et reçoit
un HTTP 500 dont le corps est `Error: Network connection lost.` levé par
l'entry worker de miniflare.

Cinq échecs et deux passages sur les versions d'origine, dont un échec et un
passage sur **deux commits dont le code est identique** (seule la documentation
change entre eux) : la panne est intermittente, avec un taux d'échec élevé. Elle
est présente sur `main` (`27334e0`) avant tout travail du jalon 0, donc
indépendante de celui-ci.

##### Mitigation appliquée

Un garde-fou existait déjà pour la même classe de panne — `assert_cache_control`
réessaie lorsque curl n'obtient aucune réponse — mais il ne couvrait pas ce cas,
où miniflare répond : la panne de transport arrive habillée en échange HTTP
complet, `curl_rc` reste à 0 et le retry ne partait jamais.

Le retry couvre désormais ce cas, reconnu à sa signature exacte : HTTP 500 dont
le corps porte à la fois `Error: Network connection lost.` et
`core/entry.worker.js`. Une 500 produite par le Worker lui-même ne correspond à
aucun des deux marqueurs et échoue toujours au premier essai — aucune assertion
n'est désactivée, et le compromis retenu en `c964bf7` (ne jamais réessayer un
échange complété) est conservé partout ailleurs. Après trois tentatives, l'échec
nomme la coupure au lieu d'un `cache-control` vide.

##### Deux causes possibles, non départagées

La montée « minor-and-patch » (#1) avait fait passer wrangler de 4.118 à 4.125,
donc le miniflare embarqué de la série 4 à la série 5. Les deux exécutions
vertes qui ont suivi sont **antérieures** à la mitigation : elles peuvent
s'expliquer par cette montée, ou par le hasard sur une panne intermittente. La
mitigation supprime une classe de panne prouvée ; elle ne prouve pas à elle
seule que la panne a disparu.

Exécutions de `verify` sur `main` :

| Commit | Résultat |
| --- | --- |
| `b169b03` | échec |
| `27334e0` | échec |
| `a3e1c1f` | vert — wrangler 4.125 / miniflare 5 |
| `deaf9de` | vert |
| `01e992f` | annulé |
| `e7c1526` | vert — première exécution avec la mitigation |
| `40ab093` | vert |
| `c1a066d` | vert |
| `10e53b2` | annulé (poussée suivante arrivée par-dessus) |
| `ea1d870` | vert |
| `0d2bc65` | échec |

La panne n'a pas disparu pour autant. Le 2026-08-29 elle s'est reproduite trois
fois au même endroit, mitigation comprise : sur la branche de la
[PR #9](https://github.com/DamienGR/minshop-platform/pull/9)
([run 33270596059](https://github.com/DamienGR/minshop-platform/actions/runs/33270596059)),
sur `main` en `0d2bc65`
([run 33275634908](https://github.com/DamienGR/minshop-platform/actions/runs/33275634908)),
puis sur la branche de la [PR #12](https://github.com/DamienGR/minshop-platform/pull/12)
([run 33276600401](https://github.com/DamienGR/minshop-platform/actions/runs/33276600401)),
avec la même sortie :

```
(retrying GET /product/sample-tee — miniflare dropped the connection, HTTP 500)
(retrying GET /product/sample-tee — curl exit 7, no response)
D1 integration failed: GET /product/sample-tee — no response after 3 attempts (curl exit 7).
```

L'échec de `0d2bc65` remet le compteur à zéro, après quatre exécutions vertes
accumulées depuis la mitigation.

La série en cours repart de `4cb945a`, première exécution avec la relance à
quatre essais et le second runner. La table s'arrête là volontairement : au-delà
le compte se lit dans les exécutions du workflow `Verify` sur `main`, et
recopier ici une ligne par fusion produirait surtout des mises à jour oubliées.
Ce qui mérite d'être consigné, c'est un échec, parce qu'il remet le compteur à
zéro et qu'il serait alors d'une nature nouvelle : quatre tentatives et un
runner neuf n'ont plus rien de commun avec la panne décrite ci-dessus.

##### Cause identifiée

Le retry part bien sur la 500 de miniflare, puis les deux tentatives suivantes
n'obtiennent rien : `curl exit 7`, le port n'écoute plus. Ce n'est donc pas une
connexion qui tombe, c'est `wrangler dev` qui meurt. Les trois journaux se
terminent à l'identique, juste après le POST de purge signé invalide :

```
[wrangler:info] POST /api/internal/cache-purge 401 Unauthorized (3ms)

✘ [ERROR]

If you think this is a bug then please create an issue at .../workers-sdk/issues/new/choose
🪵  Logs were written to "/home/runner/.config/.wrangler/logs/wrangler-….log"
```

C'est
[cloudflare/workers-sdk#15317](https://github.com/cloudflare/workers-sdk/issues/15317),
régression de [#4562](https://github.com/cloudflare/workers-sdk/issues/4562)
apparue avec wrangler 4.125 : sous contention, le proxy de développement perd
une connexion en cours de réponse ; wrangler remonte l'incident en
« Error inside ProxyWorker » **fatal**, et le message affiché est vide parce que
l'erreur sérialisée à travers la frontière du worker ne peut pas être
reconstruite en `Error`. La session entière tombe.

Cela explique la chronologie complète. Avant 4.125, l'incident se manifestait en
500 rendue par l'entry worker, serveur toujours debout : le retry de `e7c1526`
aurait suffi. Depuis 4.125, le même incident tue la session, et aucun retry sur
la requête ne peut plus rien puisqu'il n'y a plus rien en face. La montée à
4.127.1 ne change pas ce comportement, ce que l'échec de la
[PR #12](https://github.com/DamienGR/minshop-platform/pull/12) a confirmé.

##### Mitigation retenue

La panne est sous le plancher du dépôt et le correctif appartient à l'amont. Ce
qui est à notre portée est de ne pas transformer une session de développement
morte en échec de certification :

- `d1-integration.sh` distingue désormais cette mort du reste et sort en **75**,
  code réservé à ce seul cas ; une assertion en échec sort toujours en 1 ;
- `run-d1-integration.sh` relance la suite jusqu'à **quatre fois**, et
  uniquement sur 75. Une assertion en échec n'est jamais rejouée : une porte qui
  rejoue les vraies régressions n'est plus une porte ;
- la CI exécute `verify` sur un **second runner** quand le premier n'a pas
  abouti, parce que la panne se répète sur une même machine et pas sur une
  autre. Le workflow `Release` fait de même depuis qu'il a été pris à son
  propre piège : il exécutait la suite **une seule fois**, et la première
  publication de la v0.2.0 est morte sur `wrangler dev died on all 4 runs` —
  cinq pour cent de chance de perdre une publication qui n'avait rien prouvé
  sur le commit. Une porte qui ne survit pas au défaut que le dépôt documente
  n'est pas une porte, c'est un tirage ;
- le journal de débogage de wrangler est écrit dans le répertoire d'état et
  affiché à la mort, au lieu de rester dans `~/.config/.wrangler/logs` que
  personne n'archive. C'est là que se trouve la trace que le `✘ [ERROR]` vide
  ne montre pas ;
- `X_LOCAL_EXPLORER=false` rejoint `X_LOCAL_OBSERVABILITY=false` : un service
  interactif de moins attaché au proxy de développement, inutile dans une porte
  sans opérateur.

##### Une cause voisine, longtemps comptée comme la même

La porte se liait à un port fixe (`8791`). Deux exécutions sur une même machine
entraient donc en collision : la seconde ne pouvait pas se lier, `wrangler dev`
mourait au démarrage, et la mort d'une session est précisément ce que le
wrapper rejoue — quatre fois, sur un port toujours occupé, avant de conclure
« la session est morte aux quatre tentatives ». Le diagnostic affiché nommait
`cloudflare/workers-sdk#15317`, qui n'y était pour rien.

Le cas est devenu ordinaire au jalon 2 : vérifier le socle et une boutique
générée, c'est exécuter la même porte deux fois côte à côte.

Le correctif a demandé deux essais, et les deux méritent d'être notés parce que
le premier avait l'air suffisant. Chercher un port libre puis le passer à
wrangler **ne suffit pas** : la sonde doit refermer la socket avant que wrangler
puisse s'y lier, et deux exécutions lancées ensemble reçoivent le même port.
Ce n'est pas théorique — c'est arrivé au premier essai en parallèle. Seule une
liaison unique, dans le processus qui garde la socket, ferme la fenêtre : d'où
`--port 0`, le noyau attribuant à la liaison, et la suite relit le port dans la
ligne « Ready on » de wrangler.

Le même problème s'est présenté une seconde fois à trois exécutions
simultanées : wrangler ouvre **aussi** un port de devtools, fixe par défaut, qui
collisionnait à son tour une fois le port applicatif réglé. `--inspector-port 0`
le règle, et une porte sans opérateur n'a de toute façon pas de devtools à
attacher.

Enfin, un échec de liaison est reconnu à sa signature, cite ce que wrangler a
écrit, et **n'est pas rejoué** — une seconde tentative se heurterait au même
occupant. Cela compte pour le critère de clôture ci-dessous : une collision de
port comptée comme une session morte fausse la mesure qu'il demande.

Vérification : trois exécutions concurrentes de la porte passent toutes les
trois ; avant le correctif, la première collision arrivait dès deux.

##### Mesurer au lieu d'attendre

Accumuler dix exécutions vertes une fusion à la fois prend des semaines.
`.github/workflows/d1-flake-probe.yml` exécute la porte dix fois en parallèle,
sur demande ou sur une branche `flake-probe/**`, et distingue les trois issues :
succès, session morte, assertion en échec. Le mode `raw` mesure la panne, le
mode `wrapped` exécute ce que la CI exécute. Une sonde donne en quelques minutes
ce que le compteur donne en semaines.

Ce que les sondes ont établi, et qui a dicté toutes les décisions ci-dessus :

| Mesure | Résultat |
| --- | --- |
| suite brute, 20 exécutions | 5 sessions mortes, aucune assertion en échec |
| wrapper à 3 tentatives, 30 exécutions | 3 échecs, soit 10 % |
| wrapper à 8 tentatives, 20 exécutions | 1 échec, soit 5 % |

Deux enseignements. D'abord les tentatives ne sont pas indépendantes : un runner
se range dans l'une de deux catégories, celui qui récupère et le fait toujours
tôt (toutes les récupérations observées sont tombées aux tentatives 2, 3 ou 4),
et celui qui meurt à chaque essai, y compris huit fois de suite. L'arithmétique
en p^n ne s'applique pas. Ensuite, relancer sur place plafonne à 5 % : aucun
nombre de tentatives sur une machine qui ne récupère jamais ne fabrique un
passage. D'où le second runner, seul tirage réellement neuf, qui ramène le
résidu attendu autour d'une exécution sur quatre cents.

- [ ] Rendre l'intégration D1 fiable en CI. **Critère de clôture : dix
  exécutions vertes consécutives de `verify` sur `main`**, mitigation comprise.
  Avec un taux d'échec historique proche d'une fois sur deux, dix passages
  consécutifs ramènent sous 0,1 % la probabilité de conclure à tort ; sans seuil
  chiffré, la case ne peut pas être fermée objectivement. Tant que l'intégration
  échoue par intermittence, elle ne peut pas servir de porte de certification
  pour une boutique, et le critère de sortie du jalon 0 n'est pas atteint.

Le diagnostic initial et les exécutions comparées sont consignés sur
[PR #1](https://github.com/DamienGR/minshop-platform/pull/1) ; le correctif et
son raisonnement sur
[PR #7](https://github.com/DamienGR/minshop-platform/pull/7).

### Jalon 1 — Fondations multi-client

Durée indicative : 3 à 4 jours.

#### Livrables

- [x] schéma de manifeste (`scripts/manifest-schema.mjs`, publié en
  `schemas/client-1.schema.json`) ;
- [x] conventions de nommage ;
- [x] séparation des fichiers cœur/client/générés
  (`scripts/path-ownership.mjs`) ;
- [x] fixtures `pilot-fr` et `canary-minimal` — au niveau du manifeste ; leur
  catalogue arrive au jalon 4 et le thème du pilote au jalon 5 (§2.3) ;
- [x] règles `CODEOWNERS` ;
- [x] test de politique des chemins.

#### Tests

- [x] manifeste valide ;
- [x] champ inconnu refusé ;
- [x] slug dangereux refusé ;
- [x] nom réservé refusé ;
- [x] doublon de ressource détecté ;
- [x] matrice de build pour les deux boutiques ;
- [x] thème A jamais chargé par B ;
- [x] aucun identifiant de ressource partagé.

#### Critère de sortie

- [x] Deux boutiques différentes se construisent depuis le même socle sans
  condition client codée en dur dans le cœur métier.

#### État

Tout ce qu'une boutique a de particulier vient de son manifeste. Le lecteur
(`scripts/manifest-yaml.mjs`) est écrit à la main et sans dépendance, non par
goût de l'exercice mais parce qu'il doit **refuser** ce qu'il ne comprend pas :
un lecteur YAML complet résout `market: NO` en booléen faux et déplie des
ancres en valeurs que personne n'a tapées. Sur un fichier dont les valeurs
deviennent des noms de ressources dans un compte Cloudflare, « l'analyseur a
été malin » est le mode de défaillance à supprimer par construction.

Les noms de ressources sont **dérivés** du nom du Worker, jamais configurés
séparément. C'est ce qui garantit que `<workerName>*` est l'empreinte complète
d'une boutique, donc que `destroy-cf.sh` la retire entièrement. Et
`detectFleetCollisions` refuse que deux manifestes revendiquent le même
identifiant : rien à l'exécution ne sépare les données de deux boutiques
(ADR 0001), donc un nom de base D1 dupliqué est à un provisioning près de faire
atterrir les commandes d'une boutique chez une autre. Il n'y a pas de garde-fou
applicatif derrière ; ce sont les noms qu'il faut tenir.

Les deux boutiques témoins diffèrent là où le cœur est censé commuter — thème,
promotions, livraison, facturation. Deux fixtures d'accord sur tout auraient
passé tous les contrôles ci-dessus sans rien prouver. La matrice CI « Build
shop » découvre les boutiques dans l'arbre plutôt que dans une liste, comme la
matrice des thèmes, et rend la configuration Wrangler depuis
`wrangler.template.jsonc` — le même gabarit que `provision-cf.sh` — pour qu'une
construction témoin et un provisionnement réel ne puissent pas diverger sur les
bindings.

Le critère de sortie a deux moitiés, et une construction verte ne dit rien de
la seconde : deux boutiques peuvent se construire parfaitement pendant que le
cœur nomme l'une d'elles, et la condition ne se révèle alors qu'à la troisième
boutique, en production. `npm run config:validate` inspecte donc les fichiers du
cœur à la recherche des valeurs qu'une boutique choisit librement — slug, nom
affiché, nom de Worker, domaine, expéditeur — et échoue sur une occurrence ; pas
sur celles qu'il doit connaître (`EUR`, `eu`), qui apparaîtraient partout sans
rien signifier. Le contrôle a trouvé une fuite dès sa première exécution, dans
un commentaire de son propre module.

Vérification locale : `node scripts/prepare-client.mjs <slug>` puis
`THEME=<thème> npm run verify:theme` passe pour les deux boutiques, et
`check-built-css` confirme à chaque fois que les deux thèmes inactifs sont
absents de la feuille construite — c'est la forme exécutable de « thème A jamais
chargé par B ».

### Jalon 2 — Générateur de boutique

Durée indicative : 3 à 5 jours.

#### Livrables

- [x] package CLI (`shopctl/`, livré par le socle et versionné avec lui) ;
- [x] `shopctl new` ;
- [x] `shopctl doctor` ;
- [x] `shopctl config validate` ;
- [x] initialisation Git et remotes ;
- [x] génération du manifeste et du thème ;
- [x] rapport de création, humain et `--json`.

#### Tests

- [x] snapshots du squelette ;
- [x] chemin contenant des espaces ;
- [x] répertoire non vide refusé ;
- [x] tag de socle inexistant ;
- [x] ref qui n'est pas un tag refusé ;
- [x] fonctionnement sans installation avec `--no-install` ;
- [x] aucun secret ou identifiant de test copié ;
- [x] résultat déterministe ;
- [x] boutique générée immédiatement constructible.

#### Critère de sortie

- [x] `shopctl new test-client`, suivi de `npm ci` et `npm run verify` dans
  `shop-test-client`, réussit sans modification manuelle.

#### État

Deux propriétés portent le reste.

**Le manifeste est validé avant le clone.** Toutes les valeurs qu'une boutique
choisit tiennent sur la ligne de commande, et elles passent le validateur du
jalon 1 — le même que la CI — avant qu'un seul octet ne soit écrit. Une valeur
inutilisable coûte un message ; elle ne laisse pas derrière elle un répertoire,
un historique Git et une porte rouge à comprendre.

**Un ref qui n'est pas un tag `v<semver>` est refusé, avant le clone.** C'est le
contrôle qui applique l'ADR 0003 au seul endroit où il peut encore l'être : une
branche se clone parfaitement, et une boutique installée sur `main` ne le
découvrirait qu'à la première mise à niveau, sans version de référence à
laquelle revenir.

Rien n'est supprimé du clone, contrairement à `create-minshop` qui retire
l'historique amont et son propre paquet. Ce sont deux outils pour deux
finalités : le générateur public produit une boutique autonome, `shopctl new`
produit une boutique qui recevra des tags du socle par merge pendant toute la
durée du contrat. Chaque fichier retiré à la création serait un conflit à
re-résoudre à chaque mise à niveau qui y touche.

La CLI **enveloppe** les portes plutôt que de les réimplémenter, et la
vérification minimale de `new` appelle les scripts que la **boutique**
transporte, pas ceux du socle hôte : une boutique doit passer la porte que sa
propre version du socle définit, sinon une mise à niveau serait validée par la
version qu'elle n'a pas encore fusionnée. Le test
« relays the gate's own report » compare la sortie de
`shopctl config validate --json` à celle de `scripts/check-manifest.mjs --json`,
ce qui rend la divergence impossible plutôt qu'improbable.

Le critère de sortie a trouvé un défaut que rien d'autre n'aurait trouvé. La
suite de tests est de propriété `core` : elle est donc **livrée dans chaque
boutique** et s'y exécute telle quelle. Quatre de ses assertions supposaient que
l'arbre courant est le socle — « exactement deux boutiques », « `repository`
vaut `core` », « le premier manifeste découvert est une fixture ». Toutes
passaient ici et échouaient dans la première boutique générée, c'est-à-dire chez
le client, sur un `npm run verify` qui aurait eu l'air d'être de sa faute. Elles
affirment désormais ce qu'elles voulaient dire — les deux témoins sont présents
et passent — et non le décompte de l'arbre.

Le contrôle de neutralité du cœur en a trouvé un second, du même genre : ce
plan et le read-me écrivent `shopctl new acme`, et la porte échoue sur tout
fichier du cœur contenant le slug d'une boutique. Le premier client nommé `acme`
aurait vu échouer un fichier auquel il n'a jamais touché. Les noms que la
documentation emploie — `acme`, `example` — sont donc réservés comme la RFC 2606
réserve `example.com`, et le cœur n'écrit plus d'exemple de slug plausible.

La mesure a montré que le piège dépassait les exemples de documentation. Un nom
de commerçant ordinaire passe sans une seule fuite ; ce qui restait pris, c'est
le **vocabulaire du socle** — `check`, `mcp`, `products`, `clean-clone` — que le
cœur écrit dans ses propres workflows et sa propre prose. `RESERVED_SLUGS`
couvre désormais les préfixes de routes publiques, **dérivés de `src/pages/` par
un test** plutôt que recopiés à la main : une route ajoutée sans réserver son
nom fait échouer la suite, au lieu de libérer le nom en silence.

Cette liste ne pourra jamais être complète — la porte se déclenche aussi sur de
l'anglais ordinaire que le cœur emploie —, et c'est ce qui rend le second
correctif plus important que le premier. `shopctl new` lisait un échec de porte
et concluait « c'est un bug du cœur, pas une mauvaise option ». Pour une
collision de neutralité sur le slug de la boutique elle-même, c'est exactement
l'inverse : le cœur a raison, le nom est mauvais. La commande lit maintenant le
rapport JSON de la porte, distingue les deux cas, nomme les fichiers en cause,
dit de choisir un autre slug et **ne garde rien**. Réserver les noms connus ne
fait qu'avancer l'échec avant le clone.

La première exécution du job CI a trouvé le troisième cas de la même famille,
cette fois dans `new` lui-même : le workflow posait l'identité Git en local dans
le checkout, la boutique est un autre dépôt, et l'échec sortait sous la forme
d'un `git commit exited with status 128` après un clone de 540 fichiers. Les
deux moitiés sont corrigées — le contrôle a lieu **avant** le clone, et il
interroge `git var GIT_AUTHOR_IDENT`, c'est-à-dire la résolution de git
elle-même (config, variables `GIT_AUTHOR_*`, auto-détection). Relire `user.name`
aurait déclaré cassé un runner qui marche, et l'inverse.

Vérification locale : `shopctl new test-client --core v0.1.0`, puis `npm ci`,
`npm ci --prefix mcp` et `npm run verify` dans `shop-test-client`, sans aucune
modification manuelle. En CI, le job « Generated shop » refait la création et
rejoue les portes déterministes de la boutique ; l'intégration D1 et le
`mcp:check` n'y sont pas rejoués, parce qu'ils portent sur un cœur identique à
l'octet près et que le job `verify` les couvre déjà.

### Jalon 3 — Socle français

Durée indicative : 5 à 8 jours.

#### Livrables

- [x] dictionnaires de traduction typés ;
- [x] storefront français ;
- [x] erreurs françaises ;
- [x] e-mails français ;
- [x] décision concernant la traduction de l'admin ;
- [x] `lang="fr"` ;
- [x] formats `fr-FR` ;
- [x] fuseau `Europe/Paris` ;
- [x] checkout Stripe français ;
- [x] pages légales brouillon ;
- [x] version des CGV enregistrée avec la commande.

#### Décision TVA et facturation

Une étude courte doit comparer puis figer :

- [x] prix TTC enregistrés par Minshop ;
- [x] taux par produit ou taux unique ;
- [x] Stripe Tax activé ou désactivé ;
- [x] ventilation de TVA enregistrée avec la commande ;
- [x] reçu Stripe ou véritable facture ;
- [x] génération et numérotation des factures ;
- [x] export destiné à la comptabilité.

Les sept réponses sont figées par
l'[ADR 0010](architecture/decisions/0010-tva-facturation-et-consentement.md),
avec les alternatives écartées : TTC, taux unique par boutique en points de
base, Stripe Tax désactivé, ventilation dans deux colonnes propres, reçu et non
facture au pilote, numérotation différée, et l'export de commandes existant
augmenté plutôt qu'un second export comptable.

Cette décision doit être validée par un comptable ou conseil compétent avant la
commercialisation.

- [ ] Obtenir et consigner cette validation externe.

#### Tests

- [x] format `1 234,56 €` ;
- [x] dates françaises ;
- [x] arrondis de panier ;
- [ ] remises ;
- [x] taux de TVA retenus ;
- [x] accents et Unicode ;
- [x] chaînes manquantes détectées à la compilation ;
- [x] e-mails en français ;
- [x] CGV non publiées par défaut ;
- [x] paiement bloqué sans acceptation ;
- [x] version des CGV capturée ;
- [x] checkout Stripe affiché en français.

#### Critère de sortie

- [ ] Le modèle français de prix, TVA, facturation et consentement est documenté,
  implémenté et validé.

Documenté et implémenté : oui. **Validé : non**, et c'est la validation externe
ci-dessus qui manque. Le critère reste donc ouvert, comme la condition de
déploiement du §9 qu'il alimente.

#### État

Trois propriétés portent le reste.

**La locale est une constante de compilation, pas un réglage.** `client.locale`
n'accepte qu'une valeur au manifeste et l'élargir est une décision de version de
schéma (§4) ; le code dit maintenant la même chose. `features/i18n/locale.ts`
est une feuille sans import — c'est ce qui permet à `money.ts`, qui se documente
comme dépendance-zéro pour rester utilisable depuis du code pur, de formater en
`fr-FR` sans rien perdre. `<html lang>` en est dérivé plutôt que saisi une
seconde fois.

**Une chaîne manquante est une erreur de compilation.** `MessageKey` est dérivé
du catalogue français lui-même, donc `t('clé.inexistante')` ne compile pas et un
second catalogue déclaré `LocaleCatalog` ne peut pas omettre une clé.
`test/i18n/` compile deux fixtures cassées exprès pour le prouver, et un
troisième cas valide pour que l'échec ne vienne pas simplement d'un import
irrésolu — un garde-fou que personne n'a vu échouer ne prouve rien. Ce que le
compilateur ne voit pas, `messages.test.ts` le vérifie : apostrophe
typographique, espace fine insécable avant `? ! ; :`, accents intacts. Les
assertions de format épellent les points de code (U+202F, U+00A0) plutôt que
d'afficher `1 234,56 €`, parce qu'un copier-coller transforme ces deux
caractères en espaces ordinaires sans que la diff le montre.

**Une seule prédicat décide de l'acceptation des CGV.** La case s'affiche et le
serveur refuse exactement quand la page des CGV est publiée. Deux prédicats
auraient fini par diverger, et les deux façons de diverger sont mauvaises : un
formulaire qui demande un accord que personne n'enregistre, ou un serveur qui
refuse une commande que la page ne permettait pas d'accepter.

La frontière de traduction n'est pas « admin / storefront » mais « qui lit »
([ADR 0011](architecture/decisions/0011-langue-de-l-administration.md)).
L'administration reste en anglais au pilote — c'est l'agence qui exploite
(ADR 0002) —, `AdminLayout` garde donc `lang="en"` délibérément (décision
remplacée au jalon 10 par l'[ADR 0018](architecture/decisions/0018-administration-en-francais.md),
qui passe toute l'administration en français), et
`/payment-setup`, atteignable depuis le panier, est en français tout en nommant
en anglais les écrans qui portent ces noms. Les montants et les dates restent
formatés en `fr-FR` partout, admin comprise : une date au format américain dans
un back-office français est une erreur d'exploitation, pas une question de
langue.

Le checkout hébergé Stripe a demandé une correction que rien n'aurait signalée :
c'est le seul écran de l'achat que la boutique ne rend pas, et sa `locale` valait
`auto`, c'est-à-dire le navigateur. Un acheteur dont le navigateur demande de
l'anglais voyait un formulaire de paiement anglais au milieu d'une boutique, de
prix et de CGV français. L'énumération de Stripe est au niveau de la langue, pas
du tag BCP 47, donc la correspondance vit dans l'adaptateur.

Le consentement voyage sur la réservation, et le taux de TVA avec lui. C'est la
seule ligne qui enjambe les deux moitiés d'un achat : l'accord est donné dans la
requête de commande, l'ordre est écrit minutes plus tard par un règlement qui
n'a jamais vu l'acheteur. L'alternative — faire transiter les deux champs par
les métadonnées de chaque canal — offrait quatre occasions de perdre exactement
ce dont dépendent un litige et un contrôle. Le règlement lit la réservation une
fois et appelle `vatIncludedCents()`, plutôt qu'une copie SQL de la même
arithmétique qui finirait par en diverger.

Le refus a lieu **avant** la réservation de stock, et la porte D1 l'affirme sur
le stock plutôt que sur la route : une commande qui ne peut pas aboutir
légalement ne doit pas retirer d'inventaire de l'étagère, quel que soit
l'endroit où le contrôle finira par vivre.

Le balayage de fin de jalon a trouvé ce que la traduction page par page ne
pouvait pas trouver : les messages qui ne vivent dans aucun gabarit. Huit
erreurs partent en redirection depuis `/api/cart` et `/api/checkout` vers
`/cart` ou vers la fiche produit, qui les rendent telles quelles — « Please
choose a option. » restait donc affiché en français au moment le plus coûteux du
parcours. Les noms de pays étaient dans le même cas : `Intl.DisplayNames` était
appelé en anglais alors que ses libellés atteignent l'acheteur, dans le
sélecteur de destination et dans le message qui nomme le pays non desservi. La
leçon vaut au-delà de ce jalon : une chaîne visible n'est pas forcément dans un
fichier de vue.

Deux limites, nommées plutôt qu'implicites.

Les rails qui passent par `/checkout` avant de payer — Lightning, OpenNode et
la démonstration, quand la livraison s'applique — demandent l'acceptation sur
cette page, et non au panier. Un acheteur qui a coché au panier recoche donc à
l'étape finale. Stripe, le rail du pilote, réserve directement et ne coche
qu'une fois. Reporter la case du panier vers `/checkout` par un paramètre
d'URL pré-cocherait une case de consentement, ce qui est précisément ce qu'il
ne faut pas faire.

Le test « remises » reste ouvert. Les codes promotionnels sont appliqués par
Stripe et reviennent dans `discount_cents` ; la ventilation de TVA est bien
prise sur le montant réellement payé, donc après remise, mais aucun test ne
l'exerce contre un code promotionnel réel — ce qui demande une clé Stripe et
appartient au jalon 7.

Deux imports `t` sont signalés inutilisés par `astro check`, qui arrête son
analyse du frontmatter au premier `return` de premier niveau. Ils sont utilisés ;
`checkout.astro` porte le même symptôme sur un symbole antérieur à ce jalon.

Vérification locale : `npm run verify` complet, la porte D1 comprise, qui rejoue
le brouillon des CGV livré par la migration 0040, sa publication, le refus, le
non-mouvement de stock, l'acceptation, et le taux recopié sur la réservation.

### Jalon 4 — Import de catalogue

Durée indicative : 3 à 4 jours.

#### Livrables

- [x] format CSV contractuel ;
- [x] schéma et validateur ;
- [x] dry-run ;
- [x] upsert idempotent par SKU ;
- [x] import d'images ;
- [x] optimisation d'images — voir l'État, qui nomme ce qui est fait et ce qui
  est délégué ;
- [x] rapport d'import ;
- [x] catalogue témoin de vingt produits.

#### Tests

- [x] SKU manquant ;
- [x] SKU dupliqué ;
- [x] prix invalide ;
- [x] stock non entier ;
- [x] variante incohérente ;
- [x] catégorie inconnue ;
- [x] image absente ou trop lourde ;
- [x] faux type MIME ;
- [x] Markdown hostile ;
- [x] réimport sans doublon ;
- [x] mise à jour d'un produit ;
- [x] interruption et reprise ;
- [x] import de 100 produits.

#### Critère de sortie

- [x] Le catalogue peut être reconstruit intégralement à partir du CSV et des
  médias sources.

Vérifié, pas affirmé : `npm run test:catalog` applique les migrations du dépôt à
une base vide, y importe le catalogue témoin, et relit les vingt produits, leurs
neuf variantes, leurs quatre catégories et leurs huit médias. C'est la
reconstruction intégrale, exécutée à chaque commit.

#### État

Une décision porte tout le reste, et elle est figée par
l'[ADR 0012](architecture/decisions/0012-identite-du-catalogue-importe.md) :
**l'identité est la référence, et rien d'autre**. `products.sku` arrive avec la migration 0042 — les variantes en
avaient une depuis 0017, parce qu'une variante *est* l'unité d'inventaire ; un
produit simple n'avait nulle part où mettre la sienne. Le slug ne pouvait pas
tenir ce rôle : il bouge dès qu'on corrige un nom, et l'identifiant de ligne est
une invention de la boutique, absente du fichier que le commerçant maintient.

De cette décision découlent les deux propriétés que le plan demandait
séparément. **L'idempotence** n'est pas « réécrire les mêmes valeurs » mais
« n'avoir rien à écrire » : le second import du catalogue témoin produit un plan
vide — zéro instruction, zéro envoi — et le test l'affirme sur ce nombre-là.
**La reprise** ne tient aucun journal. Une exécution interrompue laisse un état
que la suivante lit, et le plan calculé depuis cet état *est* le reste à faire.
Le test coupe le premier import après quarante instructions et vérifie que la
reprise atterrit sur exactement le catalogue d'un import ininterrompu. Un
journal aurait eu besoin de survivre à l'interruption qu'il était censé décrire.

Les images suivent la même logique, déplacée dans le nommage : la clé R2 est
`media/<20 hex de sha256>.<ext>`. Deux produits qui partagent une photo
partagent un objet et une ligne `media` ; un réimport n'envoie rien, sans avoir à
interroger le bucket. La contrainte des vingt caractères n'est pas esthétique :
au-delà de 32 chiffres hexadécimaux, le pipeline d'observabilité de Cloudflare
biffe l'identifiant dans l'URL et chaque requête d'image se journalise en
`GET /images/media/REDACTED.webp` (voir `mediaKeyFor()`). L'admin garde ses clés
aléatoires : deux téléversements de la même photo y sont deux gestes délibérés,
là où deux exécutions d'un import sont le même geste.

**Le séparateur est déduit de l'en-tête.** Un tableur français exporte en `;`,
et pour une bonne raison : la virgule est le séparateur décimal, donc un export
en virgules demanderait de guillemeter chaque prix, et la première fois que l'un
ne l'est pas la ligne se décale d'une colonne sans que rien ne le signale. La
décision se prend sur la ligne d'en-tête seule, où elle est sans ambiguïté —
aucun nom de colonne du contrat ne contient l'un ou l'autre caractère.

**Rien n'est écrit tant que tout n'est pas jugé, et rien n'est supprimé.** Un
plan qui porte un refus ne porte aucune instruction : « à moitié importé » est
l'état que personne ne sait nommer. Une variante qui quitte le fichier est
désactivée et non effacée — `order_items.variant_id` la référence, et
l'historique n'appartient pas au catalogue. Les produits absents du fichier ne
sont pas touchés du tout : un CSV n'est pas tenu d'être le catalogue entier, et
importer la gamme d'un fournisseur ne doit pas retirer celle d'un autre. Les
trois pertes possibles demandent chacune leur option : `--allow-slug-change`
(une URL publique retirée doit laisser une redirection derrière elle,
invariant 9), `--allow-remove-variants`, `--create-categories`.

**Le fichier SQL est la surface de sécurité.** Un import de deux cents produits
fait deux mille instructions, et payer un démarrage de processus par instruction
transforme trente secondes en une demi-heure : l'applicateur passe donc un
`wrangler d1 execute --file` unique, ce qui interdit les paramètres liés et
inline chaque valeur. `catalog/sql.mjs` est écrit pour être ennuyeux — guillemet
simple doublé, octet NUL refusé — et la porte écrit
`'); DROP TABLE products;--` dans une vraie base pour le relire tel quel.

La porte de test ne simule pas la base. `node:sqlite` applique les migrations du
dépôt, puis les instructions que le planificateur a produites : ce qui est
vérifié est le SQL livré, ses sous-requêtes, ses index et ses déclencheurs FTS.
Un faux magasin serait passé le jour où le vrai `INSERT` aurait violé une
contrainte. Le module est lancé dans un processus enfant parce que `node:sqlite`
demande `--experimental-sqlite` sur la moitié basse de la ligne Node certifiée.

Deux limites, nommées plutôt qu'implicites.

**L'optimisation d'images ne redimensionne pas.** Rien dans une CLI sans
dépendance ne réencode un JPEG, et la boutique n'en a pas besoin :
`features/products/image.ts` sert déjà chaque image du catalogue en quatre
largeurs via `fit=scale-down,format=auto`. Ce que l'import doit au commerçant est
donc le contrôle et l'avertissement — type réel lu dans les octets, SVG refusé
parce qu'il s'exécuterait sur le domaine de la boutique, budget de 5 Mo identique
à celui du téléversement admin, dimensions enregistrées, source au-delà de
2048 px signalée — et non un réencodage silencieux qui changerait les octets dont
la clé est dérivée. Une source trop grande coûte du stockage et la première
transformation, pas de la bande passante à chaque page vue.

**`product_variants.sku` n'a pas d'index unique.** La colonne est du texte libre
dans l'admin depuis 0017, donc une boutique peut déjà porter des doublons, et
une migration qui échoue sur les données d'une boutique est une migration qu'on
ne peut pas livrer à une flotte. L'import refuse une référence ambiguë au moment
du plan, en nommant les deux lignes — ce qu'un index ne saurait pas faire.

Deux règles pures existent en double exemplaire, délibérément : `slugify()` et
la lecture des dimensions dans l'en-tête d'une image. L'une vit dans le bundle
du Worker, l'autre dans une CLI sans étape de build. Les deux paires sont
épinglées l'une à l'autre sur un corpus partagé, pour qu'une divergence fasse
échouer une porte au lieu de produire deux URL pour un même nom.

### Jalon 5 — Thème du pilote

Durée indicative : 4 à 6 jours.

#### Livrables

- [x] design tokens ;
- [x] header et navigation ;
- [x] footer ;
- [x] catalogue ;
- [x] cartes produits ;
- [x] fiche produit ;
- [x] pages de contenu ;
- [x] responsive ;
- [x] états vides, longs, épuisés et en erreur.

#### Tests

- [x] `npm run theme:check` sur le thème du pilote ;
- [x] `npm run test:storefront-contract` sur le thème du pilote ;
- [x] `npm run verify` sur le thème du pilote.

Les trois passent sans qu'aucun fichier de CI ait été modifié : les jobs
« Verify theme » et « Build shop » découvrent les thèmes et les boutiques dans
l'arbre plutôt que dans une liste, donc `atelier` a rejoint la matrice le jour
où le répertoire a existé. C'est la propriété que le jalon 1 avait achetée et
que celui-ci encaisse.

Ajouter :

- [x] Playwright desktop et mobile ;
- [x] régression visuelle ;
- [x] axe ;
- [x] navigation clavier ;
- [x] zoom 200 % ;
- [x] navigation sans JavaScript ;
- [x] ajout au panier avec et sans JavaScript ;
- [x] titres très longs ;
- [x] catalogue vide ;
- [x] produit épuisé ;
- [x] erreur de recherche.

Tout est porté par `npm run test:browser` — Playwright contre le Worker
**construit**, sur une D1 isolée semée par les mêmes fixtures que les lignes de
base HTML. 84 tests, deux projets (bureau et téléphone), un job de CI par thème.
Les quatre designs le passent, parce que ce que la suite affirme sont des
contrats du storefront et non des préférences du pilote.

Ce qui n'est PAS gaté, et pourquoi : la barre des 320 px CSS de WCAG 1.4.10
(400 % de zoom sur un écran de 1280, ou un iPhone SE). `atelier` la tient ;
`default` la manque de 37 px, et arbitrer lequel de son menu, de son lien de
recherche ou de son panier cède la place à cette largeur est une décision de
design qui appartient au propriétaire de ce thème, pas à un test. Une porte que
le thème livré ne peut pas passer serait désactivée en une semaine.

#### Critère de sortie

- [x] Le storefront est visuellement spécifique et tous les contrats fonctionnels
  Minshop restent verts.

#### État

**Le thème du pilote appartient au marchand, et c'est le fait structurant.**
`src/themes/atelier/` ne porte aucun identifiant réservé, donc
`scripts/path-ownership.mjs` le classe côté `client` : le cœur n'y touchera
jamais et une montée de version ne peut pas y produire de conflit (ADR 0003).
Les deux boutiques témoins cessent du même coup d'être symétriques, ce qui est
un gain : `canary-minimal` continue de sélectionner un thème livré par le socle,
`pilot-fr` sélectionne un design que le cœur ne possède pas. La paire vérifie
maintenant deux propriétés au lieu d'une.

**Rien n'a été ajouté à la CI.** Le job « Verify theme » interroge
`discoverThemeIds()` et le job « Build shop » interroge `prepare-client --list` ;
les deux ont donc pris `atelier` en charge sans qu'une liste soit éditée. Un
thème que le socle ne connaît pas passe exactement les mêmes portes que les
siens : contrat storefront, `astro check`, frontière de présentation, build,
CSS compilé.

**Le catalogue de messages est propriété du cœur, et un thème client ne peut
donc pas y écrire sa copie.** Les trois thèmes livrés ont chacun leur clé
`catalog.empty.<thème>` ; `atelier` n'en prend pas et lit
`catalog.empty.default`. Ce n'est pas un pis-aller : une clé nommée d'après un
client dans un fichier du cœur serait précisément la condition que
`config:validate` existe pour interdire. La formulation qui doit appartenir au
marchand a déjà un endroit où vivre — l'annonce, les pages, les noms de
catégories — et cet endroit est l'administration, pas un fichier source.

**Deux bogues du socle français sont sortis de l'exercice**, tous deux
invisibles pour les portes existantes parce que toutes les portes existantes
lisent du HTML sans jamais exécuter de script :

- le script de prix vivant de `/products/[slug]` construisait
  `new Intl.NumberFormat('en-US', …)`. Le serveur rendait `24,00 €` et le
  navigateur le réécrivait en `€24.00` dès qu'un produit avait une variante ou
  une option. Les lignes de base storefront sont capturées avec `curl`, donc
  aucun script ne s'y exécute ; les contrats de conteneur rendent du balisage à
  partir de props et n'en exécutent pas davantage. Il a fallu ouvrir la page.
  `Layout.astro` publie désormais `<html lang="fr" data-locale="fr-FR">` — la
  sous-étiquette de langue pour HTML, l'étiquette complète pour `Intl`, les deux
  tirées de la même constante — et le script la lit là. `define:vars` aurait
  marché aussi, mais impose `is:inline` : un script non minifié, commentaires
  compris, sur la page la plus visitée de la boutique. Mesuré sur une fiche
  produit : +354 octets gzip pour cette voie contre +21 pour l'attribut, à
  correction identique ;
- `/admin/media` et `/admin/pages` construisaient chacun leur propre
  `Intl.DateTimeFormat('en-US')` et formataient en UTC, donc ces deux écrans
  contredisaient les listes Commandes et Clients d'à côté sur la forme de la
  date ET sur le jour affiché. Les deux passent maintenant par le `formatDate`
  partagé et le fuseau de la boutique, comme le reste de l'administration
  (ADR 0011 garde l'admin en anglais ; les dates et les montants, eux, suivent
  la boutique).

`test/storefront/locale-source.test.mjs` est la porte qui manquait :
`src/features/i18n/locale.ts`, `format.ts` et `money.ts` sont les seuls modules
autorisés à nommer une langue, et tout autre `new Intl.X('…')` fait échouer la
suite. Elle a été vérifiée dans les deux sens — remise en place, l'ancienne
ligne la fait tomber.

### La porte navigateur

Une inspection n'est pas une porte, donc les mesures faites à la main pendant ce
jalon sont devenues `npm run test:browser` : Playwright contre le Worker
**construit**, sur une D1 isolée semée par `test/fixtures/storefront-states.sql`
— la même fixture que les lignes de base HTML, pour qu'un état vérifié ici soit
un état qu'on peut ouvrir dans un navigateur et regarder.

Elle n'est pas dans `npm run verify`, et c'est délibéré plutôt que budgétaire :
`verify` est la porte qu'une boutique passe sur un portable et dans le chemin de
déploiement, et elle ne doit pas avoir besoin de télécharger 150 Mo de Chromium
pour répondre. La CI lui donne un job par thème.

**Ce qu'elle attrape, personne d'autre ne le voyait.** Les contrats de conteneur
rendent un composant à partir de props : aucune feuille de style n'est
appliquée, aucun script client ne s'exécute, rien n'a de largeur. C'est la bonne
forme pour un contrat de présentation et c'est structurellement aveugle à toute
une classe de défauts. Quatre sont sortis dès la première exécution, tous dans
le **cœur** et donc dans les quatre thèmes :

- `ProductGallery` donnait à ses vignettes des liens **sans nom accessible**.
  Un lecteur d'écran annonçait une rangée de « lien » anonymes. Le nom est
  maintenant positionnel — « Image 2 sur 4 » — plutôt que le nom du produit, qui
  aurait étiqueté les quatre à l'identique ;
- la piste de la galerie **défile sans pouvoir prendre le focus**. Au clavier,
  les images après la première n'existaient tout simplement pas ;
- `/categories/<slug>` affichait `No products in this category yet.` — la
  dernière phrase anglaise du storefront — et surtout l'affichait **sans
  `role="status"`**, alors que le catalogue, lui, doit annoncer son état vide
  sur chaque thème. Une catégorie vide devenait une page blanche muette ;
- les trois thèmes livrés **épinglaient leur nom de boutique** à sa largeur
  naturelle (`shrink-0`). « Ma boutique » tient partout ; « Atelier de céramique
  de Haute-Provence » poussait le panier hors de l'écran à 390 px. Le
  rétrécissement flex étant proportionnel, il a fallu les deux moitiés du
  correctif : le nom rétrécit (`min-w-0 truncate`), les commandes non
  (`shrink-0`), sinon le `<nav>` absorbe une part qu'il ne sait pas rendre.

**La régression visuelle n'est pas une comparaison de pixels**, et c'est le
choix de conception de cette suite. Une capture PNG n'a de sens que contre le
moteur de rendu qui l'a enregistrée — hinting, positionnement sous-pixel,
rastérisation GPU diffèrent entre un portable et un runner —, donc il lui faut
un conteneur épinglé ou elle signale des échecs que personne n'a causés. Ce
dépôt dépense déjà un workflow entier à mesurer un aléa
(`.github/workflows/d1-flake-probe.yml`) ; en ajouter un second, auto-infligé,
serait un mauvais échange. Ce qui régresse vraiment dans un design piloté par
des jetons, c'est un jeton — et cela se lit dans le style **calculé**. La suite
enregistre donc dix sondes par thème (`test/browser/__signatures__/`). Vérifié :
changer `--color-paper` d'un seul chiffre hexadécimal fait tomber la porte.

« Le style calculé est identique sur toutes les machines » était vrai à moitié,
et la CI l'a dit tout de suite : `default` et `atelier` sont rouges au premier
passage, `studio` et `market` verts. C'est exact pour `rgb(...)`, faux pour les
formes à large gamut — un modificateur d'alpha comme `bg-paper/85` est compilé
par Tailwind en `color-mix(in oklab, …)`, et la valeur calculée revient en
`oklab()` avec une précision flottante propre à l'implémentation. D'où
`oklab(0.96524 …)` ici et `oklab(0.965308 …)` sur le runner, sur les deux seuls
thèmes dont l'en-tête porte un fond translucide. Un écart de 5e-5 en clarté
oklab vaut un centième de pas sur 8 bits : aucun écran ne peut le montrer, donc
ce n'est pas une régression visuelle. Les couleurs passent maintenant par un
canevas 1×1 — le convertisseur du navigateur lui-même — et sont enregistrées en
octets sRGB, ce qui rend la sonde exacte au lieu de la rendre tolérante.

**Ce qui n'est pas gaté** est nommé plutôt qu'omis : la barre des 320 px CSS de
WCAG 1.4.10. `atelier` la tient, `default` la manque de 37 px — son `<nav>` porte
un menu replié, un lien de recherche et le panier, et aucun des trois ne peut
céder. Choisir lequel cède est une décision de design qui appartient au
propriétaire de ce thème. Le plan demandait 200 % ; c'est 200 % qui est gaté.

Le même passage a sorti un aléa de la suite elle-même, sur `atelier` seul et
sur les deux projets : le clic sans JavaScript visait un bouton encore en
mouvement. Le bloc « sans JavaScript » était le seul à ne pas attendre que la
page se stabilise, et il attendait `domcontentloaded` là où les images comptent
— sur un lien rapide elles étaient déjà là, sur le runner elles arrivaient après
et décalaient le formulaire sous le pointeur. Reproduit en bridant le réseau à
30 ko/s, corrigé en attendant `load`, puis revérifié sous le même bridage.

Deux notes d'outillage. Chromium vient de `npx playwright install chromium` ;
sur une machine qui en a déjà un et ne peut pas en télécharger un autre,
`test/browser/chromium.mjs` se rabat sur ce qu'il trouve et le dit à voix haute
plutôt que de résoudre en silence. Et la visibilité du focus est affirmée comme
une **différence** entre les styles calculés focalisé et non focalisé, pas comme
« a un contour » : un thème qui allume l'entourage de son champ de recherche via
`focus-within:` est parfaitement valable et échouerait une liste de propriétés
autorisées.

### Jalon 6 — Provisioning et CI/CD

Durée indicative : 4 à 5 jours.

#### Livrables

- [x] `shopctl provision` ;
- [x] staging et production ;
- [x] D1 et R2 EU ;
- [x] secrets internes ;
- [x] GitHub Environments ;
- [x] approbation production ;
- [x] dépôt, environnements et secrets créés par la CLI (§5.2 bis, ADR 0014) ;
- [x] preview privée de staging et suppression d'un environnement (ADR 0015) ;
- [x] domaine personnalisé ;
- [x] domaine d'images ;
- [x] bucket privé non public ;
- [x] smoke tests post-déploiement.

#### Tests

- [x] dry-run ;
- [ ] provisioning dans un compte de test ;
- [x] seconde exécution sans changement ;
- [x] reprise après interruption ;
- [x] mauvais compte Cloudflare refusé ;
- [x] juridiction EU vérifiée via API ;
- [x] bucket privé inaccessible publiquement ;
- [x] déploiement CI ;
- [x] smoke test automatique.

Tout est porté par `test/scripts/provision.test.mjs` et
`test/scripts/deploy.test.mjs`, contre une **doublure de wrangler** —
`test/fixtures/wrangler-double.mjs` — qui répond comme le vrai à partir d'un
compte tenu dans un fichier JSON. Le vrai binaire de la boutique est remplacé à
l'endroit exact où il vivrait, `node_modules/.bin/wrangler`, si bien que le
chemin exercé est le chemin réel : la construction des arguments, l'analyse des
sorties, les codes de sortie. Seul le compte est imaginaire.

`provisioning dans un compte de test` reste ouvert et le restera jusqu'à ce
qu'un compte Cloudflare de test existe : c'est la seule ligne de cette liste que
le dépôt ne peut pas trancher tout seul. Ce que la doublure prouve, elle le
prouve pour de bon — la juridiction demandée à la création, le second passage
qui ne crée rien, la reprise après interruption, le secret qui n'apparaît jamais
dans un vecteur d'arguments. Ce qu'elle ne peut pas prouver est nommé plus bas.

#### Critère de sortie

- [x] Une boutique créée par la CLI peut être déployée en staging avec une
  commande, hors autorisations humaines initiales.

#### État

**Un environnement qualifie la souche du nom, pas une ressource.**
`minshop-<slug>-<env>` puis `-db`, `-images`, `-files`, `-session` (plan §5.3,
[ADR 0013](architecture/decisions/0013-environnements-de-deploiement.md)). Une
boutique reste **une seule famille de noms** : `destroy-cf.sh` continue de la
retirer d'un coup, et une liste de compte garde les ressources d'une boutique
voisines. La famille non qualifiée subsiste, et ce n'est pas un troisième
environnement : c'est celle des builds témoins, de la porte navigateur et du
développement local, dont aucun ne joint un compte.

**`config:validate` revendique maintenant les noms des deux environnements**, et
cela a attrapé une collision que la convention créait toute seule : une boutique
nommée `ceramique-staging` dérive exactement la base de staging de la boutique
nommée `ceramique`. Deux clients, un jeu de commandes, et rien à l'exécution
pour les séparer (ADR 0001). Le suffixe n'est un espace de noms que si rien
d'autre ne peut y atterrir.

**Le bug qui n'aurait produit aucune erreur : la juridiction sur le binding.**
Un bucket créé avec `--jurisdiction eu` vit dans un espace de noms qu'un binding
sans juridiction ne voit pas. Le déploiement **réussit** ; le Worker démarre
avec un bucket qui répond comme s'il était vide. Aucune exception, aucun log,
des images manquantes. `wrangler.template.jsonc` répète donc la juridiction sur
chaque binding R2, remplie depuis le manifeste comme le reste.

**Le provisioning n'a pas de fichier d'état, et c'est ce qui le rend
rejouable.** Chaque étape interroge le compte — `d1 list`, `r2 bucket list`,
`secret list` — puis décide. Un fichier dirait ce qu'une exécution précédente a
cru ; le compte dit ce qui existe. Il n'y a donc ni `--resume`, ni mode
particulier : une exécution tuée entre la base et les buckets reprend en posant
les mêmes questions et en trouvant une réponse de plus.

**`SECRETS_KEK` n'est jamais renouvelé par une seconde exécution.** Il chiffre
les clés de paiement que le commerçant a collées dans Admin → Réglages : en
générer un nouveau les rendrait toutes indéchiffrables, et la boutique cesserait
d'encaisser sans qu'aucun message ne le dise. Un secret déjà présent est donc
**conservé**, jamais réécrit.

**Les secrets ne peuvent pas être posés avant le premier déploiement**, parce
que `wrangler secret put` n'a pas de Worker auquel les attacher. Le provisioning
les annonce en attente plutôt que d'échouer, `shopctl deploy` les pose, et un
`shopctl provision` ultérieur les constate. C'est la seule couture du jalon, et
elle est décrite dans les deux rapports plutôt que devinée.

**La juridiction est relue, jamais supposée.** Pour R2 le contrôle est à deux
faces : présent en juridiction `eu` ET absent de la juridiction par défaut — la
seconde moitié attrape la forme qu'une reprise ratée produit, deux buckets de
même nom dans deux juridictions, dont le binding en choisira un que personne ne
saura nommer. Pour D1, l'API ne publie pas toujours le champ en retour ; le
rapport dit alors **« non vérifié »** au lieu de dire « conforme ». Un contrôle
qui répond « ok » sur une absence est pire que pas de contrôle.

**Le test de fumée peut faire échouer le déploiement**, et il traite une requête
qui n'aboutit pas comme un échec, jamais comme un succès. Ce qu'il affirme est
petit et choisi : que la vitrine se déclare `lang="fr"` (une page d'accueil
vide, ou celle d'une autre boutique, répond 200 exactement pareil), que
`/products` rend — donc que la liaison D1 répond —, et que `/admin` ne répond
pas 200 sans authentification. L'assistant de première installation, lui, est
un **avertissement** et non un échec : il est censé être joignable sur une
boutique qui n'a pas encore de mot de passe, et une porte qui échoue à chaque
premier déploiement porterait un `--skip` en une semaine.

**Le domaine personnalisé et `workers.dev` sont une seule décision.** La
production rend sa route en domaine personnalisé et ferme `workers_dev` au même
moment ; staging garde `workers.dev`, qui est le seul moyen de l'atteindre.
Deux portes vers la même boutique, c'est une origine que le commerçant n'a
jamais annoncée, indexée par les moteurs et hors de tout Cloudflare Access posé
sur le vrai nom d'hôte.

**Deux champs facultatifs sont apparus au manifeste** — `cloudflare.accountId`
et `cloudflare.imagesDomain` — et le mécanisme qui les rend facultatifs est
nouveau : jusqu'ici, tout champ était requis. La distinction tient : un champ
qu'une boutique **décide** reste requis, parce qu'un champ manquant est une
décision que personne n'a prise ; ces deux-là, la boutique les **apprend** —
l'un n'existe qu'une fois le provisioning passé, l'autre seulement si un domaine
a été attaché. Les exiger imposerait un cabochon qui valide et ne veut rien
dire. `test/scripts/manifest.test.mjs` épingle la liste par son nom : un
troisième champ facultatif sera un acte délibéré.

**Ce qui n'est PAS gaté, et pourquoi.** Trois choses, nommées plutôt qu'omises :

- **le provisioning contre un vrai compte.** La doublure répond aux formes que
  wrangler produit ; elle ne prouve pas que Cloudflare accepte la requête. La
  première exécution réelle reste devant nous, et c'est la ligne non cochée
  ci-dessus ;
- **la délégation du domaine.** `shopctl doctor` la nomme depuis le jalon 2 dans
  la liste humaine. Un déploiement de production sur un domaine non délégué
  échoue bruyamment — `workers_dev` étant fermé — ce qui est le bon échec, mais
  ce n'est pas une vérification ;
- **les GitHub Environments eux-mêmes.** `shopctl repo` les crée et y pose les
  secrets, mais que `production` porte bien des relecteurs obligatoires dépend
  du plan GitHub du compte : les règles de protection sont payantes sur un dépôt
  privé. La commande le tente et le rapporte ; ce qu'elle ne peut pas faire,
  elle ne le simule pas. `test/scripts/deploy.test.mjs` épingle ce
  que le fichier peut porter — l'attachement à l'environnement, le passage par
  les commandes de la CLI plutôt que par des appels wrangler propres au
  pipeline, `pipefail` sur les étapes qui passent le rapport dans `tee`, et
  qu'aucune entrée de dispatch n'est interpolée dans une source shell.

**La forge est automatisée, et c'est une contrainte cryptographique qui a
décidé de la forme.** Créer une boutique demandait neuf gestes, dont six clics
dans GitHub : le dépôt, la poussée, deux environnements, quatre secrets, les
relecteurs. `shopctl repo` fait les quatre premiers et tente le cinquième, de
façon rejouable, et `shopctl new --create-repo` l'enchaîne après le premier
commit. Une nouvelle boutique tient maintenant en trois commandes.

La forme — envelopper `gh` plutôt que parler à l'API — n'est pas une
préférence. Un secret d'environnement GitHub se chiffre en sealed box
libsodium : X25519, Blake2b, **XSalsa20-Poly1305**. Node 22 fournit les deux
premiers et pas le troisième, vérifié plutôt que supposé. Une CLI qui ne peut
avoir aucune dépendance — `shopctl new` tourne avant qu'il n'existe un
`node_modules` — ne peut donc pas chiffrer un secret pour GitHub du tout
(ADR 0014).

Trois décisions valent d'être connues. Le dépôt est **privé** par défaut, et un
dépôt existant n'est jamais repassé en privé : la visibilité est signalée, pas
corrigée, parce que refermer un dépôt ne défait pas les clones déjà faits. Un
secret déjà présent est **réécrit**, à l'inverse exact de la règle Cloudflare :
GitHub ne renvoie jamais la valeur d'un secret, donc « déjà là » ne peut pas se
lire « déjà correct » — ce pourrait être le jeton du mois dernier. Et les règles
de protection sont **tentées, jamais supposées** : sur un dépôt privé hors
GitHub Pro, l'API refuse les relecteurs et accepte l'environnement ; la commande
garde l'environnement, qui porte les secrets, et dit que l'approbation n'est pas
opposable au lieu de laisser croire qu'elle l'est.

**Le cycle de vie a été fixé, et il déplace une frontière.** Quatre étapes —
construction, preview privée, saisie par le client, mise en ligne — et le compte
Cloudflare du client devient le prérequis de la **troisième**, pas de la
quatrième ([ADR 0015](architecture/decisions/0015-cycle-de-vie-d-une-boutique.md)).
La raison est mesurable : Cloudflare ne transfère rien entre comptes, donc le
seul moment où des données existent doit déjà se passer sur le compte définitif.
Placer la frontière à la mise en ligne aurait rendu `shopctl backup`/`restore`
— jalon 9 — obligatoire avant toute livraison.

Deux constats du code ont décidé de la preview. Une application Cloudflare
Access **se lie à un nom d'hôte**, et `src/middleware.ts` explique pourquoi il
vérifie la signature du JWT plutôt que de faire confiance à l'en-tête : celui-ci
est falsifiable contre une origine `*.workers.dev`. Une preview privée exige
donc un nom d'hôte **et** `workers.dev` fermé, et déclarer
`cloudflare.stagingDomain` fait maintenant les deux d'un coup — ce sont les deux
moitiés d'une seule décision, pas deux réglages. Et `isProtected()` ne couvre
que `/admin` : fermer une preview est une affaire de bordure, pas de code, donc
le cœur n'a pas bougé.

Le test de fumée pose alors la **question inverse** sur un environnement déclaré
privé : une réponse 200 à une requête non authentifiée le fait échouer. C'est la
panne qui ressemble à un succès — une URL de preview envoyée au client, qu'un
moteur de recherche trouve aussi, servant une boutique qui n'a pas ouvert.

**`shopctl destroy` ferme le cycle**, et son irréversibilité dessine tout le
reste : il demande le slug **saisi** plutôt qu'un `--yes` qui devient un réflexe
dès la troisième fois, exige `--yes` en plus en production, lit avant d'écrire,
supprime la base **en dernier** et seulement si le reste est parti — une
exécution interrompue laisse une base lisible plutôt que des buckets que plus
rien n'interprète — et ne vide jamais un bucket : R2 refuse d'en supprimer un
non vide, et ce refus est relayé tel quel.

**Un bug est sorti de la doublure `gh`**, et il n'aurait été vu sur aucune
machine de développement ordinaire : `git remote get-url origin` applique les
réécritures locales `url.<base>.insteadOf` — courantes en entreprise et derrière
un miroir. shopctl lisait donc l'URL réécrite comme identité du dépôt et aurait
créé un dépôt GitHub nommé d'après ce que la réécriture pointe. Il lit
maintenant `git config --get remote.origin.url`, la valeur configurée.

**Deux corrections d'outillage sont sorties de l'exercice.** `npx --no-install
wrangler` coûte environ une demi-seconde de résolution avant que wrangler
démarre ; un provisioning en fait une quinzaine, un import de catalogue une par
image. Toutes les invocations passent maintenant par un seul point qui appelle
directement `node_modules/.bin/wrangler` quand il est là — la suite de
provisioning est passée de 122 à 20 secondes, et c'est la même seconde que
l'exploitant ne paie plus. Et `main()` est devenue asynchrone : une seule
commande en a besoin — `deploy` finit par une requête réseau — et l'alternative
essayée d'abord était pire, un sous-processus pour drainer une promesse afin que
les cinq autres gardent une signature qu'aucune n'utilisait.

### Jalon 7 — Paiement et traitement de commande

Durée indicative : 4 à 5 jours.

#### Livrables

- [ ] Stripe test et live ;
- [x] webhook signé ;
- [x] livraison France ;
- [x] promotions ;
- [x] comportement TVA retenu ;
- [x] Resend ;
- [x] confirmation de commande ;
- [ ] notification d'expédition ;
- [x] remboursement.

#### Tests

- [x] paiement réussi ;
- [x] paiement refusé ;
- [x] paiement asynchrone réussi et échoué ;
- [x] session expirée ;
- [x] webhook dupliqué ;
- [x] webhook désordonné ;
- [x] signature invalide ;
- [x] remboursement total ;
- [x] remboursement partiel ;
- [x] Resend indisponible ;
- [x] achat concurrent de la dernière unité ;
- [x] prix changé depuis l'ajout au panier ;
- [x] stock changé ;
- [x] franco au seuil exact ;
- [x] promotion invalide ou expirée.

#### Critère de sortie

- [ ] Un paiement réel de faible montant peut être encaissé puis remboursé avec
  cohérence entre Stripe, D1, stock, admin et e-mails.

#### État

**Tout existait, rien n'était prouvé.** Le règlement — la vérification de
signature, la normalisation de l'événement, l'écriture de la commande, le stock,
les remboursements, les e-mails — était écrit depuis longtemps et couvert nulle
part : aucun test n'avait jamais construit un événement Stripe, aucun n'avait
vérifié une signature, et `recordPaidWebhookOrder` — la fonction qui décide si
de l'argent devient une commande — n'avait jamais été appelée par un test. Les
suites voisines éprouvent les pièces qu'elle orchestre (réservations,
comptabilité des remboursements, machine à états de l'outbox) isolément ; c'est
l'orchestration qui manquait, et c'est là que les livraisons dupliquées,
tardives et désordonnées font leurs dégâts. Le jalon 7 est un jalon de
certification, pas de construction : le trou était dans la porte, pas dans le
code. `test/integration/settlement.mjs` (quinze scénarios) et
`src/features/payments/stripeWebhook.test.ts` (vingt et un) le referment.

**La suite parle à la vraie fonction, pas à une copie.** `recordWebhook.ts`
importe `cloudflare:workers` à la première ligne, et tout ce qu'il délègue aussi
— la fabrique de paiement, celle d'e-mail, le notificateur de remboursement.
Deux issues existaient. Réécrire cette chaîne pour qu'elle reçoive `db` en
paramètre : une modification du code de production faite pour un test, sur le
seul chemin où une erreur coûte l'argent d'un client. Ou injecter la liaison :
`test/helpers/workers-loader.mjs` résout `cloudflare:workers` vers un module que
la suite remplit d'une vraie base Miniflare. C'est la seconde, et le code
exécuté est **octet pour octet** le code déployé. Le crochet fait aussi ce que
Vite fait pour tous les autres consommateurs de ces fichiers — résoudre `./db`
sans extension —, et seulement après un échec de Node, jamais à sa place.

**Le schéma est le vrai.** Les autres scripts d'intégration écrivent à la main
les quelques tables qu'ils touchent. Le règlement, lui, n'est pas isolé : il
écrit les commandes, les lignes, le registre d'identités et ses déclencheurs, le
stock sur deux tables, les réservations, les exceptions d'inventaire, l'outbox,
les remboursements et leurs événements, et lit les réglages et l'accès invité au
passage. Un sous-ensemble écrit à la main, c'est un second schéma à tenir à jour,
et la dérive est silencieuse : une colonne que la suite a oubliée est une colonne
que la suite ne peut pas voir mal tourner. `test/helpers/d1-schema.mjs` applique
donc les 43 migrations réelles, 159 instructions, à chaque exécution. Son
découpeur ne réanalyse pas SQL : il s'appuie sur la règle que
`migrations-remote-safe.test.mjs` impose déjà — un corps de déclencheur ne
contient jamais un second `END;` — qui est exactement la règle du découpeur
distant de wrangler.

**Le seul défaut trouvé : une expiration enregistrée comme un refus.** Le cycle
de vie d'une réservation distingue `expired` de `failed`, et
`markInventoryReservationTerminal` prend le statut en paramètre pour cela. Son
unique appelant passait `'failed'`, toujours — si bien qu'un panier abandonné sur
la page hébergée de Stripe et une carte refusée laissaient la même ligne en base.
Rien ne bougeait côté argent, et c'est précisément pourquoi le défaut a survécu :
le règlement traite les deux pareil, seul l'exploitant qui relit la ligne
ensuite y perd quelque chose. `WebhookResult` porte maintenant un
`releaseReason`, l'adaptateur Stripe nomme la raison que Stripe lui donne, et un
adaptateur qui ne sait pas distinguer ne dit rien et retombe sur `'failed'` — la
valeur conservatrice. Le cœur reste ignorant du fournisseur (invariant 4).

**Ce que « paiement refusé » veut dire sur une page hébergée.** Une carte refusée
n'atteint jamais la boutique : Stripe la refuse sur sa propre page et l'acheteur
recommence. Ce que la boutique apprend, c'est la fin de la tentative — un débit
différé qui échoue (`async_payment_failed`) ou la session qui expire — et ce sont
ces deux événements que la suite éprouve. Il n'y a pas de troisième forme à
tester, et un test « carte refusée » qui inventerait un événement testerait une
fiction.

**Un remboursement se réconcilie en absolu, et le rejeu le prouve.** Stripe
publie le **cumul** remboursé d'une charge, jamais un delta. La suite rembourse
15 € sur 50 €, puis la totalité, puis **redélivre le premier événement** : le
total ne recule pas, aucune troisième ligne n'apparaît, et les deux lignes du
registre portent 15 € et 35 € — leurs propres deltas, pas le cumul. Un événement
qu'aucune commande ne réclame est mis en file de réconciliation plutôt que perdu,
même quand la corrélation auprès du fournisseur ne rend rien.

**Une panne d'e-mail ne coûte pas la commande.** Resend répondant 503, la
commande est écrite, les deux lignes d'outbox restent `pending` avec une
tentative et l'erreur, et un appel ultérieur les termine sans qu'un second
webhook soit nécessaire. Sans fournisseur configuré du tout, les lignes sont
`skipped` : une boutique sans e-mail n'est pas une boutique en échec.

**Ce qui n'est PAS gaté, et pourquoi.** Quatre choses, nommées plutôt qu'omises :

- **un paiement réel sur un vrai compte Stripe.** La doublure produit les formes
  que Stripe produit et signe comme Stripe signe ; elle ne prouve pas que le
  compte accepte la session. C'est la ligne non cochée du critère de sortie, et
  elle rejoint celle du jalon 6 : les deux attendent le même premier passage
  réel ;
- **« Stripe test et live ».** Le couple de clés est une configuration du
  coffre, pas du code : l'adaptateur ne sait pas laquelle il tient, et c'est
  voulu ;
- **la notification d'expédition.** Elle est mise en file à la fulfillment, pas
  au règlement — un autre déclencheur, que ce jalon n'a pas touché ;
- **une promotion invalide ou expirée.** Le refus arrive sur la page de Stripe et
  la boutique ne le voit jamais. Ce que le dépôt peut prouver, il le prouve : un
  code refusé ne laisse aucune remise sur la commande, un code accepté y dépose
  exactement son montant, et une remise de 100 % règle en
  `no_payment_required` sans intention de paiement.

**Une observation laissée en l'état.** `verifyWebhook` sait relire un instantané
de panier dans `session.metadata.items` ; l'adaptateur Stripe n'en écrit jamais —
`orderItemsJson` ne sert qu'aux rails auto-rendus, qui le gardent dans
`pending_payments`. La branche est donc morte pour Stripe. Elle n'est pas
supprimée ici : elle est inoffensive, et son retrait appartient à une revue de
l'ensemble du port plutôt qu'à un jalon de certification.

### Jalon 8 — Sécurité et exploitation

Durée indicative : 5 à 6 jours.

#### Livrables

- [x] Cloudflare Access ;
- [x] Turnstile ;
- [x] rate limits ;
- [x] en-têtes de sécurité ;
- [x] logs sans PII ;
- [ ] supervision ;
- [x] exports — `shopctl privacy export`, l'accès et la portabilité (RGPD
  articles 15 et 20) ;
- [x] politique de conservation ;
- [x] sauvegarde et restauration ;
- [ ] runbooks d'incident.

#### Tests

- [x] admin anonyme refusé ;
- [x] API admin anonyme refusée ;
- [x] CSRF ;
- [x] expiration de session ;
- [x] brute force ;
- [x] téléchargement non autorisé ;
- [x] upload SVG ;
- [x] faux MIME ;
- [x] traversée de chemin ;
- [x] absence de secrets dans logs et artefacts ;
- [x] absence d'adresse et d'e-mail dans les logs ;
- [x] restauration complète en staging ;
- [x] comparaison avant/après restauration ;
- [x] export et anonymisation d'un client — `test/scripts/privacy.test.mjs`
  exporte puis anonymise une personne dans une base issue des quarante-trois
  migrations, et constate que la commande d'une **autre** personne est intacte.

#### Critère de sortie

- [ ] La boutique peut être restaurée dans un nouvel environnement en moins
  d'une heure à partir d'une sauvegarde documentée. La procédure existe, elle
  est éprouvée de bout en bout contre le vrai schéma, et il lui manque le seul
  passage qu'aucun double ne remplace : un compte Cloudflare réel, chronométré.

#### État

Le jalon se coupe en deux moitiés qui ne partagent rien : **la porte**, qui est
du code déjà écrit et jamais éprouvé, et **l'exploitation** — sauvegarde,
restauration, conservation, export d'un client, supervision, runbooks —, qui
est du code à écrire. La première est faite ; la seconde l'est aux trois quarts.
Il lui reste la supervision, les runbooks d'incident, et le critère de sortie —
un chronomètre sur un compte réel.

**La porte existait ; personne ne l'avait poussée.** Le gate, la vérification
Access, la signature de session, le limiteur, la garde d'origine, les en-têtes :
tout était écrit, et chaque pièce avait son test unitaire. Aucun test n'avait
jamais posé la seule question qui compte — *le middleware les appelle-t-il, sur
les routes qui existent, dans l'ordre où il faut ?* — parce qu'aucun ne parlait
au Worker construit. `test/integration/security.mjs` le fait : trente-six
vérifications sur le bundle de production, la vraie base issue des 43
migrations, le vrai limiteur, le vrai routeur.

**Le harnais est Miniflare en processus, et c'est un choix, pas un raccourci.**
Les deux autres suites qui pilotent le Worker construit ouvrent une session
`wrangler dev` et lui parlent par un port. Celle-ci ne le pouvait pas, pour deux
raisons. La première est qu'elle déclenche le limiteur exprès, et que le proxy
de développement perd des connexions sous exactement ce genre de rafale — la
panne que `run-d1-integration.sh` existe pour rejouer. La seconde est qu'elle a
besoin de deux choses qu'un port ne donne pas : lire ce que le Worker imprime,
et répondre à sa place aux fournisseurs qu'il appelle. Sans la seconde, la
section sur les logs n'aurait rien prouvé.

**Les routes d'administration sont dérivées, pas listées.** Une liste écrite à
la main cesse d'être complète au premier endpoint ajouté, et l'endpoint que
personne n'a pensé à ajouter à la liste est précisément celui qui part sans
garde. La suite lit `src/pages/admin` et `src/pages/api/admin`, en déduit
trente-sept routes et leurs verbes depuis les `export const GET|POST|…`, et
exige de chacune un refus. Un fichier ajouté demain est couvert au prochain
passage, par quelqu'un qui n'aura pas eu à savoir que cette suite existe.

**Quatre défauts trouvés, tous réels, aucun théorique.**

- **L'adresse du client dans les logs de la boutique.** L'adaptateur Resend
  levait `Resend send failed (422): <corps>`, et le corps d'erreur de Resend est
  du texte libre où le fournisseur *cite le destinataire qu'il refuse*. Cette
  erreur est journalisée par l'outbox, par la notification d'expédition, par le
  lien magique et par l'avis de remboursement : une adresse mal saisie — le cas
  ordinaire — déposait le nom, la rue et le code postal de l'acheteur dans les
  Workers Logs, qui survivent à la commande. Deux couches de correction. Au
  point d'origine, l'adaptateur ne garde que le statut : c'est la moitié
  actionnable, et c'est la seule qui ne soit pas rédigée par un tiers. En
  défense, `features/observability/logSafe.ts` masque ce qui a une forme — les
  adresses e-mail, et les jetons d'accès invité, dont `redactAccessTokens` se
  disait « l'autorité de rédaction applicative » sans avoir un seul appelant en
  production. La suite le prouve dans le bon sens : en remettant le corps
  d'erreur, la rue, le nom et le code postal réapparaissent, l'adresse et le
  jeton non — les deux couches font bien deux travaux différents.
- **Une erreur non rattrapée ne passait par aucun contrat.** Tout ce que fait le
  middleware — la liste blanche de `cache-control`, les étiquettes de purge, les
  en-têtes — décrit les réponses qu'il *retourne*. Un `throw` n'en retourne
  aucune : Astro l'attrape plus loin et répond un 500 nu. C'était la seule
  classe de réponse à partir sans `no-store`, sur une plateforme dont le cache
  stocke les réponses sans en-tête, et sans le durcissement que porte tout le
  reste. Et il est atteignable sans authentification : un `POST` dont le
  `Content-Type` n'est ni l'un ni l'autre de ce que `formData()` sait lire
  suffit. Le `throw` est maintenant attrapé là où le reste du contrat
  s'applique.
- **La moitié statique de la boutique ne portait rien.** Le serveur d'assets de
  Cloudflare répond `/favicon.svg`, `/placeholder.*` et tout `/_astro/` *avant*
  le Worker : le middleware ne voit jamais ces requêtes, et elles partaient sans
  en-tête. `public/_headers` les couvre. Deux listes dans deux fichiers dérivent
  toujours, alors la liste vit désormais dans
  `src/features/http/securityHeaders.ts`, le middleware la lit, et
  `test/scripts/security-headers.test.mjs` relit `public/_headers` et refuse la
  différence. Le fichier est **core**, malgré son emplacement sous `public/` :
  c'est un contrôle de sécurité, pas un actif de marque.
- **Le type déclaré d'un téléversement venait du téléverseur.** `validateUpload`
  lisait `File.type`, que le client choisit :
  `-F 'files=@charge.svg;type=image/png'` est à un drapeau de distance. Rien ne
  s'exécute depuis un objet téléversé aujourd'hui — la bibliothèque refuse le
  SVG par son type, `/images` ressert ce que R2 a stocké, et `nosniff` est sur
  toute réponse —, donc ce n'était pas une entrée. C'était un fichier dont la
  boutique croyait quelque chose de faux, et toute couche ajoutée par-dessus en
  héritait. `features/media/sniff.ts` lit les seize premiers octets ; quatre
  comparaisons.

**Un cinquième point, laissé ouvert et nommé.** Il n'y a pas de
`Content-Security-Policy`. Les gabarits Astro portent des scripts et des styles
en ligne, et une CSP utile demanderait des nonces sur toute la chaîne de rendu :
c'est une modification du rendu, pas un durcissement d'en-tête, et elle
appartient à son propre passage plutôt qu'à celui-ci. (Étape 0 de la
certification : la part qui ne dépend d'aucun gabarit — `object-src`,
`base-uri`, `frame-ancestors` — est posée et gatée ; le reste est une
dérogation écrite, `docs/certification/plan.md` §6.) Le plancher
`referrer-policy` posé ici prend soin de ne jamais écraser le `no-referrer`
qu'une page à URL-capacité s'est donné — l'inverse aurait dégradé la seule
protection qui garde le jeton d'une commande hors des journaux d'un tiers.

**La suite de sécurité tourne déjà sur la boutique générée** en CI, au même
titre que sur le socle : c'est la campagne réutilisable du §1, et une boutique
nouvelle la passe le jour de sa création.

#### La seconde moitié : sauvegarde, restauration, conservation

**Les deux raccourcis évidents sont écartés, et c'est ce qui donne sa forme à
tout le reste.** Le Time Travel de D1 est un filet court terme dans un seul
compte : pas de R2, pas de conservation longue, aucune restauration vers un
autre compte — et c'est cette dernière qui décide, puisqu'elle est la condition
d'une sortie propre du client (ADR 0005, ADR 0002). Et `wrangler d1 export`
**échoue** sur une base portant des tables virtuelles FTS5, ce que celle-ci fait
depuis la migration 0003. La sauvegarde est donc applicative, table par table,
et le pipeline se coupe comme celui du catalogue : `schema`, `dump`, `crypto` et
`archive` sont purs, `store` est le seul fichier qui atteint wrangler — ce qui
fait de `--dry-run` le même chemin de code que la vraie prise, et non une
seconde implémentation de celle-ci.

**La liste des tables est déduite, jamais écrite.** `sqlite_master` dit ce que
la base contient. Une liste écrite dans un fichier source cesse d'être complète
à la première migration que personne n'y reporte, et la table absente de la
liste est la table absente de l'archive — silencieusement, jusqu'à une
restauration. C'est le raisonnement que la suite de sécurité applique aux routes
d'administration, appliqué à un schéma. Sont laissées de côté quatre familles,
chacune pour sa raison : `sqlite_*` et `_cf_*` appartiennent au moteur et à la
plateforme ; `d1_migrations` est le **schéma**, que la restauration obtient en
appliquant les migrations de l'arbre plutôt qu'en recopiant des lignes ; et
l'index FTS5 avec ses tables fantômes est un **index**, que les déclencheurs de
la migration 0003 reconstruisent au fur et à mesure que les lignes reviennent.
La suite le prouve dans le bon sens : après restauration, une recherche sur
`products_fts` rend le produit, depuis un index qu'aucune archive n'a porté.

**Une archive est un répertoire, pas un conteneur, et c'est la décision
structurante.** Un manifeste en clair, un corps chiffré, un fichier par objet
R2. Les deux promesses de l'ADR en découlent directement : une archive se
**contrôle sans être restaurée** — le manifeste porte la version du schéma, le
compte de lignes et l'empreinte de chaque table, et l'inventaire R2, si bien
qu'une agence qui tient cent archives n'en déchiffre pas cent pour trouver la
bonne — et elle se **relit sans Cloudflare**, donc dans un autre compte, sur un
autre fournisseur, sur un disque.

**Le manifeste en clair est authentifié avec le corps.** Ce qui est lisible sans
la clé est exactement ce qu'il devient intéressant de modifier, alors il est
passé à AES-GCM comme donnée additionnelle : une archive ne peut pas être
ré-étiquetée pour prétendre appartenir à une autre boutique, à un autre
environnement ou à un autre schéma — elle cesse simplement de s'ouvrir. Deux
champs restent hors de cette couverture parce qu'ils sont produits *par* le
scellement : `cipher`, et `data.digest`, qui est un contrôle de corruption pour
un lecteur sans clé et jamais une authentification. Le rapport de `verify` dit
lequel des deux niveaux il a atteint plutôt que de rendre un vert unique.

**L'inventaire R2 vient des lignes, pas du bucket.** wrangler n'a pas de
commande qui liste un bucket, donc une CLI sans dépendance ne peut pas
l'interroger — mais ce n'est pas le motif principal. Ce qu'une restauration doit
reproduire, c'est l'ensemble des objets dont les **lignes** ont besoin : `media`
est le seul propriétaire d'une image stockée (invariant 10) et un livrable
numérique est nommé par le produit qui le vend. Un objet que plus rien ne
référence n'est pas la boutique. La direction inverse est signalée plutôt que
réparée : une clé portée par un produit sans ligne `media` derrière est une
image déjà cassée, et une sauvegarde est un bon moment pour l'apprendre.

**Les octets accompagnent l'inventaire, et c'est un ajout assumé à l'ADR.**
L'ADR 0005 énumère « l'inventaire des objets R2 » ; une restauration qui ne
rendrait que l'inventaire laisserait une boutique aux images cassées, et le
critère de sortie parle d'un **nouvel** environnement. `--no-media` reste
disponible et l'archive dit alors ce qu'elle ne porte pas ; une restauration
depuis une telle archive refuse de s'exécuter sans `--allow-missing-media`.

**Une restauration ne peut pas être « presque » testée, alors elle se prouve
elle-même.** La commande relit la base qu'elle vient d'écrire et la compare,
table par table, aux empreintes que l'archive portait ; une différence fait
échouer la commande et nomme la table. C'est la « comparaison avant/après » du
jalon, pas un rapport annexe : elle est dans le chemin.

**Deux défauts trouvés en écrivant la suite, tous deux réels.**

- **une colonne que SQLite calcule ne se réinsère pas.**
  `orders.refunded_cents` est `GENERATED ALWAYS AS (…)` depuis la migration
  0025 : `SELECT *` la rend comme les autres, et un INSERT qui la nomme est
  refusé net. Une restauration qui ne le savait pas échouait sur la première
  boutique ayant une commande — c'est-à-dire sur toutes sauf celle des tests
  d'origine. La valeur est **capturée et comparée** quand même, et ce que la
  comparaison affirme devient plus fort : c'est l'expression de la cible qui a
  reproduit le même nombre ;
- **« vide » ne veut pas dire « zéro ligne ».** La migration 0040 sème les
  quatre pages légales françaises : une base provisionnée il y a cinq minutes
  en porte déjà. Une garde qui exigeait une base littéralement vide aurait
  réclamé `--overwrite` à **chaque** première restauration, et une option
  toujours obligatoire est une option que personne ne lit. Les tables que le
  schéma remplit lui-même sont donc déduites des migrations, comme la liste des
  tables l'est de `sqlite_master`.

**La conservation est bornée, et les deux bornes doivent être d'accord.**
`backup prune` ne supprime une archive que si elle dépasse **à la fois** le
nombre conservé et l'âge maximal. Une boutique qu'on a cessé de sauvegarder ne
doit pas voir sa dernière archive expirer sur un critère d'âge : que l'archive
soit vieille est la raison de la garder, pas celle de la supprimer. Un
répertoire incomplet — ce qu'une prise interrompue laisse — est la seule chose
qu'un âge seul emporte : il ne protège rien.

**Effacer une personne, c'est écrire, pas supprimer.** Une commande payée est
une pièce comptable que le Code de commerce garde dix ans ; l'article 17 du RGPD
demande que la personne disparaisse. `shopctl privacy anonymize` tient les deux :
le montant, la TVA, la date, le statut et l'identifiant public de la commande ne
bougent pas, et ce qui est réécrit est l'identité — l'e-mail devient un
pseudonyme, l'adresse de livraison est réduite au **pays**, qui est ce qui
justifie le taux de TVA appliqué, et tout ce qui désigne un colis chez un
transporteur passe à NULL. Une seule ligne est réellement supprimée, et c'est la
plus facile à oublier : un jeton d'accès invité dont la commande a été anonymisée
reste une clé qui ouvre la page de cette commande.

**Un condensat de l'adresse n'est pas un effacement.** L'ensemble des adresses
qu'une clientèle peut avoir s'énumère : un marchand qui possède sa liste de
diffusion condense chaque entrée et relit ses commandes anonymisées. Le
pseudonyme vient donc du CSPRNG, et il est tiré **une fois par ligne** — un
pseudonyme unique par personne aurait gardé ses commandes groupées, et un groupe
de commandes reste un profil même quand plus personne ne peut le nommer. Rien,
nulle part, ne conserve la correspondance ; c'est la seule valeur de toute la
CLI qui est faite pour être irrécupérable, et c'est pourquoi la commande exige le
slug saisi dans **tous** les environnements — une base de staging est le plus
souvent une copie restaurée de la production, avec les mêmes personnes dedans.

**La carte est déclarée parce qu'aucun schéma ne la porte, et elle est gatée
parce qu'une déclaration se périme.** `orders.email` et `products.name` sont tous
deux `TEXT NOT NULL` : la dérivation qui rend la sauvegarde complète n'existe pas
ici. Le compromis tient en une phrase : une heuristique sur le **nom** des
colonnes ne décide de rien, mais elle **refuse qu'une décision ne soit pas
prise** — toute colonne dont le nom peut porter une personne doit figurer dans la
carte, avec une action ou avec la raison de n'en avoir aucune, sans quoi la suite
échoue. Trente-six colonnes des quarante-trois migrations passent par là.
L'autre moitié, en revanche, est entièrement dérivée : quelles **lignes** sont
celles de la personne, ce sont les clés étrangères vers `orders` qui le disent, et
les quatre tables qui s'indexent sur un identifiant public au lieu du rowid sont
déclarées — sous un test qui refuse toute table portant une clé de commande sans
lien déclaré.

**Deux défauts sont sortis du lecteur de schéma, et aucun ne se voyait.** Les
deux dérivations lisent le texte du `CREATE TABLE` que porte `sqlite_master`,
pour s'épargner un processus wrangler par table sur une base distante. Ce marché
ne vaut que si le lecteur dit la même chose que SQLite — et il ne le disait pas.
Un commentaire de fin de ligne placé après une virgule (`status TEXT DEFAULT
'active', -- active | released`) tombe là où commence la colonne **suivante**, qui
se lit alors comme une clause sans nom : `checkout_reservations.expires_at`
disparaissait. Et un commentaire portant une apostrophe (`-- a total we didn't
have`, dans `refunds`) ouvrait un littéral qui avalait tout jusqu'au guillemet
suivant. Les deux étaient dans `migrations/`. Le test qui les a trouvés compare,
table par table, ce que le lecteur voit et ce que `PRAGMA table_xinfo` répond —
`table_xinfo` et non `table_info`, parce que celui-ci **cache** une colonne
générée virtuelle, et `orders.refunded_cents` en est une depuis la migration
0025. `generatedColumns`, dont dépend la restauration, lisait le même texte par
le même chemin.

**L'export est en clair, et c'est la décision.** Une sauvegarde est chiffrée
parce qu'elle est tous les acheteurs de la boutique et qu'elle est faite pour
dormir dans un dépôt. Un export est **une** personne, produit parce qu'elle l'a
demandé, et l'article 20 veut un format structuré et lisible par machine qu'elle
puisse effectivement utiliser : c'est du JSON, écrit en 0600, dans un répertoire
que Git ignore, et la commande dit que le fichier est à supprimer une fois
transmis. Le chiffrer n'aurait fait que déplacer le problème sur l'envoi de la
clé. Ce qu'il ne porte pas est nommé plutôt qu'omis : les jetons d'accès, parce
qu'un export voyage par e-mail et que celui-là est un mot de passe, et l'identité
de l'opérateur qui a examiné un remboursement, parce qu'un export est une
**divulgation** et que cette personne-là n'a rien demandé.

**Ce qui reste est laissé à un humain, et dit comme tel.** Le motif et la note
d'un remboursement sont du texte libre : une carte classe une colonne, elle ne
lit pas une phrase. La commande les compte, dit **où** ils sont — par
identifiant public, jamais en recopiant leur contenu, puisque le rapport finit
dans un ticket — et les laisse en place, parce qu'ils justifient un mouvement
comptable. Les identifiants Stripe restent pour la même raison inversée : les
effacer supprimerait le seul moyen de demander à Stripe le même effacement, et
la commande les liste comme une demande distincte à faire.

**Une anonymisation se vérifie en reposant la question.** Après l'écriture, les
mêmes prédicats sont réévalués : les racines ne doivent plus rien trouver, et
chaque colonne réécrite est relue. C'est ce qui rattrape le seul cas qu'aucun
soin dans le script ne peut couvrir — une commande passée par la même personne
entre la lecture et l'écriture. `restore` finit de la même façon et pour la même
raison (ADR 0005) : une restauration ne se teste pas « presque », et un
effacement encore moins, puisqu'il est le seul geste de cette CLI que rien ne
défait.

**Le double de wrangler porte maintenant une vraie base.** `d1 migrations
apply` applique les quarante-trois migrations du dépôt dans une base
`node:sqlite`, et `d1 execute` y exécute les instructions que la CLI produit.
Ce qui est éprouvé, ce sont donc les vraies contraintes, les vrais
déclencheurs, les vraies colonnes générées et le vrai découpeur d'instructions —
qui doit rester *aussi permissif que la plateforme*, apostrophes et
points-virgules compris dans une description produit, sous peine de faire
échouer la suite sur des données qui passent en production.

**Ce qui n'est PAS gaté, et pourquoi.** Trois choses, nommées plutôt qu'omises :

- **le chronomètre du critère de sortie.** La procédure existe et le tour
  complet est éprouvé ; ce qu'aucun double ne remplace, c'est une restauration
  minutée sur un compte Cloudflare réel. Cette ligne rejoint celles des jalons 6
  et 7 : les trois attendent le même premier passage réel ;
- **la supervision et les runbooks d'incident.** Une alerte se pose sur un
  compte Cloudflare, et un runbook décrit une procédure que quelqu'un a exécutée
  au moins une fois ; les deux attendent le même premier passage réel que les
  jalons 6 et 7. Depuis l'étape 0 de la certification, les runbooks sont écrits
  (`docs/operations/`) et la supervision est décidée : `shopctl monitor`, lancé
  chaque nuit, lit l'API GraphQL Analytics faute d'alerte Cloudflare
  équivalente aux plans d'une boutique ;
- **la rotation d'une clé.** `keygen` refuse d'écraser une clé existante — c'est
  elle qui ouvre les archives déjà prises — mais rien ne rechiffre un dépôt d'un
  jeu de clés vers un autre. Une agence qui doit tourner sa clé garde
  l'ancienne le temps que la rétention emporte les archives qu'elle ferme.

### Jalon 9 — Mise à jour de flotte

Durée indicative : 3 à 4 jours.

#### Livrables

- [x] tags du socle (`npm run check:release`, workflow `Release`) ;
- [x] `shopctl core upgrade` ;
- [x] `shopctl fleet status` ;
- [x] `shopctl fleet upgrade` ;
- [x] pull requests automatiques (`--open-pr`) ;
- [x] rapport de versions (`shopctl fleet report --format json`) ;
- [x] détection du drift ;
- [x] notes de migration (`docs/migrations/`).

#### Tests

- [x] mise à jour des deux boutiques témoins ;
- [x] thème inchangé ;
- [x] manifeste inchangé ;
- [x] conflit volontaire signalé ;
- [x] migration D1 additive ;
- [x] ancien Worker compatible avec le nouveau schéma — au niveau du schéma :
  l'écriture que la version précédente exécute est rejouée contre la base
  migrée ; ce qu'aucun double ne remplace est nommé plus bas ;
- [ ] rollback applicatif ;
- [x] boutique conservée sur l'ancienne version toujours fonctionnelle.

#### Critère de sortie

- [x] Une version du socle peut être proposée à plusieurs boutiques sans copie
  manuelle de fichiers et sans déploiement automatique non approuvé.
  `shopctl fleet upgrade --to <tag> --open-pr` fusionne un tag immuable dans
  chaque boutique déclarée, met son manifeste à jour, exécute ses portes et
  ouvre sa pull request ; aucune commande de ce chemin n'appelle
  `shopctl deploy`, et aucune ne fusionne une pull request. Éprouvé contre des
  dépôts git réels ; seule la forge est un double.

#### État

Le jalon tient en une phrase : **une version du socle se propose, elle ne
s'impose pas.** Tout le reste en découle, y compris ce qui a été refusé.

**Une flotte n'est pas découvrable, donc elle est déclarée.** `fleet.json` liste
les boutiques exploitées et le dépôt du socle dont elles prennent les versions,
et il vit dans l'espace de travail de l'agence — ni dans le socle, qui doit
rester neutre et que chaque client clone, ni dans une boutique. Balayer le
disque à la recherche de `client/client.yaml` aurait ramassé un essai
abandonné, le clone d'un collègue et la boutique d'un client parti ; la commande
qui lit cette liste **écrit**. Le registre est en JSON parce que le lecteur de
manifeste refuse les séquences délibérément (ADR 0008), et qu'un registre est
une liste : l'élargir pour servir un fichier que le commerçant ne voit jamais
aurait affaibli celui qui lit le fichier dont les valeurs deviennent des noms de
ressources Cloudflare.

**La version d'une boutique se lit dans son historique.** Le tag `v<semver>` le
plus récent fusionné dans `HEAD` fait foi ; `coreVersion` est une déclaration
que quelqu'un peut éditer. `shopctl core status` compare les deux et rapporte le
désaccord — c'est ce que l'ADR 0003 lui demande — et il le rapporte **même quand
le manifeste ne valide plus**, ce qui est le cas le plus fréquent : un manifeste
en avance sur son socle est refusé par la porte, et une commande d'état qui
refuserait de décrire la boutique laisserait l'exploitant sans rien.

**La dérive utile n'est pas la différence.** Une boutique diffère de son tag par
construction : son thème, son manifeste, ses contenus. Ce qui compte est ce
qu'elle a changé dans les fichiers que le **cœur** maintient, parce que c'est là
que la fusion devra choisir. Les fichiers **générés** sont comptés à part :
`wrangler.jsonc` est rendu depuis le manifeste, donc toutes les boutiques en
diffèrent depuis le jour de leur création, et une alerte toujours vraie
n'apprend qu'à ne plus la lire.

**Un conflit est laissé dans l'arbre.** La commande nomme chaque fichier et sa
propriété, s'arrête en code 6, et laisse les marqueurs : résoudre est un travail
git dans cet arbre, et un `--abort` automatique aurait détruit le seul
exemplaire de l'état à trois voies dont l'exploitant a besoin.
`--abort-on-conflict` existe pour l'appelant qui préfère l'inverse. Une boutique
en conflit n'arrête pas la flotte : l'échec est rapporté contre sa boutique et
la suivante est traitée.

**Trois refus sont durs, et chacun a coûté quelque chose ailleurs.** Un arbre de
travail modifié — la fusion mêlerait un travail en cours à un commit qui prétend
être une version du socle. Un retour en arrière — un tag publié est immuable
(ADR 0003). Une version qui réécrit une migration publiée — une base qui l'a
déjà exécutée ne la rejouera pas (ADR 0006), et la flotte diverge en silence.

**Publier une version est devenu une porte, parce que la première tentative a
échoué.** Une version du socle est écrite à **trois** endroits : `package.json`,
les manifestes témoins, et les notes de migration. Bumper le premier seul
produit une boutique qui fusionne le tag et **échoue à ses propres portes** —
`config:validate` compare chaque manifeste de l'arbre à la version du cœur, et
les témoins voyagent avec le socle. C'est arrivé au premier essai de bout en
bout de ce jalon. `npm run check:release` tient donc les trois d'accord à chaque
commit, refuse un tag déjà publié, refuse une migration réécrite et refuse une
migration destructive ; `node scripts/check-release.mjs --set <version>` écrit
la version partout et dépose le squelette des notes. Le workflow `Release`
exécute la suite complète **et** la construction depuis un clone vierge avant de
poser le tag — un tag est ce que quelqu'un clone.

**La porte a refusé la première publication, et elle avait raison.** Le premier
`Release` a été lancé pour `v0.1.0` ; ce tag existe depuis le jalon 6, et un tag
publié ne se déplace pas (ADR 0003). Ce qui avait fait croire le contraire est
plus intéressant que l'erreur : la porte ne consultait que les **tags du clone**,
et un clone fait sans tags — ce que rendent plusieurs hébergeurs de checkout —
répond « ce tag n'existe pas » pour un tag que le dépôt publie. Elle interroge
maintenant `origin` d'abord, et dit de quelle source vient sa réponse ; hors
ligne, elle annonce que la réponse ne vaut que localement plutôt que de la faire
passer pour celle du dépôt. Le socle est donc publié en **`v0.2.0`** : trois
jalons — paiement, exploitation, flotte — séparent `main` du jalon 6, et
`docs/migrations/v0.2.0.md` dit ce que le pas demande à une boutique (rien : ni
migration, ni binding, ni secret).

**Ce qui n'est PAS gaté, et pourquoi.**

- **le rollback applicatif.** La propriété qui le rend sûr est éprouvée — une
  migration additive est appliquée aux quarante-trois vraies migrations, puis
  l'écriture que la version précédente exécute est rejouée et acceptée ; une
  colonne arrivée `NOT NULL` sans défaut fait échouer ce test. Ce qui manque est
  le geste lui-même : redéployer la version d'avant sur un Worker réel, ce qui
  demande le même premier passage sur un compte Cloudflare que les jalons 6, 7
  et 8 attendent ;
- **la forge.** `gh pr create` et `gh pr list` sont joués par le double
  `test/fixtures/gh-double.mjs`, contre un dépôt git réel dont le remote GitHub
  est réécrit vers un dépôt nu local. La construction des arguments, l'analyse
  des réponses et le corps de la pull request — notes de migration comprises —
  sont les vrais ; le service ne l'est pas ;
- **le déploiement en staging après une fusion.** L'étape 5 du §3.4 reste une
  commande qu'un humain tape, listée dans la checklist que porte la pull
  request. L'automatiser reviendrait à déployer sans approbation, ce que le
  critère de sortie interdit.

### Jalon 10 — Certification finale

Durée indicative : 3 à 4 jours.

Le déroulé de la campagne — comptes, secrets, ordre des étapes, actions
humaines — est dans le [plan de certification](certification/plan.md).

#### Livrables

- [x] rapport de tests ;
- [x] rapport de sécurité ;
- [x] rapport de performance ;
- [x] preuve de restauration ;
- [ ] validation TVA/facturation — sous dérogation, reportée à la première
  boutique réelle, qui ne vend pas sans elle ;
- [x] checklist de lancement ;
- [x] documentation de support ;
- [x] décision go/no-go — **go sous conditions**, le 2026-10-27
  ([dossier de décision](certification/dossier-de-decision.md), section 6).

#### Critère de sortie

- [x] Tous les critères de la section 8 sont satisfaits ou font l'objet d'une
  dérogation écrite, datée et accompagnée d'une mesure compensatoire — les
  dérogations acceptées par Damien le 2026-10-27 (dossier, section 3).

## 7. Organisation de la CI

### 7.1 À chaque commit

Les noms ci-dessous sont ceux du dépôt. `npm run verify` enchaîne les quinze
premiers ; les autres sont des jobs distincts du workflow `Verify`.

- [x] chaîne d'outils (`npm run check:toolchain`) ;
- [x] scan de secrets de l'arbre suivi (`npm run check:secrets`) ;
- [x] manifestes, identifiants de flotte, neutralité du cœur
  (`npm run config:validate`) ;
- [x] propriété des chemins et dérive de `CODEOWNERS` (`npm run check:paths`) ;
- [x] cohérence de la version publiable — version, manifestes témoins et notes
  de migration d'accord, aucune migration publiée réécrite ou destructive
  (`npm run check:release`) ;
- [x] tests unitaires, de contrat storefront et d'import de catalogue
  (`vitest run` ; la porte catalogue s'adresse seule par
  `npm run test:catalog`) ;
- [x] diagnostics TypeScript et `.astro` (`astro check`) ;
- [x] frontière du storefront (`npm run theme:check`) ;
- [x] build de production et vérification du CSS compilé ;
- [x] scan de secrets des artefacts de build (`npm run check:secrets:artifacts`) —
  Vite fige `import.meta.env.*` à la construction, donc une valeur qui n'a
  jamais existé que dans un `.dev.vars` non suivi peut se retrouver compilée
  dans un bundle dont la moitié est servie aux navigateurs ;
- [x] dry run de déploiement et budgets de taille (`npm run check:deploy`) ;
- [x] porte de sécurité sur le Worker construit (`npm run test:security`, incluse
  dans `npm run test:integration`) — porte d'administration, Access, Turnstile,
  origine des formulaires, sessions, force brute, téléchargements, téléversements,
  traversée de chemin, en-têtes, absence de données personnelles dans les logs ;
- [x] intégration D1 en boîte noire (`npm run test:integration`) ;
- [x] pays Stripe cohérents avec le SDK épinglé ;
- [x] Worker MCP, typecheck et dry run (`npm run mcp:check`) ;
- [x] paquet `create-minshop` (`npm run scaffold:check`) ;
- [x] porte de propriété des chemins sur la pull request (job « File ownership ») ;
- [x] construction des boutiques témoins (job « Build shop »), qui fait aussi
  passer la porte de sécurité et le scan d'artefacts à la boutique **générée** :
  la campagne de certification du §1 s'exécute donc sur une boutique neuve le
  jour de sa création ;
- [x] construction de chaque thème que le job principal ne couvre pas
  (job « Verify theme ») ;
- [x] construction depuis un clone vierge (job « Build from a clean clone ») ;
- [x] porte navigateur par thème — axe, clavier, zoom, sans JavaScript,
  signature du design (job « Browser », `npm run test:browser`).
- [x] tests de la CLI — livrés aux jalons 2, 4, 6, 8 et 9 :
  `test/scripts/shopctl.test.mjs` (création), `catalog.test.mjs` (import),
  `provision.test.mjs` et `deploy.test.mjs` (compte, environnement,
  déploiement), `backup.test.mjs` et `restore.test.mjs` (archive et tour
  complet, contre les quarante-trois migrations réelles),
  `fleet.test.mjs` (mise à niveau d'un socle réel, flotte, pull requests) et
  `release.test.mjs` (porte de publication). Ils tournent dans `vitest run`,
  donc dans `npm run verify`, donc dans le job principal ;
- [x] isolation multi-client (`npm run test:tenant-isolation`) — deux boutiques
  témoins dans un seul compte et une seule forge, §8.3. Dans `vitest run` pour la
  même raison que les précédents : un défaut d'isolation qui n'est vu qu'à la
  campagne finale a déjà voyagé dans un tag ;
- [x] plancher de formatage (`npm run check:format`) — voir ci-dessous.

Objectif : moins de cinq minutes. Tenu : le workflow complet sur `main` prend
environ trois minutes et demie, les jobs tournant en parallèle.

Quatre entrées de la première version de cette liste ne désignaient aucun script
du dépôt. Trois avaient un nom réel — `npm run typecheck` est `astro check`, qui
couvre TypeScript et les diagnostics `.astro` en une passe ; `npm run test:unit`
est `vitest run` ; `npm run test:cli` arrive au jalon 2 avec la CLI.

La quatrième, `npm run format:check`, n'a pas d'équivalent : aucun formateur
n'est installé. La renommer vers `astro check` serait faux — un typecheck ne dit
rien de la mise en forme — donc la case est restée ouverte jusqu'à la décision.

**Décision (2026-10-06, étape 0 de la certification) : pas de formateur, un
plancher.** Une boutique reçoit chaque tag du socle par fusion (ADR 0016) : un
commit qui reformate le socle arrive en conflit dans chaque fichier du cœur
qu'une boutique a touché, et ce coût se paie une fois par boutique, à la montée
de version. L'arbre est déjà homogène ; `npm run check:format` garde ce qu'une
relecture ne voit pas et qu'une fusion remarque — fins de ligne LF, saut de
ligne final, aucun espace de fin, aucune indentation par tabulation dans le
code —, sur les seuls fichiers du cœur. Adopter Prettier reste possible : ce
serait un commit de reformatage unique, annoncé dans les notes de migration de
la version qui le porte.

### 7.2 À chaque pull request client

- [ ] `npm run verify` ;
- [ ] `npm run test:catalog` — le script existe depuis le jalon 4 ; ce qui
  manque ici est la CI du dépôt d'une boutique, pas la porte ;
- [x] `npm run test:tenant-isolation` — la porte existe et tourne déjà dans
  `vitest run`, donc dans `npm run verify`, donc à chaque commit du socle. La
  nommer séparément sert le dépôt d'une boutique, qui a besoin de la désigner
  seule ;
- [ ] `npm run test:e2e` ;
- [ ] `npm run test:a11y` ;
- [ ] `npm run test:visual`.

Les trois derniers noms ne désignent aucun script, comme les quatre du §7.1
avant eux, et pour la même raison : ils ont été écrits avant le dépôt. Ce qu'ils
décrivent existe et tourne — `npm run test:browser` les remplace toutes les
trois, ce que le README dit déjà : une seule suite Playwright contre le Worker
construit couvre le parcours, axe et la signature du design, par thème, dans son
propre job. Les découper en trois scripts qui construisent trois fois le même
Worker coûterait trois builds pour un signal identique.

Ce qui manque à cette section n'est donc pas une porte : c'est son sujet. Une
pull request client se fait dans le dépôt d'une **boutique**, et aucune n'existe
encore. Le socle porte les portes ; il ne peut pas porter la pull request de
quelqu'un d'autre. Les cases restent ouvertes et désignent cela.

### 7.3 Chaque nuit

- [x] D1 d'intégration propre ;
- [ ] checkout Stripe test ;
- [ ] webhook Stripe ;
- [ ] e-mail de test ;
- [ ] sauvegarde ;
- [ ] restauration vers un environnement éphémère ;
- [ ] smoke tests sur les deux boutiques témoins ;
- [x] audit des dépendances.

Le workflow `Nightly` (`.github/workflows/nightly.yml`, étape 0 de la
certification) porte les huit lignes. Les deux cochées tournent dans tout dépôt,
socle compris, sans compte : `npm run verify` sur une D1 bâtie des seules
migrations, et `npm audit` gaté au niveau `high` sur les dépendances
d'exécution du Worker et du serveur MCP. Dans une boutique, dépôt privé qui
paie ses minutes, la suite ne tourne que le lundi et à la demande : son
`Verify` la passe sur chaque commit de `main` (ticket #181). Les six autres interrogent le staging
d'une boutique — sauvegarde vers son bucket `-backups`, restauration de cette
archive par `shopctl restore --local` dans la D1 du runner, portes distantes,
session Stripe test expirée par l'API de Stripe dont le webhook doit rendre
l'unité réservée, e-mail de test — et restent ouvertes jusqu'à leur premier
passage réel (étape 8 de la certification). Chaque témoin est son propre dépôt
et porte ce workflow : les « deux boutiques témoins » sont deux nocturnes.

### 7.4 Avant la production

- [x] suite complète verte ;
- [ ] sauvegarde verte ;
- [x] migrations validées ;
- [x] smoke test staging vert ;
- [x] approbation GitHub Environment ;
- [x] smoke test production vert ;
- [x] rapport de déploiement conservé.

Le workflow `Deploy` (jalon 6) porte cette séquence : le job de vérification
passe **avant** l'approbation — un relecteur à qui l'on demande d'approuver une
mise en production doit approuver quelque chose dont on sait déjà que ça
construit et que ça passe sa suite —, le job de déploiement s'attache au GitHub
Environment qui porte les relecteurs obligatoires, `shopctl deploy` exécute le
smoke test public et le fait échouer s'il ne passe pas, et les deux rapports
JSON — ressources, verdicts de juridiction, bookmark, résultats du smoke test —
sont conservés quatre-vingt-dix jours en artefacts.

`sauvegarde verte` reste ouvert, mais plus pour la même raison : la sauvegarde
applicative existe depuis le jalon 8 (`shopctl backup`, plan §5.6, ADR 0005) et
son tour complet est éprouvé contre le vrai schéma, et depuis l'étape 0 de la
certification `shopctl deploy --env production` la prend lui-même, la copie dans
le bucket `-backups` de l'environnement et ne migre qu'ensuite — sans clé ou sans
bucket, il refuse de démarrer (ADR 0005, note du 2026-10-06). Ce qui manque est
le premier passage sur un compte Cloudflare réel. Le bookmark Time Travel pris avant les
migrations est un filet court terme, pas la sauvegarde, et le rapport le dit
avec ces mots.

## 8. Campagne finale de tests

### 8.1 Fonctionnel

- [ ] catalogue ;
- [ ] recherche ;
- [ ] catégories ;
- [ ] pagination ;
- [ ] variantes ;
- [ ] stock ;
- [ ] panier ;
- [ ] livraison ;
- [ ] promotions ;
- [ ] paiement ;
- [ ] remboursement ;
- [ ] e-mails ;
- [ ] administration ;
- [ ] export ;
- [ ] pages légales.

### 8.2 Paiement et cohérence

- [ ] commande créée une seule fois ;
- [ ] montant Stripe égal au montant D1 ;
- [ ] stock décrémenté une seule fois ;
- [ ] taxes et frais de livraison figés dans la commande ;
- [ ] webhook idempotent ;
- [ ] remboursement synchronisé ;
- [ ] échec d'e-mail sans perte de commande.

### 8.3 Isolation multi-client

- [x] deux dépôts — une boutique, un dépôt, une histoire : chacune pousse la
  sienne sur son propre remote, et aucun des deux remotes ne répond pour le
  commit de l'autre. C'est ce que la mise à niveau du §3.4 fusionne dans, donc
  deux boutiques qui partageraient une histoire prendraient le thème de l'autre
  à la prochaine version du socle ;
- [x] deux thèmes — `pilot-fr` sélectionne `atelier`, que le cœur ne possède
  pas ; `canary-minimal` sélectionne `market`, livré par le socle ;
- [x] deux Workers ;
- [x] deux bases — noms **et** identifiants distincts : la liaison D1 s'appelle
  `DB` dans toute la flotte, donc c'est l'identifiant rendu qui décide où une
  écriture atterrit ;
- [x] six buckets par paire d'environnements — images, fichiers et sauvegardes,
  staging et production. C'est un **compte** parce que la panne est un bucket
  *manquant* : un bucket de fichiers privés qu'une deuxième boutique réutilise
  remet les factures d'un commerçant à l'autre ;
- [x] aucun secret partagé — les secrets internes sont tirés par boutique et par
  environnement, chacun posé sur son seul Worker ; chaque dépôt reçoit son propre
  jeton Cloudflare par environnement — quatre jetons, aucun partagé — et aucune
  de ces valeurs n'apparaît dans un vecteur d'arguments ;
- [x] aucune donnée croisée — le catalogue témoin est importé dans **une** base
  et dans **un** bucket ; les trois autres bases du compte et les sept autres
  buckets sont vides. Et l'isolation est tenue par un **refus**, pas seulement
  par une observation : l'import s'arrête si le `wrangler.jsonc` de l'arbre
  décrit une autre boutique ou un autre environnement que celui demandé ;
- [x] versions du socle indépendantes — une boutique non sélectionnée reste sur
  sa version et passe toujours ses propres portes (`fleet.test.mjs`) ;
- [x] mise à niveau commune réussie — les deux boutiques témoins prennent le même
  tag, thème et manifeste inchangés (`fleet.test.mjs`).

Les sept premières lignes sont tenues par `npm run test:tenant-isolation`
(`test/scripts/tenant-isolation.test.mjs`), qui monte les deux boutiques témoins
**dans un seul compte Cloudflare et une seule forge** : c'est la seule
disposition où la faute est possible. Deux comptes, ou deux répertoires
temporaires, ne prouveraient que la séparation de deux répertoires.

Ce que la porte ne remplace pas. Les commandes, les rendus et le SQL sont les
vrais — les quarante-trois migrations du dépôt, l'import du catalogue témoin,
`shopctl repo` et `shopctl deploy` —, mais le compte Cloudflare et la forge sont
des doubles (`test/fixtures/wrangler-double.mjs`, `gh-double.mjs`). Les lignes
qui parlent de boutiques **déployées** — deux Workers répondant sur deux
origines, avec deux bases derrière — sont à rejouer telles quelles dans la
campagne finale, sur des comptes réels. La porte tient la moitié qui régresse,
et elle la tient à chaque commit.

### 8.4 Sécurité

- [ ] aucune vulnérabilité critique ou élevée non justifiée ;
- [ ] aucune clé dans Git, les logs ou les artefacts ;
- [ ] webhooks signés ;
- [ ] routes admin protégées ;
- [ ] rate limits actifs ;
- [ ] uploads contrôlés ;
- [ ] CSP et en-têtes présents ;
- [ ] aucune donnée de carte traitée par l'application ;
- [ ] aucune PII inutile dans les logs.

Sept de ces neuf lignes sont désormais gatées à chaque commit par
`npm run test:security` et `npm run check:secrets:artifacts` (jalon 8) ; elles
restent ouvertes ici parce que la campagne finale les rejoue sur une boutique
**déployée**, ce qu'aucune porte locale ne remplace. Les deux exceptions se
nomment : l'audit de vulnérabilités n'a pas de porte, et la CSP n'est que
partielle — `object-src`, `base-uri` et `frame-ancestors` sont posés sur toute
réponse depuis l'étape 0 de la certification ; `script-src` et `style-src` font
l'objet d'une dérogation écrite (`docs/certification/plan.md`, §6).

Le rejeu a son outil : `npm run test:security:remote` pose les mêmes questions
à une origine déployée — routes d'administration dérivées des fichiers,
assistant fermé, assertion Access forgée, origine des formulaires, traversée
de chemin, en-têtes sur chaque classe de réponse et sur les actifs statiques,
URL à capacité, erreur non rattrapée — et `npm run verify` le fait tourner
contre le Worker construit pour qu'il ne rencontre pas un Worker pour la
première fois le jour de la campagne.

### 8.5 Accessibilité et navigateurs

- [ ] zéro violation axe sérieuse ou critique ;
- [ ] navigation complète au clavier ;
- [ ] focus visible ;
- [ ] zoom 200 % ;
- [ ] contrastes suffisants ;
- [ ] Chrome desktop ;
- [ ] Firefox desktop ;
- [ ] Safari/iPhone ;
- [ ] Chrome/Android.

La porte navigateur vise aussi une boutique déployée :
`BASE_URL=… npm run test:browser:remote` retrouve dans le catalogue du marchand
les pages que les specs demandent et saute, en le disant, les états qu'il n'a
pas (une catégorie vide, la signature du design prise sur le jeu d'essai).

### 8.6 Performance

Objectifs internes initiaux :

- [ ] Lighthouse mobile supérieur ou égal à 90 en performance, accessibilité et SEO ;
- [ ] LCP inférieur ou égal à 2,5 secondes ;
- [ ] CLS inférieur ou égal à 0,1 ;
- [ ] INP inférieur ou égal à 200 ms ;
- [ ] aucune erreur Worker sous charge ;
- [ ] vingt utilisateurs virtuels pendant quinze minutes ;
- [ ] cinq checkouts concurrents sans survente.

Si le plan Workers Free dépasse régulièrement sa limite CPU ou génère des
erreurs de ressources, la boutique doit passer au plan Workers Paid.

- [x] Définir l'alerte et la procédure de passage au plan Workers Paid.

Les deux scénarios de charge existent (étape 0 de la certification) et
attendent leur passage sur staging : `npm run test:load:remote` (vingt
acheteurs, quinze minutes, la recherche cadencée sous son limiteur, échec sur
une seule 5xx) et `npm run test:last-unit:remote -- --product <slug>` (cinq
checkouts simultanés sur un stock vérifié à 1). L'alerte est `shopctl monitor`,
qui échoue au-delà de 1 % d'erreurs ou de 70 % d'un quota du plan gratuit et
que le nocturne lance chaque nuit ; la procédure est le runbook
`docs/operations/runbooks/worker-en-erreur.md`.

### 8.7 Résilience

- [ ] Resend indisponible ;
- [ ] webhook Stripe répété ;
- [ ] média R2 manquant ;
- [ ] échec réseau temporaire ;
- [ ] rotation des secrets ;
- [ ] mot de passe admin perdu ;
- [ ] rollback Worker ;
- [ ] restauration complète ;
- [ ] RTO inférieur ou égal à 60 minutes ;
- [ ] RPO inférieur ou égal à 24 heures.

### 8.8 Conformité et validation humaine

- [ ] revue des pages légales ;
- [ ] revue du consentement aux CGV ;
- [ ] revue TVA et facturation ;
- [ ] commande réelle ;
- [ ] remboursement réel ;
- [ ] lecture des e-mails dans Gmail, Outlook et Apple Mail ;
- [ ] recette par une personne extérieure au développement ;
- [ ] confirmation que les textes définitifs restent sous la responsabilité du
  marchand.

## 9. Conditions de déploiement d'une boutique

Un déploiement est bloqué lorsque :

- [ ] blocage si le manifeste est invalide ;
- [ ] blocage si la version du socle n'est pas supportée ;
- [ ] blocage si un test obligatoire échoue ;
- [ ] blocage si la sauvegarde préalable échoue ;
- [ ] blocage si le compte Cloudflare ne correspond pas ;
- [ ] blocage si la juridiction n'est pas celle attendue ;
- [ ] blocage si le bucket privé est public ;
- [ ] blocage si un secret est détecté ;
- [ ] blocage si une migration n'est pas rétrocompatible ;
- [ ] blocage si la staging n'a pas été validée ;
- [ ] blocage si l'approbation humaine production manque.

## 10. Estimation

| Jalon | Estimation |
|---|---:|
| 0 — Baseline | 2 j |
| 1 — Multi-client | 3–4 j |
| 2 — Générateur | 3–5 j |
| 3 — Socle français | 5–8 j |
| 4 — Catalogue | 3–4 j |
| 5 — Thème pilote | 4–6 j |
| 6 — Provisioning | 4–5 j |
| 7 — Paiement | 4–5 j |
| 8 — Exploitation | 5–6 j |
| 9 — Flotte | 3–4 j |
| 10 — Certification | 3–4 j |

Certaines tâches pourront se chevaucher, mais une version productisable complète
représente environ 35 à 45 jours de travail. Une version de démonstration peut
être obtenue plus tôt, après les jalons 0 à 7, mais ne doit pas être vendue avant
les tests d'exploitation et de restauration.

## 11. Jalons de décision

| Point de décision | Éléments exigés | Décision attendue |
|---|---|---|
| A — Socle | Jalons 0 à 2 | Minshop et la stratégie Git sont viables |
| B — France | Jalon 3 | TVA, facturation et conformité sont cadrées |
| C — Boutique | Jalons 4 à 7 | Le pilote est démontrable |
| D — Exploitation | Jalon 8 | Le pilote est exploitable |
| E — Flotte | Jalon 9 | L'offre est industrialisable |
| F — Certification | Jalon 10 | La commercialisation peut commencer |

## 12. Documentation obligatoire avant commercialisation

- [x] architecture et ADR ;
- [x] guide de création d'une boutique ;
- [x] guide d'import de catalogue ;
- [x] guide de personnalisation du thème ;
- [x] procédure Stripe et Resend ;
- [x] procédure de déploiement ;
- [x] procédure de sauvegarde et restauration ;
- [x] procédure de mise à niveau du socle ;
- [x] procédure d'incident et de violation de données ;
- [x] procédure de remboursement ;
- [x] procédure de départ d'un client ;
- [x] matrice des responsabilités agence/marchand ;
- [x] liste des sous-traitants techniques ;
- [x] modèle de recette et de procès-verbal de livraison.

## 13. Après le pilote

Pistes notées pendant le pilote et reportées après le MVP. Chacune demande sa
propre décision, et un ADR quand elle en contredit un ; les 13.1 et 13.2 sont
décidées et engagées.

### 13.1 Un compte Cloudflare payant mutualisé

Notée le 2026-10-15, pendant la décision CPU de l'étape 6 (jalon 10), et
décidée le 2026-10-28 : **un compte Cloudflare de l'agence, en Workers Paid,
héberge toutes les boutiques**
([ADR 0019](architecture/decisions/0019-compte-cloudflare-mutualise.md), qui
remplace l'ADR 0002 pour Cloudflare et la frontière de comptes de l'ADR 0015).
Workers Paid se facture au compte : un abonnement de 5 $ par mois porte le parc,
au lieu d'un par commerçant, et les limites du plan gratuit (10 ms de CPU par
requête, refus quotidien de D1) ne s'appliquent plus à aucune boutique.

Chaque boutique garde son Worker, sa base D1, ses buckets et ses secrets :
l'ADR 0001 tient. Stripe, Resend et le nom de domaine restent au nom du
commerçant. Le plafond d'un compte est de 250 crons, un par environnement : on
vise deux cents boutiques par compte, puis un second compte sur le même modèle.

Engagée en huit lots, dans cet ordre :

1. la décision écrite : l'ADR 0019, les statuts des ADR 0002 et 0015 ;
2. la garde d'isolement, livrée en v0.3.32 : un marqueur de propriétaire dans
   chaque base (dépôt et slug), que `provision` pose et que toute commande qui
   trouve la base par son nom relit avant d'y toucher, et `fleet verify` qui
   refuse deux boutiques revendiquant un même nom de ressource ou d'hôte ;
3. les domaines par Cloudflare for SaaS : un CNAME chez le commerçant, une route
   par nom d'hôte vers le Worker de sa boutique (`cloudflare.saasZone`, code
   livré en v0.3.32), après un essai réel sur le compte, vert le 2026-10-28 ;
4. le dépôt de flotte : les jetons du compte, Deploy et Nightly pour tout le
   parc ; plus aucun jeton Cloudflare dans le dépôt d'une boutique (`shopctl
   fleet init`, `fleet repo` et `repo --fleet`, livrés en v0.3.32) ;
5. les sauvegardes aux médias dédupliqués : sans elles, chaque archive recopie
   toutes les images, ce que ni la facture R2 ni la limite d'API du compte
   (1 200 requêtes par 5 minutes) ne tiennent à l'échelle du parc (pool de
   médias scellés dans le bucket `-backups`, archives au format 2, livrés en
   v0.3.32) ;
6. la documentation d'exploitation : la sortie d'un client devient une
   migration, Cloudflare devient un sous-traitant ultérieur de l'agence
   (`docs/operations/`, avec la mise en ligne, les responsabilités et les
   runbooks de fuite de secret et de violation de données, en v0.3.32) ;
7. la supervision du compte : la consommation du mois contre les volumes inclus,
   et la facture projetée (`shopctl fleet usage`, lancé par le Nightly de la
   flotte, en v0.3.32) ; pour un compte qui démarre en Workers Free, le jour le
   plus chargé contre les quotas du compte et ses cinq crons (`--plan free`) ;
8. la migration du pilote de son compte client vers le compte mutualisé, qui
   répète la sortie d'un client dans l'autre sens.

L'essai du lot 3 et le lot 8 touchent de vrais comptes : Damien a donné son
feu vert le 2026-10-28. L'essai s'est joué le soir même par
`scripts/saas-trial.mjs`, selon sa
[fiche](certification/compte-mutualise-essai-saas.md) : **vert** à 22 h 56 UTC,
chaque nom d'hôte mène à son Worker en HTTPS et rien d'autre n'y mène. La zone
SaaS est dg-tech.dev. Deux écarts à la fiche (§4) : la double authentification
du compte mutualisé est une application, et une clé matérielle est à poser
avant le lot 8 ; dg-tech.dev, choisi par Damien, porte aussi le site et les
e-mails de l'agence. Le lot 8 a sa
[fiche](certification/compte-mutualise-migration-pilote.md), répétée en
doublure le 2026-10-28 ; les défauts trouvés sont corrigés en v0.3.33.

**Le lot 8 est fait**, les 29 et 30 octobre 2026 (§10 de la fiche) :
pilote-certif sert depuis le compte mutualisé depuis le 29 à 21 h 24 UTC,
déployé et sauvegardé par la flotte (`DamienGR/minshop-fleet`), et B a été
détruit le 30 après le premier Nightly programmé de la flotte, vert. La
coupure a duré vingt-six minutes vue du poste de Damien, pas les cinq
annoncées : le cache négatif du DNS garde une réponse vide trente minutes.
La clé matérielle, commandée, n'était pas arrivée : la migration s'est faite
sous l'application d'authentification, et la clé se pose à réception. Ce que
la migration a trouvé est corrigé en v0.3.34, dont un `provision` qui, depuis
un arbre portant le rendu de B, posait le marqueur vers la base de B. Les huit
lots sont livrés. Le compte est encore en Workers Free
(`MINSHOP_ACCOUNT_PLAN=free`), et la nuit le juge contre les quotas du compte.

Sources relevées le 2026-10-15 puis le 2026-10-28 sur developers.cloudflare.com :
tarifs et limites de Workers, D1, R2 et KV, tarifs d'Observability au
2026-12-01, rôles par Worker et permissions des jetons, limite de l'API,
offres de Cloudflare for SaaS et de Turnstile.

### 13.2 Une certification courte par boutique

Notée et décidée le 2026-10-27, après la décision du jalon 10. La campagne du
pilote a pris trois semaines parce qu'elle certifiait le socle ; une boutique
de quelques heures, vendue quelques centaines d'euros, ne peut pas la
rejouer. Engagée : une boutique hérite de la certification du socle tant
qu'elle porte un tag publié au moins égal à `v0.3.28` sans diverger d'un
fichier du socle, `shopctl certify --env production` juge en lecture seule ce
qui lui est propre, et un fichier d'attestations consigne la recette du
commerçant ([parcours court](certification/par-boutique.md)). La preview sur
le compte de l'agence devient facultative : la production se construit
directement sur le compte du client, fermée jusqu'à l'ouverture
([ADR 0015](architecture/decisions/0015-cycle-de-vie-d-une-boutique.md),
amendé le même jour).

### 13.3 Les points relais et les expéditions par Boxtal

Notée le 2026-10-26 (ticket #123), **décidée le 2026-10-30** : le client
choisit un point relais à la commande, et la boutique traite la commande
jusqu'à ce point. Les points relais étaient hors périmètre (§2.2,
[ADR 0007](architecture/decisions/0007-perimetre-fonctionnel.md)) ;
l'[ADR 0020](architecture/decisions/0020-expeditions-par-boxtal.md), accepté
par la fusion de la PR #135, en fait une option de l'offre, éteinte par défaut
et certifiée avant la première vente qui s'en sert.

Damien a fixé le 2026-10-30 un agrégateur plutôt que Mondial Relay en direct,
puis un seul prestataire pour toutes les expéditions : **Boxtal**, sans
abonnement, pour la recherche des points, les étiquettes à domicile et en
relais, et le suivi. Shippo sort de l'offre, son code reste désactivé ;
Sendcloud est le repli. La recherche des points est faite par le serveur et
sans JavaScript obligatoire, et Stripe passe par l'étape `/checkout` dès qu'un
tarif relais existe.

Engagée en six lots, dans cet ordre :

1. la décision écrite : l'ADR 0020 accepté, les statuts de l'ADR 0007, des
   §2.1 et §2.2 et du README (faits le 2026-10-30) ; un compte de test Boxtal,
   et un corpus de réponses relevées dans son bac à sable (recherche,
   expédition, étiquette, suivi), relevé le 2026-10-30 dans
   `test/fixtures/boxtal/`. L'[ADR 0021](architecture/decisions/0021-boxtal-apres-le-bac-a-sable.md),
   accepté par la fusion de la PR #137, en tire ce qui change :
   - pas de devis en v3 : il passe par la v1, en option, et l'achat reste en
     v3. Le devis v1 est relevé à son tour, le même jour : le code d'offre v3
     assemble ses codes de transporteur et de service ;
   - pas d'idempotence : l'achat incertain se lève avec le commerçant ;
   - l'étiquette relue à la demande ;
   - l'URL de suivi rendue par Boxtal ;
2. les ports `PickupPointProvider` et `LabelProvider`, `labels.ts` devenu
   l'adaptateur Shippo, l'adaptateur Boxtal et ses clés dans le coffre, testés
   sur ce corpus (faits le 2026-10-30, sans appelant encore : les ports dans
   `src/features/shipping/provider.ts`, avec un troisième pour le devis,
   Boxtal dans `src/features/shipping/boxtal/`, quatre noms au coffre). Le
   module Shippo ne partage encore que le type de résultat : la fiche commande
   ne passe aux ports qu'au lot 3. L'adaptateur du devis v1 :
   - désigne une offre par son code v3, `<transporteur>-<service>`, jamais par
     le seul service (`DomicileFrance` existe chez `MONR` et chez `BMON`) ;
   - ne demande que les offres retenues (`offers[N]`, les deux codes collés),
     et ne garde que celles qu'il a demandées, puisque la v1 ignore sans
     erreur un filtre qu'elle ne connaît pas (`35`) ;
   - rend le prix hors taxes, celui que l'achat en v3 confirme ;
   - se teste aussi sur l'offre absente (`38`) et les erreurs (`36`, `39`) ;
3. l'étiquette à domicile achetée chez Boxtal depuis la fiche commande, sur
   une offre retenue dans Réglages (une offre retenue que le devis ne rend pas
   y est « non proposée pour ce colis »), le suivi et son URL gardée sur la
   commande, Boxtal à la place de Shippo dans Réglages et dans la liste des
   sous-traitants, qui décrit ce qu'une boutique fait tourner (fait le
   2026-10-30, en doublure sur le corpus : `boxtal/orderLabel.ts`, la
   migration 0047, `test/integration/boxtal-labels.mjs`). Le bac à sable a
   montré qu'une commande reste `PENDING` 14 à 20 s, sans suivi ni document
   (corpus `43` à `52`) : l'achat s'enregistre d'abord, le numéro arrive à la
   relecture du suivi, et la fiche offre « Relire le suivi » quand Boxtal
   tarde. Boxtal exige le téléphone du destinataire, que la boutique ne
   demandait pas : le commerçant le saisissait à l'achat, jusqu'au lot 4. Le
   runbook
   [etiquette-incertaine](operations/runbooks/etiquette-incertaine.md) règle
   l'achat incertain et le doublon ;
4. le tarif `relay` par offre Boxtal (document d'expédition en version 4),
   l'étape `/checkout` pour tous les moyens de paiement, la valeur `relay` de
   `delivery_method` et les colonnes du point (réservation, paiement en
   attente, commande), classées pour l'effacement. Le téléphone du
   destinataire se demande à la commande (décision de Damien, 2026-10-30),
   avec l'adresse, dès que les clés v3 de Boxtal sont au coffre : une boutique
   qui expédie à la main ne le collecte pas. L'étape `/checkout` le demande,
   l'API JSON le lit dans `ship_to` et la page de Stripe le collecte ; il
   entre dans l'instantané de l'adresse, que l'effacement réduit au pays, et
   la fiche commande le préremplit à l'achat de l'étiquette (fait le
   2026-10-30 : `features/shipping/recipient.ts`,
   `test/integration/checkout-phone.mjs`). C'est une précision de l'ADR 0020,
   qui le faisait demander par Stripe sur le parcours relais : ce parcours
   passe par `/checkout`, qui le demande là, comme pour les autres moyens de
   paiement. Le tarif `relay` existe (fait le 2026-10-30, sans appelant à
   la commande) : il nomme l'une des neuf offres relais du devis du bac à
   sable et se fixe au forfait ou au poids, comme un tarif à domicile ;
   l'éditeur le propose quand `features.relayPoints` est allumé au build ; le
   calcul ne le chiffre que pour un appelant qui sait faire choisir un point
   (`relayOffers`), et la livraison offerte reste une livraison à domicile.
   Le document passe en version 4. Une offre que le socle ne liste plus est
   refusée à l'enregistrement mais ne rend pas le document invalide : elle
   sort du choix. Le point se choisit à `/checkout` (fait le 2026-10-30 pour
   tous les moyens de paiement : `features/shipping/relay.ts`, la migration
   0048, `test/integration/checkout-relay.mjs`). L'étape des tarifs
   cherche les points de chaque offre relais autour de l'adresse saisie, en
   cache une heure par offre et par adresse ; une offre dont la recherche
   échoue ou ne trouve rien sort du choix, et la commande continue. Un tarif
   relais mène à une étape de plus, la liste des dix points les plus proches,
   sans JavaScript ; un point posté n'est cru que si la recherche l'a servi.
   Le point (offre, code, nom, adresse) entre dans la réservation, que
   `recordPaidOrder` recopie sur la commande avec `delivery_method` = `relay`.
   Le paiement en attente n'en garde pas de copie, contrairement à ce que
   prévoyait l'ADR 0020 : chaque moyen de paiement règle à partir de la même
   réservation. L'effacement réduit le point au pays sur la commande comme
   sur la réservation, que la carte des données personnelles atteint
   désormais. Un paiement par carte vers une zone qui a un tarif relais passe
   aussi par `/checkout` (décision de Damien, 2026-10-30, qui s'écarte de
   l'ADR 0020) : l'adresse et le téléphone s'y saisissent une seule fois, le
   tarif et le point s'y choisissent, et la session Stripe ne reçoit que le
   tarif choisi, sans collecte d'adresse ni de téléphone. Une zone sans tarif
   relais garde le passage direct par la page de Stripe. Le webhook de Stripe
   ne rend alors pas d'adresse : la réservation la garde (`ship_address`) et
   `recordPaidOrder` la recopie sur la commande, puis l'efface. Une
   réservation libérée avant que Stripe ait une session l'efface aussitôt ;
   une réservation expirée ou en échec la garde trois jours, le temps des
   relances de webhook de Stripe, et le balayage qui masque son lien d'invité
   l'efface. Une session sans collecte d'adresse se vérifie en mode test
   au lot 6, avec Stripe Tax, qui calcule alors l'impôt sur l'adresse de
   facturation. L'option se construit (`features.relayPoints` dans le
   `store.config.ts` de la boutique) : la staging qui la répète porte le build
   de la production. La variable `RELAY_POINTS` (`on`) ne sert qu'aux essais
   locaux et aux tests, le gabarit de `wrangler.jsonc` ne la rendant pas ;
5. le point dans les e-mails, la fiche commande et l'export CSV, et
   l'étiquette relais (fait le 2026-10-30, en doublure sur le corpus). Le
   point se lit dans l'e-mail de confirmation, celui d'expédition, la page de
   commande de l'acheteur, et, avec son code et son offre, dans l'avis au
   commerçant et la fiche commande ; l'export prend le mode de livraison, le
   code et l'adresse du point. Un point que l'effacement a réduit au pays ne
   se lit plus nulle part. L'étiquette d'une commande en relais s'achète sur
   l'offre du point, quelles que soient les offres à domicile retenues, et
   vers le point lu sur la commande, jamais sur le formulaire
   (`pickupPointCode`, corpus `11`) ; Boxtal refuse un point qu'il ne
   connaît pas (`17`), et la fiche le dit au commerçant. Changer de point
   après la commande n'est pas prévu : le commerçant prévient l'acheteur,
   achète l'étiquette dans Boxtal et saisit le suivi à la main ;
6. la campagne en doublure sur le bac à sable, puis en réel jusqu'au retrait
   d'un vrai colis en relais, avec l'URL de suivi vérifiée ; la commande réelle
   attend le feu vert de Damien. Sa fiche,
   [points-relais-commandes](certification/points-relais-commandes.md)
   (écrite le 2026-10-30, sur le socle `v0.3.35`), la mène sur pilote-certif :
   une staging temporaire sur `workers.dev`, Boxtal en bac à sable et Stripe en
   mode test, pour une étiquette en relais et une à domicile, puis détruite ;
   ensuite la production, Boxtal et Stripe en réel. Le
   [runbook des points relais](operations/runbooks/point-relais.md) prend les
   incidents que l'ADR 0020 range dans `docs/operations/` (tarif absent, point
   refusé, colis non retiré, retour, panne de Boxtal) ; le délai de garde de
   Mondial Relay y entre après la commande réelle. Un écart avec la
   vérification de l'ADR 0020 : la porte navigateur ne passe pas encore par
   `/checkout`, faute d'un Boxtal simulé sous `wrangler dev`. Le choix du point
   sans JavaScript est tenu par `test/integration/checkout-relay.mjs`, et la
   fiche le regarde à la main, sur un téléphone et sans JavaScript.
   La partie A, la répétition sur le bac à sable, est passée les 1er et
   2 novembre 2026 (preuves pilote#50) : elle a trouvé un défaut, le
   transporteur `other` d'une étiquette relais, corrigé dans `v0.3.36` et
   revérifié sur la staging avant sa destruction. La partie B, la commande
   réelle, est reportée à la recette du premier site client (décision de
   Damien, 2026-11-02) : elle se fera sur cette boutique, qui allume
   l'option pour sa recette. D'ici là, le lot 6 reste ouvert et aucune autre
   boutique réelle n'allume `features.relayPoints`.

### 13.4 Les produits personnalisables

Notée le 2026-11-02 (ticket #125) : l'acheteur saisit un texte libre dans des
champs que le commerçant règle sur la fiche du produit (un libellé, un texte
d'aide, un nombre maximal de caractères), et le texte se lit sur le produit,
dans le panier et dans la commande. L'exemple du ticket est un sac brodé d'un
prénom, « Nom à broder », 15 caractères au plus. La personnalisation complexe
reste hors périmètre (§2.2) ;
l'[ADR 0022](architecture/decisions/0022-produits-personnalisables.md),
accepté par la fusion de la PR #149, fait entrer ce cas simple dans l'offre. Aucun des jalons
0 à 10 n'avance.

Fait le 2026-11-02, en un seul lot :

- jusqu'à cinq champs par produit, dans la section « Personnalisation » de sa
  fiche d'administration, obligatoires par défaut, facultatifs au choix
  (`product_custom_fields`, migration 0049, identifiant `cfld_`) ;
- un texte d'une ligne, compté en caractères, refusé et non tronqué quand il
  manque ou dépasse, sans supplément de prix (une broderie payante se vend par
  une option à côté) : `src/features/products/customization.ts` ;
- deux textes différents font deux lignes de panier, le texte voyageant dans
  la clé de ligne du cookie ; le panier rejuge chaque ligne contre les champs
  du moment ;
- l'achat immédiat d'un produit à champs poste vers `/express`, puis
  `/checkout` par un 307 : le texte n'est jamais dans une URL ni dans un
  journal ;
- le texte copié sur `order_items.customization`, le libellé du moment avec
  lui, porté jusque-là par la réservation (`checkout_reservations`), qui
  l'efface au règlement, à la libération, ou trois jours après un abandon ;
  la page Lightning, qui règle à partir du paiement en attente, le lit sur la
  réservation ;
- lu sur la fiche produit, le panier et son tiroir, `/express`, `/checkout`,
  la page de commande, la fiche commande, l'e-mail de confirmation, l'avis au
  commerçant, et la page de Stripe en description de l'article ; l'API JSON
  décrit les champs et lit `customization` sur chaque article ;
- classé `erase` dans la carte des données personnelles : exporté à la
  demande, vidé à l'effacement.

Tenu par `test/integration/customization.mjs`. Reste à faire : la recette de
la première boutique réelle qui vend un produit personnalisé, sur ce
parcours. Publié dans le socle `v0.4.0`, dont les notes listent la migration
0049.

### 13.5 Le paiement par virement

Noté le 2026-11-02 (ticket #146) : l'acheteur choisit le virement bancaire au
moment de payer, reçoit le RIB du commerçant et une référence, et la commande
n'est enregistrée qu'à réception des fonds. Le site actuel de la première
boutique réelle le propose déjà, avec huit jours de réserve. Damien a choisi la
piste B du ticket, le rapprochement à la main, plutôt que le virement de
Stripe ; l'[ADR 0023](architecture/decisions/0023-paiement-par-virement.md),
accepté par la fusion de la PR #151, amende l'ADR 0007 qui ne connaissait
que la carte. Aucun des jalons
0 à 10 n'avance.

Fait le 2026-11-02, en un seul lot :

- un moyen de paiement `bank_transfer`, ouvert dès qu'un titulaire et un IBAN
  valide (clé ISO 13616) sont saisis dans Admin → Réglages → Paiements, avec un
  BIC facultatif et un délai de 1 à 30 jours, 8 par défaut ; en service, il
  retire la démonstration comme Stripe :
  `src/features/payments/bankTransfer.ts` ;
- le parcours par `/checkout` (adresse, tarif, point relais, CGV), une
  réservation `active` pour le délai réglé, une ligne `pending_payments`
  (`backend = 'bank_transfer'`), jamais une commande impayée ;
- la page du virement, `/pay/<jeton>` : titulaire, IBAN par groupes de quatre,
  BIC, montant, référence (les dix caractères de `ord_`, en capitales),
  échéance et récapitulatif ; un panier sans rien à expédier y arrive
  directement, et la page demande l'e-mail ;
- deux e-mails au moment de la commande, hors outbox : la copie de la page à
  l'acheteur, l'annonce du virement attendu au commerçant ;
- dans Admin → Commandes, la liste des virements attendus, lue par l'index de
  la migration 0050, avec « Virement reçu », qui écrit la commande par
  `recordPaidOrder`, et « Abandonner », qui remet le stock en vente ;
- l'échéance libère le stock par le balayage de cinq minutes ; un virement
  reçu après reste enregistrable et reprend le stock, un manque devenant une
  anomalie de stock (choix de Damien, 2026-11-02) ;
- l'API JSON rend le RIB, le montant, la référence et l'échéance
  (`flow: 'bank_transfer'`).

Tenu par `test/integration/bank-transfer.mjs`, et la lecture de la liste par
`test/integration/history-reads.mjs`. Reste à faire : la recette de la
première boutique réelle qui l'allume (une commande par virement, l'e-mail
reçu, l'enregistrement, la confirmation). Publié dans le socle `v0.4.0`, dont
les notes listent la migration 0050.

### 13.6 La franchise en base de TVA

Noté le 2026-11-02 (ticket #148) : un vendeur en franchise en base (art. 293 B
du CGI) ne facture pas de TVA et doit l'écrire. La première boutique réelle est
dans ce cas, et la certification l'avait reporté jusqu'à elle (fiche de
l'étape 11, § 3, question 5 ; dossier de décision, ligne « validation TVA et
facturation »). L'[ADR 0024](architecture/decisions/0024-franchise-en-base-de-tva.md),
accepté par la fusion de la PR #153, amende l'ADR 0010. Aucun des jalons 0 à 10 n'avance ; la part
« franchise » de la condition « validation TVA et facturation » du go de
l'étape 11 est levée côté socle, la réponse de l'expert-comptable restant due.

Fait le 2026-11-02, en un seul lot :

- au manifeste, `commerce.vatExemption: franchise` à la place de
  `defaultVatRate`, une des deux exactement (règle `vat-rate-or-exemption`),
  sans version de schéma : les manifestes publiés valident tels quels ;
- dans `src/store.config.ts`, `legal: { vatExemption: 'franchise' }`, qui
  l'emporte sur tout taux ; `npm run config:validate` refuse, dans une
  boutique, un manifeste et une construction qui ne disent pas la même TVA
  (`scripts/store-vat.mjs`) ;
- la migration 0051, `vat_exemption` sur la commande et la réservation : une
  commande en franchise enregistre un taux et une TVA à 0 et son exonération,
  portées depuis la réservation ;
- « TVA non applicable, art. 293 B du CGI », lue sur la commande, sous le
  total de la page de commande, de l'e-mail de confirmation et de l'avis au
  commerçant ;
- l'export CSV : 0 dans `VAT rate` et `VAT included`, et une dernière colonne
  `VAT exemption` ; une commande sans ventilation les laisse vides ;
- la suite d'intégration attend la TVA que la boutique configure, et non plus
  20 % : une boutique en franchise passe `npm run verify`.

Tenu par `src/features/legal/vat.test.ts`, les tests des e-mails, ceux du
manifeste et de `shopctl new`, `test/integration/terms.mjs` et
`test/integration/d1-integration.sh`. Reste à faire : la réponse écrite de
l'expert-comptable sur les endroits de la mention (au pied de page et sur le
reçu de Stripe, le socle ne l'écrit pas) et la mention dans l'article « Prix »
des CGV du commerçant. Publié dans le socle `v0.4.0`, dont les notes listent
la migration 0051.

### 13.7 Le formulaire de contact

Noté le 2026-11-02 (ticket #147) : une page de contact où le visiteur laisse
son nom, son e-mail, un téléphone facultatif, un motif et son message, que le
marchand reçoit par e-mail et auquel il répond directement. Pour la première
boutique réelle, le motif « Sur mesure » est la porte d'entrée des commandes sur
mesure. Damien a choisi d'envoyer sans rien garder ;
l'[ADR 0025](architecture/decisions/0025-formulaire-de-contact.md), accepté par
la fusion de la PR #155, amende l'ADR 0007, qui ne parlait que de pages éditoriales et légales. Aucun
des jalons 0 à 10 n'avance.

Fait le 2026-11-02, en un seul lot, sans migration :

- le formulaire sous une page publiée choisie dans Admin → Réglages →
  Formulaire de contact : la page lui sert d'introduction et la navigation y
  mène comme à toute page ; `/contact` y redirige (302), ou répond 404 ;
- un destinataire propre, à défaut celui des alertes de commande, et des motifs
  modifiables (dix au plus ; vide, la liste par défaut) ; le formulaire n'est
  affiché que si l'e-mail est configuré et qu'un destinataire existe ;
- les champs nom, e-mail, téléphone facultatif, motif et message, refusés et
  non tronqués, le texte rendu au visiteur avec un message par champ ;
  `src/features/contact/form.ts` ;
- `replyTo` dans le port e-mail, chez Resend et sur la liaison de Cloudflare :
  « Répondre » écrit au visiteur ;
- l'origine contrôlée, une limite de cinq envois par minute et par client
  (`CONTACT_RATE_LIMITER`), un champ piège, et Turnstile quand il est activé ;
- rien en base, rien du message dans les journaux ; un envoi qui échoue rend
  la page avec le texte.

Tenu par `test/integration/contact.mjs` et `test/browser/contact.spec.mjs`.
Reste à faire : la recette de la première boutique réelle (sa page de contact,
ses motifs, un message reçu et une réponse) et la mention du formulaire dans
sa politique de confidentialité. Publié dans le socle `v0.4.0`, dont les notes
nomment la liaison `CONTACT_RATE_LIMITER`.

### 13.8 Les données de vitrine de la première boutique réelle

Noté le 2026-11-03 : la recette de la boutique Artisagna a ouvert cinq tickets
sur ce que son thème doit pouvoir lire pour remplacer les textes et les choix
écrits en dur dans son gabarit d'accueil. Le thème de la boutique est à elle ;
le socle ajoute des champs aux modèles de vitrine, et les thèmes livrés n'en
affichent aucun, leur rendu est inchangé. Aucun des jalons 0 à 10 n'avance.

Fait le 2026-11-03, une PR (#166, fusionnée par Damien le jour même, qui
accepte les ADR 0026 et 0027), un commit par ticket :

- **#158, les catégories présentées** : une image (un usage de la médiathèque,
  invariant 10) et une description de 300 caractères au plus par catégorie
  (migration 0052) ; `CatalogPageModel.categories` porte les catégories de
  premier niveau avec leur image, leur description et leurs sous-catégories ;
- **#161, les variantes sur les cartes** : chaque carte porte ses variantes
  actives (libellé, disponibilité, photo propre), `variantLabel` et
  `priceVaries` ; le prix affiché est celui de la variante la moins chère. La
  lecture reste une requête par page (colonne JSON corrélée, mesurée en
  `rows_read`) ;
- **#164, le produit mis en avant** : `CatalogPageModel.featured`, choisi dans
  Admin → Réglages ; sans choix, ou si le produit choisi est désactivé ou
  supprimé, le plus récent en stock, sinon le plus récent (repli choisi par
  Claude, à confirmer par Damien) ;
- **#159, les étiquettes** : des étiquettes libres par produit, que le thème
  interprète (choix de Damien) ; [ADR 0026](architecture/decisions/0026-etiquettes-produit.md),
  migration 0053, champ de la fiche produit, colonne `tags` de l'import ;
- **#165, les textes du thème** : des emplacements déclarés par le thème dans
  `texts.ts` (choix de Damien), écrits dans Admin → Textes du thème ;
  [ADR 0027](architecture/decisions/0027-textes-du-theme.md), migration 0054.

Tenu par `test/integration/theme-data.mjs` (une vraie D1, cinq cents produits)
et les suites de `test/storefront/`. Reste à faire : le thème de la boutique
Artisagna, dans son propre dépôt, qui lit ces champs après la montée du socle,
et la recette de son accueil.

### 13.9 Le commentaire de l'acheteur et les espaces des libellés

Noté le 2026-11-03 : deux autres tickets de la recette de la boutique
Artisagna. Aucun des jalons 0 à 10 n'avance.

Fait le 2026-11-03, une PR (#169, fusionnée par Damien le jour même, qui
accepte l'ADR 0028), un commit par ticket :

- **#160, les espaces autour du gras** : Astro supprime le saut de ligne
  entre deux morceaux de texte en ligne, et huit phrases du socle se
  rendaient collées (« Facultatif.Les variantessont des choix »). Une
  phrase est désormais une seule clé du catalogue, ses mots marqués `**gras**`,
  `` `code` `` ou `[lien]`, rendue par `src/features/i18n/Rich.astro` ;
  `test/i18n/inline-spacing.test.mjs` refuse le motif dans tous les gabarits
  du socle ;
- **#162, le commentaire de commande** : un champ facultatif de 500
  caractères, retours à la ligne gardés, refusé et non tronqué, derrière un
  réglage éteint par défaut (choix de Damien) ;
  [ADR 0028](architecture/decisions/0028-commentaire-de-commande.md),
  migration 0055. Sur le panier, l'achat immédiat et `/checkout`, porté par
  la réservation jusqu'à la commande, lu sur la page de commande, la fiche
  d'administration et les deux e-mails ; effacé avec les données de
  l'acheteur, jamais journalisé.

Tenu par `test/integration/order-comment.mjs` et
`src/features/products/SectionIntro.test.ts`. Reste à faire : allumer le
réglage dans la boutique Artisagna et le recetter (une commande commentée,
l'avis reçu), et nommer le champ dans sa politique de confidentialité.

### 13.10 La carte d'un lieu dans une page

Noté le 2026-11-03 (ticket #163), à la recette de la première boutique réelle :
sa page « Où me trouver » montre une carte par point de vente, que le Markdown
sans HTML des pages (invariant 11) ne pouvait pas porter. Damien a choisi une
carte statique dont la boutique relaie les tuiles, plutôt qu'une iframe ;
l'[ADR 0029](architecture/decisions/0029-carte-d-un-lieu.md) le consigne.
Aucun des jalons 0 à 10 n'avance.

Fait le 2026-11-03, en un seul lot, sans migration (PR #168, fusionnée par
Damien le jour même, qui accepte l'ADR 0029) :

- un bloc de code `carte` (lieu, adresse, position, zoom) que l'éditeur insère
  par son bouton « Carte », dessiné par `renderMarkdown()` sur les pages
  seulement : une mosaïque de tuiles en CSS, une épingle, l'attribution, le nom,
  l'adresse et deux liens vers OpenStreetMap et Google Maps, sans script ;
- les tuiles servies par la boutique, `/map-tiles/<page>/<z>/<x>/<y>`, qui ne
  relaie que celles d'une carte d'une page publiée, avec un User-Agent qui la
  nomme et la fraîcheur qu'annonce le serveur, puis les garde dans le cache de
  l'arête ; l'aperçu de l'éditeur passe par `/api/admin/map-tiles/` ;
- un bloc illisible garde la page en brouillon et l'aperçu dit ce qui ne va pas,
  ligne par ligne ;
- le serveur de tuiles, OpenStreetMap par défaut, réglable dans
  `store.config.ts` (`maps`).

Tenu par `test/integration/place-map.mjs`. Reste à faire : la page « Où me
trouver » de la première boutique réelle, une carte par point de vente, vue en
production sur son domaine.

### 13.11 Le raccourci d'édition sur la fiche produit

Noté le 2026-11-04 (ticket #178) : sur une fiche produit, l'administrateur
connecté veut un lien vers l'écran de modification du produit, et lui seul.
Aucun des jalons 0 à 10 n'avance.

Fait le 2026-11-04, sans migration. La fiche produit est partagée par le cache
de l'arête, donc la même pour tous : elle porte le lien caché, sans adresse,
et un script le révèle.

- le middleware pose un cookie `admin_hint`, lisible par le script, à côté
  d'une session qu'il vient de vérifier (mot de passe ou Access) ; la
  déconnexion l'efface ;
- sans ce cookie, le script s'arrête : la page d'un acheteur n'envoie aucune
  requête ;
- avec lui, il demande `GET /api/admin/session`, derrière la porte de
  l'administration ; seul un oui montre « Modifier ce produit », un refus
  efface le cookie ;
- le bouton est posé par la route, pas par le thème : il vaut pour tous les
  thèmes, celui d'une boutique compris.

Tenu par la section 3a de `test/integration/security.mjs` et par
`test/browser/admin-edit-link.spec.mjs`.

### 13.12 Le pied de page et le guide de l'administration

Noté le 2026-11-04 (tickets #186 et #188) : le commerçant doit voir quel socle
tourne, savoir à qui écrire quand il bute sur quelque chose, et trouver l'aide
sans quitter l'écran où il travaille. Damien valide les deux tickets le jour
même. Aucun des jalons 0 à 10 n'avance.

Fait le 2026-11-04, sans migration, en version mineure (v0.6.0) :

- un pied de page collé au bas de chaque écran de l'administration : la
  version du socle, « Guide de l'administration » et « Vous rencontrez un
  problème ou une difficulté ? », un e-mail prérempli vers l'adresse du
  support (`admin.supportEmail`), jamais dans Réglages ;
- un guide en Markdown, un chapitre par section du menu plus « Premiers pas »,
  dans `src/features/adminGuide/chapters/` ; ceux d'une boutique vont dans
  `client/guide/` et suivent ceux du socle ;
- le lien ouvre le guide dans un panneau à côté de l'écran, sur le chapitre de
  l'écran courant, et le panneau reste ouvert d'un écran à l'autre ; sans
  script, le lien mène à `/admin/guide`. Pas d'iframe, que les en-têtes de
  sécurité interdisent : le panneau charge une page partielle,
  `/admin/guide/panneau`, derrière la porte de l'administration ;
- la note de chaque version dit ce qui change au guide (« ## Guide
  administrateur »), et `check-release` la réclame.

Tenu par `src/features/adminGuide/guide.test.ts`, qui échoue sur un écran sans
chapitre, un libellé en gras qu'aucun écran n'affiche plus, un lien mort ou une
typographie fausse, et par `test/browser/admin-guide.spec.mjs`. Reste à faire :
un chapitre propre à la première boutique réelle.

L'adresse du support est celle de l'agence pour toute la flotte. Le 2026-11-05,
Damien la place d'abord dans `src/config.ts` du socle, puis la veut hors du
code : un socle qui connaît une agence ne se vend pas à une seconde, la raison
pour laquelle `MINSHOP_DOMAIN_SUFFIX` vit déjà dans l'environnement (§5.2).
C'est donc `MINSHOP_SUPPORT_EMAIL`, dans l'environnement qui déploie (le poste
de l'agence, une variable GitHub pour les workflows Deploy), que `shopctl
deploy` passe au Worker comme variable et jamais par un fichier suivi. Sa
faiblesse est connue et dite : un déploiement lancé sans elle retire le lien
d'aide, alors chaque déploiement écrit l'adresse qu'il pose, ou avertit qu'il
n'en a aucune, et refuse une valeur que le pied de page ignorerait. Une
boutique aidée par quelqu'un d'autre garde `admin.supportEmail` dans son
`store.config.ts`, qui l'emporte.

Le même jour, Damien veut qu'un déploiement lancé du poste la reçoive aussi
sans qu'il la recopie dans son shell, où la copie vieillit. Absente du shell,
`deploy` la demande donc à GitHub avec `gh`, au dépôt de la boutique (son
`origin`) : sa variable de dépôt d'abord, puis celle de l'organisation partagée
avec lui, l'ordre d'un workflow. Par la liste `organization-variables` du dépôt,
que le scope `repo` de `gh auth login` lit, et pas par l'organisation, qui
demanderait `admin:org`. Jamais dans un workflow, où `vars` a déjà répondu pour
son propre dépôt, et jamais bloquant : sans origine GitHub, sans `gh` ou sans
session, le déploiement avertit, dit pourquoi, et part sans le lien. Seule une
valeur qui n'est pas une adresse l'arrête, comme dans un workflow.

### 13.13 Une photo à côté de son texte dans une page

Noté le 2026-11-05 (ticket #195) : sur une page de présentation (« La marque »
de la première boutique réelle), une photo à côté de son texte, à gauche ou à
droite, comme sur les sites que les boutiques quittent. Aucun des jalons 0 à 10
n'avance.

Fait le 2026-11-05, sans migration :

- la syntaxe est le titre d'une image Markdown, un mot parmi deux :
  `![…](/images/… "gauche")` ou `"droite"`. C'est du CommonMark : un lecteur
  qui ne connaît pas le mot montre l'image ;
- le rendu marque le paragraphe qui ne tient qu'une image (`markdown-media`)
  et son côté (`markdown-media--left`, `--right`), d'une liste fermée
  (`features/pages/mediaSide.ts`) : le mot n'est jamais écrit, ni en classe ni
  en infobulle, ce qui garde l'invariant 11. Un autre titre reste un titre ;
  dans une phrase, une liste, une citation ou une rangée de photos (#194), le
  mot ne déplace rien ;
- au-delà de la largeur d'un téléphone, la photo flotte de son côté sur 40 %
  de la mesure et les paragraphes suivants courent à côté, puis dessous ; un
  intertitre, un filet, une carte ou une autre photo repartent dessous. Sur
  téléphone, la photo reste au-dessus du texte ;
- dans l'éditeur, « À gauche » et « À droite », après « Image », écrivent le
  mot sur l'image de la ligne du curseur, ou le retirent au second clic ;
  l'aperçu passe par le même rendu et la même feuille ;
- le chapitre « Pages » du guide dit comment faire.

Tenu par `src/features/pages/markdown.test.ts`, `mediaSide.test.ts` et
`test/browser/page-photo.spec.mjs`, qui mesure la photo, le texte à côté et
l'intertitre dessous, sur ordinateur et sur téléphone, dans chaque thème.

### 13.14 Une rangée de photos dans une page

Noté le 2026-11-05 (ticket #194) : des photos écrites l'une sous l'autre
s'empilaient en pleine largeur, alors que l'aide de « Large » et le guide
promettaient des grilles ; une photo en hauteur dépassait la hauteur de
l'écran. Relevé sur « La marque » de la première boutique réelle. Aucun des
jalons 0 à 10 n'avance.

Fait le 2026-11-05, sans migration :

- le rendu marque le paragraphe qui ne tient que des images, séparées par des
  sauts de ligne ou des espaces (`markdown-gallery`) : le CSS seul ne le
  distingue pas d'une phrase qui contient deux images. Une ligne vide commence
  une autre rangée ; dans une phrase, une liste ou une citation, rien ne
  change ;
- `base.css` en fait une rangée : toutes les photos au même format carré
  (`aspect-ratio`, `object-fit: cover`), toute la rangée sur une ligne
  au-delà de la largeur d'un téléphone, deux par ligne en dessous ;
- une photo seule garde ses proportions, centrée, et s'arrête à
  `min(80vh, 42rem)` : `object-fit: contain`, parce que l'attribut `width`
  qui réserve sa place avant le chargement écraserait la photo sous une
  hauteur bornée seule ;
- l'aide de « Large » et le chapitre « Pages » du guide parlent de rangées de
  photos, et le guide dit comment en faire une.

Tenu par `src/features/pages/markdown.test.ts` et
`test/browser/page-gallery.spec.mjs`, sur ordinateur et sur téléphone, dans
chaque thème.

### 13.15 La galerie en lightbox d'une page

Noté le 2026-11-05 (ticket #205, lot 1 de quatre) : sur les pages de
présentation de la première boutique réelle (« La marque »), une rangée de
photos doit s'ouvrir en grand au clic, une photo après l'autre. L'étude du
même jour retient pour les pages des modèles fournis par le thème, avec dans
chaque zone des blocs nommés et cette lightbox ; ce lot est le premier. Aucun
des jalons 0 à 10 n'avance.

Fait le 2026-11-05, sans migration (PR #206, fusionnée par Damien le jour
même) :

- le rendu, sur option (`lightbox`), fait de chaque photo d'une rangée (#194)
  un lien vers la photo elle-même, marqué `data-lightbox` : sans JavaScript,
  un clic ouvre la photo. Une photo seule, à côté du texte ou dans une phrase
  n'est pas un lien : elle s'affiche déjà en grand (choix de Damien du
  2026-11-05). L'option ne vaut que pour
  les pages et leur aperçu : une rangée dans une description de produit reste
  une rangée d'images ;
- la route de la page ne rend `features/pages/Lightbox.astro`, et son script,
  que si le corps a un tel lien : un `<dialog>` ouvert par `showModal()`, qui
  piège le focus, rend la page inerte, se ferme par Échap, par le bouton ou par
  un clic à côté de la photo, et rend le focus à la photo cliquée. Photo
  précédente et suivante de la même rangée par les boutons ou les flèches du
  clavier, position annoncée (« Photo 2 sur 3 »), texte alternatif en
  légende. Les mots viennent du catalogue (`page.lightbox.*`) ;
- avec la livraison d'images à la demande (Cloudflare), les carrés d'une
  rangée prennent l'échelle de largeurs des photos produit
  (`productImageSources`) au lieu des originaux ; le lien garde l'original ;
- au-delà de quatre photos, la rangée passe à la ligne, quatre par quatre,
  la dernière ligne centrée, au lieu de rétrécir sur une seule ligne ;
- dans l'aperçu de l'éditeur, un clic sur un lien ne quitte plus l'éditeur :
  il ramène à la ligne source, comme ailleurs.

Le lien devient l'élément de la rangée : une règle de thème qui dimensionnait
`.markdown-gallery img` comme élément flexible vise désormais
`.markdown-gallery > a` (celle d'Artisagna est à revoir à la montée).

Tenu par `src/features/pages/markdown.test.ts` et
`test/browser/page-gallery.spec.mjs` (ouverture, navigation au clavier,
fermeture, retour du focus, rangée de plus de quatre photos), dans chaque
thème.

### 13.16 Le texte en colonnes dans une page

Noté le 2026-11-05 (ticket #205, lot 2 de quatre) : poser deux ou trois
textes côte à côte dans une page, chacun avec ses titres, ses listes et ses
photos. Syntaxe choisie par Damien le même jour : `::: colonnes` ouvre le
bloc, `::: colonne` sépare deux colonnes, `:::` le ferme. ADR 0030. Aucun des
jalons 0 à 10 n'avance.

Fait le 2026-11-05, sans migration (PR #207, fusionnée par Damien le jour
même, qui accepte l'ADR 0030) :

- une règle de bloc de markdown-it (`src/features/pages/blocks.ts`) lit les
  blocs nommés, sur option (`blocks`) : la page publiée et son aperçu. Les
  noms forment une liste fermée, dont `colonnes` est le seul ; tout autre
  `::: mot` reste du texte. Le balisage est celui du module, des classes de
  listes fermées : jamais le texte du marchand ;
- deux ou trois colonnes, égales ou, à deux, en proportions `1/2` ou `2/1`.
  Elles se suivent sur téléphone et se tiennent côte à côte à partir de
  640 pixels, en grille CSS, sans script ;
- une colonne est une page de sa largeur : photo à côté du texte, rangée de
  photos et sa lightbox, carte. Un bloc dans une colonne reste du texte, un
  bloc de code garde ses lignes `:::`, un bloc non fermé court jusqu'à la fin ;
- un bloc mal formé se dessine quand même et ne retient pas la page en
  brouillon ; l'aperçu dit au-dessus ce qui ne va pas, avec sa ligne (une
  seule colonne, plus de trois, proportions inconnues) ;
- le bouton « Colonnes » de l'éditeur insère un bloc de deux colonnes, le
  premier texte d'exemple sélectionné ;
- la description de la page, les images qu'elle utilise et ses cartes lisent
  les blocs : les lignes `:::` ne vont pas dans la méta-description, une photo
  d'une colonne compte comme photo de la page ;
- le guide de l'administration a sa section « Mettre du texte en colonnes ».

Tenu par `src/features/pages/blocks.test.ts` et
`test/browser/page-columns.spec.mjs` (disposition au bureau et sur téléphone,
bouton, aperçu), dans chaque thème.

### 13.17 Des modèles de page déclarés par le thème

Noté le 2026-11-05 (ticket #205, lot 3 de quatre) : des pages de présentation
à la mise en page imposée, « La marque » et « Où nous trouver » pour la
première boutique réelle. Choix de Damien le même jour : les points de vente
sont une zone répétable (une entrée par point, ajoutée, retirée, rangée), et
l'éditeur montre l'aperçu de chaque zone et celui de la page entière. ADR
0031. Aucun des jalons 0 à 10 n'avance.

Fait le 2026-11-05, migration 0056 (PR #209, fusionnée par Damien le
2026-11-06, qui accepte l'ADR 0031) :

- un thème déclare ses modèles dans `pageModels.ts` et dessine chacun dans
  `pages/<clé>.astro` ; un modèle sans gabarit n'est pas proposé. « Basique »,
  la page telle qu'elle était, reste le modèle de toute page ;
- une page garde son modèle (`pages.model`) et ses zones (`pages.zones`, en
  JSON) dans la même ligne que son corps, écrits dans le même `UPDATE` ; les
  photos de toutes ses zones sont comptées avec celles du corps, dans le même
  lot (invariant 10), même celles d'un modèle qu'elle a quitté ;
- chaque zone Markdown est rendue comme le corps (rangées et lightbox,
  colonnes, cartes) ; les cartes et marques des zones du modèle en usage
  retiennent un brouillon comme celles du corps, et le relais des tuiles sert
  les cartes de ces zones ;
- l'éditeur, extrait en composant (`MarkdownEditor.astro`), sert le corps et
  chaque zone Markdown, avec son propre aperçu ; une liste se range, s'allonge
  et se raccourcit par les boutons du formulaire, sans script ; « Aperçu de la
  page » ouvre la page entière dans le thème, dans un nouvel onglet, sans
  l'enregistrer (`/admin/pages/<id>/preview`) ;
- le thème `atelier` porte les deux modèles témoins (choix de Damien le
  2026-11-06) ;
- le guide de l'administration a ses sections « Choisir un modèle de page »
  et « Remplir une liste ».

Tenu par les tests des modules (`features/pageModels`, `features/pages`),
`test/storefront/pageModels.test.ts` (chaque thème, chaque gabarit),
`test/integration/page-models.mjs` (D1 réel) et
`test/browser/page-models.spec.mjs` (en `atelier`).

### 13.18 L'encadré dans une page

Noté le 2026-11-05 (ticket #205, lot 4 de quatre, « blocs suivants, à la
demande ») : Damien choisit le 2026-11-06 l'encadré en premier, avant les
questions fréquentes et le bouton. Un nom de plus dans la liste fermée des
blocs, comme l'ADR 0030 le prévoyait, sans ADR à lui. Aucun des jalons 0 à 10
n'avance.

Fait le 2026-11-06, sans migration (PR #212, fusionnée par Damien le jour
même ; livré, avec les lots 1 à 3, dans le socle v0.7.0) :

- `::: encadré` (ou `encadre`, sans accent) ouvre le bloc, `:::` le ferme ;
  ce qu'il tient est du Markdown comme la page : intertitres, listes, liens,
  photos à côté du texte et rangées, cartes, colonnes. Le module
  (`src/features/pages/blocks.ts`) écrit `<div class="markdown-box"
  role="note">`, une note et non une région, et rien du texte du marchand ;
- l'encadré prend le fond surélevé du thème (`surface`), son filet (`line`)
  et l'accent sur son bord de départ : des jetons que chaque thème déclare,
  dont le texte et les liens tiennent déjà leur contraste sur `surface`. Un
  code y prend le fond de la page ;
- un encadré se place dans une colonne, et son `:::` le ferme, lui, pas la
  colonne ; un encadré dans un encadré reste du texte ;
- rien ne suit le mot sur sa ligne : un texte écrit là ne s'affiche pas.
  L'aperçu le dit, comme un encadré vide ou non fermé, au-dessus du bloc et
  avec sa ligne ; la vitrine dessine l'encadré sans un mot ;
- le bouton « Encadré » de l'éditeur entoure les lignes sélectionnées, prises
  entières, ou insère un texte d'exemple sélectionné ;
- le guide de l'administration a sa section « Mettre un texte en avant dans
  un encadré ».

Un ton (information, attention) s'ajouterait après le mot, en liste fermée,
si une boutique en demande un : une page écrite avant ne changerait pas.

Tenu par `src/features/pages/blocks.test.ts` et
`test/browser/page-box.spec.mjs` (rendu dans le thème, encadré dans une
colonne, bouton, aperçu), dans chaque thème ; `a11y.spec.mjs` passe sur la
page à encadré du jeu d'essai.

### 13.19 Le titre et la description pour les moteurs de recherche

Noté le 2026-11-08 (ticket #216), en préparant le référencement de la première
boutique réelle : aucun écran ne permettait d'écrire ce que Google affiche
d'une page, que `Layout.astro` déduisait du nom et du début du texte. Aucun des
jalons 0 à 10 n'avance.

Fait le 2026-11-08, avec une migration additive (0057), livré dans le socle
v0.8.0 :

- `seo_title` et `seo_description`, nuls par défaut, sur `products`,
  `categories` et `pages` ; l'accueil prend deux réglages,
  `home_seo_title` et `home_seo_description` ;
- un encadré « Référencement » dans l'éditeur du produit, de la catégorie et
  de la page, et « Référencement de l'accueil » dans Réglages → Général
  (`src/features/seo/SeoFields.astro`) : deux champs facultatifs, chacun avec
  son compteur (repère à 60 caractères pour le titre, 160 au plus pour la
  description, refusée au-delà), et, vides, ce que la vitrine affiche à leur
  place ;
- le titre saisi est écrit tel quel dans `<title>`, `og:title` et
  `twitter:title`, sans le suffixe « — {boutique} » ; la description dans la
  meta description, `og:description` et `twitter:description`. Vides, rien ne
  change. Le JSON-LD du produit garde son nom et sa description ;
- les réglages de l'accueil valent quand `/` affiche le catalogue ; un accueil
  qui pointe vers une page ou un produit prend les champs de sa cible ;
- la page d'une catégorie affiche sa description sous son titre ;
- `shopctl catalog` lit deux colonnes facultatives, `seo_title` et
  `seo_description`, avec la règle de `tags` : absente, la colonne ne dit
  rien ; présente et vide, elle efface. `seoText()` existe deux fois, épinglé
  sur un corpus commun comme `slugify()` ;
- les chapitres Produits, Catégories, Pages et Réglages du guide ont leur
  « Référencement ».

Tenu par `src/features/seo/fields.test.ts`, les tests du chargeur de la fiche,
`test/scripts/catalog.test.mjs` (colonnes absentes, vides, trop longues, contre
les migrations réelles) et `test/integration/d1-integration.sh` (les six
balises d'une page et d'une catégorie, contre le Worker construit).

Corrigé le 2026-11-08 (ticket #218), livré dans le socle v0.8.1 : le titre et
la description pour Google, la description d'une catégorie et leur import
perdaient leurs espaces insécables, que `\s` reconnaît. Ils prennent la règle
des textes du thème (#175), désormais partagée par
`src/features/i18n/spaces.ts`, et le corpus commun de
`test/scripts/catalog.test.mjs` a ses entrées avec U+00A0 et U+202F.

### 13.20 La livraison offerte en point relais, annoncée dans le panier

Noté le 2026-11-09 (tickets #220 et #221), en revoyant l'analyse du site actuel
de la première boutique réelle : une livraison offerte dès un montant, mais en
point relais seulement, et des frais de port que l'acheteur ne découvrait
qu'après avoir cliqué pour payer. Damien choisit le 2026-11-09 un seuil par
tarif, le tarif offert gardant son nom. Aucun des jalons 0 à 10 n'avance.

Fait le 2026-11-09, sans migration, livré dans le socle v0.8.2 (avec le
sous-menu de Réglages qui passe à la ligne, ticket #222) :

- un tarif, à domicile ou en relais, prend « Offert dès » : à partir de ce
  sous-total, il coûte 0 € et garde son nom, son offre relais et son mode de
  livraison. Le prix est d'abord calculé, puis remis à zéro : un tarif offert ne
  contourne ni le poids maximal d'un transporteur ni un poids inconnu. Le seuil
  de zone reste lu tel quel, et ajoute toujours « Livraison offerte », à
  domicile. Un retrait sur place n'en prend pas ;
- le relais offert passe par `/checkout` et le choix du point comme un relais
  payant, puis par Stripe à 0 €, avec `delivery: relay` ;
- le document d'expédition passe en version 5 quand un tarif a un seuil, et
  reste en version 4 sinon : un retour arrière ne ferme la livraison qu'aux
  boutiques qui offrent un tarif, celles dont il facturerait le tarif offert ;
- le panier et son tiroir annoncent sous le sous-total « Livraison dès … », le
  moins cher hors retrait, et « Plus que … pour la livraison offerte », « en
  point relais » quand seul le relais le devient, ou « Livraison offerte ».
  Le même devis que l'étape suivante (`src/features/shipping/estimate.ts`),
  pour la même destination ; rien quand le poids inconnu cache un tarif, que la
  destination n'est pas servie ou que rien n'est à expédier. Avec le sélecteur
  de pays du panier, une ligne par zone, celle du pays choisi révélée par
  `:has()`, sans script ;
- le chapitre Livraison du guide explique les deux seuils.

Tenu par `src/features/shipping/calculator.test.ts`, `settings.test.ts`,
`estimate.test.ts`, `test/storefront/ship-estimate-source.test.mjs` (une règle
`:has()` par zone), `test/integration/shipping.mjs` (versions 4 et 5),
`test/integration/checkout-relay.mjs` (panier, étape des tarifs, Stripe à 0 €)
et `test/browser/cart.spec.mjs` (panier sans script, tiroir).

### 13.21 Les textes du thème dans l'en-tête, le pied de page et la fiche

Noté le 2026-11-10 (ticket #225), pour annoncer les frais de port avant le
paiement chez la première boutique réelle : sa barre du haut, les gages de son
pied de page et sa fiche produit disaient en dur « Paiement sécurisé par
carte » quand le virement est proposé, et « frais de port en sus » sans
montant. Les textes du thème (§13.8, ADR 0027) n'étaient exposés qu'à
l'accueil. Aucun des jalons 0 à 10 n'avance.

Fait le 2026-11-10, sans migration, extension de l'ADR 0027, livré dans le
socle v0.8.3 :

- `texts` sur `StorefrontShellModel` (`Header.astro`, `Footer.astro`, chaque
  page que la coque entoure, `/checkout` et `/pay` compris) et sur
  `ProductDetailModel` (`ProductDetail.astro`), le même enregistrement que
  celui de l'accueil : chaque clé déclarée, le texte enregistré ou le défaut ;
- la lecture quitte le lot du catalogue pour celui du middleware, avec les
  réglages et les menus (`readDocumentRows()`), et seulement pour un thème qui
  déclare des emplacements : pas d'aller-retour de plus, et l'accueil ne lit
  plus deux fois. Les textes sont résolus une fois par requête
  (`requestThemeTexts()`) ;
- rien ne change à la déclaration (`texts.ts`, 50 emplacements au plus), à
  l'écran « Textes du thème » ni au cache : tout document de la vitrine porte
  `shell`, que l'enregistrement purge déjà ;
- la page de connexion de l'admin, qui prend la coque sans en lire les menus,
  affiche les textes par défaut ;
- `CUSTOMIZING.md` dit quel gabarit lit `texts`, le chapitre « Textes du
  thème » du guide explique comment tenir à jour la livraison et le paiement.

Tenu par `test/storefront/themeTexts.test.ts` (un en-tête, un pied de page et
une fiche qui lisent leurs textes ; ceux des thèmes livrés inchangés),
`test/storefront/productDetailLoader.test.ts` et
`test/integration/theme-data.mjs` (un seul appel D1 avec les réglages et les
menus, rien de lu sans emplacement, les mêmes textes pour la coque et
l'accueil).

### 13.22 L'accès de l'agence à l'administration par un jeton à usage unique

Noté le 2026-11-10 (ticket #227) : une boutique remise au commerçant n'a qu'un
mot de passe d'administration, et l'agence n'avait qu'un moyen d'y revenir,
`shopctl admin password`, qui le remplace. Le commerçant perdait alors ses
sessions et devait en recevoir un nouveau. Aucun des jalons 0 à 10 n'avance.

Fait le 2026-11-10, migration 0058, [ADR 0032](architecture/decisions/0032-jeton-d-acces-a-usage-unique.md)
(PR #229, fusionnée par Damien le 2026-11-10, qui accepte l'ADR), livré dans
le socle v0.9.0 :

- `shopctl admin token --env <env>` tire un jeton de 32 octets avec le module
  du Worker (`src/features/auth/adminToken.ts`), écrit son empreinte SHA-256
  dans `admin_access_tokens` pour 15 minutes, la relit, puis affiche le jeton
  une seule fois (`Reporter.reveal()`, l'exception à la règle des secrets de
  la CLI). La commande refuse un arbre sans le module, une base sans la table et
  une administration sans mot de passe ;
- `/admin/token`, un formulaire POST joignable sans session comme
  `/admin/login`, consomme le jeton en une seule requête et ouvre une session
  ordinaire de 8 heures, liée au mot de passe courant, sans le changer. Il
  partage avec la connexion le seau `auth` du limiteur, le compteur exact et
  Turnstile ;
- Réglages → **Accès de l'agence** affiche la date du dernier passage, et le
  Worker écrit l'événement `admin_token_used`, sans le jeton. Le chapitre
  Réglages du guide, le runbook du mot de passe (une section pour l'agence et
  la phrase inexacte sur l'écran de changement corrigée), les responsabilités
  annexées au contrat, `AGENTS.md` et `docs/agents/shopctl.md` suivent.

Tenu par `src/features/auth/adminToken.test.ts`, `test/scripts/admin.test.mjs`
et la section « Jeton à usage unique » de `test/integration/security.mjs`, qui
vérifie le refus d'un jeton servi, échu, inconnu, mal formé ou absent, le
double envoi qui n'ouvre qu'une session, le budget partagé avec la connexion et
la session fermée par un changement de mot de passe.

### 13.23 L'ordre des catégories, choisi par le commerçant

Noté le 2026-11-10 (ticket #228), pour l'accueil de la première boutique
réelle : ses vignettes de catégories et la ligne de leurs sous-catégories
suivaient l'ordre alphabétique, écrit en dur, quand le site actuel range ses
univers autrement (Zéro déchet en tête, Carte cadeau en dernier). Aucun des
jalons 0 à 10 n'avance.

Fait le 2026-11-10, migration 0059, sans ADR, livré dans le socle v0.9.0 :

- `categories.position`, 0 par défaut. Un seul ordre, la position puis le nom
  (`src/features/categories/order.ts`), repris par `listCategoriesStatement()`,
  `childrenOf()` (l'accueil, `/products`, la page d'une catégorie) et
  `buildTree()` (la liste de l'admin, la catégorie parente, les cases de la
  fiche produit). Tant que rien n'est rangé, tout vaut 0 : l'ordre reste
  alphabétique et aucune ligne n'est réécrite ;
- Admin → Catégories : ↑ et ↓ sur chaque ligne, entre catégories de même
  parente, sans script. Un déplacement écrit toute la famille 1, 2, 3… dans
  l'ordre affiché, en un lot : déplacer dans une famille jamais rangée
  déplace bien d'un rang, et une famille rangée se reconnaît à une position
  au-dessus de 0, même réduite à une catégorie ;
- une catégorie qui rejoint une famille, créée dans l'admin ou par l'import
  CSV (`--create-categories`), ou rattachée à une autre parente, se place en
  dernier si la famille est rangée, à sa place alphabétique sinon (une
  sous-requête de l'écriture). Les sous-catégories d'une catégorie supprimée
  suivent la même règle et gardent leur ordre entre elles ; arrivées dans une
  famille jamais rangée, elles prennent leur place alphabétique ;
- le modèle de vitrine livre `categories` et `children` dans cet ordre : un
  thème n'a rien à changer (`CUSTOMIZING.md`). Le chapitre Catégories du guide
  a sa section « Changer l'ordre des catégories ».

Choix de Damien le 2026-11-10, la proposition du ticket : chaque niveau se
range, avec « Monter » et « Descendre » seuls, sans glisser-déposer.

Tenu par `src/features/categories/order.test.ts` et `db.test.ts` (la règle,
le premier déplacement d'une famille jamais rangée, l'arrivée),
`test/storefront/catalog.test.ts` (le modèle de l'accueil),
`test/scripts/catalog.test.mjs` (l'import, contre les migrations réelles) et
`test/integration/category-order.mjs` (déplacements, création, rattachement,
suppression et lectures de la vitrine et de l'admin, contre un D1 réel).

### 13.24 Le changement de photo de la fiche, en fondu

Noté le 2026-11-16 (ticket #235), pendant la recette de la première boutique
réelle : pour changer de photo, la galerie de la fiche faisait glisser sa piste
devant toutes les photos d'entre les deux (`scroll-smooth`), au clic sur une
vignette comme au choix d'une variante. Mesuré sur une copie locale de la
boutique, fiche de 13 photos : 1,5 s de glissé devant 12 photos sur
ordinateur, 1,1 s sur téléphone, même avec le mouvement réduit demandé. Le clic
sur une vignette faisait aussi défiler la page et ajoutait une entrée à
l'historique. Aucun des jalons 0 à 10 n'avance.

Fait le 2026-11-16, sans migration ni ADR, livré dans le socle v0.9.2 :

- la piste perd `scroll-smooth` (`ProductGallery.astro`) : sans script, une
  vignette saute à sa photo ;
- avec le script de la fiche, la vignette et la variante passent par une seule
  fonction, `show()` : la piste saute sur la photo sous un voile, une copie de
  la photo affichée que la feuille de style efface (`[data-hero-veil='out']`,
  300 ms dans `base.css`). Une photo pas encore chargée laisse l'affichée en
  place (`img.decode()`), avec `aria-busy` sur la piste et un indicateur
  (`[data-hero-wait]`) qui ne paraît qu'après 250 ms ; le survol d'une
  vignette lance le chargement. Mouvement réduit : pas de voile. Le clic sur
  une vignette est pris par le script : ni `#pi-…` dans l'adresse, ni entrée
  d'historique, et la page ne bouge pas ; Ctrl, Cmd ou Maj le laissent au
  navigateur ;
- la vignette de la photo affichée porte `aria-current`, posé par le script
  au clic, au choix d'une variante et quand un balayage s'arrête, et dessiné
  par `base.css` (un cadre à la couleur de la marque, sous la bordure). Sans
  script rien n'est marqué : rien ne suivrait les clics ;
- l'apparence est à spécificité nulle (`:where()`) dans `base.css` : un thème
  change la durée, la courbe ou la propriété (un volet en `clip-path`) par ses
  propres règles hors `@layer`, et le script attend seulement la fin de ce que
  la sortie du voile a lancé (`getAnimations()`). `CUSTOMIZING.md` donne
  l'exemple du volet.

Choix de Damien le 2026-11-16, sur la question du ticket : la vignette de la
photo affichée est marquée, avec son style, dans la même version.

Tenu par `test/storefront/productDetail.test.ts` (la piste sans
`scroll-smooth`, aucune marque écrite par le serveur) et
`test/browser/product-gallery.spec.mjs` : une vignette mène à sa photo sans
autre position de la piste que la première et la dernière, avec un voile qui
s'en va, sans changer l'adresse, l'historique ni la position de la page, et la
marque suit, balayage compris ; une photo retenue par `page.route` laisse la
première affichée, `aria-busy` et l'indicateur jusqu'à son arrivée ; le
mouvement réduit change la photo d'un coup, sans voile. Les trois échouent sur
le socle v0.9.1.

### 13.25 L'ordre des produits d'une catégorie, choisi par le commerçant

Noté le 2026-11-16 (ticket #239), à la demande de Damien : la page d'une
catégorie listait ses produits du plus récent au plus ancien, ou par prix ou
par nom au choix du visiteur, sans que le commerçant puisse mettre en avant
ceux qu'il veut. Aucun des jalons 0 à 10 n'avance.

Fait le 2026-11-16, migration 0060, sans ADR (PR #241), livré dans le socle
v0.10.0 :

- une table `category_product_positions (category_id, product_id, position)`
  plutôt qu'une colonne de `product_categories` : la page d'une catégorie
  montre aussi les produits de ses sous-catégories, et l'ordre range ce que la
  page montre, si bien qu'une ligne peut nommer un produit qui n'est pas coché
  dans la catégorie elle-même. Chaque sous-catégorie a son propre ordre ;
- Admin → Catégories → « Ordre des produits » (`/admin/categories/<id>/products`) :
  tous les produits que la page peut montrer, hors ligne compris pour garder
  leur place, dans l'ordre « Par défaut », chacun avec son rang dans un champ
  numérique. Le formulaire renvoie la liste telle qu'affichée et les rangs ;
  un produit dont le rang change est retiré puis remis à ce rang, les autres
  gardent leur ordre (`applyRanks()`, `src/features/categories/productOrder.ts`),
  et toute la liste est réécrite 1 à n en un lot. « Supprimer l'ordre » efface
  les lignes de la catégorie. Sans script ;
- vitrine : `MANUAL_ORDER` (les produits placés par position, puis les autres
  du plus récent au plus ancien) est le tri de l'adresse nue. Sur une catégorie
  sans ordre, il lit exactement les lignes de Nouveautés ↓, si bien que la page
  choisit son tri avant de savoir si la catégorie a un ordre, et ne l'apprend
  qu'au retour du lot (`hasProductOrderStatement()`), pour libeller la barre de
  tri : « Par défaut » en tête, sans flèche ni tri inverse, sur une catégorie
  ordonnée ; Nouveautés ↓ courant sur une autre, comme avant. Nouveautés, Prix
  et Nom ne changent pas ; `sort=newest` reste explicite dans les liens d'une
  catégorie ordonnée, et `?dir=asc` seul reste Nouveautés ↑. La colonne
  `manual_position` n'est lue que sous ce tri (une sonde de clé primaire par
  produit) ;
- un produit sans ligne (nouveau, ou lié à la catégorie après coup, dans
  l'admin comme par l'import CSV) suit les produits placés, du plus récent au
  plus ancien, et la liste de l'admin le marque « Pas encore placé ». Une ligne
  dont le produit a quitté la catégorie ne lit rien et disparaît au prochain
  enregistrement ; supprimer le produit ou la catégorie supprime ses lignes.

Choix de Damien le 2026-11-16 (cartes de décision) : l'ordre couvre tous les
produits de la page, sous-catégories comprises ; des numéros de position
plutôt que ↑/↓ ou le glisser-déposer.

Tenu par `productOrder.test.ts` (les rangs), `src/features/products/sort.test.ts`
(le tri d'une adresse), `test/storefront/catalog.test.ts` (la barre de tri et
les liens de pagination) et `test/integration/category-product-order.mjs`
(la route de l'admin, les lectures de la vitrine sous chaque tri, la
pagination, les arrivées, les suppressions, une liste de 130 produits, contre
un D1 réel).

### 13.26 Les instructions d'un tarif pour l'acheteur, et le retrait prêt

Noté le 2026-11-16 (tickets #237 et #238), pour la première boutique réelle :
un retrait sur place ne disait à l'acheteur ni où ni quand venir, et la
commande d'un retrait se « marquait comme expédiée », avec transporteur,
numéro de suivi et l'e-mail « Votre commande est en route ». Aucun des jalons
0 à 10 n'avance.

Fait le 2026-11-16, migration 0061, sans ADR (PR #244), livré dans le socle
v0.10.0 :

- chaque tarif, quel que soit son mode, peut porter des « Instructions pour
  l'acheteur » : du Markdown de 500 caractères au plus, rendu par
  `renderMarkdown()` (le HTML brut reste du texte), sans image, refusée à
  l'enregistrement (`src/features/shipping/instructions.ts`). Le document de
  livraison passe en version 6 seulement quand un tarif en a
  (`shippingSchemaFor`), en 4 ou 5 sinon : une boutique sans instructions
  reste lisible par un socle antérieur. La livraison offerte de la zone n'en
  a pas ;
- à /checkout, le texte se lit sous son tarif, hors de son libellé, lié au
  bouton radio par `aria-describedby` (`.shipping-instructions`, à
  spécificité nulle dans `base.css`). Une carte vers une zone dont un tarif a
  des instructions passe par /checkout (`zoneHasInstructions`), comme pour un
  point relais : Stripe ne reçoit que le tarif choisi ;
- la commande garde sa copie (`orders.shipping_instructions`), prise au
  paiement comme `shipping_label` : par `pending_payments` pour les moyens
  qui règlent depuis leur ligne en attente, par les métadonnées du tarif
  Stripe (`instructions`, 500 caractères comme la limite de Stripe) pour la
  carte. Le JSON de `/api/checkout` les renvoie ;
- après le paiement, une section « Livraison » (le tarif et ses instructions)
  sur la page de commande, dans l'e-mail de confirmation et dans celui
  d'expédition, avant le point relais. L'HTML des e-mails passe par
  `src/features/email/markdown.ts` (styles en ligne, liens absolus, titres en
  paragraphes gras), le texte reste tel qu'écrit. L'e-mail de nouvelle
  commande nomme le tarif choisi ; la fiche de l'admin rappelle les
  instructions données ;
- une commande dont `delivery_method` vaut `pickup` (la donnée, jamais le
  libellé) a sur sa fiche une section « Retrait » et « Marquer comme prête à
  retirer », sans transporteur ni suivi ; l'état enregistré reste
  `fulfilled`. La liste dit « À préparer » puis « Prête à retirer »
  (`src/features/orders/fulfillment.ts`) ; le filtre et la colonne prennent
  les mots « Traitement », « À traiter » et « Traitée » ;
- l'e-mail « Votre commande … est prête à retirer » (le genre
  `order-pickup-ready` de la file d'envoi, sans migration) nomme le lieu, le
  tarif choisi, avec ses instructions. « Votre commande est en route » ne
  part jamais pour un retrait : un avis d'expédition en file pour un retrait,
  mis par un socle antérieur ou un autre chemin, part comme l'avis de
  retrait, sous sa clé d'idempotence ; un avis de retrait pour une commande
  qui n'en est pas un est sauté ;
- l'outil MCP `fulfill_order` dit un retrait prêt (`ready_for_pickup`), sans
  transporteur, et une commande lue par le MCP donne `delivery_method` et
  `shipping_instructions` ;
- le guide : « Donner des instructions à l'acheteur » (Livraison),
  « Préparer un retrait sur place » et le filtre « Traitement » (Commandes).

Choix de Damien le 2026-11-16 : un seul état, « Prête à retirer », sans
« Retirée » ; des mots neutres pour le filtre et la colonne de la liste,
chaque ligne gardant « Expédiée » ou « Prête à retirer ».

Tenu par `settings.test.ts` et `calculator.test.ts` (le document, le
formulaire, les options), `email/markdown.test.ts` et
`orderPickupReady.test.ts` (les e-mails), `outbox.test.ts` (un retrait jamais
« en route »), `orders/fulfillment.test.ts`, `stripeWebhook.test.ts`,
`test/integration/shipping-instructions.mjs` (le texte sous son tarif, la
copie sur la commande par chaque chemin, la carte par /checkout, la fiche
d'un retrait, contre le Worker construit) et
`test/browser/checkout-instructions.spec.mjs` (le champ de l'admin
enregistré, le texte sous son tarif qui décrit le bouton radio, la carte
marquée une fois choisie, sans défilement de côté, axe).

### 13.27 Une catégorie cachée

Noté le 2026-11-16 (ticket #240) : pour retirer une catégorie de la boutique,
le temps d'une saison ou pendant qu'on la prépare, il fallait la supprimer, et
perdre son rangement, son image, sa description et le classement de ses
produits. Aucun des jalons 0 à 10 n'avance.

Fait le 2026-11-16, migration 0062, sans ADR (PR #242), livré dans le socle
v0.10.0 :

- `categories.hidden`, 0 par défaut, et la case « Cacher cette catégorie » de
  son formulaire. Une catégorie cachée l'est avec toute sa branche : la règle
  est une seule sous-requête, `HIDDEN_CATEGORY_IDS`
  (`src/features/categories/visibility.ts`), chaque catégorie cachée puis tout
  ce qui est dessous. Elle part d'un index partiel (`hidden = 1`) : les menus la
  lisent à chaque requête de la vitrine, et sans catégorie cachée son coût ne
  grandit pas avec le nombre de catégories ;
- la vitrine passe par elle partout où elle liste, lie ou ouvre une catégorie :
  `/categories/<slug>` en 404 (`getVisibleCategoryBySlug()`), l'accueil et
  `/products` (`listVisibleCategoriesStatement()`, si bien qu'un thème ne la
  reçoit jamais), la ligne des sous-catégories, `sitemap.xml`, `llms.txt`, la
  fiche produit et l'API publique (`categoriesForProduct()`, qui ne donne les
  cachées que sur demande : la fiche de l'admin, dont le formulaire réécrit
  tout, et l'index sémantique, que cacher ne recalcule pas). La page d'une
  catégorie parente ne descend plus dans une sous-catégorie cachée ;
- ses produits restent en vente : le catalogue, la recherche et leur fiche ne
  changent pas. Un produit se cache par sa propre case « Actif » ;
- un lien de menu vers la branche devient indisponible, comme vers une page en
  brouillon : la vitrine le tait, Admin → Navigation le signale (« Catégorie
  cachée — invisible sur la vitrine ») et le garde pour le retour de la
  catégorie ; le sélecteur ne propose pas une catégorie cachée, et l'ajout la
  refuse ;
- l'admin dit « Cachée » ou « Cachée avec sa catégorie parente » dans la liste
  des catégories (`flattenTree()`, la même règle lue dans l'arbre qu'il a
  déjà), « (cachée) » à côté de la case de la fiche produit. Le chapitre
  Catégories du guide a sa section « Cacher une catégorie ».

Choix de Damien le 2026-11-16 (carte de décision) : introuvable pour les
visiteurs, en 404, avec ses sous-catégories ; ses produits restent en vente.

Tenu par `src/features/categories/db.test.ts` (la branche dans l'arbre de
l'admin), `form.test.ts` (la case) et `test/integration/category-hidden.mjs`,
contre un D1 réel : listes de la vitrine et de l'admin d'accord, 404 de la
catégorie et de ses sous-catégories, page de la parente, fiche, API, menus et
leur sélecteur, produits toujours au catalogue, retour à l'identique en
décochant, coût de la règle sans catégorie cachée.

### 13.28 L'optimisation des images au dépôt, possible dans chaque boutique

Noté le 2026-11-16, pendant la recette de la première boutique réelle, à la
demande de Damien : une photo déposée y est stockée et servie telle quelle. Le
socle sait la réduire et la convertir en WebP au dépôt (« Optimiser les images
à l'import », `optimizeUpload()`), mais par la liaison Cloudflare Images, que
le gabarit Wrangler ne déclarait pas : l'option restait grisée, et une boutique
ne pouvait pas l'ajouter, puisque son `wrangler.jsonc` est rendu depuis le
gabarit et qu'une retouche à la main disparaît au déploiement suivant. Aucun des
jalons 0 à 10 n'avance.

Fait le 2026-11-16, sans migration ni ADR (PR #245), livré dans le socle
v0.10.0 :

- `wrangler.template.jsonc` déclare `"images": { "binding": "IMAGES" }` pour
  chaque boutique, et le `wrangler.jsonc` du socle aussi. La liaison ne coûte
  rien tant que l'option est éteinte, et elle reste éteinte par défaut
  (`images.optimizeOnUpload: false`) : une boutique l'allume dans
  `src/store.config.ts`, pour tous ses environnements, ou dans Admin →
  Réglages → Général, pour un seul ;
- allumée, une photo déposée coûte une transformation unique, une seule fois.
  Le plan Images gratuit, celui de tout compte par défaut, en donne 5 000 par
  mois, refuse la suivante et ne facture rien (tarifs de Cloudflare Images,
  mis à jour le 19 octobre 2026) ; une transformation refusée ou en échec garde
  l'original, comme avant ;
- rien ne change pour l'import CSV (`shopctl catalog`), qui écrit dans R2 sans
  passer par le Worker, ni pour la diffusion « Cloudflare à la demande », qui
  transforme à l'affichage depuis le domaine d'images de production.

Tenu par `test/scripts/prepare-client.test.mjs` : chaque boutique témoin rend
la liaison. Le test échoue sur le socle v0.9.2.

### 13.29 Un ornement du thème dans le titre d'une page

Noté le 2026-11-17 (ticket #251), pour les titres de la première boutique
réelle : son thème signe ses grands titres d'une feuille, et Damien veut la
placer en écrivant `[feuille]` dans le titre. Le thème le fait pour ce qu'il
dessine, mais le socle imprimait aussi le titre d'une page en texte seul, et le
code y paraissait en toutes lettres. Aucun des jalons 0 à 10 n'avance.

Fait le 2026-11-17, sans migration ni ADR (PR #252), livré dans le socle
v0.10.2 :

- le thème déclare ses codes dans un fichier facultatif,
  `src/themes/<id>/titles.ts` (`export const titleMarks = ['feuille']`), lu au
  build par `#theme/titles.ts` comme `texts.ts` et `pageModels.ts`
  (`src/features/titleMarks/active.ts`). Un mot en minuscules, lettres et
  chiffres, traits d'union entre eux, vingt au plus ; un mot invalide est
  écarté et la suite échoue sur la déclaration ;
- une fonction pure, `plainTitle()` (`src/features/titleMarks/marks.ts`),
  retire chaque code déclaré (casse indifférente, espaces tolérées entre les
  crochets) et ses espaces, sans en laisser en tête, en fin ni devant un point
  ou une virgule ; l'espace insécable devant « ? » reste. Un lien Markdown
  `[mot](…)` n'est pas un code ;
- elle s'applique là où le titre d'une page devient du texte seul : le titre
  du document (`<title>`, `og:title`, `twitter:title`) de la page et de son
  aperçu, `llms.txt`, le texte d'un menu sans libellé (vitrine, aperçu et
  écran Navigation, son texte grisé compris), la description qu'une page à
  modèle au corps vide tire de ses zones, et le **Titre pour Google** grisé de
  l'éditeur. Rempli, le **Titre pour Google** reste pris tel quel ;
- le gabarit reçoit le titre tel qu'il est écrit (`ContentPageModel.title`,
  `ModelPageModel.title`, les zones), et le thème dessine l'ornement ;
- l'éditeur de page annonce les codes sous **Titre** (« Codes du thème :
  [feuille] »), et le chapitre Pages du guide a sa section « Placer un
  ornement dans le titre » ;
- rien ne change pour un thème sans déclaration : les thèmes livrés n'en
  déclarent aucun. Les noms de produit et de catégorie restent hors du ticket :
  ils partent dans les commandes, Stripe et les e-mails.

Choix de Damien le 2026-11-17 (carte de décision) : les trois propositions du
ticket, une liste déclarée, la ligne « Codes du thème » dans l'éditeur, les
produits et les catégories hors du ticket.

Tenu par `src/features/titleMarks/marks.test.ts` (la règle), par
`test/storefront/titleMarks.test.ts`, avec un thème de fixture qui déclare
`feuille` (titre du document, `llms.txt`, menu et description sans le code,
gabarit avec ; chaque thème du disque tenu aux règles) et par
`src/features/navigation/db.test.ts` (libellé et noms de produit inchangés).

### 13.30 Alléger les photos déjà déposées

Noté le 2026-11-17 (ticket #255), pendant la recette de la première boutique
réelle : la cliente y avait déposé des photos de plus de 2 Mo avant que
l'optimisation au dépôt (§13.28) soit allumée. Elles restent servies telles
quelles partout où elles paraissent, et le socle n'avait rien pour les
reprendre. Aucun des jalons 0 à 10 n'avance.

Fait le 2026-11-17, migration 0063, sans ADR, livré dans le socle v0.11.0 :

- Médias signale sous « Photos lourdes » les photos plus larges que
  `images.maxWidth` ou de plus de 500 Ko, en JPEG, PNG ou WebP et pas encore
  traitées, avec leur nombre et leur poids, et offre « Optimiser les photos
  lourdes » et, sous chacune, « Optimiser ». La règle existe deux fois, en
  TypeScript pour la grille (`isOptimizable()`) et en SQL pour les comptes
  (`OPTIMIZABLE_SQL`, `src/features/media/optimize.ts`). Un GIF, une
  « Ancienne image » sans type ni poids et une clé hors de `media/` ne sont
  jamais proposés ;
- une photo passe par la transformation du dépôt, une seule fonction pour les
  deux (`transformForStorage()`, `src/features/media/transform.ts`) : largeur
  ramenée à `maxWidth`, WebP en qualité 82. Un résultat qui ne gagne pas un
  cinquième du poids est écarté : la photo est marquée (`optimized_at`) et
  gardée telle quelle ;
- jamais par-dessus l'ancien objet : `/images/*` est servi immuable un an, les
  transformations à la demande sont indexées par l'adresse de la source et la
  réserve des sauvegardes scelle un objet par clé (ADR 0019). Le fichier
  allégé prend une nouvelle clé ; la ligne `media` (même id, même identifiant
  public) et chaque référence (galerie et photo principale d'un produit,
  catégorie, logo, corps et zones d'une page, par leur adresse) y passent dans
  un seul lot, chaque écriture gardée sur la ligne déjà déplacée, et l'ancien
  objet est effacé en dernier. Une variante garde sa photo, qui désigne la
  ligne de galerie et non la clé ; `page_media` ne bouge pas ;
- la première clé reste dans `media.source_key` (index unique partiel) :
  `shopctl catalog` y retrouve la clé qu'il tire des octets du fichier, si
  bien qu'un nouvel import n'envoie rien et qu'une galerie reconstruite nomme
  le fichier allégé ;
- un passage sur toutes les photos lourdes est une suite de formulaires
  (`POST /api/admin/media/optimize`), cinq photos par requête (six
  instructions D1 chacune, sous les cinquante par invocation du plan Workers
  gratuit), avec un curseur qui l'achève même quand une photo échoue. La page
  enchaîne seule avec un script, par « Continuer » sans. Puis le cache de la
  vitrine est purgé et, en diffusion « Cloudflare à la demande », les tailles
  de chaque nouvelle clé sont préchauffées, comme au dépôt ;
- sans liaison IMAGES, Médias ne propose rien.

Choix de Damien le 2026-11-17 (carte de décision) : le bouton dans Médias, le
seuil « plus large que `images.maxWidth` ou de plus de 500 Ko », l'original
effacé une fois remplacé.

Tenu par `src/features/media/optimize.test.ts` (la règle, le décompte d'un
passage, l'adresse du compte rendu), par `test/integration/media-optimize.mjs`
(D1 réel et liaison Images hors ligne de miniflare : chaque référence
déplacée, variante comprise ; photo gardée ; photos écartées sans lecture du
bucket ; échecs sans effet ; ligne changée entre-temps ; règle SQL égale à la
règle TypeScript ; un passage qui atteint chaque photo une fois) et par
`test/scripts/catalog.test.mjs` (réimport sans envoi après une optimisation,
galerie reconstruite sur le fichier allégé).

### 13.31 Un champ de personnalisation demandé avec une option

Noté le 2026-11-18, pendant la mise en place de la première boutique réelle :
sa chaussette de Noël vend le prénom floqué par une option « Personnalisation »
à 3 €, et le champ « Prénom ou mot de noël » était demandé, et obligatoire, à
tout acheteur, option cochée ou non. Aucun des jalons 0 à 10 n'avance.

Fait le 2026-11-18, migration 0064, en amendement de
l'[ADR 0022](architecture/decisions/0022-produits-personnalisables.md),
pour le socle v0.12.0 :

- `product_custom_fields.extra_id`, réglé sous « Afficher » dans la section
  « Personnalisation » de la fiche d'administration : « Toujours », ou
  « Avec … » l'une des options déjà enregistrées du produit ;
- un tel champ n'est demandé qu'à une ligne qui porte l'option, obligatoire
  alors s'il l'est ; sans elle, son texte est écarté, jamais vendu sans
  l'option. Une seule règle, `checkCustomization(fields, values, extras)`,
  qui reçoit les options résolues de la ligne : ajout au panier, panier relu,
  `/express`, `/checkout` et `/api/checkout` (formulaire et JSON) ;
- sur la fiche, le champ est sous la case de l'option, montré par `base.css`
  quand elle est cochée (`:has()`, sans script), désactivé par le script de
  la fiche tant qu'il est caché, rendu obligatoire quand il paraît ; sans
  script, le serveur refuse le champ vide ;
- l'éditeur refuse de supprimer une option dont dépend un champ, et d'en
  nommer une d'un autre produit ; un champ dont l'option a disparu n'est
  demandé à personne ;
- l'API JSON donne `extra_id` (`xtra_…` ou `null`) sur chaque champ de
  `customization_fields`, et `llms.txt` le dit ;
- le chapitre Produits du guide a sa section « Un champ demandé seulement
  avec une option ».

Choix faits sans attendre Damien, à revoir s'il le conteste : une option
seulement par champ, pas de variante ; le texte d'un champ dont l'option
n'est pas prise écarté plutôt que refusé.

Tenu par `src/features/products/customization.test.ts` et
`customFields.test.ts` (la règle, le refus de l'éditeur avant et après la
traduction des identifiants), `test/storefront/productDetail.test.ts` et
`productDetailLoader.test.ts` (le champ sous sa case, jamais `required` dans
le balisage, un champ orphelin tu), `test/integration/customization.mjs`
(fiche, panier, ligne qui perd son option, achat immédiat, API JSON,
éditeur) et `test/browser/product-customization.spec.mjs` (avec et sans
script, sur bureau et téléphone).

### 13.32 Des codes promo saisis dans la boutique

Demandé par Damien le 2026-11-19 : que l'acheteur saisisse son code de
réduction ou sa carte cadeau dans le panier ou à la commande, et que le code
s'applique ensuite au paiement, au lieu de le taper sur la page de Stripe,
hors du site. Aucun des jalons 0 à 10 n'avance.

Choix de Damien, le même jour : les codes se créent dans l'administration et
valent pour tous les moyens de paiement ; une carte cadeau est un code à
montant fixe, utilisable une fois ; une carte à solde sera un ticket à part.

Fait le 2026-11-19, migration 0065, par
l'[ADR 0033](architecture/decisions/0033-codes-promo.md) (PR #258,
fusionnée par Damien le 2026-11-19, qui accepte l'ADR), pour le socle
v0.13.0 :

- l'écran Admin → Codes promo : la liste avec l'état et les utilisations de
  chaque code, « Nouveau code », « Nouvelle carte cadeau » (montant fixe, une
  utilisation, un an), la modification, « Désactiver » et « Supprimer » (un
  code utilisé se désactive) ; un chapitre du guide ;
- la règle, pure (`src/features/discounts/code.ts`) : pourcentage ou montant
  des articles, jamais de la livraison, plafonné ; minimum, dates dans le
  fuseau de la boutique, nombre d'utilisations ; un code tiré au hasard
  (60 bits) quand le champ est vide ;
- le champ « Code promo ou carte cadeau » dans le panier (« Appliquer »,
  « Retirer le code », cookie `discount`), l'achat immédiat et l'étape
  d'adresse de `/checkout`, affiché dès qu'un code est actif ; le code est
  rejugé à chaque étape et par `/api/checkout` ;
- les utilisations comptées sur les commandes et les réservations qui tiennent
  le code, la réservation gardée par le code dans la même instruction que le
  stock ; deux index partiels ;
- Stripe reçoit un coupon du montant exact, à usage unique, nommé d'après le
  code, et n'ouvre plus son propre champ ; le virement, Lightning, OpenNode et
  la démonstration demandent le total net (`pending_payments.discount_cents`) ;
  un panier entièrement payé par le code est refusé là où rien ne peut se
  régler ;
- l'API JSON prend `discount_code` et rend `discount` ; le code paraît dans
  les récapitulatifs, la page de commande, l'e-mail de confirmation et la
  fiche commande.

Choix faits sans attendre Damien, à revoir s'il le conteste : un seul code
par commande ; le champ caché tant qu'aucun code n'est actif ; le refus d'un
code inconnu, désactivé, pas encore ouvert ou épuisé dit la même phrase.

Tenu par `src/features/discounts/code.test.ts` et `form.test.ts`,
`test/integration/history-reads.mjs` (le compte des utilisations) et
`test/integration/discount-codes.mjs` (écran, panier, démonstration, carte
cadeau, Stripe, virement, API JSON).

### 13.33 La mesure d'audience par Umami

Demandé par Damien le 2026-11-23 : pouvoir brancher Umami, l'outil de mesure
d'audience sans cookie, sur les boutiques. Aucun des jalons 0 à 10 n'avance.

Fait le 2026-11-23, sans migration, par
l'[ADR 0034](architecture/decisions/0034-mesure-d-audience-umami.md) (PR #266,
fusionnée par Damien le 2026-11-23, qui accepte l'ADR), pour le socle
v0.13.2 :

- Admin → Réglages → Mesure d'audience : **Adresse du script** et
  **Identifiant du site**, les deux ou aucun, le code de suivi collé entier
  accepté ; éteint par défaut ;
- le traceur dans le `<head>` de la vitrine, différé, chargé directement
  depuis le serveur d'Umami (choix de Damien, le 2026-11-23 ; le relais par
  le Worker est l'alternative écartée de l'ADR) ;
- jamais sur `/admin`, ni sur une page qui pose `no-referrer` (commande,
  paiement), ni pour un navigateur qui porte `admin_hint` ; le chemin sans
  paramètres, sauf ceux de campagne `utm_*` ; `data-do-not-track` ; seul
  l'hôte de `CANONICAL_ORIGIN` compté ;
- une section « Mesure d’audience » au chapitre Réglages du guide, qui
  demande de nommer Umami dans la politique de confidentialité.

Tenu par `src/features/audience/umami.test.ts`, `beforeSend.test.ts` et
`test/integration/audience.mjs` (réglage, vitrine, admin, commande et
paiement, arrêt).

### 13.34 Le rapport trimestriel au commerçant

Demandé par Damien le 2026-11-23 : le rapport trimestriel automatique des
sites vitrines de l'agence, pour toutes les boutiques, présentes et à venir.
Aucun des jalons 0 à 10 n'avance.

Fait le 2026-11-23, sans migration, par
l'[ADR 0035](architecture/decisions/0035-rapport-trimestriel.md) (PR #268,
fusionnée par Damien le 2026-11-23, qui accepte l'ADR), pour le socle v0.13.3. Choix de Damien : dans le socle, lancé par la flotte,
publié dans une issue du dépôt de la boutique, ventes comprises.

- `shopctl report --env production` : ventes (agrégats de la base de
  production), évolutions (fusions du trimestre, notes des versions du socle
  franchies, lignes « Pour le client »), référencement (Google Search Console,
  compte de service de l'agence) et fréquentation (Umami, le site des
  réglages), puis un message prêt à envoyer ; `--out`, `--publish`,
  `--current`, `--quarter`, `--since` ;
- une source illisible ou non raccordée est dite, et le rapport sort avec les
  autres ;
- la publication refuse, avant toute lecture, un dépôt qui n'est pas privé ou
  dont les issues sont coupées ;
- le workflow « Quarterly report » du dépôt de flotte (`fleet init`), le 5
  janvier, avril, juillet et octobre, depuis l'environnement `report` que pose
  `fleet repo` ; le journal public n'en garde que le résumé ; seules les
  boutiques qui ont un `reportSince` dans `fleet.json` (PR #270, socle
  v0.13.4) ; boutiques sous v0.13.3 écartées ;
- la clé Umami d'un serveur de l'agence part en `Authorization: Bearer`, celle
  d'Umami Cloud dans `x-umami-api-key` (socle v0.13.5) : le premier rapport
  de la flotte, le 2026-11-25, a reçu un 401 du serveur Umami de l'agence,
  qui ignore l'en-tête d'Umami Cloud ;
- la procédure : `docs/operations/rapport-trimestriel.md`.

Tenu par `test/scripts/report.test.mjs` et
`test/scripts/fleet-repository.test.mjs`.

Reste à faire par l'agence, après la publication de v0.13.4 : le jeton de
publication, le compte de service Google et la clé Umami, `fleet init` et
`fleet repo` dans le dépôt de flotte, puis, par boutique, la montée du socle,
un dépôt privé avec ses issues, la propriété Search Console partagée et
`reportSince`.

### 13.35 Ce que la vitrine dit aux moteurs de recherche

Relevé par l'audit SEO d'une boutique en ligne, le 2026-11-28 : une copie en
http, la plus grande liste du catalogue rattachée à l'accueil, le panier et la
recherche indexables, les tris parcourus, un robots.txt qui interdit ce que
llms.txt annonce. Damien a ouvert les tickets #273 à #277, #281 et #283, et
demandé de les traiter le 2026-11-29. Aucun des jalons 0 à 10 n'avance.

Pour le socle v0.14.0, sans migration, avec l'option que chaque ticket
proposait :

- #273 : `CANONICAL_ORIGIN` rendu depuis le domaine de l'environnement, vide
  sans domaine ; sans valeur, l'origine de la requête, jamais en `http:` hors
  du poste du développeur ; « Always Use HTTPS » à la section 4 de la
  procédure de mise en ligne ;
- #274 : le thème déclare un accueil vitrine dans `home.ts`
  (`homeShowcase`) ; `/products` est alors son propre canonique et le sitemap
  le liste ;
- #275 : `noindex` pour une page, sans canonique : le panier, la recherche,
  la 404 ;
- #276 : `rel="nofollow"` sur les liens de tri ;
- #281, première moitié : robots.txt ouvre `/api/products` et
  `/api/checkout`, qui répondent `X-Robots-Tag: noindex`.

Tenu par `src/features/seo/indexing.test.ts`, `robots.test.ts`,
`sitemap.test.ts`, `src/features/storefront/showcase.test.ts`,
`src/features/http/origin.test.ts`, `test/storefront/catalog.test.ts` (le
thème actif aux deux adresses) et `test/integration/indexing.mjs`.

Reste : #277 (`<lastmod>` du sitemap, avec une migration), #283 (une image
de partage pour l'accueil, les catégories et les pages) et la seconde moitié
de #281 (le réglage des robots d'IA), qui attendent des décisions.

### 13.36 Ce que les robots d'IA font de la boutique

La seconde moitié du ticket #281, que v0.14.0 laissait à trois décisions,
prises le 2026-11-30 : le réglage va dans `store.config.ts` (choix de Damien,
pour qu'il change avec AI Crawl Control, au même Deploy) ; `Content-Signal`
s'écrit ; l'achat par agent reste ouvert par défaut, comme le ticket le
proposait. Le commerçant de la première boutique à le régler a répondu : citer
oui, entraîner non, acheter non.

Pour le socle v0.15.0, sans migration :

- `ai: { answerEngines, training, agentCheckout }` dans `SiteConfig`, tout
  ouvert par défaut ; la valeur par défaut vit dans
  `src/features/seo/robots.ts`, que Node charge sans le runtime ;
- robots.txt : un groupe `Disallow: /` par famille refusée, et, dès qu'un
  usage l'est, `Content-Signal` sous `User-agent: *` avec un commentaire qui
  réserve les droits (article 4 de la directive 2019/790) ; `/api/checkout`
  et le point MCP fermés quand l'achat par agent l'est ; sans réglage, le
  fichier de v0.14.0 ;
- llms.txt : ni « For agents » ni point MCP quand l'achat par agent est
  coupé, « Catalog data » à la place ;
- le checkout JSON reste servi : les contrôles distants achètent par lui ;
- la section 4 de la procédure de mise en ligne aligne AI Crawl Control.

Tenu par `src/features/seo/robots.test.ts` (les huit combinaisons, et chaque
chemin que llms.txt annonce permis par robots.txt), `llms.test.ts` et
`test/integration/indexing.mjs`, qui lit le réglage du build.

Reste #277 et #283, qui attendent des décisions.

### 13.37 Les prix, les dates et les conditions que lisent les moteurs

Suite de l'audit du 2026-11-28 : Damien a demandé le 2026-11-30 de traiter
les tickets #277 à #282. Aucun des jalons 0 à 10 n'avance. Deux migrations,
0066 et 0067, livrées dans le socle v0.15.0 avec la seconde moitié de #281
(§13.36).

- #280 : llms.txt et `/api/products` disent le prix de la fiche, le plus bas
  des variantes, avec « from » (llms.txt) ou `price_varies` (JSON) quand il
  varie (`features/products/displayPrice.ts`, une règle pour toutes les
  surfaces) ;
- #282 : le texte long d'une catégorie (migration 0066), en Markdown, sous
  sa grille, sur sa première page ;
- #277 : `<lastmod>` au sitemap. `updated_at` des produits et des catégories
  (migration 0067) bouge par déclencheurs SQL pour un UPDATE ou un DELETE
  qu'un visiteur verrait, le stock seulement entre « en stock » et « épuisé »,
  et par le code pour un INSERT : un déclencheur d'INSERT daterait chaque
  ligne qu'une restauration remet, et sa preuve échouerait. Les lignes
  existantes restent sans date jusqu'à leur prochain changement. Le
  déclencheur de l'index de recherche (migration 0003) ne suit plus que le nom
  et la description : il se déclenchait aussi pour la date, au milieu du
  renommage, et SQLite refusait de renommer un produit ;
- #278 : `ProductGroup` et une `Offer` par variante, son prix, son stock, sa
  photo, au lieu de l'`AggregateOffer` du ticket (choix de Damien : les
  fiches de marchand de Google la refusent) ; toutes les photos de la
  galerie ; pas de photo plutôt que l'image d'attente ; l'adresse de chaque
  variante est au §13.44 ;
- #279 : le graphe `OnlineStore` + `WebSite` sur chaque page, `BreadcrumbList`
  sur les catégories et les fiches, `brand`, `sku`, `itemCondition` et
  `seller` sur chaque offre. Réglages → Référencement → Votre boutique dans
  Google : les pages ailleurs (`sameAs`), le délai de préparation
  (`handlingTime`) et les retours (`hasMerchantReturnPolicy`, quatorze jours
  au moins, refusés pour un article dont chaque achat porte un texte
  obligatoire). Les frais de port (`shippingDetails`) sont, zone par zone, la
  livraison à domicile la moins chère que la caisse compterait pour l'article
  seul ; une zone « * », une zone au poids pour un article sans poids, le
  retrait et le relais n'en annoncent pas.

Tenu par `displayPrice.test.ts`, `llms.test.ts`, `sitemap.test.ts`,
`merchant.test.ts`, `structuredData.test.ts`,
`test/storefront/productDetailLoader.test.ts`, `test/integration/lastmod.mjs`
(les déclencheurs contre un vrai D1, et une restauration qui remet les dates
telles quelles) et `catalog.test.mjs` (un renommage contre SQLite, l'index de
recherche intact).

Reste : le délai d'acheminement (`transitTime`), qui dépend de la zone et
demanderait un champ par zone dans Admin → Livraison, et #283.

### 13.38 La facture numérotée

Demandé par Damien le 2026-12-08 : un système de facturation dans le socle,
cadré d'abord par des questions. L'étude (« Facturation dans le socle
minshop : cadrage et questions », 2026-12-08) en a posé dix-huit ; Damien a
retenu les recommandations le même jour, et demandé que le module reste
activable ou non pour chaque boutique. Aucun des jalons 0 à 10 n'avance.

L'[ADR 0036](architecture/decisions/0036-facture-numerotee.md) (PR #288,
fusionnée par Damien le 2026-12-08, qui accepte l'ADR) amende l'ADR 0010 : `commerce.invoiceStrategy: invoice` est construit.

- l'interrupteur : `invoiceStrategy: invoice` au manifeste et
  `invoicing: { enabled: true }` dans `src/store.config.ts`, que
  `config:validate` compare (`scripts/store-invoicing.mjs`) ; éteint par
  défaut, réglé par l'agence, jamais par un bouton du commerçant ;
- l'identité du vendeur dans Admin → Réglages → Facturation ; le module n'est
  en service qu'une fois elle complète ;
- une facture par commande payée, numérotée dans le lot de `recordPaidOrder`
  (`F-AAAA-NNNNNN`, `TEST-F` et « SPÉCIMEN » hors production), document figé
  dans `invoices` (migration 0068), que des déclencheurs protègent ;
- le PDF écrit par le Worker, sans dépendance (`features/invoices/pdf/`),
  joint à l'e-mail de confirmation, téléchargeable depuis la page de commande,
  copié une fois dans `FILES/invoices/` par le cron, sous un verrou R2 de dix
  ans que `shopctl provision` pose en production ; Admin → Factures ;
- un avoir (`AV-AAAA-NNNNNN`) par remboursement réussi, joint à l'avis de
  remboursement, et une facture qui annule l'avoir d'une saisie corrigée ; le
  journal des ventes (CSV par année) ; la facture gardée et signalée à
  l'effacement RGPD ; une restauration qui refuse une base facturée et nomme
  les planchers à poser (`invoice_floors`).

Le lot suivant, le 2026-12-09 (sans migration) :

- l'adresse de facturation de `/checkout` pour le virement, Lightning et
  OpenNode : la case « Adresse de facturation différente » sous l'adresse de
  livraison, et l'étape de l'adresse d'un panier sans livraison, qui passe
  alors par `/checkout` et y passe la commande ; l'adresse part avec la
  réservation (`bill_address`) jusqu'à la commande et sa facture
  (`features/invoices/billing.ts`, `test/integration/checkout-billing.mjs`) ;
- après une restauration, la boutique relit `FILES/invoices/` avant de
  numéroter et pose elle-même ses planchers (`features/invoices/floors.ts`,
  demande `invoice_floors_pending` posée par `shopctl restore`) ; les factures
  reviennent sans date d'archivage, et le cron les réécrit dans le bucket de
  la boutique restaurée, ce qui emporte l'archive vers un autre compte.

Les deux lots sont livrés dans le socle v0.15.0, éteints par défaut. Avant
d'allumer le module dans une production : un spécimen (préproduction) relu
par son expert-comptable. Reste, avant l'été 2027 : les acheteurs
professionnels (facture électronique obligatoire au 1er septembre 2027) et
l'export des agrégats de l'e-reporting ; la mention de franchise du Code des
impositions sur les biens et services (1er janvier 2027), en ticket à part ;
un `bill_to` pour l'API JSON de `/api/checkout`.

### 13.39 Le stock qu'une vente a pris (ticket #292)

Relevé le 2026-12-09, pendant le cadrage de l'administration au téléphone
(#290, ADR 0037) : une fiche produit enregistrée pendant qu'une vente ou un
panier prenait une unité réécrivait le stock qu'elle avait affiché, et rendait
l'unité.

- la fiche envoie le stock qu'elle a affiché (`stock_seen`, `v_stock_seen[]`
  pour chaque variante) ; un stock inchangé n'est pas écrit ; un stock changé
  l'est par `UPDATE … SET stock = ? WHERE id = ? AND stock = ?` ;
- en conflit, le reste de la fiche est enregistré, pas le stock : la fiche
  revient avec un message qui donne le stock du moment, pour le produit et
  pour chaque variante ; une variante nouvelle est créée avec son stock ;
- une seule fonction, `countStock()` (`features/products/stockCount.ts`), que
  le geste « compter » de #290 reprendra ; `test/integration/stock-count.mjs`
  la tient sur le Worker construit, vente et panier réels ;
- l'outil `update_product` du serveur MCP écrit encore le stock qu'on lui donne
  (ADR 0007, hors du ticket).

Livré dans le socle v0.15.0.

### 13.40 Le lieu où une photo a été prise (ticket #291)

Relevé le 2026-12-09, pendant le cadrage de #290 : une photo de téléphone porte
souvent sa position GPS, et `/images/*` sert le fichier rangé à qui le demande.
Préalable à #290, où les photos de téléphone deviennent la règle.

- **à l'import** (lot 1) : `stripImageMetadata()` (`features/media/metadata.ts`),
  appelée par `uploadMedia()` et donc par les quatre routes qui reçoivent une
  photo, et par « Optimiser » sur ce qu'il range. JPEG : Exif remplacé par un
  Exif qui ne porte que l'orientation, XMP, IPTC, commentaires et ce qui suit
  la fin de l'image retirés, profil ICC gardé ; PNG et WebP : blocs Exif, XMP
  et texte retirés ; GIF tel quel. Un fichier qu'elle ne lit pas jusqu'au bout
  est refusé, avec le message de `validateUpload()` ;
- `shopctl catalog` en porte la seconde copie (invariant 14), tenue par le même
  corpus dans `test/scripts/catalog.test.mjs` ; sa clé reste l'empreinte du
  fichier reçu, si bien qu'une relance n'envoie rien ;
- **les photos déjà rangées** (lot 2) : Médias, sous « Lieu de prise de vue »,
  les lit d'abord et les compte (« Vérifier les photos », sans rien changer),
  puis les range à nouveau sans leurs informations (« Retirer ces
  informations »), par le chemin d'« Optimiser » : nouvelle clé, références
  déplacées dans un lot gardé sur la ligne, ancien objet effacé en dernier,
  première clé dans `source_key` (`features/media/metadataPass.ts`, migration
  0069 : `media.metadata`). Une photo illisible est marquée « Illisible » et
  laissée telle quelle ;
- tranché dans la PR, à confirmer par Damien : le lot 2 passe par Médias
  plutôt que par `shopctl`, comme « Optimiser » ; une clé hors de `media/`
  (une photo d'avant la médiathèque, migration 0026) n'est ni comptée ni
  nettoyée, pour la même raison qu'« Optimiser » ;
- le cache de bordure : l'ancienne adresse est effacée du cache du centre de
  données qui fait le passage, pas des autres, qu'un Worker n'atteint pas ;
  elle peut y répondre jusqu'à éviction, servie `immutable`, mais plus aucune
  page ne la nomme.

Livré dans le socle v0.15.0, dont les notes le mentionnent (« ## Guide
administrateur » : le chapitre Médias).

### 13.41 La gestion au téléphone (ticket #290)

Demandée par Damien le 2026-12-09 : ajouter et modifier des produits depuis un
téléphone, surtout leurs photos et leur stock. L'[ADR
0037](architecture/decisions/0037-gestion-au-telephone.md) tranche pour une
section de l'administration, installable sur l'écran d'accueil, plutôt qu'une
application des stores ; ses deux préalables (#291 et #292) sont fusionnés
(PR #293). La PR #295, fusionnée par Damien le 2026-12-10, livre la section et
accepte l'ADR. Aucun des jalons 0 à 10 n'avance, et aucune migration.

- **la section** : Admin → Mobile (`src/pages/admin/mobile/`, routes sous
  `src/pages/api/admin/mobile/`, logique dans `src/features/mobile/`), derrière
  la même porte et la même session ; une entrée du menu et un chapitre du
  guide (`chapters/mobile.md`, dans `CORE_CHAPTERS`) ;
- **les photos** : deux boutons (appareil photo, galerie), chaque photo
  redessinée sur le téléphone en JPEG de 2048 px au plus (qualité 0,85),
  orientation appliquée et métadonnées laissées derrière, puis envoyée seule
  à `POST /api/admin/media` ; la liste des photos prises est gardée dans le
  stockage local jusqu'à leur rattachement, une photo en échec reste à
  l'écran avec « Réessayer », une photo illisible (HEIC sur Chrome Android)
  est refusée avant l'envoi ;
- **nouveau produit** : nom, prix, stock, ou un groupe de variantes avec,
  pour chacune, libellé, stock, prix et photo ; créé hors vente, à compléter
  sur l'ordinateur ; l'accueil de la section liste les produits hors vente
  les plus récents ;
- **produit existant** : recherche par nom, photos ajoutées à la galerie ou à
  une variante, photo principale, mise en vente (refusée sans poids quand les
  zones tarifent au poids) ;
- **le stock** : ajuster (−1, +1, « Reçus ou retirés ») par
  `UPDATE … SET stock = MAX(0, stock + ?)` (`features/products/stockAdjust.ts`),
  compter (« J'en ai ») par le `countStock()` du ticket #292 ; cache de la
  fiche purgé quand le niveau visible change ;
- **l'écran d'accueil** : `/admin.webmanifest` (anonyme, le nom de la
  boutique seul), icônes PNG du socle publiées sous `/_astro/` ; la connexion
  depuis la page installée mène à `/admin/mobile` ;
- **tests** : unitaires (`src/features/mobile/*.test.ts`,
  `stockAdjust.test.ts`), `test/integration/mobile.mjs` (Worker construit,
  réservation réelle pendant un ajustement), `security.mjs` (le manifeste et
  ses icônes), `test/browser/admin-mobile.spec.mjs` (projet téléphone : une
  photo de téléphone tournée avec position GPS en entrée, un JPEG droit sans
  elle en sortie, un panorama ramené à 2048 px, un envoi coupé puis repris,
  un HEIC refusé).

Reste la recette sur appareil, que la porte des navigateurs (Chromium) ne
remplace pas : un iPhone (Safari et page installée) et un Android (Chrome et
page installée), avec la liste de l'ADR. Livré dans le socle v0.15.0, dont les
notes le mentionnent (« ## Guide administrateur » : le nouveau chapitre
Mobile) et demandent de ne pas l'annoncer à un commerçant avant cette recette.

### 13.42 Le poids lu dans l'unité de la boutique (ticket #297)

Relevé le 2026-12-10, pendant #290 : les deux routes de la fiche produit du
bureau (`/api/admin/products`, `/api/admin/products/:id`) lisaient les réglages
dans `locals.settings`, que le middleware ne charge que pour les documents,
jamais sous `/api/`. Elles lisaient donc le poids en grammes et ne voyaient que
les zones du build. Dans une boutique réglée en kg, une fiche de 1 200 g,
affichée « 1.2 », était refusée à l'enregistrement ; « 1 » était enregistré
comme 1 g. Une boutique en grammes, le cas par défaut, ne voyait rien.

- les deux routes lisent les réglages elles-mêmes quand le middleware ne les a
  pas chargés (`locals.settings ?? getStoreSettings()`), comme la route des
  virements et celle de la mise en vente au téléphone : une lecture D1 par
  enregistrement de fiche, aucune pour la vitrine ;
- le poids du produit et celui de chaque variante sont lus dans l'unité des
  Réglages, et « poids obligatoire » suit les zones d'Admin → Livraison ;
- `test/integration/product-weight.mjs` le tient sur le Worker construit : une
  boutique en kg, une fiche enregistrée telle qu'ouverte, une saisie « 1 », une
  variante, une création, une zone au poids qui n'existe que dans les réglages.
  Sans le correctif, sept de ses neuf contrôles échouent.

Aucune migration, aucun écran changé. Une fiche enregistrée avant le correctif
dans une boutique hors grammes a pu garder un poids faux (« 1 » kg devenu 1 g) :
à revoir dans Produits, où le poids s'affiche dans l'unité de la boutique.
Livré dans le socle v0.15.0.

### 13.43 La photo de la variante commandée (ticket #299)

Demandé le 2026-12-10 par Damien. Une variante peut nommer une des photos de
son produit (migration 0018), que la fiche montre quand l'acheteur la choisit.
Les deux e-mails de la commande, le récapitulatif de l'acheteur et l'alerte du
commerçant, montraient pourtant la photo principale du produit, et la section
« Articles » de la commande, dans l'admin, n'en montrait aucune.

- `listOrderItemsWithImages()` donne à chaque ligne la photo de sa variante
  quand elle en a une, sinon celle du produit. La variante et sa photo doivent
  appartenir au produit de la ligne, comme la carte de la vitrine les lit
  (`cardVariants.ts`) ; une variante ou une photo retirée depuis revient à la
  photo principale. Deux jointures sur clé primaire : une ligne lue de plus par
  table et par article, aucune sur l'historique ;
- les deux e-mails n'ont pas changé : ils dessinaient déjà la photo que la
  requête leur donne ;
- « Articles » montre la vignette de chaque ligne (`ProductImage`, 40 px), comme
  les listes de produits ; une ligne dont le produit a été supprimé montre
  l'image par défaut, comme dans les e-mails ;
- `test/integration/order-line-image.mjs` le tient sur le Worker construit :
  sept lignes (variante avec et sans photo, sans variante, photo ou variante
  d'un autre produit, variante supprimée, produit supprimé), les deux e-mails
  passés par la file d'envoi, la page de la commande. Sans le correctif, quatre
  de ses cinq contrôles échouent ;
- le guide (Produits, Commandes) dit où se choisit la photo d'une variante et où
  elle reparaît.

Aucune migration. C'est la photo actuelle de la variante, pas celle du jour de
la vente, comme pour la photo du produit jusqu'ici : changer la photo d'une
variante change celle des commandes passées dans l'admin. Livré dans le socle
v0.15.0.

### 13.44 L'adresse de chaque variante (ticket #278)

Relevé le 2026-12-10, en vérifiant les tickets #277 à #280 contre `main`
(demande de Damien) : le `ProductGroup` du §13.37 donnait à l'offre de chaque
variante l'adresse de la fiche, et la fiche cochait toujours la première
variante en stock. Or Google exige d'un groupe dont les variantes partagent une
page que chacune puisse y être présélectionnée par une adresse à elle, avec ses
paramètres, et qu'elle y montre sa photo, son prix et sa disponibilité. Sans
cela, l'offre « Papillons à 35 € » renvoie à une page qui affiche « Fleurs à
30 € ».

- `/products/<slug>?variant=var_…` coche la variante nommée quand elle se
  vend ; une variante épuisée n'est jamais cochée (le formulaire enverrait ce
  que personne ne peut acheter), ni celle d'un autre produit : la fiche est
  alors celle de son adresse nue ;
- la case cochée par l'adresse porte `data-from-address` : le script de la
  fiche ouvre la galerie sur sa photo, quand celle de la première variante en
  stock reste sur la première photo du commerçant (ticket #185) ; le prix
  affiché suit la case cochée, comme avant ;
- l'offre de chaque variante donne cette adresse (`variantHref()`), le groupe
  garde celle de la fiche, et l'adresse canonique de la page reste sans
  paramètre : une seule page pour le groupe, comme Google le demande ;
- test des résultats enrichis de Google, le 2026-12-10 : un groupe à deux
  variantes avec tous les réglages de Référencement donne cinq éléments
  valides, et deux avertissements facultatifs, `transitTime` (§13.37) et la
  `description` de chaque variante, laissée de côté pour ne pas répéter la
  description du produit sur chaque variante.

Tenu par `test/storefront/productDetailLoader.test.ts` (variante nommée,
épuisée, inconnue, d'un autre produit ; l'adresse de chaque offre),
`test/storefront/productDetail.test.ts` (la marque de la case) et
`test/browser/product-gallery.spec.mjs` (la fiche ouverte sur Medium, sa photo,
son prix, sa canonique). Aucune migration. Les thèmes n'ont rien à changer : le
formulaire d'achat est celui du socle. Livré dans le socle v0.15.0.

### 13.45 La note interne d'un code promo (ticket #301)

Demandé le 2026-12-10 par Damien : pouvoir écrire une note interne en créant
un code promo, affichée sur l'écran de modification du code et, dans la liste
d'Admin → Codes promo, dans une infobulle au survol d'une icône « i ». Un code
dit ce qu'il retire, pas pourquoi il existe : le partenaire à qui il a été
remis, l'opération qui l'annonce. Aucun des jalons 0 à 10 n'avance.

- migration 0070 : `discount_codes.note`, du texte, NULL pour aucune note ;
  les codes existants n'en ont pas ;
- le formulaire du code (création, carte cadeau, modification) a un champ
  « Note interne », juste sous le code : la note s'y lit et s'y change, et un
  champ vidé l'efface. Elle est gardée comme tapée, retours à la ligne
  compris (NFC, espaces de fin de ligne et lignes vides en série retirés) ;
  au-delà de 500 caractères, elle est refusée, jamais coupée ;
- dans la liste, un code qui a une note porte un bouton « i » à côté de son
  nom (`aria-label` « Note interne », `aria-describedby` vers la note) : la
  note s'ouvre au survol ou au focus, en CSS ; un clic donne le focus, ce que
  Safari ne fait pas pour un bouton, de sorte qu'une touche l'ouvre au
  téléphone, et Échap la referme. La bulle est positionnée hors de la boîte
  qui fait défiler le tableau (`sm:overflow-x-auto`), qui la couperait sur
  la dernière ligne ; un petit script la place sous son « i », même quand le
  tableau a défilé de côté ;
- la note ne quitte pas l'administration : aucune page de la boutique, aucune
  étape de la commande, aucun e-mail ne l'écrit. Le guide (Codes promo) dit
  où l'écrire et où la lire.

Tenu par `src/features/discounts/form.test.ts` (normalisation, note vide,
limite comptée en caractères) et `test/integration/discount-codes.mjs` : la
note enregistrée, échappée dans le formulaire et dans la bulle de la liste,
reliée à son « i », absente des codes sans note, une note trop longue
refusée sans toucher la précédente, et rien dans le panier ni sur la page de
la commande payée avec le code ; `test/browser/admin-discount-note.spec.mjs` :
la bulle sous son « i », au survol, au focus et au toucher, dans la page sur
un téléphone, sous son « i » quand le tableau a défilé de côté, et Échap.
Livré dans le socle v0.15.0.

### 13.46 La fiche technique, aux champs déclarés par le thème (ticket #309)

Premier manque relevé par l'étude de la librairie de thèmes par catégorie
(ticket de suivi #322, 2026-12-13) : allergènes, cépages, liste INCI,
dimensions, ISBN, âge conseillé… que la description seule ne permet pas de
mettre en tableau. Décisions du ticket prises comme il les proposait : par
produit d'abord (pas par variante), rien sur la carte, rien dans le JSON-LD,
pas de filtre. ADR 0038, proposé dans la même PR.

- un thème déclare ses champs dans un `productFields.ts` facultatif (clé,
  libellé, aide, `text` ou `markdown`, longueur), lu par le glob `#theme`
  (`features/productFields/active.ts`) ; trente au plus ;
- migration 0071 : `products.fields`, un objet JSON aux clés triées, NULL pour
  aucune fiche, et un déclencheur qui avance la date de la page (0067) quand
  la fiche change ;
- la fiche produit de l'admin a une section « Fiche technique », un champ par
  clé, absente sans déclaration ; une valeur trop longue ou une image dans un
  champ Markdown refuse l'enregistrement ; une clé que le thème ne déclare
  plus est gardée ;
- `ProductDetailModel.fields` : chaque clé déclarée, `{ text, html }`, vide
  quand rien n'est écrit ; le Markdown sans HTML (invariant 11) ;
- le catalogue CSV a une colonne `field.<clé>` par champ, avec la règle des
  étiquettes ; `shopctl catalog` lit la déclaration du thème actif et juge
  chaque cellule par le module du socle, dans un Node enfant
  (`catalog/themeFields.mjs`) ; `imports/README.md` décrit la famille de
  colonnes ;
- `atelier` porte le témoin (dimensions, matières), dessiné en tableau sous
  la description, rien pour un produit sans fiche ; les trois autres thèmes
  livrés n'en déclarent pas et ne changent pas ;
- le guide (Produits) dit où remplir la fiche et rappelle les mentions
  obligatoires (allergènes, avertissements d'un jouet).

Tenu par `src/features/productFields/fields.test.ts`,
`test/storefront/productFields.test.ts`,
`test/storefront/productDetailLoader.test.ts` et
`test/scripts/catalog.test.mjs` (colonnes, import réel contre les migrations,
réimport sans écriture, écriture de l'objet identique des deux côtés,
déclaration lue par le Node enfant).
Livré dans le socle v0.19.0.

### 13.47 Le prix au kilo ou au litre, tiré de la quantité nette (ticket #310)

Deuxième manque de la librairie de thèmes (#322), pour l'épicerie fine, la
boulangerie et la boucherie : un produit préemballé affiche son prix à l'unité
de mesure, quel que soit le mode de vente. Décisions du ticket prises comme il
les proposait : le kilo et le litre seulement (pas la pièce, pas les 100 g),
la vente au poids réel hors du ticket, la quantité nette jamais obligatoire.

- migration 0072 : `net_quantity` (REAL) et `net_unit` (g, kg, ml, cl, l) sur
  `products` et `product_variants`, et deux déclencheurs qui avancent la date
  de la page (0067) ; une variante sans sa paire prend celle du produit, en
  paire, jamais à moitié ;
- `features/products/netQuantity.ts`, pur : la lecture de la saisie (virgule
  ou point, trois décimales, 100 000 au plus), le prix à l'unité en centimes,
  calculé sur des millièmes entiers et arrondi une fois, et ses textes
  (« 190 g », « 44,74 €/kg », le litre écrit « L ») ;
- l'admin : **Quantité nette** et son **Unité** sous le prix, et sur chaque
  ligne de variante ; une saisie fautive refuse l'enregistrement avant toute
  écriture ; un formulaire ouvert avant la colonne n'efface rien ;
- `unitPrice` et `netQuantity` sur `ProductCardModel`, `ProductDetailModel` et
  `StorefrontVariant`, déjà formatés ; une carte et l'en-tête d'une fiche ne
  les donnent que si toutes les variantes s'accordent ; le script de la fiche
  suit la variante choisie (`[data-unit-price-display]`,
  `[data-net-quantity-display]`), et le contrôle `UnitPriceLine` les place
  sous le prix ; les quatre thèmes livrés l'impriment, rien pour un produit
  sans quantité nette ;
- le catalogue CSV a les colonnes `net_quantity` et `net_unit`, avec la règle
  des étiquettes ; la règle de lecture existe deux fois, épinglée par un
  corpus commun ;
- le guide (Produits) dit où saisir la quantité nette et ce qu'elle n'est pas
  (le **Poids**).

Tenu par `src/features/products/netQuantity.test.ts`,
`test/storefront/productCard.test.ts`, `test/storefront/productDetail.test.ts`,
`test/storefront/productDetailLoader.test.ts`, `test/scripts/catalog.test.mjs`
et `test/integration/product-weight.mjs` (la saisie de l'admin jusqu'à la page
de la boutique).
Livré dans le socle v0.19.0.

### 13.48 La vente d'alcool (ticket #311, ADR 0039)

Troisième manque de la librairie de thèmes (#322), pour les domaines, cavistes
et brasseries (catégorie 6). Décisions du ticket prises comme il les
proposait : une case de majorité sur le modèle de celle des CGV, des mentions
rendues par le socle et non par le thème ; le filtre d'âge à l'entrée reste
hors du socle (ARPP, pas la loi).

- `features/legal/alcohol.ts`, pur : le prédicat (`alcoholGate`,
  `ageRefused`), l'horodatage, l'adresse du bandeau (un fichier de la
  boutique, jamais un autre site) ;
- l'interrupteur `legal.alcohol` (et `legal.alcoholBanner`) dans
  `store.config.ts`, tenu par `commerce.alcohol` au manifeste :
  `scripts/store-alcohol.mjs` refuse les deux quand ils divergent, et
  l'interrupteur sans le bandeau officiel dans `public/` ; la variable
  `ALCOHOL` sert aux tests du Worker construit, comme `INVOICING` ;
- la case « Je certifie avoir 18 ans révolus. » (`AgeConfirmation.astro`) sur
  le panier, l'achat immédiat et les étapes de `/checkout` qui passent
  commande ; le refus avant la réservation du stock sur `/checkout`, sur le
  paiement par carte parti du panier et sur le JSON (`confirm_age`,
  annoncé par `GET /api/checkout` et l'outil MCP `create_checkout`) ;
- migration 0073 : `age_confirmed_at` sur `checkout_reservations` et
  `orders`, copié par `recordPaidOrder`, et la colonne « Age confirmed at »
  de l'export ;
- `Layout.astro` rend le message sanitaire sur chaque page de la boutique, et
  le bandeau sous l'en-tête de l'accueil, du panier, de `/checkout`, de
  l'achat immédiat et de la page de paiement Lightning ;
- le guide (Commandes) dit ce que la boutique fait seule, où est la preuve, et
  ce qui reste au commerçant : la clause des CGV, les éthylotests.

Tenu par `src/features/legal/alcohol.test.ts`, `test/scripts/manifest.test.mjs`
et `test/integration/alcohol.mjs` (chaque chemin de la commande, l'export, et
une boutique qui n'en vend pas).
Livré dans le socle v0.19.0.

Amendé le 2026-12-17 (ADR 0039, amendement) : l'arrêté donne un modèle et
des dispositions graphiques, pas un fichier. Le socle dessine donc le bandeau
en HTML selon ces règles (`AlcoholBanner.astro`, `.alcohol-banner` dans
`base.css`), en bas de page, sous le pied de page du thème. `legal.alcoholBanner`
et le refus de `config:validate` sans fichier disparaissent.

### 13.49 La page catégorie et la page de recherche dessinées par le thème (ticket #312)

Quatrième manque de la librairie de thèmes (#322), commun à toutes les
catégories : c'est sur la page catégorie qu'un commerce se reconnaît (une
bannière, une liste de prix, un mur d'œuvres), et un thème ne pouvait dessiner
que la carte. Décisions du ticket prises comme il les proposait : deux
gabarits facultatifs avec repli, la recherche dans le même ticket ; la
catégorie et la recherche passent à `<CatalogPagination>`, dont le balisage
est celui de l'ancien `Pagination` à l'identique.

- `CategoryPageModel` et `SearchPageModel` (`features/storefront/models.ts`),
  bâtis par `features/storefront/listingPages.ts` à partir des lignes que la
  route a lues : fil d'Ariane, nom, phrase, photo de la catégorie (résolue
  comme l'image LCP), sous-catégories, cartes, tri, pages, texte de la page,
  textes du thème ; pour la recherche, la requête, le total, la correction,
  les résultats et les produits voisins ;
- `features/storefront/activeListingPages.ts` choisit au build le
  `CategoryPage.astro` / `SearchPage.astro` du thème actif par un glob sur
  `#theme`, comme `texts.ts`, et retombe sur `features/storefront/templates/`,
  qui dessine les pages d'avant ;
- les routes gardent la 404, la canonique, le JSON-LD du fil d'Ariane, le
  `noindex` de la recherche et les étiquettes de cache ;
  `paginationFor()` (`features/storefront/catalog.ts`) écrit les liens de
  page de toute liste ;
- `atelier` dessine ses catégories en liste de tarif : photo en bandeau, une
  ligne par objet, vignette carrée, points de conduite jusqu'au prix ;
- l'état vide de la recherche s'annonce (`role="status"`), comme celui du
  catalogue et des catégories.

Tenu par `test/storefront/listingPages.test.ts` (chaque gabarit de chaque
thème et ceux du socle, pleins puis vides) et par les suites d'intégration des
catégories et de l'indexation, inchangées.
Livré dans le socle v0.19.0.

### 13.50 Les sélections de l'accueil (ticket #313)

Cinquième manque de la librairie de thèmes (#322), commun à toutes les
catégories : l'accueil d'un commerce montre plusieurs rangées (« Coffrets de
Noël », « Nouveautés »), et un thème ne pouvait filtrer que la page du
catalogue affichée. Décisions du ticket prises comme il les proposait : le
commerçant choisit la source, dans Textes du thème, sur l'accueil seulement.

- un thème déclare ses rangées dans `selections.ts` (`ThemeHomeSelection` :
  clé, libellé, aide, nombre de produits ; quatre rangées, douze produits au
  plus), lu au build par un glob sur `#theme` (`features/homeSelections/`) ;
- migration 0074 : `home_selections`, une ligne par rangée remplie, une
  catégorie ou une étiquette (jamais les deux, contrainte CHECK), l'ordre
  (celui de la catégorie ou les plus récents) et un titre ; supprimer une
  catégorie supprime les rangées qui la nomment, dans le même lot ;
- le chargeur du catalogue lit, sur l'accueil seulement, les choix et une
  instruction par rangée dans son lot : l'accueil reste un appel D1. Une
  rangée suit la règle de la page catégorie (sous-catégories visibles, rien
  pour une catégorie cachée, produits actifs seulement) et pose les
  étiquettes de cache de ses produits ;
- `CatalogPageModel.selections` : chaque clé déclarée, `{ title, href,
  products }` ; `{}` sur `/products` et pour un thème sans déclaration ;
- l'écran Textes du thème gagne la section « Sélections de l'accueil », et
  s'affiche aussi pour un thème qui ne déclare que des rangées ;
- `atelier` porte le témoin : nouveautés et pièces uniques au-dessus du
  tarif, un lien « Tout voir » vers la catégorie.

Ce que lit une rangée : en proportion du catalogue, comme une page
catégorie, puisqu'il faut trier avant de garder les premiers (pas d'index sur
`created_at`). `test/integration/theme-data.mjs` le mesure (un appel, et
moins de quatre lignes par produit et par rangée sur 500 produits) ; la page
est servie par le cache de bord et purgée par l'étiquette `catalog`.

Tenu par `src/features/homeSelections/selections.test.ts`,
`test/storefront/homeSelections.test.ts` (chaque déclaration, chaque accueil
rempli, vide et sur `/products`) et `test/integration/theme-data.mjs` (le SQL
sur un vrai D1).
Livré dans le socle v0.19.0.

### 13.51 La deuxième photo de la carte (ticket #319)

Onzième manque de la librairie de thèmes (#322), pour la mode et la maison
(catégories 3 et 9) : la carte montre l'objet seul, puis porté ou en
situation au survol. Décisions du ticket prises comme il les proposait : la
deuxième photo de la galerie, sur toutes les listes ; le témoin est `atelier`,
qui porte déjà ceux des autres contrats.

- `ProductCardModel.secondaryImage` : la deuxième de `product_images` dans
  l'ordre de la galerie (`position`, puis `id`), résolue comme la première,
  jamais prioritaire ; `null` pour un produit à une photo ;
- lue par une colonne de plus dans l'enveloppe qui lit déjà les variantes
  (`withCardVariants`, `cardVariantsForIdsSql`) : un pas de
  `idx_product_images_product` par carte, aucune instruction de plus ;
  101 lignes lues pour la page de 24, contre 95 avec les variantes seules ;
- `atelier` la pose sur la première et la fait apparaître au survol, en CSS
  seul et sous `hover:` (un pointeur qui survole) ; texte alternatif vide,
  le lien nommant déjà le produit ; une carte épuisée reste estompée.

Tenu par `test/storefront/productCard.test.ts` (sous chaque thème : rien ne
change pour un thème qui ne la lit pas) et `test/integration/theme-data.mjs`
(l'ordre de la galerie, la recherche, un appel par liste).
Livré dans le socle v0.19.0.

### 13.52 Agrandir la photo de la fiche (ticket #320)

Douzième manque de la librairie de thèmes (#322), pour l'art et les bijoux
(catégories 2 et 4) : l'acheteur veut voir la matière, le poinçon, la touche.
Décisions du ticket prises comme il les proposait : un composant partagé par
les pages et la fiche, pas de loupe au survol.

- `<ProductGallery lightbox>` : chaque photo devient un lien vers elle-même,
  entière (`StorefrontGalleryImage.full`, l'original, comme une photo de
  page) ; la photo garde son `id`, que les vignettes et les variantes
  nomment. Sans script, la photo s'ouvre et Retour ramène à la fiche ;
- avec, la visionneuse des pages (`features/pages/Lightbox.astro`, #205)
  l'ouvre avec les autres photos du produit : la piste porte
  `data-lightbox-group`, que le script reconnaît comme une rangée. Le
  dialogue et son script ne viennent qu'avec une galerie qui le demande ;
- le script de fondu de la fiche pose son voile après le lien de la dernière
  photo, jamais dedans ;
- `atelier` porte le témoin ; les autres thèmes ne changent pas.

Tenu par `test/storefront/productDetail.test.ts` (le lien, le groupe, un
seul dialogue, la photo prioritaire intacte, chaque thème) et
`test/browser/product-lightbox.spec.mjs` sous `atelier` (ouverture, clavier,
Échap, retour du focus, vignettes, sans JavaScript).
Livré dans le socle v0.19.0.

### 13.53 Des polices embarquées, servies par la boutique (ticket #321)

Treizième manque de la librairie de thèmes (#322), pour toutes les
catégories : deux ambiances d'une même structure se distinguent d'abord par
leur typographie, et un service de polices tiers verrait passer chaque
visiteur. Décisions du ticket prises comme il les proposait : 150 Kio de
woff2 par thème, licence OFL seulement, `atelier` pour témoin.

- les fichiers vont dans le thème, `src/themes/<id>/fonts/*.woff2`, déclarés
  par `@font-face` dans son `tokens.css` ; Vite les sert sous `/_astro/`, en
  cache immuable ;
- `fonts.ts` (facultatif) nomme par `?url` au plus deux fichiers à
  précharger, que `Layout.astro` écrit en `<link rel="preload">`
  (`features/themeFonts/`) ;
- `theme:check` (`scripts/theme-fonts.mjs`) refuse un autre format que
  woff2, une police sans `OFL.txt` à côté, plus de 150 Kio pour le thème, un
  `@font-face` sans `font-display: swap`, et tout chargement depuis un autre
  domaine (`url()`, `@import`, `<link>`). Une licence commerciale achetée par
  une boutique est son contrat, qu'aucun fichier ne prouve : refusée ;
- `check:deploy` mesure les polices que la construction livre contre le
  même budget ;
- le témoin : `atelier` écrit ses titres en Crimson Pro (OFL, sous-ensemble
  latin en 400, 18 Kio), l'old style que sa pile système promettait et que
  Linux et Android n'avaient pas.

Tenu par `test/scripts/theme-fonts.test.mjs` (chaque règle mise en échec),
`test/storefront/boundary.test.mjs` (le vérificateur refuse une police sans
licence), `test/storefront/themeFonts.test.mjs` (chaque thème ne précharge
que ce que sa feuille déclare) et `test/browser/theme-fonts.spec.mjs` sous
chaque thème (rien d'un autre domaine, le fichier préchargé chargé une fois,
la serif d'atelier en usage).
Livré dans le socle v0.19.0.

### 13.54 Le prix barré, la règle des 30 jours (ticket #316)

Premier manque « moyen » de la librairie de thèmes (#322), pour toutes les
catégories : une boutique annonce des soldes, et le droit français
(L112-1-1 du code de la consommation) veut que le prix barré soit le plus bas
pratiqué dans les 30 jours avant la réduction. Décisions du ticket prises
comme il les proposait : le prix de référence est calculé, jamais saisi ; pas
de réduction en masse ici ; la règle des 30 jours partout ; le JSON-LD au
seul prix payé.

- la réduction est un pourcentage du produit (1 à 90), qui s'applique à son
  prix et à toutes ses variantes, les options à leur prix, du premier au
  dernier jour compris, dans le calendrier de la boutique comme un code
  promo ; elle commence et s'arrête à minuit sans tâche planifiée, le prix en
  vigueur étant lu à chaque requête (`features/products/sale.ts`). Un
  « nouveau prix » saisi pour un produit simple pourra venir plus tard ;
- l'historique : `price_history` garde chaque prix normal depuis son
  entrée en vigueur, `sale_history` chaque réduction pratiquée puis
  remplacée (migration 0075). Les changements passent par déclencheurs,
  donc par tous les écrivains ; une création écrit sa première ligne
  elle-même (`createProduct`, `createVariant`, le plan du catalogue, les
  graines), comme elle date sa page (0067) : `shopctl restore` réinsère les
  lignes, et un déclencheur sur INSERT y ajouterait une ligne absente de
  l'archive. Un écrivain qui l'oublierait perdrait le prix barré, sans
  jamais en inventer un ;
- la référence : le prix en vigueur à l'ouverture de la fenêtre et chaque
  prix posé dedans, chacun avec les réductions antérieures qui la
  chevauchent ; le minimum, et le pourcentage arrondi vers le bas. Rien de
  plus élevé, rien d'annoncé : le prix réduit s'affiche seul ;
- un premier jour est aujourd'hui ou plus tard, sauf celui d'une réduction
  en cours ou à venir dont on change le pourcentage ou le dernier jour : une
  réduction antidatée lirait sa référence dans un mois plus cher ;
- partout le prix payé : carte, fiche, panier, Achat immédiat, `/checkout`,
  passage en caisse JSON (`chargedUnitPriceCents()`), `/api/products`,
  `llms.txt`, JSON-LD ; le prix barré seulement sur la carte et la fiche, par
  le contrôle `<SalePrice>`, que les quatre thèmes impriment ;
- le cache : une page dont une réduction commence ou finit à minuit voit son
  `s-maxage` raccourci jusqu'à minuit, aucune écriture ne la purgeant alors
  (`saleCacheControl()`) ;
- le tri par prix reste sur le prix normal.

Tenu par `sale.test.ts` (la règle, dont le cas du ticket : 40 € puis 35 €,
−20 % annoncé sur 35 €), `saleForm.test.ts`, `test/storefront/salePrice.test.ts`
(carte et fiche de chaque thème, cache à minuit) et
`test/integration/sale-prices.mjs` sur un D1 réel (écrivains et
déclencheurs, le cas du ticket relu par la colonne de la vitrine, le panier,
une restauration à l'identique).
Livré dans le socle v0.19.0.

### 13.55 La livraison locale, un tarif limité à des codes postaux (ticket #317)

Deuxième manque « moyen » de la librairie de thèmes (#322), pour les
catégories 7 et 10 : un traiteur, un fleuriste ou un primeur livre lui-même
autour de sa boutique, et seulement là. Décisions du ticket prises comme il
les proposait : par tarif, par préfixes, sans rayon (il demanderait un
géocodage tiers) ; le montant minimum de commande reste hors de ce ticket, et
la date et le créneau sont le #315.

- un tarif à domicile, forfaitaire ou au poids, peut porter des codes ou des
  débuts de code (`postalCodes`, 100 au plus) : il n'est proposé qu'à une
  adresse dont le code commence par l'un d'eux, comparé sans espace, tiret ni
  casse (`features/shipping/postalCodes.ts`). Un retrait n'envoie rien et un
  point relais n'est pas l'adresse : refusés sur ces deux modes ;
- le calculateur ne le cote qu'à un appelant qui passe le `postalCode` de
  l'adresse, et l'écarte sinon avec la raison `postal_code` : le panier et la
  liste fixe de Stripe, qui n'ont pas d'adresse, ne le proposent jamais.
  L'estimation du panier reste donc vraie pour toute adresse, au prix d'un
  « dès » parfois plus haut que le tarif local ;
- une carte vers une zone qui en a un passe par `/checkout`, comme le relais
  (`zoneHasLocalRates`) : l'adresse est saisie avant Stripe, voyage sur la
  réservation, et Stripe ne reçoit que le tarif choisi ;
- le serveur recote l'adresse postée avant de réserver le stock : un
  formulaire forgé qui choisit le tarif local pour Toulouse ne le trouve pas
  dans la liste, et rien n'est réservé. Le passage en caisse JSON cote le
  code de son `ship_to`, et répond `postal_code` quand aucun tarif ne le sert ;
- le document de livraison passe en version 7, écrite seulement quand un
  tarif a des codes : un cœur qui s'arrête à 6 proposerait le tarif à toute
  la zone, il échoue fermé à la place ;
- dans l'admin, un code s'écrit sans espace ni signe, les codes séparés par
  des virgules : « 46100 46200 » serait sinon un seul code qu'aucune adresse
  n'a, et « 12 700 » coupé servirait tout un département.

Tenu par `postalCodes.test.ts`, `calculator.test.ts` et `settings.test.ts`
(la règle, le document, l'éditeur), `test/integration/shipping.mjs` (la
version 7 sur un D1 réel) et `test/integration/shipping-local.mjs` sur le
Worker construit (l'éditeur, les tarifs proposés, le choix forgé refusé sans
réservation, le JSON, la carte jusqu'à la commande).
Livré dans le socle v0.19.0.

### 13.56 Un catalogue d'exemple par catégorie, pour la galerie (ticket #323)

Premier outil de la galerie des thèmes (#322) : une boutique fictive et
complète par catégorie, chargée en une commande dans une base locale vide,
pour que chaque thème soit photographié avec un catalogue de son métier.
Décisions du ticket prises comme il les proposait : un jeu par catégorie,
partagé par ses thèmes ; la première vague d'abord (catégories 1, 2, 5, 6
et 8) ; la sauvegarde est une copie du dossier.

- un jeu est un dossier hors du dépôt, sur le poste de Damien : un CSV au
  contrat de `shopctl catalog` et ses photos, plus un `set.json` pour ce que
  l'import ne porte pas (nom et logo de la boutique, nom, texte, rang et
  photo des catégories, pages, menus, textes du thème, rangées de l'accueil,
  produit mis en avant). Le socle ne connaît un jeu que par son chemin ;
- `set.json` nomme l'outil qui a produit les photos, et refuse un jeu qui ne
  le dit pas. Chaque problème du document est rapporté avec sa place ;
- `scripts/gallery/set.mjs` est pur : il juge le document et en tire les
  instructions, chaque ligne visée par son slug dans l'instruction même, et
  les photos à envoyer, lues et nettoyées comme celles du catalogue ;
- `scripts/gallery/load-set.mjs` (`npm run gallery:load`) applique les
  migrations, le catalogue par le planificateur de `shopctl catalog`, puis le
  complément, dans un état local à part (`persistTo`, ajouté à
  `shopctl/src/catalog/store.mjs`), jamais celui de `npm run dev` ;
- rejouer un jeu ne change rien.

Tenu par `test/scripts/gallery-set.test.mjs` : les règles du document, et un
jeu écrit à l'exécution appliqué deux fois aux vraies migrations par
`node:sqlite` (`test/helpers/gallery-sqlite.mjs`). Le chargeur réel a été
essayé sur le Worker construit : accueil, catégorie, page « La marque » et
ses photos servis.
Livré dans le socle v0.19.0.

### 13.57 Les captures de chaque thème, au bureau et au téléphone (ticket #324)

Deuxième outil de la galerie (#322) : une commande refait toutes les images
d'un thème, à l'identique. Décisions du ticket prises comme il les
proposait : les vues et leurs dimensions de la proposition, l'outil dans le
socle (`scripts/gallery/`, à côté du chargeur qu'il réutilise). Une série
par thème : un thème n'a qu'un `tokens.css`, donc une ambiance, tant que le
principe « deux ou trois ambiances par structure » n'existe pas.

- un thème de la librairie porte une fiche, `gallery.json` dans son dossier :
  nom affiché, catégorie, ambiance, une phrase, le jeu d'exemple. Les quatre
  thèmes du socle en ont une ; `shopctl new --from-theme` ne la copie pas,
  la copie étant le thème de la boutique ;
- `npm run gallery:capture -- --theme <id>` (ou `--all`) construit le Worker
  pour le thème, charge son jeu dans un état temporaire, le sert, et prend
  six vues au bureau (1440 x 900) et au téléphone (390 x 844), à l'échelle 2 :
  l'accueil (haut et page entière), une catégorie, la fiche du produit mis en
  avant, « La marque », le panier ouvert ;
- les fiches et les jeux sont tous jugés avant la première construction ;
- mouvements réduits, animations terminées, images différées chargées,
  polices prêtes, horloge du navigateur figée : deux passages écrivent les
  mêmes octets ;
- la sortie : des WebP `<thème>/<vue>-<largeur>.webp`, encodés par un canvas
  du navigateur (sans nouvelle dépendance), leur vignette de 720 pixels de
  large au plus (`-vignette.webp`, pour garder légère la page catalogue), et
  un `manifest.json` que lira la page catalogue (#325). Lancée à la main,
  jamais dans `verify`.

Tenu par `test/scripts/gallery-capture.test.mjs` (les fiches livrées, les
vues, la taille écrite, le manifeste) et par le test de `shopctl new`, dont
la liste des fichiers ajoutés exclut la fiche. Essayé sur les quatre thèmes
avec des jeux de démonstration.
Livré dans le socle v0.19.0.

### 13.58 La page catalogue des thèmes (ticket #325)

Dernier outil de la galerie (#322) : une page HTML statique, écrite depuis le
manifeste des captures, avec ses images, dans un dossier à déposer dans le
site de l'agence. Décisions du ticket prises comme il les proposait : un
gabarit tiré du site (facultatif, la page sait se tenir seule), le script à
côté de l'outil de captures. « Choisir ce thème » mène à une adresse donnée
à la commande, qui doit transmettre le thème ; sa cible (contact, devis,
commande) reste au choix de l'agence, comme la présentation de l'offre et
de ses prix, à côté de la page.
Livré dans le socle v0.19.0.

- `npm run gallery:page -- --captures <dossier> --out <dossier> --choose
  <adresse avec {theme} ou {nom}>` écrit `index.html` et copie ses images ;
- sans JavaScript : le filtre par catégorie est fait de boutons radio et de
  CSS (`:has()`), chaque vue est un lien vers son image ; quelques lignes de
  script l'ouvrent dans une boîte de dialogue ;
- légère : des vignettes aux dimensions déclarées, les autres vues dans un
  `<details>` fermé, le chargement différé sauf pour la première image, rien
  d'un autre domaine ;
- `--template` : une page du site qui porte `<!-- galerie-themes -->` à
  l'endroit de la galerie, refusée sans lui.

Tenu par `test/scripts/gallery-page.test.mjs` (le filtre, les liens, les
vignettes, l'échappement, l'adresse du choix, le gabarit). Essayée sur les
captures des quatre thèmes.

### 13.59 La date et le créneau choisis à la commande (ticket #315, ADR 0042)

Premier manque « lourd » de la librairie de thèmes (#322), pour les
catégories 5, 7 et 10 : un traiteur, un boulanger ou un fleuriste prépare
pour un jour et une heure. ADR 0042, acceptée par Damien le 2026-12-13 avec
les propositions du ticket : un délai par tarif, un quota par créneau.

- un tarif de retrait, ou un tarif à domicile limité à des codes postaux,
  peut porter un calendrier (`features/shipping/calendar.ts`) : délai en
  heures, durée d'un créneau en quarts d'heure, plages par jour de la
  semaine, jours fermés, horizon, places par créneau (vide : sans limite).
  Le document de livraison passe en version 8, écrite seulement quand un
  tarif en a un : un cœur qui s'arrête à 7 vendrait sans créneau, il échoue
  fermé ;
- la règle est pure (`features/shipping/slots.ts`) : les jours et créneaux
  offerts, et le jugement d'un créneau posté (`unknown`, `past`, `closed`,
  `full`), d'un calendrier, d'un fuseau, de l'heure et des places prises.
  `zonedInstant()` (`features/i18n/format.ts`) donne l'instant d'une heure
  murale, changement d'heure compris ;
- le calculateur ne cote un tarif à calendrier qu'à un appelant qui passe
  `slots` (`/checkout`, le JSON avec `ship_to`, l'estimation du panier), et
  l'écarte sinon avec la raison `calendar` : la liste fixe de Stripe ne le
  propose jamais. Une carte vers une telle zone passe par `/checkout`
  (`zoneHasCalendars`). Un tarif à calendrier n'ouvre pas la livraison
  offerte de la zone ;
- `/checkout` ajoute une étape après le tarif : les créneaux par jour, en
  boutons radio, un créneau complet affiché sans pouvoir être choisi. Le
  créneau posté est jugé avant de réserver le stock ;
- le quota se compte (`features/shipping/slotStore.ts`) : commandes du
  créneau non remboursées, plus réservations actives ou en attente de
  paiement, par tarif. La réservation l'écrit dans l'instruction qui prend
  le stock, gardée par ce compte : deux acheteurs du dernier créneau n'en
  obtiennent qu'un. Migration 0076 : `fulfillment_rate`, `fulfillment_date`,
  `fulfillment_slot` sur la réservation et la commande, indexés ;
- le créneau voyage jusqu'à la commande ; il est sur sa page, dans la
  confirmation, la notification au commerçant, l'e-mail « prête à
  retirer », la facture (une mention) et l'export CSV. La liste des
  commandes a une colonne et un filtre « À préparer aujourd'hui / demain »,
  « Créneaux à venir », triés par créneau ; une commande payée après le
  début de son créneau (un virement en retard) est encaissée et signalée ;
- le JSON demande `fulfillment_slot` pour un tarif à calendrier, liste les
  créneaux libres quand il manque ou ne convient pas, et répond 409 pour un
  créneau plein.

Écarts à l'ADR, notés dans sa section « Mise en oeuvre » : une troisième
colonne, `fulfillment_rate`, pour que chaque tarif ait ses places ; rien
sur `pending_payments`, le règlement recopiant depuis la réservation.

Tenu par `calendar.test.ts` et `slots.test.ts` (saisie des horaires,
découpe, délai, horizon, fuseau et changement d'heure, quota),
`calculator.test.ts` et `settings.test.ts` (l'omission, la livraison
offerte, la version 8, l'éditeur), `filter.test.ts` et `sort.test.ts`,
`test/integration/shipping-slots.mjs` sur le Worker construit (l'étape,
les refus avant réservation, deux réservations simultanées du dernier
créneau, le JSON, la carte, l'admin) et `history-reads.mjs` (le compte
d'un créneau lit ses lignes, pas l'historique).

### 13.60 Des variantes à deux axes (ticket #314, ADR 0041)

Deuxième manque « lourd » de la librairie de thèmes (#322), pour les
catégories 1, 2 et 6 : un t-shirt en tailles et en couleurs, une bague en
tailles et en métaux. ADR 0041, acceptée par Damien le 2026-12-13 avec les
propositions du ticket : deux axes, la photo par combinaison avec un
raccourci. Quatre lots, un commit chacun.

- **le modèle** : migration 0077, `product_options` (le nom de chaque axe,
  position 1 ou 2) et `option1`/`option2` sur `product_variants`, sans
  perte : `variant_label` devient le premier axe, chaque libellé sa valeur.
  Une variante reste une combinaison avec son prix, son stock, sa référence
  et sa photo, et son libellé reste écrit, composé des valeurs
  (« M · Bleu ») : le panier, la réservation, la commande, Stripe et les
  e-mails ne changent pas. `variant_label` et `label` restent écrits pour un
  cœur plus ancien ; une ligne qu'il écrit lit son libellé comme première
  valeur (`features/products/options.ts`, pur) ;
- **l'admin** : « Premier choix », « Second choix (facultatif) », une
  valeur par axe sur chaque ligne ; « Générer les combinaisons » (les
  valeurs de chaque axe, séparées par des virgules), « Retirer une valeur »,
  « Appliquer la photo à » toutes les variantes de même couleur ou de même
  taille. Une variante retirée est désactivée si elle a été vendue,
  supprimée sinon, et revient telle quelle si on la rajoute. Tout est jugé
  avant d'écrire (`features/products/variantForm.ts`, pur) : doublons,
  générateur sans nom d'axe, longueurs, 120 variantes. Le téléphone reste à
  un axe ;
- **la fiche et la carte** : un groupe de boutons radio par axe
  (`option1`, `option2`), sans JavaScript, la variante résolue par le
  serveur dans le panier, l'achat immédiat et `/express`
  (`chosenVariant()`). Le script désactive une couleur dont la combinaison
  avec la taille choisie est absente ou épuisée, et le prix et la photo
  suivent. `ProductPurchaseModel.options` porte les axes ; la carte réduit
  deux axes à celui dont les valeurs ont des photos, sinon au premier ;
- **le CSV** : `option1_name`, `option1`, `option2_name`, `option2`, une
  ligne par combinaison ; `variant_group` et `variant` restent lues comme
  alias. Les limites et le libellé sont les jumeaux de `options.ts`,
  épinglés.

Écarts à l'ADR, notés dans sa section « Mise en oeuvre » : l'axe du
nuancier est choisi par les photos, pas désigné par le thème (aucun thème
ne dessine encore de nuancier) ; retirer ne désactive qu'une variante
vendue ; le CSV n'ayant pas d'export, l'aller-retour est un réimport sans
effet.

Tenu par `options.test.ts` et `variantForm.test.ts` (composition, valeurs,
générateur, doublons, nuancier, résolution d'un formulaire),
`test/integration/variant-options.mjs` sur un D1 réel (la migration, un
cœur plus ancien, le générateur, le retrait d'une variante vendue, la
photo partagée, un formulaire ouvert avant le second axe),
`test/storefront/productCard.test.ts` et `productDetail.test.ts` (le
nuancier réduit, les deux groupes, les combinaisons jamais envoyées) et
`test/scripts/catalog.test.mjs` (les colonnes, les refus, les alias, le
réimport vide).

### 13.61 Les cartes cadeaux à solde (ticket #318, ADR 0040)

Troisième manque « lourd » de la librairie de thèmes (#322), pour les
catégories 1, 4, 8 et 10 : « Offrez 50 € chez nous », payé en ligne,
dépensé en une ou plusieurs fois. ADR 0040, acceptée par Damien le
2026-12-13 ; l'écriture comptable reste à faire valider. Trois lots, un
commit chacun.

- **le registre et l'émission** : migration 0078, `gift_cards` (le code,
  la commande qui l'a vendue, la date de fin, l'interrupteur) et
  `gift_card_ledger` (achat, dépense, recrédit ; un montant signé, une
  ligne par carte, nature et commande au plus). Le solde est la somme du
  registre, moins ce que tiennent les réservations en cours. Un produit
  coché « Ce produit vend une carte cadeau » ne se livre pas ; payé, chaque
  exemplaire devient un code `XXXX-XXXX-XXXX` (alphabet de Crockford,
  jamais celui d'un code promo), dans le lot qui enregistre la commande. La
  TVA de la commande se calcule sur ce qui est payé, plus la part de la
  carte, moins les cartes vendues (`vatBaseCents()`) ; la facture porte
  « Payé par carte cadeau » ;
- **la dépense au passage en caisse** : le champ « Code promo ou carte
  cadeau » range la carte à part du code promo (cookie sur le panier, champ
  caché d'étape en étape), et tout panier qui la porte passe par
  `/checkout`. La part de la carte est tenue par l'instruction qui
  réserve le stock, gardée par le solde, la fin et l'interrupteur ; les
  moyens de paiement la reçoivent ajoutée à la remise. Payée en entier, la
  commande est enregistrée sans moyen de paiement (`gift_card`) ;
- **l'après-vente** : la page de commande et l'e-mail lisent le prix plein,
  puis la part de la carte et le reste, et donnent les codes vendus ; la
  fiche admin de la commande offre « Recréditer la carte cadeau », une fois ;
  Admin → Codes promo liste les cartes vendues, et la page d'une carte ses
  mouvements, sa date de fin et son interrupteur. Le filtre et l'export
  des commandes connaissent le moyen `gift_card` ; l'export gagne la
  colonne `Gift card`.

Écarts à l'ADR, notés dans sa section « Mise en oeuvre » : le JSON refuse
la carte ; elle ne paie la livraison que si elle paie tout ; le recrédit
est un geste ; une commande de cartes seules n'a pas de facture ; le code
part avec la confirmation ; la carte de l'ADR 0033 devient le « bon
d'achat ».

Tenu par `card.test.ts` (la règle de dépense, la base de TVA, la date de
fin, le masque, la lecture d'un code), `document.test.ts` (la facture
mixte), `orderNotification.test.ts` (les totaux et les codes de l'e-mail),
et `test/integration/gift-cards.mjs` sur un D1 réel : l'émission, le champ
à deux emplacements, deux dépenses puis le refus, le rejeu, deux paiements
simultanés, la TVA mixte, deux cartes sur une ligne, le recrédit unique,
la carte expirée ou éteinte.

### 13.62 Les droits de la clé Stripe, vérifiés à l'enregistrement

Le 2026-12-16 et le 2026-12-17, dans une boutique en production, tout
paiement par carte avec un code promo a échoué : onze tentatives, aucune
aboutie, derrière « Ce moyen de paiement est momentanément indisponible ».
Sa clé live était une clé restreinte faite selon le guide des comptes, qui
ne donnait que Checkout Sessions, Shipping Rates et Refunds. Or depuis
`v0.13.0` (ADR 0033), l'adaptateur crée pour chaque session le coupon du
code, et depuis `v0.22.0` celui de la carte cadeau (ADR 0040) : il faut
Coupons en écriture, et la liste n'avait pas suivi. Rien ne le montrait
dans l'administration. Réparé dans le compte Stripe le 2026-12-17, sans
déploiement.

Fait pour le socle v0.22.1, sans migration :

- `src/features/payments/stripeKeyRights.ts` : les quatre droits dont
  l'adaptateur a besoin, et leur vérification auprès de Stripe, chacun sur
  un objet qui ne peut pas exister (404 si le droit est là, 403 sinon, 401
  pour une clé inconnue) ;
- Réglages → Paiements → Carte (Stripe) refuse une clé saisie à laquelle
  il manque un droit, en le nommant, ou que Stripe ne connaît pas. Un
  Stripe injoignable ne refuse rien ;
- Coupons en écriture dans [comptes et accès, §1](certification/comptes-et-acces.md#1-stripe),
  et le runbook [paiement indisponible](operations/runbooks/paiement-indisponible.md).

Tenu par `stripeKeyRights.test.ts`, à travers le vrai SDK, et par
`test/integration/stripe-mode.mjs` sur le Worker construit.

### 13.63 Une adresse que Boxtal refuse, et le champ qu'il nomme (tickets #305 et #306)

Le 2026-12-11, dans une boutique en production, l'achat d'une étiquette
Mondial Relay a été refusé trois fois : « Boxtal a répondu 422
(RequestValidationException, ValidationException.InvalidValue) ». En cause,
une puce « • » dans le complément d'adresse de l'acheteur. Rien ne le disait :
le diagnostic a demandé de comparer la tentative, champ par champ, avec les
étiquettes achetées avant.

Relevé dans le bac à sable le 2026-12-17 (`test/fixtures/boxtal/`, `53` à
`56`, et la section « Les caractères d'une adresse » de son README) : Boxtal
refuse un caractère hors de son alphabet dans un nom, une société, une rue, un
numéro, une ville ou un complément, et ce refus-là ne nomme **aucun champ**.
Seul son texte, en anglais, dit la partie (`Address`, `City`…), jamais le
côté, et seulement la première partie refusée. La puce y est refusée comme en
production.

Fait pour le socle v0.23.0, sans migration :

- **#306** : `boxtalText()` (`features/shipping/boxtal/v3.ts`), une fonction
  pure appelée pour l'expéditeur et le destinataire, et pour la ville de la
  recherche de points. Elle garde le Latin-1 imprimable, la règle la plus
  prudente que le relevé permette, change les signes courants (`’` → `'`,
  `–` → `-`, `…` → `...`, `œ` → `oe`, `•` et `·` → espace), ôte son signe à
  une lettre d'un autre alphabet latin et retire le reste. La commande garde
  l'adresse saisie : seule la copie envoyée change, dans l'adaptateur
  (invariant 4). Un complément vidé disparaît du corps ; un champ obligatoire
  vidé (un nom en cyrillique) ou un texte de plus de 255 caractères est
  refusé par la boutique avant l'appel, en nommant le champ, sans rien
  acheter ;
- **#305** : `errorSummary()` donne à chaque paramètre le champ qu'il nomme,
  en français pour les chemins connus (« le téléphone du destinataire »), tel
  que Boxtal l'écrit sinon : un nom de schéma, jamais une donnée du client. Un
  caractère refusé, sans champ, est rapporté à sa partie par une liste fermée
  (« un caractère de la rue ou du complément d'adresse de l'expéditeur ou du
  destinataire »). Le texte de Boxtal n'est que comparé, jamais recopié : il
  porte la valeur refusée. `errorCodes()` ne change pas, la correspondance
  des refus connus non plus. Le message arrive ainsi dans
  `shipping_labels.error` et l'historique des tentatives ;
- le guide (Commandes → « Acheter l'étiquette chez Boxtal ») dit ce que la
  boutique retire et quoi faire d'un refus qui nomme un champ.

Tenu par `v3.test.ts` : chaque caractère refusé de `56` disparaît, chaque
caractère Latin-1 accepté reste, un texte ASCII ressort tel quel, le corps
corrigé est celui que Boxtal a accepté (`54`), les refus de `43`, `53` et
`55` nomment leur champ sans jamais recopier le texte de Boxtal.

Hors périmètre, à discuter à part : corriger l'adresse de livraison depuis la
fiche commande, avant l'achat de l'étiquette.

### 13.64 La marque SolistaShop dans l'administration et les e-mails (ticket #350)

Le logo SolistaShop est choisi le 2026-12-19 (proposition 4A : « solista » en
Fraunces, le point du i en terre cuite, l'icône « s. » crème sur bleu nuit).
Décisions de Damien du 2026-12-20, portées dans le ticket : la mention
« Boutique créée avec SolistaShop », un lien vers
https://studiomaestro.fr/solistashop, une mention qui s'éteint par boutique,
et l'icône en tête des e-mails au commerçant.

Fait pour le socle v0.24.0, sans migration :

- `src/features/brand/` : les fichiers du kit tels que livrés (`logo.svg`,
  `favicon.svg`, `favicon.ico`, `icon-full.svg`), et les PNG rendus depuis
  eux à leur taille exacte, comme le kit rend les siens. Hors de `public/`,
  qui appartient au commerçant : la vitrine garde son favicon ;
- l'administration : l'onglet porte l'icône SolistaShop, publiée sous
  `/_astro/` ; les trois icônes d'installation d'Admin → Mobile (ADR 0037)
  deviennent le carré plein ; le pied montre le logo (16 px de haut) devant
  « v… », son nom d'image gardant « SolistaShop v… » à un lecteur d'écran.
  Sous les formulaires de `/admin/login` et `/admin/token`, qui portent le
  thème de la vitrine, le logo est écrit dans la page, ses lettres dans
  l'encre du thème (`currentColor`) et le point en terre cuite : Studio,
  sombre, l'aurait effacé. `/admin/setup` le porte par le pied de l'admin ;
- les e-mails : chacun dit qui le lit (`EmailBrand` de `emailShell()`, que
  TypeScript exige). Les trois au commerçant portent l'icône (32 px) devant
  le nom de la boutique et la mention en pied ; les sept aux clients, la
  mention seule, sous le texte du pied, en HTML et dans la partie texte avec
  l'adresse. `brand.poweredBy: false` dans `store.config.ts` l'ôte de tous
  les e-mails aux clients ; jamais dans Réglages ;
- les images des e-mails : deux PNG en double densité, `width`, `height` et
  `alt` écrits, servis par `/brand/icon-32.png` et `/brand/icon-64.png`, une
  route du socle sur le domaine de la boutique, avec une semaine de cache.
  Une adresse `/_astro/` change avec le fichier et disparaît au déploiement
  suivant : un vieil e-mail perdrait son image. La liste est fermée ; le
  middleware ne lit aucun réglage pour elles, et ne les détourne pas vers
  `/admin/setup` sur une boutique pas encore configurée. Sans origine
  absolue, l'e-mail garde le texte sans l'image.

Tenu par `brand.test.ts` (adresses, tailles, octets servis, noms refusés),
`mark.test.ts`, `brandMark.test.ts` (les dix e-mails, mention allumée et
éteinte, un compte qui échoue si un e-mail nouveau n'y entre pas),
`product-name.test.mjs` et la porte de sécurité (les deux images répondent
à un anonyme, sans cookie, avec les en-têtes ; tout autre nom est un 404).

Reste hors du code : la vérification dans Gmail (web et Android), Apple Mail
et Outlook, en clair, en sombre et images bloquées, sur une boutique
déployée, et la page https://studiomaestro.fr/solistashop, qui répond depuis
le 2026-12-21, avant la publication de la version.
