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

  it('names SolistaShop in the admin footer', () => {
    expect(fr['admin.shell.footer.version']).toBe('SolistaShop v{version}');
  });
});
