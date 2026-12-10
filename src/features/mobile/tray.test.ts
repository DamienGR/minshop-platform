import { describe, expect, it } from 'vitest';
import { TRAY_LIMIT, addToTray, parseTray, removeFromTray, serializeTray, withoutKeys, type TrayPhoto } from './tray';

const photo = (n: number): TrayPhoto => ({
  id: `med_${String(n).padStart(10, '0')}`,
  key: `media/photo-${n}.jpg`,
  url: `/images/media/photo-${n}.jpg`,
  name: `IMG_${n}.jpg`,
});

describe('the tray kept on the phone', () => {
  it('reads back what it wrote', () => {
    const tray = [photo(1), photo(2)];
    expect(parseTray(serializeTray(tray))).toEqual(tray);
  });

  it('starts empty from nothing, or from what is not a list', () => {
    for (const raw of [null, undefined, '', 'pas du json', '{}', '"texte"', '42']) {
      expect(parseTray(raw)).toEqual([]);
    }
  });

  it('drops an entry that is not a library photo, never sends it', () => {
    const raw = JSON.stringify([
      photo(1),
      { ...photo(2), id: 'prod_0000000002' },
      { ...photo(3), url: 'javascript:alert(1)' },
      { ...photo(4), url: '//evil.example/x.jpg' },
      { ...photo(5), key: '../secrets' },
      { ...photo(6), url: 'http://plain.example/x.jpg' },
      { ...photo(7), url: 'https://images.boutique.fr/media/photo-7.jpg' },
      'texte',
      null,
    ]);
    expect(parseTray(raw).map((p) => p.id)).toEqual([photo(1).id, photo(7).id]);
  });

  it('keeps each photo once, and the most recent within its bound', () => {
    expect(parseTray(JSON.stringify([photo(1), photo(1), photo(2)])).map((p) => p.id)).toEqual([photo(1).id, photo(2).id]);
    let tray: TrayPhoto[] = [];
    for (let n = 1; n <= TRAY_LIMIT + 5; n++) tray = addToTray(tray, photo(n));
    expect(tray).toHaveLength(TRAY_LIMIT);
    expect(tray[0]!.id).toBe(photo(6).id);
    expect(addToTray([photo(1), photo(2)], photo(1)).map((p) => p.id)).toEqual([photo(2).id, photo(1).id]);
  });

  it('lets a photo go when it is abandoned, or when a product’s gallery holds it', () => {
    const tray = [photo(1), photo(2), photo(3)];
    expect(removeFromTray(tray, photo(2).id)).toEqual([photo(1), photo(3)]);
    expect(withoutKeys(tray, [photo(1).key, photo(3).key, 'media/other.jpg'])).toEqual([photo(2)]);
  });
});
