import type { AppInboxOptions } from '@shared-server/rallar-system/app-inbox/app-inbox-options.ts';

/** A harness without completion notifications finds a result by polling; the product's poll of 500 ms is idle time here. */
export const TEST_APP_INBOX_RESULT_WAIT = {
    waitRetryIntervalMsecs: 1,
    waitMaxRetryIntervalMsecs: 5,
    waitJitterRatio: 0
} as const satisfies AppInboxOptions;
