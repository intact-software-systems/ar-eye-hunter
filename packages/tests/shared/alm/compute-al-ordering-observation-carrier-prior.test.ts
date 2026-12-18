import { describe, expect, it } from 'vitest';

import { newALMulticastMessage, newALRoute, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALOrderingTrackSnapshot } from '@shared/al-contracts/al-runtime.ts';
import {
    computeALOrderingObservation,
    type ALOrderingAcceptance
} from '@shared/alm/compute-al-ordering-observation.ts';
import { computeALOrderingDeliveryPredecessorSeq } from '@shared/alm/inbound/admission/al-inbound-delivery-progress.ts';
import type { ALOrderingObserver } from '@shared/alm/inbound/admission/resolve-al-ordering-observer-role.ts';

const ROOM = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' };
const NOW_MS = 1_000;

describe('the WS server\'s gate on a browser origin\'s track, whose sequences the origin spreads over two carriers', () => {
    it('delivers a handed-over copy whose sequences between went over RTC: they are not the server\'s gap', () => {
        // The server holds 1 (an earlier WS-leg send); 2 and 3 went over RTC; 4 is handed over to WS.
        const acceptance = observeAt('every-track', positionAt(1), wsLegCopy(4, 1));

        expect(acceptance.observation).toMatchObject({ status: 'omitted', lastContiguousSeq: 4, missingRanges: [] });
    });

    it('asks for the WS sequence the origin states it sent before alone: those between went over either carrier', () => {
        const acceptance = observeAt('every-track', positionAt(1), wsLegCopy(6, 4));

        expect(acceptance.observation).toMatchObject({ status: 'gap', missingRanges: [{ from: 4, to: 4 }] });
    });

    it('holds a first copy that follows a WS send at position 0 and asks for that send alone', () => {
        const acceptance = observeAt('every-track', undefined, wsLegCopy(3, 2));

        expect(acceptance.observation).toMatchObject({
            status: 'gap',
            lastContiguousSeq: 0,
            missingRanges: [{ from: 2, to: 2 }],
            releasableSeqs: []
        });
        expect(acceptance.nextSnapshot).toMatchObject({ lastContiguousSeq: 0, bufferedSeqs: [3] });
    });

    it('delivers the held start\'s WS send that follows no WS send in order, and releases the copy behind it', () => {
        const held = observeAt('every-track', undefined, wsLegCopy(3, 2)).nextSnapshot;

        const acceptance = observeAt('every-track', held, wsLegCopy(2, 0), { 3: [2] });

        expect(acceptance.observation).toMatchObject({ lastContiguousSeq: 3, releasableSeqs: [3], missingRanges: [] });
        expect(acceptance.nextSnapshot).toMatchObject({ lastContiguousSeq: 3, bufferedSeqs: [] });
    });

    it('walks a held start back one WS send at a time', () => {
        const held = observeAt('every-track', undefined, wsLegCopy(3, 2)).nextSnapshot;

        const acceptance = observeAt('every-track', held, wsLegCopy(2, 1), { 3: [2] });

        expect(acceptance.observation).toMatchObject({ status: 'gap', missingRanges: [{ from: 1, to: 1 }] });
        expect(acceptance.nextSnapshot).toMatchObject({ lastContiguousSeq: 0, bufferedSeqs: [2, 3] });
    });

    it('enters a first copy that follows a WS send on a track the store evicted: its past is forgotten', () => {
        const acceptance = observeAt('every-track', undefined, wsLegCopy(3, 2), {}, { evictedTrack: true });

        expect(acceptance.observation).toMatchObject({ status: 'entered', lastContiguousSeq: 3 });
    });

    it('releases a held copy at the WS sequence its carrier prior names', () => {
        const acceptance = observeAt('every-track', { ...positionAt(1), bufferedSeqs: [6] }, wsLegCopy(4, 1), { 6: [4] });

        expect(acceptance.observation).toMatchObject({ status: 'omitted', releasableSeqs: [6], lastContiguousSeq: 6 });
    });

    it('asks, behind a buffered carrier prior, for the WS send that buffered copy still waits for', () => {
        // 4 arrived first and waits for 3; 5 names 4, which the server already holds.
        const held = observeAt('every-track', positionAt(2), wsLegCopy(4, 3)).nextSnapshot;

        const acceptance = observeAt('every-track', held, wsLegCopy(5, 4), { 4: [3] });

        expect(acceptance.observation).toMatchObject({ status: 'gap', missingRanges: [{ from: 3, to: 3 }] });
        expect(acceptance.nextSnapshot).toMatchObject({ lastContiguousSeq: 2, bufferedSeqs: [4, 5] });
    });

    it('follows a chain of buffered carrier priors down to the WS send none of them holds', () => {
        const snapshot = { ...positionAt(2), bufferedSeqs: [5, 7] };

        const acceptance = observeAt('every-track', snapshot, wsLegCopy(8, 7), { 5: [3], 7: [5] });

        expect(acceptance.observation).toMatchObject({ status: 'gap', missingRanges: [{ from: 3, to: 3 }] });
    });

    it('follows a buffered copy at the lowest prior it is released at, the one it waits on first', () => {
        // 7 was rewritten past the deleted 5 to wait on what 5 waited on, 3; its carrier prior still names 5.
        const snapshot = { ...positionAt(1), bufferedSeqs: [5, 7] };

        const acceptance = observeAt('every-track', snapshot, wsLegCopy(8, 7), { 7: [5, 3] });

        expect(acceptance.observation).toMatchObject({ status: 'gap', missingRanges: [{ from: 3, to: 3 }] });
    });

    it('asks from its position up to a buffered copy that names no carrier prior, as that copy asked', () => {
        const snapshot = { ...positionAt(2), bufferedSeqs: [5] };

        // The WS server's owner offers that stored copy at no position: an empty entry (`toALInboundBufferedPriorSeqs`).
        const acceptance = observeAt('every-track', snapshot, wsLegCopy(6, 5), { 5: [] });

        expect(acceptance.observation).toMatchObject({ status: 'gap', missingRanges: [{ from: 3, to: 4 }] });
    });

    it('reads a carrier prior below its own position as its position: the origin forgot sends the server holds', () => {
        const acceptance = observeAt('every-track', positionAt(3), wsLegCopy(6, 1));

        expect(acceptance.observation).toMatchObject({ status: 'omitted', lastContiguousSeq: 6, priorSeq: 3 });
        // The copy's delivery waits on the server's own position, whose delivery may still be running, not on 1.
        expect(computeALOrderingDeliveryPredecessorSeq(acceptance.observation)).toBe(3);
    });

    it('enters a track at a first copy that follows no WS send', () => {
        const acceptance = observeAt('every-track', undefined, wsLegCopy(3, 0));

        expect(acceptance.observation).toMatchObject({ status: 'entered', lastContiguousSeq: 3 });
    });

    it('holds the gap from its position on a copy that carries no origin word, as today', () => {
        const { originPriorSeqByRecipient: _record, carrierPriorSeq: _carrierPriorSeq, ...ordering } = wsLegCopy(4, 1).ordering!;

        const acceptance = observeAt('every-track', positionAt(1), { ...wsLegCopy(4, 1), ordering });

        expect(acceptance.observation).toMatchObject({ status: 'gap', missingRanges: [{ from: 2, to: 3 }] });
    });

    it('releases, in order, a stored copy the release would pass before the copy released past it', () => {
        // A consistent origin with receipted sends: the server confirmed 4 (waiting on 3), 3 ended, so 5's walk passed
        // 4 and 3 and names 2. 5's carrier prior says the origin awaited no WS send between 2 and 5 when it sent 5, so 4
        // waits on nothing that will come: it is released before 5, never let go.
        const snapshot = { ...positionAt(1), bufferedSeqs: [4, 5] };

        const acceptance = observeAt('every-track', snapshot, wsLegCopy(2, 0), { 4: [3], 5: [2] });

        expect(acceptance.observation).toMatchObject({ releasableSeqs: [4, 5], lastContiguousSeq: 5 });
        expect(acceptance.nextSnapshot).toMatchObject({ lastContiguousSeq: 5, bufferedSeqs: [] });
    });

    it('releases a stored copy that waits on a later WS send before the copy an arrival releases past it', () => {
        // 12 names 8, so the origin awaited neither 9 nor 10 when it sent 12: 10, stored and waiting on 9, goes first.
        const snapshot = { ...positionAt(6), bufferedSeqs: [10, 12] };

        const acceptance = observeAt('every-track', snapshot, wsLegCopy(8, 0), { 10: [9], 12: [8] });

        expect(acceptance.observation).toMatchObject({ status: 'omitted', releasableSeqs: [10, 12], lastContiguousSeq: 12 });
        expect(acceptance.nextSnapshot).toMatchObject({ lastContiguousSeq: 12, bufferedSeqs: [] });
    });

    it('admits an arriving copy past a stored copy only after releasing it, in order', () => {
        // 1 and 2 are delivered; 4 is stored, waiting on 3, which ended at the origin. 5 names 2, so the origin awaited
        // neither 3 nor 4 when it sent 5: 4 goes first, never let go.
        const snapshot = { ...positionAt(2), bufferedSeqs: [4] };

        const acceptance = observeAt('every-track', snapshot, wsLegCopy(5, 2), { 4: [3] });

        expect(acceptance.observation).toMatchObject({ status: 'omitted', seq: 5, releasableSeqs: [4], lastContiguousSeq: 5 });
        expect(acceptance.nextSnapshot).toMatchObject({ lastContiguousSeq: 5, bufferedSeqs: [] });
    });

    it('steps over a buffered sequence with no stored slot, releasing only the stored copy before the arrival', () => {
        // 3 has no stored slot (deleted by a newer message of its key, or expired): it has no offered position.
        const acceptance = observeAt('every-track', { ...positionAt(1), bufferedSeqs: [3, 4] }, wsLegCopy(5, 1), { 4: [3] });

        expect(acceptance.observation).toMatchObject({ lastContiguousSeq: 5, releasableSeqs: [4] });
        expect(acceptance.nextSnapshot).toMatchObject({ lastContiguousSeq: 5, bufferedSeqs: [] });
    });

    it('keeps a session\'s held copy whose prior the release passed: a session releases at that prior alone', () => {
        // The WS server releases 12 here (its carrier prior 9 is at or below the position the release reaches). A
        // session admits a copy whose prior is behind its position as a gap from that position, so its release keeps
        // the exact prior: 10 and 12 naming one prior contradict each other at a session.
        const snapshot = { ...positionAt(8), bufferedSeqs: [10, 12] };

        const acceptance = observeAt('addressed', snapshot, orderedCopy(9), { 10: [9], 12: [9] });

        expect(acceptance.observation).toMatchObject({ status: 'in-order', releasableSeqs: [10], lastContiguousSeq: 10 });
        expect(acceptance.nextSnapshot).toMatchObject({ lastContiguousSeq: 10, bufferedSeqs: [12] });
    });

    it('never lets a session read a carrier prior: only the server orders a carrier\'s own sequences', () => {
        const acceptance = observeAt('addressed', positionAt(1), wsLegCopy(4, 1));

        expect(acceptance.observation).toMatchObject({ status: 'gap', missingRanges: [{ from: 2, to: 3 }] });
    });
});

function observeAt(
    observer: ALOrderingObserver,
    snapshot: ALOrderingTrackSnapshot | undefined,
    msg: ALMessage,
    bufferedPriorSeqs: Readonly<Record<number, readonly number[]>> = {},
    track: { readonly evictedTrack: boolean; } = { evictedTrack: false }
): ALOrderingAcceptance {
    return computeALOrderingObservation({
        msg,
        snapshot,
        nowMs: NOW_MS,
        trackTtlMs: 60_000,
        apply: true,
        role: 'recipient',
        observer,
        selfPeerId: 'server',
        bufferedPriorSeqs,
        evictedTrack: track.evictedTrack,
        latestWins: false,
        repairsGaps: true
    });
}

function positionAt(lastContiguousSeq: number): ALOrderingTrackSnapshot {
    return { lastContiguousSeq, bufferedSeqs: [], updatedAtMs: NOW_MS };
}

/** Origin `a`'s copy of `seq` on its track with no origin word, as a session receives it. */
function orderedCopy(seq: number): ALMessage {
    const { originPriorSeqByRecipient: _record, carrierPriorSeq: _carrierPriorSeq, ...ordering } = wsLegCopy(seq, 0).ordering!;
    return { ...wsLegCopy(seq, 0), ordering };
}

/** Origin `a`'s WS-leg copy of `seq` on its track, naming the last sequence `a` sent the track over WS. */
function wsLegCopy(seq: number, carrierPriorSeq: number): ALMessage {
    const message = newALMulticastMessage(
        {
            createdAtEpochMs: NOW_MS,
            senderId: 'a',
            route: newALRoute('room.chat', ROOM.groupId, `chat-${seq}`),
            groupRef: ROOM,
            typeId: 'chat.message.v1',
            resource: { seq }
        }
    );
    return {
        ...message,
        ordering: { orderingKey: 'chat', epoch: 0, seq, priorSeqByRecipient: {}, originPriorSeqByRecipient: {}, carrierPriorSeq }
    };
}
