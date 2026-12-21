import { getConfig } from '../../config';
import type { EmailBrand } from './layout.ts';

/**
 * What an e-mail carries of the SolistaShop mark (ticket #350), for its
 * reader: every builder asks here, so the shop's switch (`brand.poweredBy`)
 * is read in one place. `origin` is the shop's, the images' domain.
 */
export function emailBrand(audience: EmailBrand['audience'], origin: string): EmailBrand {
  return { audience, origin, poweredBy: getConfig().brand.poweredBy };
}
