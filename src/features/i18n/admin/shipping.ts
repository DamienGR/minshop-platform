import type { Catalog } from '../catalog.ts';

export const shipping = {
  // ─── Éditeur de livraison (/admin/shipping) ────────────────────────────────────
  'admin.shipping.title': 'Livraison',
  'admin.shipping.intro.before':
    'Zones, tarifs et seuils de livraison offerte. Les montants sont en {devise}, les poids se saisissent en',
  'admin.shipping.intro.middle': 'et sont stockés en grammes — l’unité se change dans les',
  'admin.shipping.intro.link': 'Réglages',
  'admin.shipping.viewCart': 'Voir le panier',
  'admin.shipping.saved': 'Configuration de livraison enregistrée.',
  'admin.shipping.conflict':
    'La livraison a été modifiée dans un autre onglet. Rechargez la page et vérifiez ces changements avant d’enregistrer les vôtres.',
  'admin.shipping.tooLarge':
    'Cette configuration est trop volumineuse pour être enregistrée. Retirez des zones ou des pays.',
  'admin.shipping.missingWeight.one':
    '{count} produit ({produits}) n’a pas de poids d’expédition et ne pourrait plus être acheté. Renseignez les poids ou gardez un prix forfaitaire dans chaque zone.',
  'admin.shipping.missingWeight.other':
    '{count} produits ({produits}) n’ont pas de poids d’expédition et ne pourraient plus être achetés. Renseignez les poids ou gardez un prix forfaitaire dans chaque zone.',
  'admin.shipping.invalid.heading': 'La configuration de livraison enregistrée est illisible :',
  'admin.shipping.invalid.before':
    'Les commandes de produits physiques sont bloquées tant qu’elle n’est pas remplacée. Vérifiez les valeurs ci-dessous, puis utilisez',
  'admin.shipping.invalid.after': 'pour l’écraser.',
  'admin.shipping.inherited.problems.before': 'Cette boutique utilise encore la configuration de livraison de',
  'admin.shipping.inherited.problems.after':
    ', qui autorise des valeurs que l’éditeur refuse. Les problèmes sont signalés ci-dessous — corrigez-les, puis enregistrez pour gérer la livraison depuis l’administration.',
  'admin.shipping.inherited.before': 'La livraison est actuellement définie dans',
  'admin.shipping.inherited.after':
    '. En enregistrant ici, vous la confiez à l’administration — cette page devient alors la seule référence.',
  'admin.shipping.offer.label': 'Proposer la livraison',
  'admin.shipping.offer.hint': '— demander une adresse et facturer des frais de livraison.',
  'admin.shipping.packageWeight.label': 'Poids de l’emballage ({unite})',
  'admin.shipping.packageWeight.hint':
    'Carton, enveloppe, calage et étiquette. Ajouté une fois par commande, en plus du poids des articles.',
  'admin.shipping.save': 'Enregistrer la livraison',
  'admin.shipping.replaceInvalid': 'Remplacer la configuration invalide',
  'admin.shipping.stripeNote':
    'Stripe affiche les tarifs du pays choisi dans le panier, puis confirme l’adresse définitive sur sa page de paiement. Les autres moyens de paiement demandent l’adresse avant le paiement, comme la carte quand un tarif de la zone est un point relais, a des instructions pour l’acheteur ou se limite à des codes postaux.',

  // ─── Zones ─────────────────────────────────────────────────────────────────────
  'admin.shipping.zone.name': 'Nom de la zone',
  'admin.shipping.zone.moveUp': 'Monter',
  'admin.shipping.zone.moveDown': 'Descendre',
  'admin.shipping.zone.remove': 'Retirer la zone',
  'admin.shipping.zone.add': 'Ajouter une zone',
  'admin.shipping.zone.destinations': 'Destinations',
  'admin.shipping.zone.restOfWorld': 'Reste du monde',
  'admin.shipping.zone.unknownCode': 'Code inconnu : {code}',
  'admin.shipping.zone.freeOver': 'Livraison offerte dès ({devise})',
  'admin.shipping.zone.freeOverHint':
    'Ajoute une option « Livraison offerte », à domicile. Laisser vide pour désactiver.',

  // ─── Tarifs et tranches de poids ───────────────────────────────────────────────
  'admin.shipping.rate.label': 'Libellé du tarif',
  'admin.shipping.rate.pricing': 'Tarification',
  'admin.shipping.rate.mode.flat': 'Prix forfaitaire',
  'admin.shipping.rate.mode.weight': 'Selon le poids de la commande',
  'admin.shipping.rate.mode.pickup': 'Retrait sur place',
  'admin.shipping.rate.mode.relay': 'Point relais (Boxtal)',
  'admin.shipping.rate.pickupFee': 'Frais (0 = gratuit)',
  'admin.shipping.rate.relayOffer': 'Offre relais',
  'admin.shipping.rate.relayOfferChoose': 'Choisir une offre',
  'admin.shipping.rate.relayPricing': 'Prix du relais',
  'admin.shipping.rate.relayPricing.flat': 'Forfaitaire',
  'admin.shipping.rate.relayPricing.weight': 'Selon le poids',
  'admin.shipping.rate.relayHint': 'L’acheteur choisit son point parmi ceux de cette offre, et l’étiquette s’achète chez Boxtal sur la même offre. Le prix reste le vôtre ; pour offrir le relais, remplissez « Offert dès » sur ce tarif.',
  'admin.shipping.rate.relayNoKeys': 'Les clés Boxtal ne sont pas enregistrées dans Réglages : ce tarif n’est pas proposé à la commande tant qu’elles manquent.',
  'admin.shipping.rate.price': 'Prix',
  'admin.shipping.rate.freeOver': 'Offert dès ({devise})',
  'admin.shipping.rate.postalCodes': 'Codes postaux desservis',
  'admin.shipping.rate.postalCodesHint':
    'Facultatif. Vide : toute la zone. Sinon, des codes ou leurs débuts, séparés par des virgules : « 46 » sert tout le Lot, « 12700 » une seule commune. Le tarif n’est alors proposé qu’aux adresses qui correspondent, et le paiement par carte demande l’adresse avant de passer chez Stripe.',
  'admin.shipping.rate.instructions': 'Instructions pour l’acheteur',
  'admin.shipping.rate.instructionsHint': 'Facultatif. L’acheteur les lit sous ce tarif avant de payer, puis sur sa commande et dans ses e-mails : pour un retrait, l’adresse, les horaires et comment convenir d’un moment. Gras, italique, listes et liens comme dans une page, sans image ; {max} caractères au plus.',
  // A rate's calendar (ADR 0042).
  'admin.shipping.calendar.on': 'Faire choisir un jour et un créneau',
  'admin.shipping.calendar.hint': 'Pour un retrait ou une livraison locale : avant de payer, l’acheteur choisit un créneau libre dans vos horaires, à l’heure de la boutique (fuseau horaire des Réglages). Le paiement par carte passe alors par la page de commande de la boutique avant Stripe.',
  'admin.shipping.calendar.lead': 'Délai de préparation (heures)',
  'admin.shipping.calendar.slot': 'Durée d’un créneau',
  'admin.shipping.calendar.hours': 'Horaires (vide : fermé)',
  'admin.shipping.calendar.hoursHint': 'Une ou plusieurs plages par jour, séparées par des virgules : « 8h-12h30, 14h-19h ». Elles sont découpées en créneaux de la durée choisie.',
  'admin.shipping.calendar.day0': 'Lundi',
  'admin.shipping.calendar.day1': 'Mardi',
  'admin.shipping.calendar.day2': 'Mercredi',
  'admin.shipping.calendar.day3': 'Jeudi',
  'admin.shipping.calendar.day4': 'Vendredi',
  'admin.shipping.calendar.day5': 'Samedi',
  'admin.shipping.calendar.day6': 'Dimanche',
  'admin.shipping.calendar.closed': 'Jours de fermeture',
  'admin.shipping.calendar.closedHint': 'Facultatif. Des dates séparées par des virgules : « 25/12/2026, 01/01/2027 ».',
  'admin.shipping.calendar.horizon': 'Commande possible jusqu’à (jours à l’avance)',
  'admin.shipping.calendar.perSlot': 'Commandes par créneau (vide : sans limite)',
  'admin.shipping.rate.remove': 'Retirer le tarif',
  'admin.shipping.rate.add': 'Ajouter un tarif',
  'admin.shipping.band.heading': 'Tranches de poids',
  'admin.shipping.band.upTo': 'Jusqu’à ({unite})',
  'admin.shipping.band.noMax': 'Sans maximum',
  'admin.shipping.band.add': 'Ajouter une tranche',

  // ─── Validation du document de livraison (features/shipping/settings.ts) ───────
  'admin.shipping.error.enabledType': 'L’activation doit valoir true ou false.',
  'admin.shipping.error.packageWeight': 'Indiquez un poids d’emballage égal ou supérieur à zéro.',
  'admin.shipping.error.zonesType': 'Les zones doivent former une liste.',
  'admin.shipping.error.zonesMax': 'Au maximum {max} zones.',
  'admin.shipping.error.zoneRequired':
    'Ajoutez au moins une zone avec un tarif avant d’activer la livraison.',
  'admin.shipping.error.zoneNameRequired': 'Donnez un nom à cette zone.',
  'admin.shipping.error.zoneNameLength': 'Le nom ne doit pas dépasser {max} caractères.',
  'admin.shipping.error.zoneNameTaken': 'Une autre zone porte déjà ce nom.',
  'admin.shipping.error.destinationRequired': 'Choisissez au moins une destination.',
  'admin.shipping.error.countriesMax': 'Au maximum {max} pays par zone.',
  'admin.shipping.error.restOfWorldAlone':
    '« Reste du monde » ne peut pas être combiné avec des pays précis.',
  'admin.shipping.error.restOfWorldOnce': 'Une seule zone peut être « Reste du monde ».',
  'admin.shipping.error.restOfWorldLast': '« Reste du monde » doit être la dernière zone.',
  'admin.shipping.error.unknownCountry': '{code} n’est pas un code pays.',
  'admin.shipping.error.countryTaken': '{pays} figure déjà dans une autre zone.',
  'admin.shipping.error.rateRequired': 'Ajoutez au moins un tarif de livraison.',
  'admin.shipping.error.amountAboveZero': 'Indiquez un montant supérieur à zéro.',
  'admin.shipping.error.optionsMax': 'Une zone peut proposer au maximum {max} options.',
  'admin.shipping.error.optionsMaxWithFree':
    'Une zone peut proposer au maximum {max} options (la livraison offerte en compte une).',
  'admin.shipping.error.rateNameRequired': 'Donnez un nom à ce tarif.',
  'admin.shipping.error.rateLabelLength': 'Le libellé ne doit pas dépasser {max} caractères.',
  'admin.shipping.error.rateLabelTaken': 'Un autre tarif de cette zone porte déjà ce libellé.',
  'admin.shipping.error.freeLabelReserved':
    '« {libelle} » est réservé tant qu’un seuil de livraison offerte est défini.',
  'admin.shipping.error.pricingMode': 'Choisissez un mode de tarification.',
  'admin.shipping.error.relayOffer': 'Choisissez une offre de point relais.',
  'admin.shipping.error.pickupFreeOver':
    'Un retrait sur place ne s’offre pas dès un montant : indiquez ses frais, 0 pour gratuit.',
  'admin.shipping.error.postalCode':
    '« {code} » n’est pas un code postal : des chiffres et des lettres, sans espace ni autre signe, les codes séparés par des virgules.',
  'admin.shipping.error.postalCodesCount': 'Un tarif se limite à {max} codes postaux au plus.',
  'admin.shipping.error.postalCodes': 'Les codes postaux de ce tarif sont mal formés ({max} au plus, chiffres et lettres).',
  'admin.shipping.error.postalCodesMode':
    'Seule une livraison à domicile se limite à des codes postaux : un retrait n’envoie rien, et un point relais n’est pas l’adresse.',
  'admin.shipping.error.calendarLead': 'Indiquez un délai de préparation entre 0 et {max} heures.',
  'admin.shipping.error.calendarSlot': 'Choisissez une durée de créneau, en quarts d’heure.',
  'admin.shipping.error.calendarHours': 'Les horaires de ce tarif sont mal formés.',
  'admin.shipping.error.calendarNoHours': 'Indiquez au moins une plage d’ouverture assez longue pour un créneau.',
  'admin.shipping.error.calendarTooManySlots': 'Une journée se découpe en {max} créneaux au plus : allongez-les.',
  'admin.shipping.error.calendarClosed': 'Les jours de fermeture sont mal formés ({max} au plus).',
  'admin.shipping.error.calendarHorizon': 'Indiquez jusqu’à combien de jours à l’avance on commande, entre 1 et {max}.',
  'admin.shipping.error.calendarLeadPastHorizon': 'Le délai de préparation dépasse le dernier jour proposé : aucun créneau ne serait jamais libre.',
  'admin.shipping.error.calendarPerSlot': 'Indiquez un nombre de commandes par créneau entre 1 et {max}, ou laissez vide.',
  'admin.shipping.error.calendarMode': 'Seuls un retrait et une livraison locale (limitée à des codes postaux) font choisir un créneau : un transporteur ne passe pas à l’heure choisie.',
  'admin.shipping.error.calendarDay': '{jour} : « {texte} » n’est pas une plage horaire. Écrivez par exemple « 8h-12h30, 14h-19h ».',
  'admin.shipping.error.calendarClosedDay': '« {texte} » n’est pas une date. Écrivez par exemple « 25/12/2026 ».',
  'admin.shipping.error.instructionsLength': 'Les instructions ne doivent pas dépasser {max} caractères.',
  'admin.shipping.error.instructionsImage':
    'Les instructions ne prennent pas d’image : décrivez le lieu, ou mettez un lien vers une page qui le montre.',
  'admin.shipping.error.priceRequired': 'Indiquez un prix.',
  'admin.shipping.error.bandRequired': 'Ajoutez au moins une tranche de poids.',
  'admin.shipping.error.bandsMax': 'Au maximum {max} tranches par tarif.',
  'admin.shipping.error.noMaxNotLast': 'Seule la dernière tranche peut être sans maximum.',
  'admin.shipping.error.weightAboveZero': 'Indiquez un poids supérieur à zéro.',
  'admin.shipping.error.bandOrder':
    'Le maximum de chaque tranche doit dépasser celui de la tranche précédente.',
  'admin.shipping.error.maxWeightRequired': 'Indiquez un poids maximum.',
  'admin.shipping.error.weightNegative': 'Le poids ne peut pas être négatif.',
  'admin.shipping.error.weightPrecision': 'Trop de décimales pour une saisie en {unite}.',
  'admin.shipping.error.weightOverLimit': 'Ce poids est trop élevé pour un envoi en colis.',
  'admin.shipping.error.weightNotNumber': 'Indiquez le poids sous forme de nombre.',

  // ─── Document enregistré invalide (bandeau sur chaque page de l’admin) ─────────
  'admin.shipping.stored.notJson': 'La configuration de livraison enregistrée n’est pas du JSON valide.',
  'admin.shipping.stored.notObject': 'La configuration de livraison enregistrée n’est pas un objet.',
  'admin.shipping.stored.schema': 'Version de schéma de livraison non prise en charge : {version}.',
  'admin.shipping.stored.revision': 'La configuration de livraison n’a pas de révision valide.',
  'admin.shipping.stored.enabled': 'La configuration de livraison n’a pas de valeur d’activation valide.',
  'admin.shipping.stored.packageWeight': 'La configuration de livraison a un poids d’emballage invalide.',
  'admin.shipping.stored.zones': 'La configuration de livraison n’a pas de liste de zones.',
  'admin.shipping.stored.zone': 'La configuration de livraison contient une zone mal formée.',
  'admin.shipping.stored.rate': 'La configuration de livraison contient un tarif mal formé.',

  // ─── Achat d’étiquette de transport (features/shipping/labels.ts) ──────────────
  'admin.shipping.labelPurchase.parcelDimensions':
    'Indiquez la longueur, la largeur et la hauteur du colis en nombres positifs.',
  'admin.shipping.labelPurchase.parcelWeight': 'Indiquez le poids du colis emballé en nombre positif.',
  'admin.shipping.labelPurchase.noRate':
    'Aucun transporteur ne propose de tarif pour ce colis et cette adresse.',
  'admin.shipping.labelPurchase.reconcileShape':
    'Shippo a répondu dans un format inattendu — le rapprochement n’a pas abouti.',
  'admin.shipping.labelPurchase.reconcileConflicting':
    'Shippo renvoie des états de transaction contradictoires — le rapprochement n’a pas abouti.',
  'admin.shipping.labelPurchase.reconcilePurchasedIncomplete':
    'Shippo signale une étiquette achetée, mais son enregistrement est incomplet — faites le rapprochement dans le tableau de bord Shippo.',
  'admin.shipping.labelPurchase.reconcileRefundedIncomplete':
    'Shippo signale une étiquette remboursée, mais son enregistrement est incomplet — faites le rapprochement dans le tableau de bord Shippo.',
  'admin.shipping.labelPurchase.reconcileUnknownStatus':
    'Shippo signale un statut de transaction que cette version ne reconnaît pas — faites le rapprochement dans le tableau de bord Shippo.',
  'admin.shipping.labelPurchase.unreachable': 'Shippo est injoignable pour le moment.',
  'admin.shipping.labelPurchase.tokenRejected': 'Shippo a refusé le jeton d’API.',
  'admin.shipping.labelPurchase.unreadable': 'Shippo a répondu {statut} avec un contenu illisible.',
  'admin.shipping.labelPurchase.answered': 'Shippo a répondu {statut}.',
  'admin.shipping.labelPurchase.ratesExpired': 'Cette liste de tarifs a expiré. Redemandez les tarifs.',
  'admin.shipping.labelPurchase.notPurchased': 'Shippo n’a pas pu acheter cette étiquette.',

  // ─── Boxtal (features/shipping/boxtal/) ────────────────────────────────────────
  'admin.shipping.boxtal.unreachable': 'Boxtal est injoignable pour le moment.',
  'admin.shipping.boxtal.keysRejected':
    'Boxtal a refusé les clés d’API. Vérifiez qu’elles sont celles d’une application v3, et du bon environnement (bac à sable ou production).',
  'admin.shipping.boxtal.unreadable': 'Boxtal a répondu {statut} avec un contenu illisible.',
  'admin.shipping.boxtal.answered': 'Boxtal a répondu {statut}.',
  'admin.shipping.boxtal.answeredCodes': 'Boxtal a répondu {statut} ({codes}).',
  // A code with the field it names (#305): « ValidationException.Null sur le téléphone du destinataire ».
  'admin.shipping.boxtal.codeOnField': '{code} sur {champ}',
  'admin.shipping.boxtal.fieldOf': '{champ} {partie}',
  'admin.shipping.boxtal.party.from': 'de l’expéditeur',
  'admin.shipping.boxtal.party.to': 'du destinataire',
  'admin.shipping.boxtal.field.firstName': 'le prénom',
  'admin.shipping.boxtal.field.lastName': 'le nom',
  'admin.shipping.boxtal.field.company': 'la société',
  'admin.shipping.boxtal.field.email': 'l’e-mail',
  'admin.shipping.boxtal.field.phone': 'le téléphone',
  'admin.shipping.boxtal.field.number': 'le numéro de rue',
  'admin.shipping.boxtal.field.street': 'la rue',
  'admin.shipping.boxtal.field.city': 'la ville',
  'admin.shipping.boxtal.field.postalCode': 'le code postal',
  'admin.shipping.boxtal.field.country': 'le pays',
  'admin.shipping.boxtal.field.extra': 'le complément d’adresse',
  'admin.shipping.boxtal.field.offer': 'l’offre',
  'admin.shipping.boxtal.field.pickupPoint': 'le point relais',
  'admin.shipping.boxtal.field.dropoffPoint': 'le point de dépôt',
  // A refused character: Boxtal names the part, never the side.
  'admin.shipping.boxtal.characters.firstName': 'un caractère du prénom de l’expéditeur ou du destinataire',
  'admin.shipping.boxtal.characters.lastName': 'un caractère du nom de l’expéditeur ou du destinataire',
  'admin.shipping.boxtal.characters.company': 'un caractère de la société de l’expéditeur ou du destinataire',
  'admin.shipping.boxtal.characters.address':
    'un caractère de la rue ou du complément d’adresse de l’expéditeur ou du destinataire',
  'admin.shipping.boxtal.characters.city': 'un caractère de la ville de l’expéditeur ou du destinataire',
  // Refused by the shop before the call (#306).
  'admin.shipping.boxtal.textEmpty':
    'Boxtal refuse tous les caractères de {champ}. Écrivez-le en lettres latines si le formulaire le propose, sinon achetez cette étiquette depuis votre espace Boxtal et saisissez son suivi dans la commande.',
  'admin.shipping.boxtal.textTooLong': 'Boxtal n’accepte pas plus de {max} caractères pour {champ}.',
  'admin.shipping.boxtal.unexpected': 'Boxtal a répondu dans un format inattendu.',
  'admin.shipping.boxtal.unknownOffer': 'Boxtal ne connaît pas l’offre {offre}.',
  'admin.shipping.boxtal.pickupPointRefused':
    'Boxtal refuse ce point relais : il n’existe plus ou ne prend plus ce colis. Prévenez l’acheteur, achetez l’étiquette dans Boxtal vers un point voisin, puis saisissez le suivi à la main.',
  'admin.shipping.boxtal.orderNotFound': 'Boxtal ne connaît aucune expédition sous cette référence.',
  'admin.shipping.boxtal.notCancellable':
    'Boxtal refuse l’annulation : le transporteur a sans doute déjà pris le colis.',
  'admin.shipping.boxtal.quoteUnreachable': 'Le devis de Boxtal est injoignable pour le moment.',
  'admin.shipping.boxtal.quoteKeysRejected':
    'Boxtal a refusé les clés du devis. Vérifiez qu’elles sont celles d’une application v1, et du bon environnement.',
  'admin.shipping.boxtal.quoteAnswered': 'Le devis de Boxtal a répondu {statut}.',
  'admin.shipping.boxtal.quoteRefused': 'Le devis de Boxtal a répondu {statut} ({code}).',
  'admin.shipping.boxtal.quoteUnexpected': 'Le devis de Boxtal a répondu dans un format inattendu.',
} satisfies Catalog;
