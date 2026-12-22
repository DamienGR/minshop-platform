import icon32 from './email-icon-32.png?inline';
import icon64 from './email-icon-64.png?inline';
import { EMAIL_ICONS } from './brand.ts';

/**
 * The bytes of the e-mails' images, for the route that serves them at a fixed
 * address (`src/pages/brand/[file].ts`, ticket #350).
 *
 * `?inline` makes each PNG a `data:` URL in the Worker's bundle: a few
 * kilobytes, and the route answers from memory, with no binding and no read.
 * The list is closed: a name it does not hold is not a file, whatever it says.
 */
const SOURCES = new Map<string, string>([
  [EMAIL_ICONS.header.file, icon64],
  [EMAIL_ICONS.mention.file, icon32],
]);

const decoded = new Map<string, Uint8Array<ArrayBuffer>>();

function fromDataUrl(dataUrl: string): Uint8Array<ArrayBuffer> {
  const binary = atob(dataUrl.slice(dataUrl.indexOf(',') + 1));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** The PNG served under this name, or null for any other name. */
export function brandImage(file: string): Uint8Array<ArrayBuffer> | null {
  const source = SOURCES.get(file);
  if (source === undefined) return null;
  let bytes = decoded.get(file);
  if (!bytes) {
    bytes = fromDataUrl(source);
    decoded.set(file, bytes);
  }
  return bytes;
}
