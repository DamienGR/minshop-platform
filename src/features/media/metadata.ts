/**
 * A photo's metadata, taken out before the store keeps it (ticket #291).
 *
 * A phone writes into every photo where it was taken: the GPS position in the
 * Exif block, often again in XMP, sometimes a place name in IPTC. The store
 * served the original as it was uploaded — `/images/*` is public, and in
 * « original » delivery it is the very address the storefront shows — so for
 * a merchant who photographs at home, the position published with each
 * product was their address, read with any common tool.
 *
 * So every photo is rewritten on its way in, segment by segment, without
 * decoding a pixel: what draws the image stays byte for byte, everything that
 * describes the shot goes.
 *
 * - **JPEG**: kept are the frame, tables and scans, the JFIF header (APP0),
 *   the colour profile (APP2 ICC) and Adobe's colour transform (APP14), without
 *   which a CMYK file decodes wrong. The Exif block (APP1) is replaced by one
 *   that carries only the orientation (tag 0x0112), so a portrait shot does not
 *   lie on its side. XMP, IPTC (APP13), comments, the Multi-Picture index
 *   (APP2 MPF) and anything after the end of the image — where phones append
 *   a gain map, a depth map or a video, each with its own Exif — go.
 * - **PNG**: the chunks that draw the image or say how (palette, transparency,
 *   colour space, animation) are kept; `eXIf`, the text chunks (XMP lives in
 *   one) and every other ancillary chunk go. An unknown critical chunk is a
 *   file no browser draws: refused.
 * - **WebP**: `EXIF` and `XMP ` go, with their flags in `VP8X`.
 * - **GIF**: left as it is — no position to take out (ticket #291).
 *
 * A file this cannot read to its end — truncated, malformed — is refused
 * rather than stored with its metadata: `null`, which the upload states as
 * the same refusal as a wrong type.
 *
 * A keep-list rather than a drop-list everywhere: a block nobody listed is
 * one a camera maker invented, and the safe guess about it is that it
 * describes the shot.
 *
 * No dependency, like `sniff.ts` and `dimensions.ts`. A second copy lives in
 * `shopctl/src/catalog/media.mjs` (invariant 14); test/scripts/catalog.test.mjs
 * holds the two to the same output over a shared corpus.
 */
import { sniffImageMime } from './sniff.ts';

export interface StrippedImage {
  /** The bytes to store: the input itself when nothing was taken out. */
  bytes: Uint8Array;
  /** Whether anything was taken out. */
  changed: boolean;
  /**
   * Whether what was taken out held a GPS position, as far as it reads: an
   * Exif GPS block with a latitude or a longitude, or XMP that names one.
   * For counting, never for deciding what to remove.
   */
  location: boolean;
}

/** The bytes as the store should keep them, or null when they cannot be read through. */
export function stripImageMetadata(bytes: Uint8Array): StrippedImage | null {
  switch (sniffImageMime(bytes)) {
    case 'image/jpeg':
      return jpeg(bytes);
    case 'image/png':
      return png(bytes);
    case 'image/webp':
      return webp(bytes);
    case 'image/gif':
      return { bytes, changed: false, location: false };
    default:
      return null;
  }
}

type Piece = readonly [start: number, end: number] | Uint8Array;

/** The output, from ranges of the input and new bytes, in order. */
function assemble(input: Uint8Array, pieces: readonly Piece[]): Uint8Array {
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

const ascii = (text: string): number[] => [...text].map((c) => c.charCodeAt(0));

const startsWith = (b: Uint8Array, at: number, end: number, signature: readonly number[]): boolean =>
  at + signature.length <= end && signature.every((value, index) => b[at + index] === value);

const GPS_WORDS = [ascii('GPSLatitude'), ascii('GPSLongitude')];

/** Whether a text block (XMP, a PNG text chunk) names a GPS coordinate. */
function namesPosition(b: Uint8Array, start: number, end: number): boolean {
  const text = b.subarray(start, end);
  for (let i = text.indexOf(0x47); i !== -1; i = text.indexOf(0x47, i + 1)) {
    if (GPS_WORDS.some((word) => startsWith(text, i, text.length, word))) return true;
  }
  return false;
}

/**
 * The two things the store reads from a TIFF structure (the body of an Exif
 * block): the orientation, and whether its GPS block holds a position.
 * Tolerant: a block it cannot read answers « no orientation, no position »,
 * and is removed all the same.
 */
function readTiff(b: Uint8Array, start: number, end: number): { orientation: number | null; location: boolean } {
  const none = { orientation: null, location: false };
  if (end - start < 8) return none;
  const little = b[start] === 0x49 && b[start + 1] === 0x49;
  const big = b[start] === 0x4d && b[start + 1] === 0x4d;
  if (!little && !big) return none;
  const u16 = (at: number) => (little ? b[at] | (b[at + 1] << 8) : (b[at] << 8) | b[at + 1]);
  const u32 = (at: number) =>
    (little
      ? b[at] | (b[at + 1] << 8) | (b[at + 2] << 16) | (b[at + 3] << 24)
      : (b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0;
  if (u16(start + 2) !== 42) return none;

  /** Each entry of the directory at `offset`, as long as it stays inside the block. */
  const entries = (offset: number): number[] => {
    const at = start + offset;
    if (offset < 8 || at + 2 > end) return [];
    const found: number[] = [];
    const count = u16(at);
    for (let k = 0; k < count && at + 2 + 12 * (k + 1) <= end; k++) found.push(at + 2 + 12 * k);
    return found;
  };

  let orientation: number | null = null;
  let location = false;
  for (const entry of entries(u32(start + 4))) {
    const tag = u16(entry);
    if (tag === 0x0112 && u16(entry + 2) === 3) {
      const value = u16(entry + 8);
      if (value >= 1 && value <= 8) orientation = value;
    } else if (tag === 0x8825) {
      // The GPS block: a position is a latitude (2) or a longitude (4).
      location = entries(u32(entry + 8)).some((gps) => u16(gps) === 0x0002 || u16(gps) === 0x0004);
    }
  }
  return { orientation, location };
}

// ── JPEG ──────────────────────────────────────────────────────────────────────

const EXIF_ID = [...ascii('Exif'), 0, 0];
const JFIF_ID = [...ascii('JFIF'), 0];
const ICC_ID = [...ascii('ICC_PROFILE'), 0];
const ADOBE_ID = ascii('Adobe');

/** The application segments kept: they say how to draw the pixels, nothing about the shot. */
function keepsJpegSegment(b: Uint8Array, marker: number, start: number, end: number): boolean {
  if (marker === 0xe0) return startsWith(b, start, end, JFIF_ID);
  if (marker === 0xe2) return startsWith(b, start, end, ICC_ID);
  if (marker === 0xee) return startsWith(b, start, end, ADOBE_ID);
  return false;
}

/**
 * The Exif block written back: big-endian TIFF, one directory, one entry, the
 * orientation. Thirty-four bytes with its marker and length.
 */
export function minimalExif(orientation: number): Uint8Array {
  return Uint8Array.from([
    0xff, 0xe1, 0x00, 0x22,
    ...EXIF_ID,
    0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08,
    0x00, 0x01,
    0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, orientation, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00,
  ]);
}

const sameBytes = (b: Uint8Array, start: number, end: number, other: Uint8Array): boolean =>
  end - start === other.length && other.every((value, index) => b[start + index] === value);

function jpeg(b: Uint8Array): StrippedImage | null {
  const pieces: Piece[] = [[0, 2]];
  let changed = false;
  let location = false;
  let orientation: number | null = null;
  // Where the first Exif block stood, so the orientation goes back in its place.
  let exifSlot = -1;
  let firstExif: readonly [number, number] | null = null;
  let sawScan = false;
  let i = 2;

  for (;;) {
    if (i >= b.length) return null; // no end-of-image marker: truncated
    if (b[i] !== 0xff) {
      // Stray bytes between segments, which a decoder skips: so does this.
      const next = b.indexOf(0xff, i);
      if (next === -1) return null;
      changed = true;
      i = next;
      continue;
    }
    if (i + 1 >= b.length) return null;
    const marker = b[i + 1];
    if (marker === 0xff) {
      // A fill byte before a marker: padding, dropped.
      changed = true;
      i += 1;
      continue;
    }
    if (marker === 0xd9) {
      if (!sawScan) return null;
      pieces.push([i, i + 2]);
      // Whatever follows the image — a second picture, a video — goes with it.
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
      if (marker === 0xe1 && startsWith(b, i + 4, end, EXIF_ID)) {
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
      // The entropy-coded scan, up to the next marker: 0xFF is followed by a
      // stuffed zero, a restart marker or a fill byte inside it, and by
      // anything else only where the scan ends.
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
    // A file this already cleaned carries exactly that block: unchanged.
    if (!sameBytes(b, firstExif[0], firstExif[1], replacement)) changed = true;
  }
  return changed ? { bytes: assemble(b, pieces), changed, location } : { bytes: b, changed: false, location: false };
}

// ── PNG ───────────────────────────────────────────────────────────────────────

/** Chunks that draw the image or say how: everything else describes it. */
const PNG_KEPT = new Set([
  'IHDR', 'PLTE', 'IDAT', 'IEND',
  'tRNS', 'gAMA', 'cHRM', 'sRGB', 'iCCP', 'cICP', 'mDCV', 'cLLI', 'sBIT', 'bKGD', 'pHYs', 'hIST', 'sPLT',
  'acTL', 'fcTL', 'fdAT',
]);

const isLetter = (c: number) => (c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a);

function png(b: Uint8Array): StrippedImage | null {
  const pieces: Piece[] = [[0, 8]];
  let changed = false;
  let location = false;
  let sawData = false;
  let i = 8;

  for (;;) {
    if (i + 12 > b.length) return null; // no IEND: truncated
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
      return null; // an unknown critical chunk: no browser draws this file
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

// ── WebP ──────────────────────────────────────────────────────────────────────

const WEBP_KEPT = new Set(['VP8 ', 'VP8L', 'VP8X', 'ALPH', 'ANIM', 'ANMF', 'ICCP']);
/** VP8X's flags for the two blocks taken out. */
const VP8X_EXIF = 0x08;
const VP8X_XMP = 0x04;

const u32le = (b: Uint8Array, at: number) =>
  (b[at] | (b[at + 1] << 8) | (b[at + 2] << 16) | (b[at + 3] << 24)) >>> 0;

function webp(b: Uint8Array): StrippedImage | null {
  if (b.length < 20) return null;
  const end = 8 + u32le(b, 4);
  if (end > b.length || end < 20) return null;
  const pieces: Piece[] = [];
  let changed = end < b.length; // bytes past the RIFF container
  let location = false;
  let i = 12;

  while (i < end) {
    if (i + 8 > end) return null;
    const type = String.fromCharCode(b[i], b[i + 1], b[i + 2], b[i + 3]);
    const size = u32le(b, i + 4);
    const dataEnd = i + 8 + size;
    if (dataEnd > end) return null;
    // Chunks are padded to an even size; a writer that left the last pad out
    // is read as it is.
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
        const body = startsWith(b, i + 8, dataEnd, EXIF_ID) ? i + 8 + EXIF_ID.length : i + 8;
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
    ...ascii('RIFF'),
    length & 0xff, (length >>> 8) & 0xff, (length >>> 16) & 0xff, (length >>> 24) & 0xff,
    ...ascii('WEBP'),
  ]);
  return { bytes: assemble(b, [header, ...pieces]), changed, location };
}
