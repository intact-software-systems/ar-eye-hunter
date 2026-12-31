import { toRtcRttMutationReceiptId } from '@shared-server/rallar-system/rtc-rtt/mutation/rtc-rtt-mutation-identifiers.ts';
import type { RtcRttMutationReceipt } from '@shared-server/rallar-system/rtc-rtt/persistence/rtc-rtt-persistence-contracts.ts';

export type TestRtcRttReceiptInput = Pick<RtcRttMutationReceipt, 'acceptedAtEpochMs' | 'measurementVersion'>;

export function createTestRtcRttReceipt(
    { acceptedAtEpochMs, measurementVersion }: TestRtcRttReceiptInput
): RtcRttMutationReceipt {
    const receiptId = toRtcRttMutationReceiptId({
        sessionIdFrom: 'session-a',
        sessionIdTo: 'session-b',
        version: measurementVersion
    });
    return {
        receiptId,
        commandId: receiptId,
        requestId: receiptId,
        sessionIdFrom: 'session-a',
        sessionIdTo: 'session-b',
        aggregateRef: {
            sessionIdFrom: 'session-a',
            sessionIdTo: 'session-b'
        },
        measurementVersion,
        affectedGroupRefs: [
            {
                applicationId: 'app-1',
                workspaceId: 'workspace-1',
                groupId: 'room-1'
            }
        ],
        acceptedAtEpochMs,
        outcome: 'accepted',
        attemptCount: 1,
        acceptedStorageRevision: 0,
        eventId: null,
        outboxIds: [],
        commandHash: `sha256:${'a'.repeat(64)}`
    };
}
