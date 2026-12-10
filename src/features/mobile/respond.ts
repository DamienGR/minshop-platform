/**
 * How the section's routes answer (ADR 0037): a redirect back to the page for
 * the phone's forms, JSON for a caller that asks for it — the same routes a
 * native shell around these pages would call, if one is ever needed.
 *
 * Pure: plain Responses, no Astro context.
 */

export function wantsJson(request: Request): boolean {
  return request.headers.get('accept')?.includes('application/json') ?? false;
}

const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'private, no-store' };

/** `path` with `?<key>=<message>` and an optional `#fragment`. */
export function withMessage(path: string, key: 'ok' | 'error', message: string, fragment = ''): string {
  const separator = path.includes('?') ? '&' : '?';
  return `${path}${separator}${key}=${encodeURIComponent(message)}${fragment ? `#${fragment}` : ''}`;
}

export function answer(
  request: Request,
  { location, message, body, fragment }: { location: string; message?: string; body: Record<string, unknown>; fragment?: string },
): Response {
  if (wantsJson(request)) return new Response(JSON.stringify(body), { headers: JSON_HEADERS });
  const to = message ? withMessage(location, 'ok', message, fragment) : `${location}${fragment ? `#${fragment}` : ''}`;
  return new Response(null, { status: 303, headers: { location: to } });
}

export function refuse(
  request: Request,
  { location, error, status = 400, fragment, body = {} }: {
    location: string;
    error: string;
    status?: number;
    fragment?: string;
    body?: Record<string, unknown>;
  },
): Response {
  if (wantsJson(request)) {
    return new Response(JSON.stringify({ error, ...body }), { status, headers: JSON_HEADERS });
  }
  return new Response(null, { status: 303, headers: { location: withMessage(location, 'error', error, fragment) } });
}
