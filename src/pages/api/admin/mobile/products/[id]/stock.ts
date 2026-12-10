import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { getProductByPublicId } from '../../../../../../features/products/db';
import { listVariants } from '../../../../../../features/products/variants';
import { applyStockGesture, parseStockGesture } from '../../../../../../features/mobile/stock';
import { answer, refuse } from '../../../../../../features/mobile/respond';
import { parsePublicId } from '../../../../../../features/ids/publicId';
import { purgeStockProductCache } from '../../../../../../features/cache/purge';
import { t } from '../../../../../../features/i18n';

export const prerender = false;

/**
 * POST /api/admin/mobile/products/:id/stock — « ajuster » or « compter » a
 * stock from the phone (ADR 0037), the product's or one variant's (`variant`,
 * var_). Neither writes back a sale: features/mobile/stock.ts says how.
 */
export const POST: APIRoute = async ({ request, params }) => {
  const publicId = parsePublicId(params.id, 'product');
  const product = publicId ? await getProductByPublicId(env.DB, publicId) : null;
  if (!publicId || !product) return new Response(t('admin.products.notFound'), { status: 404 });

  const page = `/admin/mobile/products/${publicId}`;
  const form = await request.formData();
  const fail = (error: string, status = 400, body: Record<string, unknown> = {}) =>
    refuse(request, { location: page, error, status, fragment: 'stock', body });

  const variants = await listVariants(env.DB, product.id, true);
  const rawVariant = String(form.get('variant') ?? '').trim();
  let target: { row: { kind: 'product' | 'variant'; id: number }; name: string };
  if (rawVariant) {
    const variantPublicId = parsePublicId(rawVariant, 'variant');
    const variant = variantPublicId ? variants.find((v) => v.public_id === variantPublicId) : undefined;
    if (!variant) return fail(t('admin.mobile.error.variantGone'), 404);
    target = { row: { kind: 'variant', id: variant.id }, name: `${product.name} — ${variant.label}` };
  } else {
    // A product with variants sells its variants' stock, never its own.
    if (variants.length > 0) return fail(t('admin.mobile.error.chooseVariant'));
    target = { row: { kind: 'product', id: product.id }, name: product.name };
  }

  const input = parseStockGesture(form);
  if ('error' in input) {
    return fail(t(input.error === 'adjustment' ? 'admin.mobile.error.adjustment' : 'admin.mobile.error.count'));
  }

  const result = await applyStockGesture(
    env.DB,
    { row: target.row, productPublicId: publicId },
    input.gesture,
    purgeStockProductCache,
  );
  switch (result.status) {
    case 'adjusted':
      return answer(request, {
        location: page,
        message: t('admin.mobile.stock.adjusted', { nom: target.name, stock: result.stock }),
        fragment: 'stock',
        body: { status: result.status, stock: result.stock },
      });
    case 'written':
      return answer(request, {
        location: page,
        message: t('admin.mobile.stock.written', { nom: target.name, stock: result.stock }),
        fragment: 'stock',
        body: { status: result.status, stock: result.stock },
      });
    case 'unchanged':
      return answer(request, {
        location: page,
        message: t('admin.mobile.stock.unchanged', { nom: target.name }),
        fragment: 'stock',
        body: { status: result.status },
      });
    case 'conflict':
      // Nothing written: the page comes back with the stock as it now is,
      // and the merchant counts again.
      return fail(t('admin.mobile.error.stockChanged', { nom: target.name, stock: result.current }), 409, {
        status: result.status,
        stock: result.current,
      });
    default:
      return fail(t('admin.mobile.error.gone'), 404, { status: result.status });
  }
};
