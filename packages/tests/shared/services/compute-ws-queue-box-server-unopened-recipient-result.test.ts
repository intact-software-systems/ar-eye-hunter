import { describe, expect, it } from 'vitest';

import { DEFAULT_RESOURCE_INBOX_RETRY_HORIZON_MS } from '@shared/queuebox/ResourceInboxRetryPolicy.ts';
import { computeWsQueueBoxServerUnopenedRecipientResult } from '@shared/services/ws-queue-box-server/scope/compute-ws-queue-box-server-unopened-recipient-result.ts';

const PLANNED_AT_MS = 1_000_000;

describe('computeWsQueueBoxServerUnopenedRecipientResult', () => {
    it.each([
        { ageMs: 0, retryAfterMs: 50 },
        { ageMs: 1_500, retryAfterMs: 50 },
        { ageMs: 30_000, retryAfterMs: 1_000 },
        { ageMs: DEFAULT_RESOURCE_INBOX_RETRY_HORIZON_MS - 1, retryAfterMs: Math.floor((DEFAULT_RESOURCE_INBOX_RETRY_HORIZON_MS - 1) / 30) }
    ])('tries a copy $ageMs ms old again after $retryAfterMs ms', ({ ageMs, retryAfterMs }) => {
        expect(computeResult({ awaited: false, ageMs })).toMatchObject({ status: 'not-ready', retryAfterMs });
    });

    it('ends a copy as old as a failing row\'s whole retry time', () => {
        expect(computeResult({ awaited: false, ageMs: DEFAULT_RESOURCE_INBOX_RETRY_HORIZON_MS })).toMatchObject({ status: 'no-targets' });
    });

    it('waits at every age for a socket whose upgrade was admitted here', () => {
        expect(computeResult({ awaited: true, ageMs: 2 * DEFAULT_RESOURCE_INBOX_RETRY_HORIZON_MS }))
            .toMatchObject({ status: 'not-ready', retryAfterMs: 50 });
    });
});

function computeResult({ awaited, ageMs }: { readonly awaited: boolean; readonly ageMs: number; }) {
    return computeWsQueueBoxServerUnopenedRecipientResult({ awaited, plannedAtMs: PLANNED_AT_MS, nowMs: PLANNED_AT_MS + ageMs });
}
