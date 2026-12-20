import { describe, expect, it } from 'vitest';

import type { ALStoredOutboundMessage } from '@shared/alm/outbound/admission/al-outbound-admission-validation.ts';
import { toALOutboundOrderingReportCommit } from '@shared/alm/outbound/server-control/compute-al-outbound-ordering-report-admission.ts';

const EXPIRES_AT_MS = 60_000;

describe('the dropped positions a report of a handed-over sequence notes (late-copy ruling, 2026-12-19)', () => {
    it('notes each dropped recipient the hand-over stamped as one RTC cannot have reached', () => {
        expect(toNotedRecipients(['b'])).toEqual([
            { recipientPeerId: 'c', priorSeq: 1 },
            { recipientPeerId: 'd', priorSeq: 1 }
        ]);
    });

    it('notes no dropped recipient the hand-over stamped as one that may hold the sequence', () => {
        expect(toNotedRecipients(['b', 'd'])).toEqual([{ recipientPeerId: 'c', priorSeq: 1 }]);
    });

    it('notes nobody when the recording carrier\'s row holds no stamp: any recipient may hold the sequence', () => {
        expect(toNotedRecipients(undefined)).toEqual([]);
    });
});

/** The notes a report of 2, sent to b and dropping c and d, writes, given the hand-over's stamp. */
function toNotedRecipients(
    mayHoldPeerIds: readonly string[] | undefined
): readonly { readonly recipientPeerId: string; readonly priorSeq: number; }[] {
    const commit = toALOutboundOrderingReportCommit({
        report: {
            msgId: 'm2',
            originPeerId: 'a',
            orderingKey: 'chat',
            seq: 2,
            audiencePeerIds: ['b', 'c', 'd'],
            droppedPeerIds: ['c', 'd'],
            observedAtEpochMs: 1_000
        },
        nowMs: 1_000,
        stored: { reference: { expiresAtMs: EXPIRES_AT_MS } } as ALStoredOutboundMessage,
        clientRecord: undefined,
        messageVersion: undefined,
        trackPositions: {
            positions: { trackKey: 'track', seq: 2, priorSeqByRecipient: { b: 1 } },
            roomFloor: undefined,
            dropped: { statedPriorSeqByRecipient: { c: 1, d: 1 }, positions: {}, mayHoldPeerIds }
        }
    });
    return commit.mutations.flatMap((mutation) =>
        mutation.kind === 'set-dropped-position'
            ? [{ recipientPeerId: mutation.recipientPeerId, priorSeq: mutation.priorSeq }]
            : []
    );
}
