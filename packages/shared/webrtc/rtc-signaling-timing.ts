/** Server timing operations shared by signal producers and the allowlisted artifact decoder. */
export const RTC_SIGNALING_QUEUE_STAGES = [
    'queued',
    'dequeued',
    'expired',
    'expired-unclaimed',
    'plan-dropped',
    'local-disabled',
    'port-threw',
    'port-retry',
    'plan-retry',
    'consumer-unavailable',
    'shutdown'
] as const;
export const RTC_SIGNALING_RELAY_STAGES = [
    'expired-before-dispatch',
    'local-send',
    'cluster-notice',
    'undelivered'
] as const;
export const RTC_SIGNALING_RECEIVER_STAGES = [
    'expired-on-receipt',
    'ineligible',
    'local-send',
    'send-failed',
    'no-local-socket'
] as const;
