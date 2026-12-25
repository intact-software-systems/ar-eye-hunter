import type { AppInboxOptions } from '@shared-server/rallar-system/app-inbox/app-inbox-options.ts';

/** For harnesses without completion notifications, where only polling finds a result. */
export const TEST_APP_INBOX_RESULT_WAIT = {
    waitRetryIntervalMsecs: 1,
    waitMaxRetryIntervalMsecs: 5,
    waitJitterRatio: 0
} as const satisfies AppInboxOptions;
