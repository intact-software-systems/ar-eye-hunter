/**
 * How often the RTC leg of a send with a fallback resends for its receipt before it hands over. Undefined, as shipped:
 * as often as the message's own `qos.retry` says. Only the page of a trial arm is built with another value.
 */
export const FALLBACK_LEG_MAX_RECEIPT_RESENDS: number | undefined = undefined;
