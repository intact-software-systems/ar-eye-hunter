import type { StateEventRetention } from '@shared-server/rallar-system/state-events/retention/state-event-retention.ts';

const DAY_MS = 24 * 60 * 60 * 1_000;

/** The defaults of the API configuration. */
export const TEST_STATE_EVENT_RETENTION_LIMITS: StateEventRetention.Limits = {
    historyMs: 90 * DAY_MS,
    heartbeatMs: 2 * DAY_MS
};
