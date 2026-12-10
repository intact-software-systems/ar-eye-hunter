import { describe, expect, it } from 'vitest';

import type { ALOutboundPendingAckSnapshot } from '@shared/alm/al-runtime-state-snapshots.ts';
import { computeALOutboundReceiptAdmission } from '@shared/alm/outbound/control/compute-al-outbound-receipt-admission.ts';

const ROW: ALOutboundPendingAckSnapshot = {
    msgId: 'm',
    mode: 'receiver',
    expectedPeerIds: ['b', 'c', 'd'],
    ackedPeerIds: [],
    outsideAudiencePeerIds: [],
    refusedPeers: [{ peerId: 'b', reason: 'expired' }, { peerId: 'd', reason: 'stale' }],
    timeoutMs: 2_000,
    maxAttempts: 3,
    attempts: 1,
    deadlineAtMs: 30_000,
    firstAttempt: { attemptIdentity: 'initial', phase: 'immediate' }
};

describe('a server receipt against a receipt row that holds refusals', () => {
    // Only the WS server's own row holds refusals, from its sessions' NACKs; the receipt names none.
    it('keeps the refusals of recipients still expected and unconfirmed, and drops those the receipt confirmed or left out', () => {
        const candidate = computeALOutboundReceiptAdmission({
            receipt: {
                msgId: 'm',
                originPeerId: 'server',
                expectedRecipientPeerIds: ['b', 'c'],
                confirmedRecipientPeerIds: ['c'],
                outsideAudienceRecipientPeerIds: [],
                snapshotVersion: 1,
                phase: 'timed-out',
                observedAtEpochMs: 10_000
            },
            nowMs: 10_000,
            stored: undefined,
            pending: { ...ROW, refusedPeers: [...ROW.refusedPeers, { peerId: 'c', reason: 'expired' }] },
            firstHopWait: undefined,
            clientRecord: undefined,
            messageVersion: undefined
        });

        expect(candidate.write?.value).toMatchObject({
            expectedPeerIds: ['b', 'c'],
            ackedPeerIds: ['c'],
            refusedPeers: [{ peerId: 'b', reason: 'expired' }]
        });
    });
});
