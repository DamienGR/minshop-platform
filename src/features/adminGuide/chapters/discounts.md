## Codes promo

Des codes que vos clients saisissent dans leur panier pour une remise sur leurs articles : un code de lancement, une remise de fidélité, un bon d’achat offert. Un code vaut quel que soit le moyen de paiement : carte bancaire, virement ou Lightning. Les cartes cadeaux que vous vendez se suivent ici aussi, sous les codes.

Le champ « Code promo ou carte cadeau » s’affiche dans le panier, dans l’achat immédiat et sur la page de commande dès qu’un code ou une carte cadeau est actif. Éteindre « Codes promo » dans [Réglages](#guide-settings) retire les codes, jamais les cartes cadeaux vendues : le champ reste alors pour elles seules. Le client voit sa remise avant de payer, et la page de paiement par carte la reprend : il n’a rien à saisir une seconde fois.

### Créer un code

1. Ouvrez **Codes promo** et cliquez sur **Nouveau code**.
2. Tapez le **Code** que vos clients saisiront, par exemple NOEL10. Majuscules et minuscules sont confondues. Laissé vide, un code est tiré au hasard.
3. Indiquez la **Remise** et choisissez son unité, à côté : un pourcentage des articles, ou un montant fixe.
4. Si vous le souhaitez, fixez un **Minimum d’achat**, des dates (**Valable à partir du**, **Valable jusqu’au**) et un **Nombre d’utilisations**, toutes commandes confondues.
5. Si vous le souhaitez, écrivez une **Note interne** : pourquoi ce code existe, à quel partenaire vous l’avez remis, quelle opération l’annonce. Vos clients ne la voient jamais.
6. Cliquez sur **Créer le code**.

La remise porte sur les articles, jamais sur la livraison, et ne dépasse jamais leur montant. Un client utilise un seul code par commande.

### Offrir un bon d’achat

Un bon d’achat est un code à montant fixe, utilisable une seule fois, que vous offrez : un geste pour un client, un lot de concours. Pour vendre des cartes cadeaux, créez plutôt un produit carte cadeau (voir [Produits](#guide-products)) : leur solde se dépense en plusieurs fois.

1. Ouvrez **Codes promo** et cliquez sur **Nouveau bon d’achat**.
2. Le formulaire s’ouvre sur un montant fixe, une seule utilisation et la durée de validité de vos cartes cadeaux, un an sauf réglage contraire. Indiquez la valeur du bon dans **Remise**.
3. Laissez le **Code** vide : la boutique tire un code de douze caractères que personne ne peut deviner. Un code inventé, comme NOEL, se devine, et un bon d’achat, c’est de l’argent.
4. Cliquez sur **Créer le code**, puis recopiez le code de la liste sur la carte ou dans l’e-mail que vous remettez.

Un bon d’achat se dépense en une fois. Si la commande coûte plus, le client paie la différence ; si elle coûte moins, le reste est perdu.

La boutique calcule la TVA de la commande sur ce qui est payé, bon déduit, comme pour une remise : c’est juste pour un bon offert. Une carte cadeau vendue, elle, ne déduit rien de la TVA : la TVA est due sur le prix plein des articles qu’elle paie.

Quand le code couvre tous les articles et que la livraison est gratuite, il ne reste rien à payer : la carte bancaire valide la commande sans débit, mais un virement ou une facture Lightning de zéro ne peuvent pas se régler. La page de commande demande alors au client de choisir un autre moyen de paiement.

### Suivre les utilisations

La liste dit, pour chaque code, sa remise, ses conditions, ses **Utilisations** et son état : « Actif », « À venir », « Expiré », « Épuisé » ou « Désactivé ».

Un code qui a une note interne porte une petite icône « i » à côté de son nom : survolez-la, ou touchez-la sur un téléphone, pour lire la note sans ouvrir le code. Pour la changer ou l’effacer, cliquez sur **Modifier**.

Une utilisation, c’est une commande payée avec le code, ou un paiement en cours qui le tient : un virement attendu, une page de paiement ouverte. Un code à une seule utilisation ne peut donc pas servir à deux commandes en même temps. Si le paiement n’aboutit pas, le code se libère quand la réservation des articles expire.

La fiche d’une commande montre le code à côté de sa remise, comme les e-mails et la page de confirmation du client.

### Les cartes cadeaux vendues

Sous les codes, la liste **Cartes cadeaux vendues** reprend chaque carte achetée sur la boutique : son code, son **Montant**, son **Solde**, et la date jusqu’à laquelle elle est valable. Une carte est « Active », « Épuisée », « Expirée » ou « Désactivée ». Un solde peut être en partie réservé par une commande en cours de paiement : il se libère si le paiement n’aboutit pas.

Le client saisit le code de sa carte dans le champ « Code promo ou carte cadeau », avec ou sans tirets, et peut y ajouter un code promo. La carte paie les articles, et la livraison seulement si elle suffit à payer toute la commande : sinon, le moyen de paiement règle le reste. Une commande entièrement payée par la carte est validée sans moyen de paiement.

Cliquez sur **Détails** pour ouvrir une carte :

- **Mouvements** liste l’achat de la carte, chaque dépense et chaque recrédit, avec la commande concernée.
- **Date de fin** : reculez-la pour prolonger une carte, ou videz le champ pour une carte sans date de fin, puis cliquez sur **Enregistrer la date**.
- **Désactiver** : la carte est refusée au passage en caisse, son solde est gardé. **Activer** la rend de nouveau utilisable. Désactivez ainsi les cartes d’une commande que vous remboursez.

La durée de validité des nouvelles cartes, un an par défaut, se règle dans la configuration de la boutique : demandez-la à votre agence.

### Désactiver ou supprimer un code

- **Désactiver** : le code ne s’applique plus, jusqu’à ce que vous cliquiez sur **Activer**.
- **Supprimer** : un code qu’aucune commande n’a utilisé disparaît. Un code déjà utilisé reste dans la liste, désactivé, car les commandes qui l’ont utilisé en gardent la trace.

Modifier un code, sa remise ou ses dates, ne change rien aux commandes déjà passées.

### Les codes créés dans Stripe

Les codes promotionnels du tableau de bord de Stripe ne sont plus proposés sur sa page de paiement : c’est le code saisi dans la boutique qui s’applique. Recréez ici ceux que vous utilisez encore.
