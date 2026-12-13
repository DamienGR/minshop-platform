import { getConfig } from '../../config';

/**
 * The shop's terms for the gift cards an order sells (ADR 0040): the calendar
 * its last day is counted in, and the months a card lasts
 * (`discounts.giftValidityMonths`). Read here, by the settling callers, so
 * `recordPaidOrder()` stays loadable without the build's configuration.
 */
export function giftCardTerms(timeZone: string | null | undefined): { timeZone: string; validityMonths: number } {
  const cfg = getConfig();
  return { timeZone: timeZone || cfg.timeZone, validityMonths: cfg.discounts.giftValidityMonths };
}
