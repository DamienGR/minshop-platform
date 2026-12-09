import { describe, expect, it } from 'vitest';
import { minimalExif, stripImageMetadata } from './metadata';
import { readImageDimensions } from './dimensions';
import { validateUpload } from './upload';
import { REAL_IMAGES, fileOf } from '../../../test/helpers/image-bytes.mjs';
import {
  JPEG_16X8,
  PNG_16X8,
  WEBP_16X8,
  TELLTALES,
  brokenImages,
  containsText,
  exifOnlyJpeg,
  jpegOrientation,
  phoneJpeg,
  phonePng,
  phoneWebp,
} from '../../../test/helpers/image-metadata.mjs';

const strip = (bytes: Uint8Array) => {
  const result = stripImageMetadata(bytes);
  if (!result) throw new Error('refused a file it should read');
  return result;
};

const ICC = 'ICC_PROFILE';

describe('stripImageMetadata — JPEG', () => {
  it('takes out the position, XMP, IPTC, the comment, the MPF index and the picture after the end', () => {
    const phone = phoneJpeg();
    for (const word of TELLTALES) expect(containsText(phone, word), word).toBe(true);
    const { bytes, changed, location } = strip(phone);
    expect(changed).toBe(true);
    expect(location).toBe(true);
    for (const word of TELLTALES) expect(containsText(bytes, word), word).toBe(false);
    // One picture: a single end-of-image marker, at the very end.
    expect([bytes[bytes.length - 2], bytes[bytes.length - 1]]).toEqual([0xff, 0xd9]);
    expect(Buffer.from(bytes).indexOf(Buffer.from([0xff, 0xd9]))).toBe(bytes.length - 2);
  });

  it('keeps the orientation, the colour profile, and every byte that draws the picture', () => {
    const { bytes } = strip(phoneJpeg({ orientation: 6 }));
    expect(jpegOrientation(bytes)).toBe(6);
    expect(containsText(bytes, ICC)).toBe(true);
    expect(readImageDimensions(bytes)).toEqual({ width: 16, height: 8 });
    // The original with the minimal Exif after its JFIF header: nothing else moved.
    const app0End = 4 + ((JPEG_16X8[4] << 8) | JPEG_16X8[5]);
    expect(Buffer.from(bytes)).toEqual(
      Buffer.concat([JPEG_16X8.subarray(0, app0End), minimalExif(6), JPEG_16X8.subarray(app0End)]),
    );
  });

  it('reads the orientation in either byte order, and writes none for an upright photo', () => {
    expect(jpegOrientation(strip(exifOnlyJpeg({ orientation: 8, little: false })).bytes)).toBe(8);
    expect(jpegOrientation(strip(exifOnlyJpeg({ orientation: 3, little: true })).bytes)).toBe(3);
    expect(Buffer.from(strip(exifOnlyJpeg({ orientation: 1 })).bytes)).toEqual(Buffer.from(JPEG_16X8));
  });

  it('says whether a position was taken out', () => {
    expect(strip(exifOnlyJpeg({ gps: true })).location).toBe(true);
    const noPosition = strip(exifOnlyJpeg({ gps: false }));
    expect(noPosition.changed).toBe(true);
    expect(noPosition.location).toBe(false);
  });

  it('leaves a clean photo as it is, the same bytes', () => {
    const clean = strip(JPEG_16X8);
    expect(clean.changed).toBe(false);
    expect(clean.bytes).toBe(JPEG_16X8);
  });

  it('cleans once: a cleaned photo is clean', () => {
    const once = strip(phoneJpeg()).bytes;
    const twice = strip(once);
    expect(twice.changed).toBe(false);
    expect(twice.bytes).toBe(once);
  });
});

describe('stripImageMetadata — PNG and WebP', () => {
  it('takes eXIf, XMP and the text chunks out of a PNG, and keeps what draws it', () => {
    const { bytes, changed, location } = strip(phonePng());
    expect(changed).toBe(true);
    expect(location).toBe(true);
    for (const word of ['eXIf', 'iTXt', 'tEXt', 'tIME', ...TELLTALES]) expect(containsText(bytes, word), word).toBe(false);
    expect(Buffer.from(bytes)).toEqual(Buffer.from(PNG_16X8));
  });

  it('takes EXIF and XMP out of a WebP, clears their flags, keeps the colour profile', () => {
    const { bytes, changed, location } = strip(phoneWebp());
    expect(changed).toBe(true);
    expect(location).toBe(true);
    for (const word of ['EXIF', 'XMP ', ...TELLTALES]) expect(containsText(bytes, word), word).toBe(false);
    expect(containsText(bytes, 'ICCP')).toBe(true);
    expect(Buffer.from(bytes)).toEqual(Buffer.from(WEBP_16X8));
    expect(readImageDimensions(bytes)).toEqual({ width: 16, height: 8 });
  });

  it('leaves the clean ones and every GIF as they are', () => {
    for (const bytes of [PNG_16X8, WEBP_16X8, ...Object.values(REAL_IMAGES)]) {
      const result = strip(bytes);
      expect(result.changed).toBe(false);
      expect(result.bytes).toBe(bytes);
    }
  });
});

describe('a file that cannot be read through', () => {
  it('is refused, never returned with what it carries', () => {
    for (const [what, bytes] of Object.entries(brokenImages())) {
      expect(stripImageMetadata(bytes), what).toBeNull();
    }
  });

  it('is refused at upload, by the same sentence as a wrong type', async () => {
    const wrongType = await validateUpload(fileOf(REAL_IMAGES['image/png'], { type: 'image/jpeg' }));
    expect(wrongType).toMatch(/JPEG|PNG|WebP|GIF/);
    for (const [what, bytes] of Object.entries(brokenImages())) {
      const type = what.startsWith('JPEG') ? 'image/jpeg' : what.startsWith('PNG') ? 'image/png' : 'image/webp';
      expect(await validateUpload(fileOf(bytes, { type })), what).toBe(wrongType);
    }
  });

  it('a phone’s photo is accepted', async () => {
    expect(await validateUpload(fileOf(phoneJpeg(), { type: 'image/jpeg' }))).toBeNull();
    expect(await validateUpload(fileOf(phonePng(), { type: 'image/png' }))).toBeNull();
    expect(await validateUpload(fileOf(phoneWebp(), { type: 'image/webp' }))).toBeNull();
  });
});
