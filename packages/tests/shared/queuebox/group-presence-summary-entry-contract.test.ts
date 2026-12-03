import { describe, expect, it } from 'vitest';

import type { GroupRef } from '@shared/api/group-types.ts';
import {
    computeGroupPresenceSummaryEntry,
    toGroupPresenceSummaryQueueContextId
} from '@shared/queuebox/GroupPresenceSummaryEntryContract.ts';

describe('Group presence-summary queue context', () => {
    it.each([
        ['fits the column', { applicationId: 'app', workspaceId: 'main', groupId: 'room' }, '["app","main","room"]'],
        [
            'is longer than the column',
            { applicationId: 'application-with-a-long-id', workspaceId: 'main', groupId: 'room-1' },
            '--application-with-a--1zjbjnhjgo6p5'
        ]
    ])('names the context a summary row is stored under when the group ref %s', (_, ref: GroupRef, stored: string) => {
        const entry = computeGroupPresenceSummaryEntry(
            {
                effectKind: 'group-presence-summary',
                aggregateRef: ref,
                commandId: 'command-1',
                createdAtEpochMs: 1_000,
                expireAtEpochMs: 61_000,
                acceptedCausalRevision: { groupRevision: 2, presenceRevision: 1 },
                event: {
                    ...ref,
                    eventId: 'event-1',
                    eventType: 'session-connected',
                    snapshotVersion: 2,
                    causalRevision: { groupRevision: 2, presenceRevision: 1 },
                    occurredAtEpochMs: 1_000,
                    actor: { kind: 'service', serviceId: 'summary-contract' },
                    reason: null,
                    traceId: null,
                    requestId: 'command-1',
                    payload: {}
                }
            },
            'summary-contract',
            'trace-summary-contract'
        );

        expect(entry.key.contextId).toBe(stored);
        expect(toGroupPresenceSummaryQueueContextId(ref)).toBe(stored);
    });
});
