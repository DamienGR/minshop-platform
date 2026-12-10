import { describe, expect, it } from 'vitest';
import { PHOTO_MAX_EDGE, fitWithin, jpegFileName } from './photo';

describe('fitWithin', () => {
  it('brings the longest side down to 2048 px, the other in proportion', () => {
    // A 48-megapixel phone photo, landscape and portrait.
    expect(fitWithin(8064, 6048)).toEqual({ width: 2048, height: 1536 });
    expect(fitWithin(6048, 8064)).toEqual({ width: 1536, height: 2048 });
    expect(fitWithin(4000, 4000)).toEqual({ width: 2048, height: 2048 });
  });

  it('never enlarges a photo already small enough', () => {
    expect(fitWithin(1200, 900)).toEqual({ width: 1200, height: 900 });
    expect(fitWithin(PHOTO_MAX_EDGE, 10)).toEqual({ width: PHOTO_MAX_EDGE, height: 10 });
    expect(fitWithin(16, 8)).toEqual({ width: 16, height: 8 });
  });

  it('keeps a side at one pixel at least, however long the panorama', () => {
    expect(fitWithin(40_000, 10)).toEqual({ width: 2048, height: 1 });
  });

  it('answers null for a photo the browser read no size from', () => {
    for (const [w, h] of [[0, 0], [0, 100], [Number.NaN, 10], [10, Number.POSITIVE_INFINITY], [-5, 10]]) {
      expect(fitWithin(w!, h!)).toBeNull();
    }
  });
});

describe('jpegFileName', () => {
  it('keeps the camera’s name with the extension of what is sent', () => {
    expect(jpegFileName('IMG_2041.HEIC')).toBe('IMG_2041.jpg');
    expect(jpegFileName('photo.jpeg')).toBe('photo.jpg');
    expect(jpegFileName('sans extension')).toBe('sans extension.jpg');
  });

  it('names a photo that came without a name', () => {
    expect(jpegFileName('')).toBe('photo.jpg');
    expect(jpegFileName('.heic')).toBe('photo.jpg');
    expect(jpegFileName('../dossier/x.png')).toBe('..dossierx.jpg');
  });
});
