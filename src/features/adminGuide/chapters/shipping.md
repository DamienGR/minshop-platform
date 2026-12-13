## Livraison

Où vous livrez, et combien coûte la livraison.

### Le principe

- Une zone regroupe des pays : la France, l’Union européenne… Une boutique qui ne livre qu’en France n’a qu’une zone.
- Chaque zone propose un ou plusieurs tarifs. L’acheteur choisit le sien en commandant.

### Régler une zone

1. Donnez un **Nom de la zone**.
2. Dans **Destinations**, choisissez les pays. Pour en choisir plusieurs, maintenez Ctrl (Cmd sur Mac) en cliquant.
3. Cliquez sur **Ajouter un tarif** et donnez-lui un **Libellé du tarif** (« Colissimo », « Lettre suivie »…).
4. Choisissez sa **Tarification** :
   - **Prix forfaitaire** : le même prix pour toute commande.
   - **Selon le poids de la commande** : un prix par tranche de poids. Ajoutez chaque palier avec **Ajouter une tranche**. Vos produits doivent alors avoir un poids.
   - **Retrait sur place** : l’acheteur vient chercher sa commande.
   - **Point relais (Boxtal)** : l’acheteur choisit un point relais. Votre boutique doit être reliée à Boxtal.
5. Cliquez sur **Enregistrer la livraison**.

### Offrir la livraison

Deux réglages, qui peuvent se cumuler :

- **Livraison offerte dès**, sur la zone : à partir de ce montant d’achat, une option « Livraison offerte », à domicile, s’ajoute aux tarifs de la zone. Laissez vide pour ne jamais l’offrir.
- **Offert dès**, sur un tarif : à partir de ce montant, ce tarif devient gratuit et garde son nom. Laissez vide pour qu’il reste toujours payant.

Pour offrir le point relais seulement, la livraison à domicile restant payante :

1. Sur le tarif **Point relais (Boxtal)**, remplissez **Offert dès** (60, par exemple).
2. Laissez **Livraison offerte dès** vide sur la zone.
3. Cliquez sur **Enregistrer la livraison**.

Un tarif offert garde ses limites : une commande trop lourde pour lui ne le voit pas, offert ou non. Un **Retrait sur place** n’a pas de seuil : ses frais sont ceux que vous indiquez.

Le panier annonce ce que l’acheteur paiera : la livraison la moins chère, et ce qu’il lui manque pour la livraison offerte (« Plus que 12,50 € pour la livraison offerte en point relais »).

### Donner des instructions à l’acheteur

Chaque tarif peut porter des **Instructions pour l’acheteur**. L’acheteur les lit sous le tarif avant de payer, puis sur sa commande et dans ses e-mails. Pour un retrait, c’est là que vont l’adresse, les horaires et la façon de convenir d’un moment.

1. Sous le tarif, remplissez **Instructions pour l’acheteur** : du gras, des listes et des liens comme dans une page, sans image, 500 caractères au plus.
2. Cliquez sur **Enregistrer la livraison**.

Plusieurs lieux de retrait ? Créez un tarif **Retrait sur place** par lieu, chacun avec son libellé (« Retrait à l’atelier », « Retrait au marché ») et ses instructions : la commande dit où l’acheteur a choisi de venir.

Une commande garde les instructions du jour où elle a été payée : les modifier ensuite ne change rien à une commande déjà payée.

Une zone dont un tarif a des instructions fait passer le paiement par carte par votre boutique, comme un point relais : l’acheteur saisit son adresse et lit les instructions avant de payer.

### Livrer vous-même autour de la boutique

Un tarif peut se limiter à des codes postaux : « Livraison à Figeac et alentours », proposé aux seules adresses de ces codes.

1. Ajoutez un tarif **Prix forfaitaire** ou **Selon le poids de la commande**, avec son libellé.
2. Dans **Codes postaux desservis**, tapez les codes, séparés par des virgules. Un début de code suffit : « 46 » sert tout le Lot, « 12700 » une seule commune. Un code s’écrit sans espace.
3. Cliquez sur **Enregistrer la livraison**.

L’acheteur ne voit ce tarif qu’une fois son adresse saisie, et seulement si son code postal commence par l’un des vôtres. Le panier ne l’annonce pas encore : il ne connaît pas l’adresse.

Gardez un autre tarif dans la zone pour les adresses plus lointaines. Sinon, une adresse hors de vos codes ne peut pas commander, et l’acheteur lit que vous ne livrez pas encore chez lui.

Une zone dont un tarif se limite à des codes postaux fait passer le paiement par carte par votre boutique, comme un point relais : l’acheteur saisit son adresse avant de payer, et elle arrive telle quelle sur la commande.

### Faire choisir un jour et un créneau

Un retrait ou une livraison locale peut demander à l’acheteur quand il veut sa commande : « jeudi 24 décembre, de 10 h à 11 h ». Il choisit un créneau libre avant de payer, et la commande le garde.

1. Sous un tarif **Retrait sur place**, ou un tarif à domicile limité à des **Codes postaux desservis**, cochez **Faire choisir un jour et un créneau**.
2. Indiquez le **Délai de préparation (heures)** : 24 laisse une journée entre la commande et le premier créneau.
3. Choisissez la **Durée d’un créneau** : une heure, une demi-heure…
4. Tapez vos horaires jour par jour, une ou plusieurs plages séparées par des virgules : « 8h-12h30, 14h-19h ». Un jour laissé vide est fermé. Chaque plage est découpée en créneaux entiers de la durée choisie.
5. Ajoutez vos **Jours de fermeture** si besoin (« 25/12/2026, 01/01/2027 »), et jusqu’à combien de jours à l’avance on peut commander.
6. Pour limiter le nombre de commandes par créneau, indiquez-le. Laissé vide, un créneau n’est jamais complet.
7. Cliquez sur **Enregistrer la livraison**.

Les heures sont celles de la boutique, à son fuseau horaire (**Réglages**). Un créneau complet reste affiché, marqué « complet », sans pouvoir être choisi ; une commande remboursée rend sa place. Un virement pas encore reçu garde la sienne, le temps de son délai.

Un transporteur ou un point relais ne passe pas à l’heure choisie : seuls un retrait et une livraison locale font choisir un créneau.

Une zone dont un tarif fait choisir un créneau fait passer le paiement par carte par votre boutique : l’acheteur choisit son créneau avant Stripe.

### Le poids de l’emballage

**Poids de l’emballage** : le carton et le calage. Il s’ajoute une fois par commande au poids des articles.

### Vérifier

**Voir le panier** ouvre votre panier, pour voir les frais comme un client.
