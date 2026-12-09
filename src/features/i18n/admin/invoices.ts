import type { Catalog } from '../catalog.ts';

/** Factures (ADR 0036): the list of the documents issued, an order's documents. */
export const invoices = {
  'admin.invoices.title': 'Factures',
  'admin.invoices.intro':
    'Chaque commande payée reçoit une facture numérotée, jointe à l’e-mail de confirmation et téléchargeable depuis la page de la commande. Une facture émise ne se modifie plus : un remboursement donne un avoir.',
  'admin.invoices.off': 'La facturation n’est pas activée pour cette boutique. Elle s’allume dans le code de la boutique ; demandez-le à l’agence.',
  'admin.invoices.incomplete': 'Les commandes ne reçoivent pas encore de facture : complétez l’identité du vendeur dans [Réglages → Facturation].',
  'admin.invoices.floorsPending':
    'La boutique a été restaurée : elle relit l’archive des factures avant d’en numéroter une nouvelle. Si ce message reste affiché plus de cinq minutes, cette lecture échoue et les commandes payées sont enregistrées sans facture : prévenez l’agence.',
  'admin.invoices.specimen': 'Hors production, les factures sont des spécimens, numérotés à part dans la série {serie} et marqués « sans valeur ».',
  'admin.invoices.empty': 'Aucune facture pour l’instant.',
  'admin.invoices.column.number': 'Numéro',
  'admin.invoices.column.date': 'Date',
  'admin.invoices.column.order': 'Commande',
  'admin.invoices.column.buyer': 'Client',
  'admin.invoices.column.total': 'Total TTC',
  'admin.invoices.column.vat': 'TVA',
  'admin.invoices.kind.creditNote': 'Avoir',
  'admin.invoices.pdf': 'PDF',
  'admin.invoices.journal': 'Journal des ventes {annee} (CSV)',
  'admin.invoices.journalHelp': 'Toutes les factures et tous les avoirs de l’année, dans l’ordre des numéros, les avoirs en négatif : à transmettre à votre expert-comptable.',
  'admin.invoices.next': 'Factures plus anciennes',
  'admin.invoices.first': 'Revenir aux plus récentes',
  // On an order's page.
  'admin.invoices.order.heading': 'Facturation',
  'admin.invoices.order.invoice': 'Facture {numero}',
  'admin.invoices.order.creditNote': 'Avoir {numero}',
} satisfies Catalog;
