/**
 * What the merchant lets AI robots do with the shop (ticket #281): read it to
 * cite it, train a model on it, buy from it. Admin → Réglages → Référencement
 * stores it; robots.txt and llms.txt say it.
 *
 * Unset is not the same as « everything allowed »: a shop that never chose
 * keeps the robots.txt it always had, without a `Content-Signal` that would
 * state a choice nobody made. Once saved, the three answers are written out.
 *
 * Pure: the settings row in, decisions out.
 */

export interface AiPolicy {
  /** Answer engines and the assistants that fetch for a user. */
  answers: boolean;
  /** Crawlers that collect text to train models. */
  training: boolean;
  /** llms.txt invites agents to buy through the JSON checkout (and MCP). */
  checkout: boolean;
}

/** What a shop that never chose gets: what it had before the setting. */
export const DEFAULT_AI_POLICY: AiPolicy = { answers: true, training: true, checkout: true };

/**
 * Answer engines and user agents: they read a page to quote it, or because a
 * person asked them to. The list the ticket set, by their published tokens.
 */
export const ANSWER_ROBOTS = [
  'OAI-SearchBot',
  'ChatGPT-User',
  'PerplexityBot',
  'Claude-SearchBot',
  'Claude-User',
  'Applebot',
] as const;

/** Training crawlers, and the tokens Google and Apple read for training. */
export const TRAINING_ROBOTS = ['GPTBot', 'ClaudeBot', 'CCBot', 'Google-Extended', 'Applebot-Extended'] as const;

/** The stored value: `answers,training,checkout` as `1`/`0`, e.g. `1,0,1`. */
export function serializeAiPolicy(policy: AiPolicy): string {
  return [policy.answers, policy.training, policy.checkout].map((on) => (on ? '1' : '0')).join(',');
}

/** The stored value, or null when the merchant never chose or the row is not
 *  one: the shop then says what it said before the setting. */
export function parseAiPolicy(raw: string | null | undefined): AiPolicy | null {
  const match = /^([01]),([01]),([01])$/.exec((raw ?? '').trim());
  if (!match) return null;
  return { answers: match[1] === '1', training: match[2] === '1', checkout: match[3] === '1' };
}

/** The policy in force: the merchant's, else the default. */
export function effectiveAiPolicy(policy: AiPolicy | null | undefined): AiPolicy {
  return policy ?? DEFAULT_AI_POLICY;
}

/**
 * The `Content-Signal` line (contentsignals.org, a proposal Cloudflare writes
 * in the robots.txt it manages): only for a policy the merchant chose.
 * Search is always allowed — the shop is built to be found.
 */
export function contentSignal(policy: AiPolicy | null | undefined): string | null {
  if (!policy) return null;
  const yes = (on: boolean) => (on ? 'yes' : 'no');
  return `Content-Signal: search=yes, ai-input=${yes(policy.answers)}, ai-train=${yes(policy.training)}`;
}
