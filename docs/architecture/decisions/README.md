# Décisions d'architecture

Ce répertoire contient les ADR (Architecture Decision Records) du socle
`minshop-platform`. Un ADR enregistre une décision structurante, son contexte
et ses conséquences, afin qu'une boutique créée dans un an puisse être exploitée
sans reconstituer le raisonnement d'origine.

## Règles

- un ADR est immuable une fois accepté ; une décision qui change fait l'objet
  d'un nouvel ADR qui remplace le précédent (`Remplace` / `Remplacé par`) ;
- la numérotation est séquentielle et ne se réutilise jamais ;
- un ADR décrit une décision, pas une procédure : les procédures vivent dans
  le plan d'implémentation et les runbooks ;
- toute modification du cœur qui contredit un ADR accepté doit d'abord
  proposer l'ADR qui le remplace.

Utiliser [`0000-template.md`](0000-template.md) pour un nouvel ADR.

## Index

| ADR | Titre | Statut |
|---|---|---|
| [0001](0001-modele-isolation.md) | Modèle d'isolation des boutiques | Accepté |
| [0002](0002-propriete-des-comptes.md) | Propriété des comptes et des fournisseurs | Accepté ; remplacé par 0019 pour Cloudflare |
| [0003](0003-versionnement-du-socle.md) | Versionnement du socle et stratégie Git | Accepté |
| [0004](0004-localisation-des-donnees.md) | Localisation des données | Accepté |
| [0005](0005-strategie-de-sauvegarde.md) | Stratégie de sauvegarde et de restauration | Accepté |
| [0006](0006-politique-des-migrations.md) | Politique des migrations de schéma | Accepté |
| [0007](0007-perimetre-fonctionnel.md) | Périmètre fonctionnel de l'offre | Accepté ; amendé par 0020 pour les points relais, par 0022 pour les produits personnalisables, par 0023 pour le virement, par 0025 pour le formulaire de contact |
| [0008](0008-format-du-manifeste-client.md) | Format et autorité du manifeste client | Accepté |
| [0009](0009-forme-de-la-cli-shopctl.md) | Forme, langage et livraison de la CLI `shopctl` | Accepté |
| [0010](0010-tva-facturation-et-consentement.md) | TVA, facturation et consentement aux CGV | Accepté, sous réserve ; amendé par 0024 pour la franchise en base |
| [0011](0011-langue-de-l-administration.md) | Langue de l'administration | Remplacé par 0018 |
| [0012](0012-identite-du-catalogue-importe.md) | Identité du catalogue importé | Accepté |
| [0013](0013-environnements-de-deploiement.md) | Environnements de déploiement | Accepté |
| [0014](0014-automatisation-de-la-forge.md) | Automatisation de la forge | Accepté |
| [0015](0015-cycle-de-vie-d-une-boutique.md) | Cycle de vie d'une boutique, de la construction à la livraison | Accepté ; frontière des comptes remplacée par 0019 |
| [0016](0016-registre-et-mise-a-niveau-de-la-flotte.md) | Registre de flotte et forme d'une mise à niveau | Accepté |
| [0017](0017-effacement-et-portabilite.md) | Effacement et portabilité des données d'un acheteur | Accepté |
| [0018](0018-administration-en-francais.md) | L'administration en français | Accepté |
| [0019](0019-compte-cloudflare-mutualise.md) | Un compte Cloudflare mutualisé pour les boutiques | Accepté |
| [0020](0020-expeditions-par-boxtal.md) | Boxtal pour toutes les expéditions, points relais compris | Accepté ; amendé par 0021 |
| [0021](0021-boxtal-apres-le-bac-a-sable.md) | Ce que le bac à sable de Boxtal change à l'ADR 0020 | Accepté |
| [0022](0022-produits-personnalisables.md) | Des produits personnalisables par un texte libre | Accepté ; amendé le 2026-11-18 (un champ demandé avec une option) |
| [0023](0023-paiement-par-virement.md) | Le paiement par virement, rapproché à la main | Accepté |
| [0024](0024-franchise-en-base-de-tva.md) | La franchise en base de TVA | Accepté |
| [0025](0025-formulaire-de-contact.md) | Un formulaire de contact, envoyé sans être gardé | Accepté |
| [0026](0026-etiquettes-produit.md) | Des étiquettes libres sur les produits, que le thème lit | Accepté |
| [0027](0027-textes-du-theme.md) | Les textes du thème, déclarés par le thème et écrits par le marchand | Accepté |
| [0028](0028-commentaire-de-commande.md) | Un commentaire de l'acheteur sur sa commande | Accepté |
| [0029](0029-carte-d-un-lieu.md) | La carte d'un lieu dans une page, tuiles relayées par la boutique | Accepté |
| [0030](0030-blocs-nommes-colonnes.md) | Des blocs nommés dans les pages : le texte en colonnes | Accepté |
| [0031](0031-modeles-de-page-du-theme.md) | Des modèles de page déclarés par le thème | Accepté |
| [0032](0032-jeton-d-acces-a-usage-unique.md) | Un jeton à usage unique pour l'accès de l'agence à l'administration | Accepté |
| [0033](0033-codes-promo.md) | Des codes promo saisis dans la boutique, valables pour tous les paiements | Accepté |
| [0034](0034-mesure-d-audience-umami.md) | La mesure d'audience par Umami, réglée dans l'administration | Accepté |
| [0035](0035-rapport-trimestriel.md) | Le rapport trimestriel au commerçant, produit par le socle et lancé par la flotte | Accepté |
| [0036](0036-facture-numerotee.md) | La facture numérotée, émise par le socle, activable par boutique | Accepté |
| [0037](0037-gestion-au-telephone.md) | La gestion au téléphone, une section de l'administration installable | Accepté |
| [0038](0038-fiche-technique-du-theme.md) | La fiche technique d'un produit, aux champs déclarés par le thème | Proposé |
| [0039](0039-vente-d-alcool.md) | La vente d'alcool : la case de majorité, le bandeau et le message sanitaire | Proposé ; amendé le 2026-12-17 (le bandeau dessiné par le socle) |
| [0040](0040-cartes-cadeaux-a-solde.md) | Les cartes cadeaux à solde, vendues par la boutique | Accepté |
| [0041](0041-variantes-a-deux-axes.md) | Des variantes à deux axes : taille et couleur | Accepté |
| [0042](0042-date-et-creneau-a-la-commande.md) | Choisir une date et un créneau de retrait ou de livraison locale | Accepté |
