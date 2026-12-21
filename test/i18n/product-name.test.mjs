import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fr } from '../../src/features/i18n/messages.ts';

// Deliberately .mjs, like admin-language.test.mjs: it reads source files.
//
// The product merchants and their customers see is SolistaShop; minshop stays
// the technical name (repositories, shopctl, packages, resource names, ADRs)
// and the name in the MIT notice of the upstream project. A sentence that
// names "minshop" is the old name leaking back into the screens, so the
// catalog every screen and e-mail draws from, and the admin guide, carry none.

const OLD_NAME = /minshop/i;
const GUIDE_DIR = 'src/features/adminGuide/chapters';

describe('the visible name is SolistaShop, not minshop', () => {
  it('writes no catalog string with the old name', () => {
    const entries = Object.entries(fr);
    // A catalog that stopped loading must fail here, not pass empty.
    expect(entries.length).toBeGreaterThan(500);
    const leaks = entries.filter(([, text]) => OLD_NAME.test(text)).map(([key]) => key);
    expect(leaks).toEqual([]);
  });

  it('writes no admin guide chapter with the old name', () => {
    const chapters = readdirSync(GUIDE_DIR).filter((name) => name.endsWith('.md'));
    expect(chapters).toContain('start.md');
    for (const name of chapters) {
      expect(readFileSync(join(GUIDE_DIR, name), 'utf8'), name).not.toMatch(OLD_NAME);
    }
  });

  it('names SolistaShop in the admin footer, the logo before the version', () => {
    // The logo's name is the image's (ticket #350): the line reads « SolistaShop v… ».
    expect(fr['admin.shell.brand']).toBe('SolistaShop');
    expect(fr['admin.shell.footer.version']).toBe('v{version}');
    const layout = readFileSync('src/layouts/AdminLayout.astro', 'utf8');
    const footer = layout.slice(layout.indexOf('data-admin-footer-version'));
    expect(footer.indexOf("alt={t('admin.shell.brand')}")).toBeGreaterThan(0);
    expect(footer.indexOf("alt={t('admin.shell.brand')}")).toBeLessThan(footer.indexOf("t('admin.shell.footer.version'"));
  });

  it('names SolistaShop in the e-mails’ mention', () => {
    expect(fr['email.brand.iconAlt']).toBe('SolistaShop');
    expect(fr['email.brand.poweredBy']).toBe('Boutique créée avec SolistaShop');
  });
});
