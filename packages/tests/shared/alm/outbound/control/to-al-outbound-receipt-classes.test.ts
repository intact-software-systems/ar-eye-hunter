import { describe, expect, it } from 'vitest';

import type { ALNackPayload } from '@shared/al-contracts/al-control.ts';
import type { ALReceiptMode } from '@shared/al-contracts/al-policy.ts';
import type { ALOutboundPendingAckSnapshot } from '@shared/alm/al-runtime-state-snapshots.ts';
import { toALOutboundStandingRefusedPeerIds } from '@shared/alm/outbound/control/to-al-outbound-receipt-classes.ts';

/** The origin `a`'s receipt over its own hop `r`, a relay with the recipient `u` below it. */
function createHopReceipt(mode: ALReceiptMode): ALOutboundPendingAckSnapshot {
    return {
        msgId: 'm1',
        mode,
        expectedPeerIds: ['r'],
        ackedPeerIds: [],
        outsideAudiencePeerIds: [],
        refusedPeers: [],
        timeoutMs: 1_000,
        maxAttempts: 3,
        attempts: 0,
        deadlineAtMs: 1_000,
        firstAttempt: null
    };
}

/** `u`'s terminal NACK as its relay `r` forwards it: the relay rewrites the channel peers, never the recipient. */
const RELAYED_REFUSAL: ALNackPayload = {
    msgId: 'm1',
    fromPeerId: 'r',
    toPeerId: 'a',
    logicalRecipientPeerId: 'u',
    originPeerId: 'a',
    reason: 'unauthorized',
    observedAtEpochMs: 0,
    proof: null
};

describe('the peers a repair routes nothing through, read from the NACK history (D1126)', () => {
    it.each(['hop', 'subtree'] as const)(
        'refuses the logical recipient of a relayed terminal NACK under %s, not the relay hop it came through',
        (mode) => {
            expect(toALOutboundStandingRefusedPeerIds(createHopReceipt(mode), [RELAYED_REFUSAL])).toEqual(['u']);
        }
    );

    it('pin: refuses the recipient of its own terminal NACK under hop', () => {
        const own: ALNackPayload = { ...RELAYED_REFUSAL, fromPeerId: 'u', logicalRecipientPeerId: 'u' };
        expect(toALOutboundStandingRefusedPeerIds(createHopReceipt('hop'), [own])).toEqual(['u']);
    });

    it('pin: refuses no recipient the row counts acked', () => {
        const receipt = { ...createHopReceipt('hop'), expectedPeerIds: ['u'], ackedPeerIds: ['u'] };
        expect(toALOutboundStandingRefusedPeerIds(receipt, [RELAYED_REFUSAL])).toEqual([]);
    });
});
