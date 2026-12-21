import { describe, expect, it } from 'vitest';
import logo from './logo.svg?raw';
import { inlineMark } from './mark.ts';

describe('inlineMark', () => {
  const svg = inlineMark(logo, { label: 'SolistaShop', height: 26, className: 'mx-auto block' });

  it('draws the letters in the page’s ink and keeps the dot terra cotta', () => {
    expect(logo).toMatch(/fill="#1B2433"/);
    expect(svg).not.toMatch(/#1B2433/i);
    expect(svg).toMatch(/fill="currentColor"/);
    expect(svg).toMatch(/fill="#C4693E"/);
  });

  it('is one element named for a screen reader, without what describes the file', () => {
    expect(svg.startsWith('<svg ')).toBe(true);
    expect(svg.endsWith('</svg>')).toBe(true);
    expect(svg.match(/<svg\b/g)).toHaveLength(1);
    expect(svg).toContain('role="img" aria-label="SolistaShop"');
    expect(svg).not.toMatch(/<title>|<metadata>|c2pa/);
    expect(svg).toContain('class="mx-auto block"');
  });

  it('keeps the logo’s proportions at the height asked', () => {
    const [, , width, height] = /viewBox="([^"]+)"/.exec(logo)![1].split(' ').map(Number);
    expect(svg).toContain(`width="${Math.round((26 * width) / height)}" height="26"`);
  });

  it('escapes what it writes in an attribute', () => {
    const odd = inlineMark(logo, { label: 'a"<b>&', height: 10, className: '" onload="x' });
    expect(odd).toContain('aria-label="a&quot;&lt;b>&amp;"');
    expect(odd).not.toContain('" onload="x"');
  });

  it('draws nothing from a file it cannot read', () => {
    expect(inlineMark('not an svg', { label: 'x', height: 10 })).toBe('');
    expect(inlineMark('<svg><path/></svg>', { label: 'x', height: 10 })).toBe('');
  });
});
