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

    it('keeps no held copy at or below the position a copy that names no WS send moves a held start to', () => {
        // 3 is held behind 2; every lower send ended at the origin, so its next copy names none.
        const held = observeAt('every-track', undefined, wsLegCopy(3, 2)).nextSnapshot;

        const acceptance = observeAt('every-track', held, wsLegCopy(4, 0), { 3: [2] });

        const next = acceptance.nextSnapshot!;
        expect(next.bufferedSeqs.filter((seq) => seq <= next.lastContiguousSeq)).toEqual([]);
    });

    it('holds a copy that names no WS send behind the held copy below it, asking for what that copy waits for', () => {
        const held = observeAt('every-track', undefined, wsLegCopy(3, 2)).nextSnapshot;

        const acceptance = observeAt('every-track', held, wsLegCopy(4, 0), { 3: [2] });

        expect(acceptance.observation).toMatchObject({ status: 'gap', missingRanges: [{ from: 2, to: 2 }], releasableSeqs: [] });
        expect(acceptance.nextSnapshot).toMatchObject({ lastContiguousSeq: 0, bufferedSeqs: [3, 4] });
        // Its delivery waits on the held copy before it, which the hold's end or the WS send it waits for releases.
        expect(computeALOrderingDeliveryPredecessorSeq(acceptance.observation)).toBe(3);
    });

    it('holds a copy that names no WS send behind a copy buffered above its position, as behind a held start', () => {
        const snapshot = { ...positionAt(5), bufferedSeqs: [7] };

        const acceptance = observeAt('every-track', snapshot, wsLegCopy(8, 0), { 7: [6] });

        expect(acceptance.observation).toMatchObject({ status: 'gap', missingRanges: [{ from: 6, to: 6 }] });
        expect(acceptance.nextSnapshot).toMatchObject({ lastContiguousSeq: 5, bufferedSeqs: [7, 8] });
    });

    it('holds a copy that names no WS send behind the held copy below it with a sequence between, and waits on it', () => {
        const snapshot = { ...positionAt(0), bufferedSeqs: [3] };

        const acceptance = observeAt('every-track', snapshot, wsLegCopy(5, 0), { 3: [2] });

        expect(acceptance.observation).toMatchObject({ status: 'gap', missingRanges: [{ from: 2, to: 2 }], priorSeq: 3 });
        expect(acceptance.nextSnapshot).toMatchObject({ lastContiguousSeq: 0, bufferedSeqs: [3, 5] });
        // 4 went over RTC: the copy's delivery waits on the held copy it follows, not on 4.
        expect(computeALOrderingDeliveryPredecessorSeq(acceptance.observation)).toBe(3);
    });

    it('holds a copy that names no WS send mid-track behind the copy buffered below it, and waits on that copy', () => {
        const snapshot = { ...positionAt(1), bufferedSeqs: [4] };

        const acceptance = observeAt('every-track', snapshot, wsLegCopy(6, 0), { 4: [3] });

        expect(acceptance.observation).toMatchObject({ status: 'gap', missingRanges: [{ from: 3, to: 3 }], priorSeq: 4 });
        expect(computeALOrderingDeliveryPredecessorSeq(acceptance.observation)).toBe(4);
    });

    it('delivers a copy that names no WS send past a buffered copy that expired below it: nothing live waits there', () => {
        const snapshot = { ...positionAt(0), bufferedSeqs: [3] };

        const acceptance = observeAt('every-track', snapshot, wsLegCopy(5, 0));

        expect(acceptance.observation).toMatchObject({ status: 'omitted', lastContiguousSeq: 5, releasableSeqs: [] });
        expect(acceptance.nextSnapshot).toMatchObject({ lastContiguousSeq: 5, bufferedSeqs: [] });
    });

    it('passes a buffered copy that expired below the copy an arrival releases through its carrier prior', () => {
        // 11 and 12 both waited for 8; 11 expired, so only 12 is live.
        const snapshot = { ...positionAt(6), bufferedSeqs: [11, 12] };

        const acceptance = observeAt('every-track', snapshot, wsLegCopy(8, 0), { 12: [8] });

        expect(acceptance.observation).toMatchObject({ status: 'omitted', lastContiguousSeq: 12, releasableSeqs: [12] });
        expect(acceptance.nextSnapshot).toMatchObject({ lastContiguousSeq: 12, bufferedSeqs: [] });
    });

    it('never releases a copy through its carrier prior past a live buffered copy below it', () => {
        const snapshot = { ...positionAt(6), bufferedSeqs: [10, 12] };

        const acceptance = observeAt('every-track', snapshot, wsLegCopy(8, 0), { 10: [9], 12: [8] });

        expect(acceptance.observation).toMatchObject({ status: 'omitted', lastContiguousSeq: 8, releasableSeqs: [] });
        expect(acceptance.nextSnapshot).toMatchObject({ lastContiguousSeq: 8, bufferedSeqs: [10, 12] });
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

        const acceptance = observeAt('every-track', snapshot, wsLegCopy(6, 5));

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

/** The track's eviction, and which of its buffered copies are still live where a case says. */

function positionAt(lastContiguousSeq: number): ALOrderingTrackSnapshot {
    return { lastContiguousSeq, bufferedSeqs: [], updatedAtMs: NOW_MS };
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
