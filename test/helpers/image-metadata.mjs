/**
 * Photos as a phone writes them, and broken ones, for ticket #291.
 *
 * The three bases are real files a browser draws — 16×8, red then blue,
 * encoded by Chromium's canvas, the JPEG and the WebP with the sRGB profile it
 * embeds — so a test can tell a photo still opens, and which way up it stands.
 * The builders then put into them what a camera does: an Exif block with an
 * orientation and a GPS position, XMP that repeats the position, IPTC with a
 * place name, a comment, a Multi-Picture index and a second picture after the
 * end of the first; in a PNG the `eXIf`, XMP and text chunks; in a WebP the
 * `EXIF` and `XMP ` chunks with their `VP8X` flags.
 *
 * Shared by the unit suite beside `stripImageMetadata()`, by the catalogue
 * suite that pins its two copies together, and by the integration suite that
 * sends them through the routes: the same bytes everywhere.
 */
import { crc32 } from 'node:zlib';

const decode = (base64) => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
const ascii = (text) => [...text].map((c) => c.charCodeAt(0));
const concat = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
};
const u16be = (n) => [(n >>> 8) & 0xff, n & 0xff];
const u32be = (n) => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
const u16le = (n) => [n & 0xff, (n >>> 8) & 0xff];
const u32le = (n) => [n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff];

/** 16×8 baseline JPEG, red then blue: JFIF, then the sRGB profile (APP2 ICC). */
export const JPEG_16X8 = decode(
  '/9j/4AAQSkZJRgABAQAAAQABAAD/4gHYSUNDX1BST0ZJTEUAAQEAAAHIAAAAAAQwAABtbnRyUkdCIFhZWiAH4AABAAEAAAAAAABhY3NwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAA9tYAAQAAAADTLQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAlkZXNjAAAA8AAAACRyWFlaAAABFAAAABRnWFlaAAABKAAAABRiWFlaAAABPAAAABR3dHB0AAABUAAAABRyVFJDAAABZAAAAChnVFJDAAABZAAAAChiVFJDAAABZAAAAChjcHJ0AAABjAAAADxtbHVjAAAAAAAAAAEAAAAMZW5VUwAAAAgAAAAcAHMAUgBHAEJYWVogAAAAAAAAb6IAADj1AAADkFhZWiAAAAAAAABimQAAt4UAABjaWFlaIAAAAAAAACSgAAAPhAAAts9YWVogAAAAAAAA9tYAAQAAAADTLXBhcmEAAAAAAAQAAAACZmYAAPKnAAANWQAAE9AAAApbAAAAAAAAAABtbHVjAAAAAAAAAAEAAAAMZW5VUwAAACAAAAAcAEcAbwBvAGcAbABlACAASQBuAGMALgAgADIAMAAxADb/2wBDABALDA4MChAODQ4SERATGCgaGBYWGDEjJR0oOjM9PDkzODdASFxOQERXRTc4UG1RV19iZ2hnPk1xeXBkeFxlZ2P/2wBDARESEhgVGC8aGi9jQjhCY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2P/wAARCAAIABADASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAX/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAABf/EABkRAAIDAQAAAAAAAAAAAAAAAAAFQoHBQ//aAAwDAQACEQMRAD8AgJQEUPStFnULw//Z',
);

/** 16×8 PNG, red then blue. */
export const PNG_16X8 = decode(
  'iVBORw0KGgoAAAANSUhEUgAAABAAAAAICAYAAADwdn+XAAAAJ0lEQVR4AeyQoQ0AAAyDSP9/sbd0H9RMzIwEi0CGNMFpiiUfgPsHAwAA//9JC4ACAAAABklEQVQDAK24HdHMlotAAAAAAElFTkSuQmCC',
);

/** 16×8 lossy WebP, red then blue: VP8X, the sRGB profile (ICCP), VP8. */
export const WEBP_16X8 = decode(
  'UklGRhwCAABXRUJQVlA4WAoAAAAgAAAADwAABwAASUNDUMgBAAAAAAHIAAAAAAQwAABtbnRyUkdCIFhZWiAH4AABAAEAAAAAAABhY3NwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAA9tYAAQAAAADTLQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAlkZXNjAAAA8AAAACRyWFlaAAABFAAAABRnWFlaAAABKAAAABRiWFlaAAABPAAAABR3dHB0AAABUAAAABRyVFJDAAABZAAAAChnVFJDAAABZAAAAChiVFJDAAABZAAAAChjcHJ0AAABjAAAADxtbHVjAAAAAAAAAAEAAAAMZW5VUwAAAAgAAAAcAHMAUgBHAEJYWVogAAAAAAAAb6IAADj1AAADkFhZWiAAAAAAAABimQAAt4UAABjaWFlaIAAAAAAAACSgAAAPhAAAts9YWVogAAAAAAAA9tYAAQAAAADTLXBhcmEAAAAAAAQAAAACZmYAAPKnAAANWQAAE9AAAApbAAAAAAAAAABtbHVjAAAAAAAAAAEAAAAMZW5VUwAAACAAAAAcAEcAbwBvAGcAbABlACAASQBuAGMALgAgADIAMAAxADZWUDggLgAAAHABAJ0BKhAACAACwEwloAJ0AgeAAP7xaP+2X/jf//OA/N78V7/1wG/v/9BwoAA=',
);

/** Words that only the metadata carries: none may survive the cleaning. */
export const PLACE = 'Atelier rue des Lilas';
export const COMMENT = 'Prise au salon';
export const TELLTALES = ['GPSLatitude', 'Photoshop 3.0', 'http://ns.adobe.com/xap/1.0/', PLACE, COMMENT, 'MPF', 'PhoneMaker'];

/**
 * A TIFF block as a phone writes it: the maker, the orientation, and a GPS
 * block with a latitude and a longitude (47° 13′ N, 1° 33′ W).
 */
export function tiff({ orientation = 6, gps = true, little = true } = {}) {
  const u16 = little ? u16le : u16be;
  const u32 = little ? u32le : u32be;
  const make = [...ascii('PhoneMaker'), 0]; // 11 bytes, stored out of line
  const entries = gps ? 3 : 2;
  const ifd0 = 8;
  const ifd0Size = 2 + entries * 12 + 4;
  const makeAt = ifd0 + ifd0Size;
  const gpsAt = makeAt + make.length + 1; // even
  const gpsEntries = 4;
  const gpsSize = 2 + gpsEntries * 12 + 4;
  const latAt = gpsAt + gpsSize;
  const lonAt = latAt + 24;
  const entry = (tag, type, count, value) => [...u16(tag), ...u16(type), ...u32(count), ...value];
  const short = (n) => [...u16(n), 0, 0];
  const rational = (n, d) => [...u32(n), ...u32(d)];
  const bytes = [
    ...(little ? ascii('II') : ascii('MM')),
    ...u16(42),
    ...u32(ifd0),
    ...u16(entries),
    ...entry(0x010f, 2, make.length, u32(makeAt)),
    ...entry(0x0112, 3, 1, short(orientation)),
    ...(gps ? entry(0x8825, 4, 1, u32(gpsAt)) : []),
    ...u32(0),
    ...make,
    0,
  ];
  if (gps) {
    bytes.push(
      ...u16(gpsEntries),
      ...entry(0x0001, 2, 2, [...ascii('N'), 0, 0, 0]),
      ...entry(0x0002, 5, 3, u32(latAt)),
      ...entry(0x0003, 2, 2, [...ascii('W'), 0, 0, 0]),
      ...entry(0x0004, 5, 3, u32(lonAt)),
      ...u32(0),
      ...rational(47, 1), ...rational(13, 1), ...rational(0, 1),
      ...rational(1, 1), ...rational(33, 1), ...rational(0, 1),
    );
  }
  return Uint8Array.from(bytes);
}

const XMP = `<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:exif="http://ns.adobe.com/exif/1.0/" exif:GPSLatitude="47,13.0N" exif:GPSLongitude="1,33.0W" xmlns:photoshop="http://ns.adobe.com/photoshop/1.0/" photoshop:City="${PLACE}"/></rdf:RDF></x:xmpmeta><?xpacket end="w"?>`;

const segment = (marker, body) => concat(Uint8Array.from([0xff, marker, ...u16be(body.length + 2)]), body);

/** The segments a phone puts before the frame, in a phone's order. */
function phoneSegments({ orientation = 6, gps = true } = {}) {
  const exif = segment(0xe1, concat(Uint8Array.from([...ascii('Exif'), 0, 0]), tiff({ orientation, gps })));
  const xmp = segment(0xe1, Uint8Array.from([...ascii('http://ns.adobe.com/xap/1.0/'), 0, ...ascii(XMP)]));
  // IPTC inside Photoshop's resource block: 8BIM 0x0404, record 2:90 (city).
  const place = ascii(PLACE);
  const iptc = [0x1c, 0x02, 0x5a, ...u16be(place.length), ...place];
  const resource = [...ascii('8BIM'), 0x04, 0x04, 0, 0, ...u32be(iptc.length), ...iptc, ...(iptc.length % 2 ? [0] : [])];
  const app13 = segment(0xed, Uint8Array.from([...ascii('Photoshop 3.0'), 0, ...resource]));
  const mpf = segment(0xe2, Uint8Array.from([...ascii('MPF'), 0, ...ascii('MM'), 0, 42, 0, 0, 0, 8, 0, 0, 0, 0, 0, 0]));
  const comment = segment(0xfe, Uint8Array.from(ascii(COMMENT)));
  return { exif, xmp, app13, mpf, comment };
}

/** Where a JPEG's first segment after APP0 starts. */
const afterApp0 = (jpeg) => 2 + 2 + ((jpeg[4] << 8) | jpeg[5]);

/**
 * The 16×8 JPEG as a phone writes it: Exif (orientation, GPS), XMP, IPTC, a
 * comment and an MPF index before the frame, and a second picture — with its
 * own Exif and position — after the end of the first.
 */
export function phoneJpeg({ orientation = 6, gps = true } = {}) {
  const at = afterApp0(JPEG_16X8);
  const { exif, xmp, app13, mpf, comment } = phoneSegments({ orientation, gps });
  const second = concat(JPEG_16X8.subarray(0, at), exif, JPEG_16X8.subarray(at));
  // The comment after the colour profile, which stays where it was.
  const iccEnd = at + 2 + ((JPEG_16X8[at + 2] << 8) | JPEG_16X8[at + 3]);
  return concat(JPEG_16X8.subarray(0, at), exif, xmp, app13, mpf, JPEG_16X8.subarray(at, iccEnd), comment, JPEG_16X8.subarray(iccEnd), second);
}

/** The same with the Exif block alone, in the given byte order. */
export function exifOnlyJpeg({ orientation = 6, gps = true, little = true } = {}) {
  const at = afterApp0(JPEG_16X8);
  const exif = segment(0xe1, concat(Uint8Array.from([...ascii('Exif'), 0, 0]), tiff({ orientation, gps, little })));
  return concat(JPEG_16X8.subarray(0, at), exif, JPEG_16X8.subarray(at));
}

const chunk = (type, data) => {
  const body = concat(Uint8Array.from(ascii(type)), data);
  return concat(Uint8Array.from(u32be(data.length)), body, Uint8Array.from(u32be(crc32(body))));
};

/** The 16×8 PNG with `eXIf`, XMP in `iTXt`, a `tEXt` comment and `tIME`, after its header. */
export function phonePng() {
  const ihdrEnd = 8 + 12 + 13;
  return concat(
    PNG_16X8.subarray(0, ihdrEnd),
    chunk('eXIf', tiff({ orientation: 6, little: false })),
    chunk('iTXt', Uint8Array.from([...ascii('XML:com.adobe.xmp'), 0, 0, 0, 0, 0, ...ascii(XMP)])),
    chunk('tEXt', Uint8Array.from([...ascii('Comment'), 0, ...ascii(COMMENT)])),
    chunk('tIME', Uint8Array.from([0x07, 0xea, 12, 9, 10, 0, 0])),
    PNG_16X8.subarray(ihdrEnd),
  );
}

const riff = (chunks) => {
  const body = concat(Uint8Array.from(ascii('WEBP')), ...chunks);
  return concat(Uint8Array.from(ascii('RIFF')), Uint8Array.from(u32le(body.length)), body);
};
const webpChunk = (type, data) =>
  concat(Uint8Array.from(ascii(type)), Uint8Array.from(u32le(data.length)), data, data.length % 2 ? Uint8Array.of(0) : new Uint8Array(0));

/** The WebP's chunks after its RIFF header, as they are. */
function webpChunks(webp) {
  const chunks = [];
  for (let i = 12; i < webp.length; ) {
    const size = webp[i + 4] | (webp[i + 5] << 8) | (webp[i + 6] << 16) | (webp[i + 7] << 24);
    const next = i + 8 + size + (size % 2);
    chunks.push(webp.slice(i, next));
    i = next;
  }
  return chunks;
}

/** The 16×8 WebP with `EXIF` and `XMP ` chunks, their flags set in `VP8X`. */
export function phoneWebp() {
  const [vp8x, ...rest] = webpChunks(WEBP_16X8);
  const flagged = vp8x.slice();
  flagged[8] |= 0x08 | 0x04;
  return riff([
    flagged,
    ...rest,
    webpChunk('EXIF', tiff({ orientation: 6 })),
    webpChunk('XMP ', Uint8Array.from(ascii(XMP))),
  ]);
}

/**
 * Files that cannot be read through: each must be refused, never stored with
 * what it carries.
 */
export function brokenImages() {
  const jpeg = phoneJpeg();
  const firstEnd = jpeg.length - (JPEG_16X8.length + exifSegmentLength());
  const png = phonePng();
  const webp = phoneWebp();
  const badLength = jpeg.slice();
  badLength[afterApp0(JPEG_16X8) + 2] = 0xff; // the Exif segment claims 65 Ko
  const unknownCritical = concat(PNG_16X8.subarray(0, 33), chunk('CgBI', Uint8Array.of(0x50, 0, 0x20, 2)), PNG_16X8.subarray(33));
  const oversizedChunk = webp.slice();
  oversizedChunk.set(u32le(0x7fffffff), 12 + 4);
  return {
    'JPEG cut in its scan': jpeg.slice(0, firstEnd - 20),
    'JPEG cut in its Exif block': jpeg.slice(0, afterApp0(JPEG_16X8) + 30),
    'JPEG whose segment runs past the file': badLength,
    'JPEG with no scan': Uint8Array.of(0xff, 0xd8, 0xff, 0xd9),
    'PNG with no end': png.slice(0, png.length - 12),
    'PNG with an unknown critical chunk': unknownCritical,
    'PNG whose first chunk is not IHDR': concat(PNG_16X8.subarray(0, 8), PNG_16X8.subarray(33)),
    'WebP cut short': webp.slice(0, webp.length - 40),
    'WebP whose chunk runs past the file': oversizedChunk,
  };
}

function exifSegmentLength() {
  return phoneSegments().exif.length;
}

/** The orientation a JPEG's Exif block carries, read independently of the code under test. */
export function jpegOrientation(jpeg) {
  for (let i = 2; i + 4 < jpeg.length; ) {
    if (jpeg[i] !== 0xff) return null;
    const marker = jpeg[i + 1];
    const length = (jpeg[i + 2] << 8) | jpeg[i + 3];
    if (marker === 0xda) return null;
    if (marker === 0xe1 && String.fromCharCode(...jpeg.subarray(i + 4, i + 8)) === 'Exif') {
      const t = i + 10;
      const little = jpeg[t] === 0x49;
      const u16 = (at) => (little ? jpeg[at] | (jpeg[at + 1] << 8) : (jpeg[at] << 8) | jpeg[at + 1]);
      const u32 = (at) => (little ? u16(at) | (u16(at + 2) << 16) : (u16(at) << 16) | u16(at + 2));
      const ifd = t + u32(t + 4);
      for (let k = 0; k < u16(ifd); k++) {
        const e = ifd + 2 + 12 * k;
        if (u16(e) === 0x0112) return u16(e + 8);
      }
      return null;
    }
    i += 2 + length;
  }
  return null;
}

/** Whether `needle` appears anywhere in `bytes`, as text. */
export function containsText(bytes, needle) {
  return Buffer.from(bytes).includes(Buffer.from(needle, 'latin1'));
}
