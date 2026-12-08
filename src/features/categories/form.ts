import { parsePublicId } from '../ids/publicId';
import { t } from '../i18n/index.ts';
import { oneLine } from '../i18n/spaces.ts';
import { parseSeoFields, type SeoFields } from '../seo/fields.ts';

/** A category's description is a sentence or two under its name on a home
 *  page, not a page body: past this it belongs in a content page. */
export const CATEGORY_DESCRIPTION_MAX = 300;

/** Parsed category form fields (slug + parent resolved by the endpoint). */
export interface ParsedCategoryForm extends SeoFields {
  name: string;
  slugInput: string;
  /** cat_ public ID from the parent selector; resolved to a row id at the boundary. */
  parentPublicId: string | null;
  /** Plain text, trimmed; null when empty. */
  description: string | null;
  /** The media key the picker chose; null clears the image. Resolved against
   *  `media` by the guarded write, never trusted as it stands. */
  imageKey: string | null;
  /** « Texte de la page » (ticket #282): Markdown, line breaks kept; null
   *  when nothing but blank lines was typed. No limit, as a page body. */
  pageText: string | null;
  /** « Cacher cette catégorie » (ticket #240): a box, ticked or absent. */
  hidden: boolean;
}

export function parseCategoryForm(
  form: FormData,
): { data: ParsedCategoryForm } | { error: string } {
  const name = String(form.get('name') ?? '').trim();
  if (!name) return { error: t('admin.categories.error.nameRequired') };

  const slugInput = String(form.get('slug') ?? '').trim();

  // The selector submits cat_ public IDs; numeric ids are not accepted.
  const parentRaw = String(form.get('parent_id') ?? '').trim();
  let parentPublicId: string | null = null;
  if (parentRaw) {
    parentPublicId = parsePublicId(parentRaw, 'category');
    if (!parentPublicId) return { error: t('admin.categories.error.invalidParent') };
  }

  // Refused, not truncated: a sentence cut mid-word on the home page is worse
  // than a message asking for a shorter one. Line breaks fold to spaces — the
  // themes print it as one paragraph — and the no-break spaces stay, or the
  // category's page could wrap before « : » (ticket #218).
  const description = oneLine(String(form.get('description') ?? ''));
  if ([...description].length > CATEGORY_DESCRIPTION_MAX) {
    return { error: t('admin.categories.error.descriptionTooLong', { max: CATEGORY_DESCRIPTION_MAX }) };
  }

  const imageKey = String(form.get('image_key') ?? '').trim();

  const seo = parseSeoFields(form);
  if ('error' in seo) return seo;

  return {
    data: {
      name,
      slugInput,
      parentPublicId,
      description: description || null,
      imageKey: imageKey || null,
      pageText: pageText(form.get('page_text')),
      hidden: form.get('hidden') != null,
      ...seo.data,
    },
  };
}

/** The page's text as typed, its line endings made `\n` — Markdown reads
 *  them — and the blank lines around it dropped. */
function pageText(value: FormDataEntryValue | null): string | null {
  const text = String(value ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/^\s*\n|\s+$/g, '');
  return text.trim() ? text : null;
}
