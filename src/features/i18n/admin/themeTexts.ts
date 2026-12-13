import type { Catalog } from '../catalog.ts';

/** Textes du thème (ticket #165) : les textes que le thème déclare modifiables,
 *  et les sélections de l’accueil (ticket #313), sur le même écran. */
export const themeTexts = {
  // ─── Écran ─────────────────────────────────────────────────────────────────────
  'admin.themeTexts.title': 'Textes du thème',
  'admin.themeTexts.intro':
    'Les textes que votre thème vous laisse modifier, sur l’accueil notamment. Un champ vide reprend le texte par défaut du thème.',
  'admin.themeTexts.empty': 'Le thème de cette boutique ne déclare aucun texte modifiable.',
  'admin.themeTexts.saved': 'Textes enregistrés.',
  'admin.themeTexts.save': 'Enregistrer les textes',

  // ─── Un champ ──────────────────────────────────────────────────────────────────
  'admin.themeTexts.field.max': '{max} caractères au plus',
  'admin.themeTexts.field.markdown':
    'Markdown : **gras**, *italique*, [lien](https://…), listes. Le HTML est affiché tel quel, jamais interprété.',
  'admin.themeTexts.field.default': 'Texte par défaut :',
  'admin.themeTexts.field.defaultEmpty': 'aucun (le thème n’affiche alors rien ici)',
  'admin.themeTexts.field.custom': 'Personnalisé',
  'admin.themeTexts.field.tooLongNow':
    'Le texte enregistré ({longueur} caractères) dépasse désormais la limite du thème : la vitrine affiche le texte par défaut. Raccourcissez-le pour le rétablir.',

  // ─── Erreurs ───────────────────────────────────────────────────────────────────
  'admin.themeTexts.error.tooLong':
    '« {libelle} » est trop long : {longueur} caractères pour {max} au plus. Rien n’a été enregistré.',
  'admin.themeTexts.error.image':
    '« {libelle} » ne peut pas afficher une image de la médiathèque : elle n’y serait pas comptée comme utilisée, et pourrait être supprimée. Rien n’a été enregistré.',

  // ─── Sélections de l’accueil (ticket #313) ─────────────────────────────────────
  'admin.homeSelections.title': 'Sélections de l’accueil',
  'admin.homeSelections.intro':
    'Les rangées de produits que votre thème montre sur l’accueil. Pour chacune, choisissez une catégorie ou une étiquette\u202f: l’accueil montre ses produits en vente, quelle que soit leur page dans le catalogue.',
  'admin.homeSelections.limit.one': '{count} produit au plus',
  'admin.homeSelections.limit.other': '{count} produits au plus',
  'admin.homeSelections.source': 'Produits',
  'admin.homeSelections.source.none': 'Aucun\u202f: la rangée ne s’affiche pas',
  'admin.homeSelections.source.categories': 'Catégories',
  'admin.homeSelections.source.tags': 'Étiquettes',
  'admin.homeSelections.source.hidden': '{nom} (cachée)',
  'admin.homeSelections.sort': 'Ordre',
  'admin.homeSelections.sort.newest': 'Les plus récents d’abord',
  'admin.homeSelections.sort.category': 'L’ordre de la catégorie',
  'admin.homeSelections.sort.help':
    'L’ordre de la catégorie est celui de Catégories → Ordre des produits. Une étiquette montre toujours les plus récents d’abord.',
  'admin.homeSelections.titleField': 'Titre sur l’accueil',
  'admin.homeSelections.titleField.help':
    'Vide\u202f: le nom de la catégorie, ou «\u202f{libelle}\u202f» pour une étiquette.',
  'admin.homeSelections.hiddenNow':
    'Cette catégorie est cachée\u202f: la rangée ne montre rien tant qu’elle l’est.',
  'admin.homeSelections.save': 'Enregistrer les sélections',
  'admin.homeSelections.saved': 'Sélections enregistrées.',
  'admin.homeSelections.error.source':
    'La rangée «\u202f{rangee}\u202f» désigne une catégorie ou une étiquette qui n’existe pas. Rien n’a été enregistré.',
  'admin.homeSelections.error.title':
    'Le titre de la rangée «\u202f{rangee}\u202f» dépasse {max} caractères. Rien n’a été enregistré.',
} satisfies Catalog;
