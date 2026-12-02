import { describe, expect, it } from 'vitest';

import { newALMulticastMessage, newALRoute, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALOrderingTrackSnapshot } from '@shared/al-contracts/al-runtime.ts';
import {
    computeALOrderingObservation,
    type ALOrderingAcceptance
} from '@shared/alm/compute-al-ordering-observation.ts';
import type { ALOrderingObserver } from '@shared/alm/inbound/admission/resolve-al-ordering-observer-role.ts';

const ROOM = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' };
const NOW_MS = 1_000;

describe('the WS server\'s gate on a browser origin\'s track, whose sequences the origin spreads over two carriers', () => {
    it('delivers a handed-over copy whose sequences between went over RTC: they are not the server\'s gap', () => {
        // The server holds 1 (an earlier WS-leg send); 2 and 3 went over RTC; 4 is handed over to WS.
        const acceptance = observeAt('every-track', positionAt(1), wsLegCopy(4, 1));

        expect(acceptance.observation).toMatchObject({ status: 'omitted', lastContiguousSeq: 4, missingRanges: [] });
    });

    it('asks for the WS sequence the origin states it sent before, and nothing below it', () => {
        const acceptance = observeAt('every-track', positionAt(1), wsLegCopy(6, 4));

        expect(acceptance.observation).toMatchObject({ status: 'gap', missingRanges: [{ from: 2, to: 4 }] });
    });

    it('releases a held copy at the WS sequence its carrier prior names', () => {
        const acceptance = observeAt('every-track', { ...positionAt(1), bufferedSeqs: [6] }, wsLegCopy(4, 1), { 6: 4 });

        expect(acceptance.observation).toMatchObject({ status: 'omitted', releasableSeqs: [6], lastContiguousSeq: 6 });
    });

    it('reads a carrier prior below its own position as its position: the origin forgot sends the server holds', () => {
        const acceptance = observeAt('every-track', positionAt(3), wsLegCopy(6, 1));

        expect(acceptance.observation).toMatchObject({ status: 'omitted', lastContiguousSeq: 6 });
    });

    it('enters a track at a first copy that follows no WS send', () => {
        const acceptance = observeAt('every-track', undefined, wsLegCopy(3, 0));

        expect(acceptance.observation).toMatchObject({ status: 'entered', lastContiguousSeq: 3 });
    });

    it('holds the gap from its position on a copy that carries no carrier prior, as today', () => {
        const { carrierPriorSeq: _carrierPriorSeq, ...ordering } = wsLegCopy(4, 1).ordering!;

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
    bufferedPriorSeqs: Readonly<Record<number, number>> = {}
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
        evictedTrack: false,
        latestWins: false,
        repairsGaps: true
    });
}

function positionAt(lastContiguousSeq: number): ALOrderingTrackSnapshot {
    return { lastContiguousSeq, bufferedSeqs: [], updatedAtMs: NOW_MS };
}

/** Origin `a`'s WS-leg copy of `seq` on its track, frozen to `b`, naming the last sequence `a` sent the track over WS. */
function wsLegCopy(seq: number, carrierPriorSeq: number): ALMessage {
    const message = newALMulticastMessage(
        {
            createdAtEpochMs: NOW_MS,
            senderId: 'a',
            route: newALRoute('room.chat', ROOM.groupId, `chat-${seq}`),
            groupRef: ROOM,
            typeId: 'chat.message.v1',
            resource: { seq },
            options: { recipientPeerIds: ['b'] }
        }
    );
    return {
        ...message,
        ordering: { orderingKey: 'chat', epoch: 0, seq, priorSeqByRecipient: {}, carrierPriorSeq }
    };
}
