/**
 * The images a catalogue row points at: found, judged, and named.
 *
 * Three decisions live here.
 *
 * **The declared extension is not evidence.** A row says `photo.png`; what the
 * store will serve is whatever the bytes are. The check is therefore on the
 * header bytes, and a file whose extension disagrees with its content is
 * refused rather than corrected — a `.png` that is really an SVG is the one case
 * where "helpfully" trusting the content would store a script-execution vector
 * on the store's own origin (see the ALLOWED list in features/media/upload.ts,
 * where SVG is deliberately absent for that reason).
 *
 * **The key is derived from the content, not from chance.** The admin's uploads
 * get a random key because two uploads of the same photo are two deliberate
 * acts. An import is the opposite: it runs again after a network failure, after
 * a corrected price, after nothing at all, and each run sees the same files. A
 * key that is the hash of the bytes makes the second run recognise what the
 * first one wrote — idempotence and resumption fall out of the naming rather
 * than out of a bookkeeping table that could itself be interrupted. It also
 * keeps the immutability promise `/images/*` makes: identical key, identical
 * bytes, forever.
 *
 * **Twenty hex characters, and not more.** Cloudflare's observability pipeline
 * redacts any run of 32+ hex digits in a request URL, so a full SHA-256 in the
 * key would turn every image request into `GET /images/media/REDACTED.webp`.
 * The constraint is documented at `mediaKeyFor()` in features/media/upload.ts;
 * this is the same budget spent on a prefix of the digest instead of on random
 * bytes. 80 bits over a catalogue of hundreds of files is not a collision risk.
 */
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';

/** Mirrors the ALLOWED map in src/features/media/upload.ts. SVG is absent on
 *  purpose: uploads are served from the store's own origin. */
export const ALLOWED_TYPES = new Map([
  ['image/jpeg', 'jpg'],
  ['image/png', 'png'],
  ['image/webp', 'webp'],
  ['image/gif', 'gif'],
]);

/** Same budget as an admin upload — one limit, or a merchant discovers two. */
export const MAX_BYTES = 5 * 1024 * 1024;

/**
 * The type the BYTES say it is, or null.
 *
 * Only the four the store accepts are recognised. Anything else — an SVG, a
 * PDF, an HTML page a browser saved with an image extension — comes back null
 * and is refused by name rather than by a fallback, so the message can say what
 * was actually found.
 */
export function sniffType(bytes) {
  const at = (offset, signature) =>
    bytes.length >= offset + signature.length && signature.every((value, index) => bytes[offset + index] === value);

  if (at(0, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (at(0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (at(0, [0x47, 0x49, 0x46, 0x38])) return 'image/gif';
  if (at(0, [0x52, 0x49, 0x46, 0x46]) && at(8, [0x57, 0x45, 0x42, 0x50])) return 'image/webp';
  return null;
}

/** What the file is called, for the message that says the two disagree. */
function extensionOf(path) {
  const name = path.slice(path.lastIndexOf('/') + 1);
  const dot = name.lastIndexOf('.');
  return dot === -1 ? '' : name.slice(dot + 1).toLowerCase();
}

/** The extensions a given type may legitimately wear. */
const EXTENSIONS = new Map([
  ['image/jpeg', ['jpg', 'jpeg']],
  ['image/png', ['png']],
  ['image/webp', ['webp']],
  ['image/gif', ['gif']],
]);

/**
 * Content-addressed object key. Same bytes anywhere, same key everywhere.
 *
 * @param {Buffer|Uint8Array} bytes
 * @param {string} type one of ALLOWED_TYPES
 */
export function mediaKeyFor(bytes, type) {
  const digest = createHash('sha256').update(bytes).digest('hex').slice(0, 20);
  return `media/${digest}.${ALLOWED_TYPES.get(type) ?? 'bin'}`;
}

/**
 * Resolve, read and judge one image referenced by the catalogue.
 *
 * Paths are relative to the CSV's own directory, and may not climb out of it: a
 * catalogue is a self-contained bundle the merchant hands over, and a row
 * reading `../../.ssh/id_rsa` is not a mistake worth being tolerant about. The
 * refusal is on the RESOLVED path, so `photos/../../secret.png` is caught too.
 *
 * @param {string} path as written in the row
 * @param {{ root: string }} options the directory the CSV sits in
 * @returns {{ ok: true, media: object }|{ ok: false, error: string, hint?: string }}
 */
export function readCatalogImage(path, { root }) {
  if (isAbsolute(path)) {
    return { ok: false, error: `« ${path} » est un chemin absolu.`, hint: 'Les images se désignent relativement au CSV, pour que le dossier reste transportable.' };
  }
  const full = resolve(root, path);
  const inside = relative(root, full);
  if (inside.startsWith('..')) {
    return { ok: false, error: `« ${path} » sort du dossier du catalogue.`, hint: 'Un catalogue est un dossier autonome : déplacez l\'image à l\'intérieur.' };
  }

  let stats;
  try {
    stats = statSync(full);
  } catch {
    return { ok: false, error: `image introuvable : « ${path} ».`, hint: `Cherchée dans ${root}.` };
  }
  if (!stats.isFile()) return { ok: false, error: `« ${path} » n'est pas un fichier.` };
  if (stats.size === 0) return { ok: false, error: `« ${path} » est vide.` };
  if (stats.size > MAX_BYTES) {
    const megabytes = (stats.size / (1024 * 1024)).toFixed(1);
    return {
      ok: false,
      error: `« ${path} » pèse ${megabytes} Mo ; la limite est de ${MAX_BYTES / (1024 * 1024)} Mo.`,
      hint: 'Même limite que le téléversement depuis l\'administration : deux limites différentes pour un même magasin est une surprise garantie.',
    };
  }

  const bytes = readFileSync(full);
  const type = sniffType(bytes);
  if (!type) {
    return {
      ok: false,
      error: `« ${path} » n'est pas une image JPEG, PNG, WebP ou GIF.`,
      hint: 'Le type est lu dans les octets, pas dans l\'extension. Le SVG est refusé : il s\'exécuterait sur le domaine de la boutique.',
    };
  }
  const extension = extensionOf(path);
  if (extension && !(EXTENSIONS.get(type) ?? []).includes(extension)) {
    return {
      ok: false,
      error: `« ${path} » s'annonce en .${extension} et contient du ${type}.`,
      hint: 'Renommez le fichier d\'après son contenu réel. L\'import ne corrige pas l\'écart de lui-même : un fichier dont le nom ment sur le contenu est le cas où deviner est le plus coûteux.',
    };
  }

  // The store keeps the photo without its metadata (ticket #291): the GPS
  // position a phone writes in it would be published with it. A file that
  // cannot be read through is refused, as the admin refuses it.
  const stripped = stripImageMetadata(bytes);
  if (!stripped) {
    return {
      ok: false,
      error: `« ${path} » ne se lit pas jusqu'au bout : fichier tronqué ou abîmé.`,
      hint: 'La boutique retire de chaque photo ses métadonnées, position GPS comprise, et refuse celle qu\'elle ne peut pas lire en entier. Exportez-la de nouveau depuis le téléphone ou le logiciel de retouche.',
    };
  }

  return {
    ok: true,
    media: {
      path,
      absolutePath: full,
      // The hash of the bytes RECEIVED, before cleaning: a catalogue imported
      // before the cleaning existed names its photos by that hash, so a new run
      // still recognises them and sends nothing. The cleaning is deterministic,
      // so one key still means one content.
      key: mediaKeyFor(bytes, type),
      // What is sent: the cleaned bytes (`putObject()` in store.mjs).
      bytes: stripped.bytes,
      mime_type: type,
      size_bytes: stripped.bytes.length,
      original_name: path.slice(path.lastIndexOf('/') + 1),
      dimensions: readImageDimensions(stripped.bytes),
    },
  };
}

/**
 * Resolve every image the catalogue references, once per distinct path.
 *
 * Kept separate from the planner so the planner stays pure: it compares two
 * descriptions of a catalogue and never touches a disk. This is the only place
 * that reads image bytes, and it reads each file once however many products
 * point at it — a photo shared by ten rows is one hash, not ten.
 *
 * @param {object[]} products from buildCatalogue
 * @param {{ root: string }} options directory the CSV sits in
 * @returns {{ products: object[], issues: object[] }} products carrying `media`
 */
export function resolveCatalogueImages(products, { root }) {
  const cache = new Map();
  const issues = [];
  const resolved = [];

  for (const product of products) {
    const media = [];
    let failed = false;
    for (const image of product.images) {
      if (!cache.has(image.path)) cache.set(image.path, readCatalogImage(image.path, { root }));
      const result = cache.get(image.path);
      if (!result.ok) {
        issues.push({ line: image.line, column: 'images', message: result.error, hint: result.hint ?? null });
        failed = true;
        continue;
      }
      media.push(result.media);
    }
    // A product whose images cannot be read is not importable "without its
    // photos": the gallery is part of what the row describes, and importing the
    // text alone would look like a success and read as a broken page.
    if (failed) continue;
    resolved.push({ ...product, media });
  }

  return { products: resolved, issues };
}

/**
 * Pixel dimensions from the header bytes.
 *
 * A second copy of `src/features/media/dimensions.ts`, for the same reason as
 * slugify(): that one is TypeScript inside the Worker bundle, this one runs in a
 * CLI with no build step. Both are pinned against each other over a corpus of
 * generated images in test/scripts/catalog.test.mjs. Tolerant by design —
 * anything unrecognised returns null, because a missing dimension costs a layout
 * shift where a thrown error would cost the import.
 */
export function readImageDimensions(bytes) {
  return png(bytes) ?? gif(bytes) ?? webp(bytes) ?? jpeg(bytes);
}

const u16be = (b, i) => (b[i] << 8) | b[i + 1];
const u32be = (b, i) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
const u16le = (b, i) => b[i] | (b[i + 1] << 8);
const u24le = (b, i) => b[i] | (b[i + 1] << 8) | (b[i + 2] << 16);
const matches = (b, offset, signature) =>
  b.length >= offset + signature.length && signature.every((value, index) => b[offset + index] === value);

function png(b) {
  if (!matches(b, 0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return null;
  if (b.length < 24) return null;
  return valid(u32be(b, 16), u32be(b, 20));
}

function gif(b) {
  if (!matches(b, 0, [0x47, 0x49, 0x46])) return null;
  if (b.length < 10) return null;
  return valid(u16le(b, 6), u16le(b, 8));
}

function webp(b) {
  if (!matches(b, 0, [0x52, 0x49, 0x46, 0x46]) || !matches(b, 8, [0x57, 0x45, 0x42, 0x50])) return null;
  const chunk = String.fromCharCode(b[12], b[13], b[14], b[15]);

  if (chunk === 'VP8 ' && b.length >= 30) {
    if (!matches(b, 23, [0x9d, 0x01, 0x2a])) return null;
    return valid(u16le(b, 26) & 0x3fff, u16le(b, 28) & 0x3fff);
  }
  if (chunk === 'VP8L' && b.length >= 25) {
    if (b[20] !== 0x2f) return null;
    const bits = u32be(b, 21);
    const packed = ((bits >>> 24) & 0xff) | (((bits >>> 16) & 0xff) << 8) |
      (((bits >>> 8) & 0xff) << 16) | ((bits & 0xff) << 24);
    return valid((packed & 0x3fff) + 1, ((packed >>> 14) & 0x3fff) + 1);
  }
  if (chunk === 'VP8X' && b.length >= 30) {
    return valid(u24le(b, 24) + 1, u24le(b, 27) + 1);
  }
  return null;
}

function jpeg(b) {
  if (!matches(b, 0, [0xff, 0xd8])) return null;
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) {
      i += 1;
      continue;
    }
    const marker = b[i + 1];
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      i += 2;
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) return null;
    const length = u16be(b, i + 2);
    if (length < 2) return null;
    const isFrameHeader = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isFrameHeader) {
      if (i + 9 >= b.length) return null;
      return valid(u16be(b, i + 7), u16be(b, i + 5));
    }
    i += 2 + length;
  }
  return null;
}

function valid(width, height) {
  const sane = (n) => Number.isInteger(n) && n > 0 && n <= 65535;
  return sane(width) && sane(height) ? { width, height } : null;
}

/**
 * A photo's metadata, taken out before the store keeps it (ticket #291).
 *
 * A second copy of `src/features/media/metadata.ts`, for the same reason as
 * readImageDimensions(): that one is TypeScript inside the Worker bundle, this
 * one runs in a CLI with no build step. The reasoning lives there; both are
 * held to the same output over a shared corpus in test/scripts/catalog.test.mjs
 * (invariant 14). Change one, change the other.
 *
 * @param {Uint8Array} bytes
 * @returns {{ bytes: Uint8Array, changed: boolean, location: boolean } | null}
 */
export function stripImageMetadata(bytes) {
  switch (sniffType(bytes)) {
    case 'image/jpeg':
      return stripJpeg(bytes);
    case 'image/png':
      return stripPng(bytes);
    case 'image/webp':
      return stripWebp(bytes);
    case 'image/gif':
      return { bytes, changed: false, location: false };
    default:
      return null;
  }
}

function assemble(input, pieces) {
  let length = 0;
  for (const piece of pieces) length += piece instanceof Uint8Array ? piece.length : piece[1] - piece[0];
  const out = new Uint8Array(length);
  let at = 0;
  for (const piece of pieces) {
    const part = piece instanceof Uint8Array ? piece : input.subarray(piece[0], piece[1]);
    out.set(part, at);
    at += part.length;
  }
  return out;
}

const asciiBytes = (text) => [...text].map((c) => c.charCodeAt(0));

const startsWithAt = (b, at, end, signature) =>
  at + signature.length <= end && signature.every((value, index) => b[at + index] === value);

const GPS_WORDS = [asciiBytes('GPSLatitude'), asciiBytes('GPSLongitude')];

function namesPosition(b, start, end) {
  const text = b.subarray(start, end);
  for (let i = text.indexOf(0x47); i !== -1; i = text.indexOf(0x47, i + 1)) {
    if (GPS_WORDS.some((word) => startsWithAt(text, i, text.length, word))) return true;
  }
  return false;
}

function readTiff(b, start, end) {
  const none = { orientation: null, location: false };
  if (end - start < 8) return none;
  const little = b[start] === 0x49 && b[start + 1] === 0x49;
  const big = b[start] === 0x4d && b[start + 1] === 0x4d;
  if (!little && !big) return none;
  const u16 = (at) => (little ? b[at] | (b[at + 1] << 8) : (b[at] << 8) | b[at + 1]);
  const u32 = (at) =>
    (little
      ? b[at] | (b[at + 1] << 8) | (b[at + 2] << 16) | (b[at + 3] << 24)
      : (b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0;
  if (u16(start + 2) !== 42) return none;

  const entries = (offset) => {
    const at = start + offset;
    if (offset < 8 || at + 2 > end) return [];
    const found = [];
    const count = u16(at);
    for (let k = 0; k < count && at + 2 + 12 * (k + 1) <= end; k++) found.push(at + 2 + 12 * k);
    return found;
  };

  let orientation = null;
  let location = false;
  for (const entry of entries(u32(start + 4))) {
    const tag = u16(entry);
    if (tag === 0x0112 && u16(entry + 2) === 3) {
      const value = u16(entry + 8);
      if (value >= 1 && value <= 8) orientation = value;
    } else if (tag === 0x8825) {
      location = entries(u32(entry + 8)).some((gps) => u16(gps) === 0x0002 || u16(gps) === 0x0004);
    }
  }
  return { orientation, location };
}

const EXIF_ID = [...asciiBytes('Exif'), 0, 0];
const JFIF_ID = [...asciiBytes('JFIF'), 0];
const ICC_ID = [...asciiBytes('ICC_PROFILE'), 0];
const ADOBE_ID = asciiBytes('Adobe');

function keepsJpegSegment(b, marker, start, end) {
  if (marker === 0xe0) return startsWithAt(b, start, end, JFIF_ID);
  if (marker === 0xe2) return startsWithAt(b, start, end, ICC_ID);
  if (marker === 0xee) return startsWithAt(b, start, end, ADOBE_ID);
  return false;
}

export function minimalExif(orientation) {
  return Uint8Array.from([
    0xff, 0xe1, 0x00, 0x22,
    ...EXIF_ID,
    0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08,
    0x00, 0x01,
    0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, orientation, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00,
  ]);
}

const sameBytes = (b, start, end, other) =>
  end - start === other.length && other.every((value, index) => b[start + index] === value);

function stripJpeg(b) {
  const pieces = [[0, 2]];
  let changed = false;
  let location = false;
  let orientation = null;
  let exifSlot = -1;
  let firstExif = null;
  let sawScan = false;
  let i = 2;

  for (;;) {
    if (i >= b.length) return null;
    if (b[i] !== 0xff) {
      const next = b.indexOf(0xff, i);
      if (next === -1) return null;
      changed = true;
      i = next;
      continue;
    }
    if (i + 1 >= b.length) return null;
    const marker = b[i + 1];
    if (marker === 0xff) {
      changed = true;
      i += 1;
      continue;
    }
    if (marker === 0xd9) {
      if (!sawScan) return null;
      pieces.push([i, i + 2]);
      if (i + 2 < b.length) changed = true;
      break;
    }
    if (marker === 0x00 || marker === 0xd8) return null;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      pieces.push([i, i + 2]);
      i += 2;
      continue;
    }
    if (i + 4 > b.length) return null;
    const end = i + 2 + ((b[i + 2] << 8) | b[i + 3]);
    if (end < i + 4 || end > b.length) return null;

    const isApplication = (marker >= 0xe0 && marker <= 0xef) || marker === 0xfe;
    if (isApplication && !keepsJpegSegment(b, marker, i + 4, end)) {
      if (marker === 0xe1 && startsWithAt(b, i + 4, end, EXIF_ID)) {
        const tiff = readTiff(b, i + 4 + EXIF_ID.length, end);
        orientation ??= tiff.orientation;
        location ||= tiff.location;
        if (exifSlot === -1) {
          exifSlot = pieces.length;
          pieces.push(new Uint8Array(0));
          firstExif = [i, end];
        } else {
          changed = true;
        }
      } else {
        if (marker === 0xe1) location ||= namesPosition(b, i + 4, end);
        changed = true;
      }
      i = end;
      continue;
    }

    pieces.push([i, end]);
    i = end;
    if (marker === 0xda) {
      sawScan = true;
      let j = i;
      for (;;) {
        const k = b.indexOf(0xff, j);
        if (k === -1 || k + 1 >= b.length) return null;
        const next = b[k + 1];
        if (next === 0x00 || (next >= 0xd0 && next <= 0xd7)) {
          j = k + 2;
        } else if (next === 0xff) {
          j = k + 1;
        } else {
          pieces.push([i, k]);
          i = k;
          break;
        }
      }
    }
  }

  if (exifSlot !== -1 && firstExif) {
    const replacement = orientation !== null && orientation !== 1 ? minimalExif(orientation) : new Uint8Array(0);
    pieces[exifSlot] = replacement;
    if (!sameBytes(b, firstExif[0], firstExif[1], replacement)) changed = true;
  }
  return changed ? { bytes: assemble(b, pieces), changed, location } : { bytes: b, changed: false, location: false };
}

const PNG_KEPT = new Set([
  'IHDR', 'PLTE', 'IDAT', 'IEND',
  'tRNS', 'gAMA', 'cHRM', 'sRGB', 'iCCP', 'cICP', 'mDCV', 'cLLI', 'sBIT', 'bKGD', 'pHYs', 'hIST', 'sPLT',
  'acTL', 'fcTL', 'fdAT',
]);

const isLetter = (c) => (c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a);

function stripPng(b) {
  const pieces = [[0, 8]];
  let changed = false;
  let location = false;
  let sawData = false;
  let i = 8;

  for (;;) {
    if (i + 12 > b.length) return null;
    const length = ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
    if (![4, 5, 6, 7].every((k) => isLetter(b[i + k]))) return null;
    const type = String.fromCharCode(b[i + 4], b[i + 5], b[i + 6], b[i + 7]);
    const end = i + 12 + length;
    if (end > b.length) return null;
    if (i === 8 && type !== 'IHDR') return null;

    if (PNG_KEPT.has(type)) {
      pieces.push([i, end]);
      if (type === 'IDAT') sawData = true;
    } else if (type.charCodeAt(0) < 0x61) {
      return null;
    } else {
      if (type === 'eXIf') location ||= readTiff(b, i + 8, i + 8 + length).location;
      else if (type === 'iTXt' || type === 'tEXt') location ||= namesPosition(b, i + 8, i + 8 + length);
      changed = true;
    }
    i = end;
    if (type === 'IEND') {
      if (!sawData) return null;
      if (i < b.length) changed = true;
      break;
    }
  }
  return changed ? { bytes: assemble(b, pieces), changed, location } : { bytes: b, changed: false, location: false };
}

const WEBP_KEPT = new Set(['VP8 ', 'VP8L', 'VP8X', 'ALPH', 'ANIM', 'ANMF', 'ICCP']);
const VP8X_EXIF = 0x08;
const VP8X_XMP = 0x04;

const u32leAt = (b, at) => (b[at] | (b[at + 1] << 8) | (b[at + 2] << 16) | (b[at + 3] << 24)) >>> 0;

function stripWebp(b) {
  if (b.length < 20) return null;
  const end = 8 + u32leAt(b, 4);
  if (end > b.length || end < 20) return null;
  const pieces = [];
  let changed = end < b.length;
  let location = false;
  let i = 12;

  while (i < end) {
    if (i + 8 > end) return null;
    const type = String.fromCharCode(b[i], b[i + 1], b[i + 2], b[i + 3]);
    const size = u32leAt(b, i + 4);
    const dataEnd = i + 8 + size;
    if (dataEnd > end) return null;
    const next = Math.min(dataEnd + (size & 1), end);
    if (i === 12 && type !== 'VP8 ' && type !== 'VP8L' && type !== 'VP8X') return null;

    if (type === 'VP8X') {
      if (size < 10) return null;
      const flags = b[i + 8];
      const cleared = flags & ~(VP8X_EXIF | VP8X_XMP);
      if (cleared === flags) {
        pieces.push([i, next]);
      } else {
        const chunk = b.slice(i, next);
        chunk[8] = cleared;
        pieces.push(chunk);
        changed = true;
      }
    } else if (WEBP_KEPT.has(type)) {
      pieces.push([i, next]);
    } else {
      if (type === 'EXIF') {
        const body = startsWithAt(b, i + 8, dataEnd, EXIF_ID) ? i + 8 + EXIF_ID.length : i + 8;
        location ||= readTiff(b, body, dataEnd).location;
      } else if (type === 'XMP ') {
        location ||= namesPosition(b, i + 8, dataEnd);
      }
      changed = true;
    }
    i = next;
  }

  if (!changed) return { bytes: b, changed: false, location: false };
  let length = 4;
  for (const piece of pieces) length += piece instanceof Uint8Array ? piece.length : piece[1] - piece[0];
  const header = Uint8Array.from([
    ...asciiBytes('RIFF'),
    length & 0xff, (length >>> 8) & 0xff, (length >>> 16) & 0xff, (length >>> 24) & 0xff,
    ...asciiBytes('WEBP'),
  ]);
  return { bytes: assemble(b, [header, ...pieces]), changed, location };
}

/**
 * The delivery budget an imported image is judged against.
 *
 * NOT a resize. Nothing in a dependency-free CLI can re-encode a JPEG, and the
 * store does not need it to: `features/products/image.ts` already serves every
 * catalogue image through `fit=scale-down,format=auto` at four widths, so an
 * oversized original costs storage and the first transform, not bandwidth on
 * every page view. What the import owes the merchant is therefore the WARNING —
 * this photo is far larger than anything the store will ever serve — rather than
 * a silent re-encode that would change the bytes their key was derived from.
 */
export const DELIVERY_MAX_WIDTH = 2048;

export function oversizedForDelivery(media) {
  return Boolean(media.dimensions && media.dimensions.width > DELIVERY_MAX_WIDTH);
}
