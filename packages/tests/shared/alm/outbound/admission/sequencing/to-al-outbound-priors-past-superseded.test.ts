import { describe, expect, it } from 'vitest';

import { newALMulticastMessage, newALRoute, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALOrderingTrackSnapshot } from '@shared/al-contracts/al-runtime.ts';
import { computeALOrderingObservation, type ALOrderingAcceptance } from '@shared/alm/compute-al-ordering-observation.ts';
import type { ALStoredOutboundMessage } from '@shared/alm/outbound/admission/al-outbound-admission-validation.ts';
import {
    toALOutboundPriorsPastSuperseded,
    type ALOutboundEndedSend,
    type ALOutboundObservedSend,
    type ALOutboundObservedSentRow,
    type ALOutboundPriorsPastSuperseded
} from '@shared/alm/outbound/admission/sequencing/to-al-outbound-priors-past-superseded.ts';
import { EntityStatus, toResourceEntryWithKey, type ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';

const ROOM = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' };
const NOW_MS = 1_000;

describe('the priors a latest-wins copy names, per recipient, past the superseded sequences no carrier sent it', () => {
    it('names a recipient of a held row, which has no send, the prior that row\'s stamped copy named, and ends nothing', () => {
        expect(priorsPast({ b: 2 }, [superseded(latestWinsCopy(2, { b: 1 }), [])]))
            .toEqual({ priorSeqByRecipient: { b: 1 }, endedSends: [] });
    });

    it('names a recipient past a row whose every send serving it still waits for a carrier, and ends each one', () => {
        const sends = [
            send('send-new', EntityStatus.NEW, ['b']),
            send('send-retry', EntityStatus.RETRY, ['b']),
            send('send-leased', EntityStatus.RESERVED, ['b'])
        ];

        const copy = latestWinsCopy(2, { b: 1 });

        expect(priorsPast({ b: 2 }, [superseded(copy, sends)]))
            .toEqual({ priorSeqByRecipient: { b: 1 }, endedSends: sends.map((sent) => toEndedSend(copy, sent)) });
    });

    it('decides per recipient: one whose own send waits is named past, one a carrier sent it to keeps its place', () => {
        const toB = send('send-b', EntityStatus.RETRY, ['b', 'd']);
        const toC = send('send-c', EntityStatus.COMPLETED, ['c']);
        const copy = latestWinsCopy(2, { b: 1, c: 1, d: 1 });

        expect(priorsPast({ b: 2, c: 2, d: 2 }, [superseded(copy, [toB, toC])]))
            .toEqual({ priorSeqByRecipient: { b: 1, c: 2, d: 1 }, endedSends: [toEndedSend(copy, toB)] });
    });

    it('keeps the place of a recipient a finished send serves too, while ending the waiting send another one needs', () => {
        const toB = send('send-b', EntityStatus.RETRY, ['b', 'd']);
        const toC = send('send-c', EntityStatus.COMPLETED, ['c', 'd']);
        const copy = latestWinsCopy(2, { b: 1, d: 1 });

        expect(priorsPast({ b: 2, d: 2 }, [superseded(copy, [toB, toC])]))
            .toEqual({ priorSeqByRecipient: { b: 1, d: 2 }, endedSends: [toEndedSend(copy, toB)] });
    });

    it('names a recipient past a row whose send serving it was aborted before any submission, and ends nothing more (D1108)', () => {
        const toB = send('send-b', EntityStatus.ABORTED, ['b', 'd']);
        const toD = send('send-d', EntityStatus.NEW, ['d']);
        const copy = latestWinsCopy(2, { b: 1, d: 1 });

        expect(priorsPast({ b: 2, d: 2 }, [superseded(copy, [toB, toD])]))
            .toEqual({ priorSeqByRecipient: { b: 1, d: 1 }, endedSends: [toEndedSend(copy, toD)] });
    });

    it('keeps the place of a recipient another carrier\'s report named sent the superseded sequence, and still ends the waiting sends (D1108)', () => {
        const aborted = send('send-aborted', EntityStatus.ABORTED, ['b', 'c']);
        const waiting = send('send-waiting', EntityStatus.RETRY, ['d', 'e']);
        const copy = latestWinsCopy(2, { b: 1, c: 1, d: 1, e: 1 });

        const past = toALOutboundPriorsPastSuperseded({
            trackKey: 'track',
            priorSeqByRecipient: { b: 2, c: 2, d: 2, e: 2 },
            reportedSeqByRecipient: { b: 2, c: 1, d: 2 },
            rows: [superseded(copy, [aborted, waiting])]
        });

        // The WS server sent b and d sequence 2; c and e got it from no carrier.
        expect(past).toEqual({
            priorSeqByRecipient: { b: 2, c: 1, d: 2, e: 1 },
            endedSends: [toEndedSend(copy, waiting)]
        });
    });

    it('ends a waiting send though the report named every recipient it serves sent the superseded sequence (D1108)', () => {
        const waiting = send('send-waiting', EntityStatus.RETRY, ['b', 'd']);
        const copy = latestWinsCopy(2, { b: 1, d: 1 });

        const past = toALOutboundPriorsPastSuperseded({
            trackKey: 'track',
            priorSeqByRecipient: { b: 2, d: 2 },
            reportedSeqByRecipient: { b: 2, d: 2 },
            rows: [superseded(copy, [waiting])]
        });

        // The WS server sent both the sequence, so this pair's send owes them nothing: it is ended, and both keep 2.
        expect(past).toEqual({ priorSeqByRecipient: { b: 2, d: 2 }, endedSends: [toEndedSend(copy, waiting)] });
    });

    it('reads a send whose plan stated no served recipients as serving every recipient the row records', () => {
        const toAll = send('send-all', EntityStatus.COMPLETED, null);

        expect(priorsPast({ b: 2, c: 2 }, [superseded(latestWinsCopy(2, { b: 1, c: 1 }), [toAll])]))
            .toEqual({ priorSeqByRecipient: { b: 2, c: 2 }, endedSends: [] });
    });

    it('keeps every recipient\'s place when a send row is gone: what it served cannot be read', () => {
        const sends = [send('send-b', EntityStatus.RETRY, ['b']), { effectId: 'send-gone', observed: undefined }];

        expect(priorsPast({ b: 2 }, [superseded(latestWinsCopy(2, { b: 1 }), sends)]))
            .toEqual({ priorSeqByRecipient: { b: 2 }, endedSends: [] });
    });

    it('carries a chain down: the superseded sequence\'s own copy already names the prior below its predecessor', () => {
        expect(priorsPast({ b: 3 }, [superseded(latestWinsCopy(3, { b: 1 }), [])]))
            .toEqual({ priorSeqByRecipient: { b: 1 }, endedSends: [] });
    });

    it('keeps a recipient recorded at another sequence, and skips a row on another track or one the read did not find', () => {
        const copy = latestWinsCopy(2, { b: 1, c: 1 });

        expect(priorsPast({ b: 2, c: 3 }, [
            superseded(copy, [], 'other'),
            { ...superseded(copy, []), canonical: undefined },
            { stored: undefined, canonical: undefined, sends: [] }
        ])).toEqual({ priorSeqByRecipient: { b: 2, c: 3 }, endedSends: [] });
    });
});

describe('a member reading the replacement of sequence 2, which names the prior 1 sequence 2 kept', () => {
    it('delivers the replacement as an omission while it holds 1: sequence 2 is not owed', () => {
        const acceptance = observeAt(positionAt(1), latestWinsCopy(3, { b: 1 }));

        expect(acceptance.observation).toMatchObject({ status: 'omitted', lastContiguousSeq: 3, missingRanges: [] });
    });

    it('delivers the replacement in order once it holds 2', () => {
        const acceptance = observeAt(positionAt(2), latestWinsCopy(3, { b: 1 }));

        expect(acceptance.observation).toMatchObject({ status: 'in-order', lastContiguousSeq: 3, missingRanges: [] });
    });

    it('reads a late sequence 2 after the replacement as stale: it is behind the position', () => {
        const passed = observeAt(positionAt(1), latestWinsCopy(3, { b: 1 })).nextSnapshot;

        const acceptance = observeAt(passed, latestWinsCopy(2, { b: 1 }));

        expect(acceptance.observation).toMatchObject({ status: 'stale', lastContiguousSeq: 3 });
    });
});

function priorsPast(
    priorSeqByRecipient: Readonly<Record<string, number>>,
    rows: readonly ALOutboundObservedSentRow[]
): ALOutboundPriorsPastSuperseded {
    return toALOutboundPriorsPastSuperseded({ trackKey: 'track', priorSeqByRecipient, reportedSeqByRecipient: {}, rows });
}

function superseded(
    copy: ALMessage,
    sends: readonly ALOutboundObservedSend[],
    trackKey = 'track'
): ALOutboundObservedSentRow {
    const msgId = copy.id.msgId;
    const seq = copy.ordering!.seq!;
    const stored: ALStoredOutboundMessage = {
        msgId,
        reference: {
            key: { topicId: 'AL_OUTBOUND_MESSAGE', resourceId: 'scope', contextId: msgId },
            typeId: 'AL_OUTBOUND_MESSAGE',
            scope: 'scope',
            msgId,
            senderId: 'a',
            identity: msgId,
            expiresAtMs: 60_000
        },
        supersedenceKey: 'pose',
        unicastPeerId: null,
        orderingTrackKey: trackKey,
        orderingSeq: seq,
        sentPositions: copy.ordering!.priorSeqByRecipient!,
        policy: {
            persist: true,
            ackTracking: null,
            retryTracking: null,
            repairTracking: null,
            supersedenceTracking: null,
            fallbackCarrier: null
        },
        creationExpiry: 'creation-expiry',
        sendEffectIds: sends.map((row) => row.effectId),
        ended: false
    };
    return { stored, canonical: canonicalRow(copy), sends };
}

function send(
    effectId: string,
    status: EntityStatus,
    servedRecipientPeerIds: readonly string[] | null
): ALOutboundObservedSend {
    const entry = toResourceEntryWithKey(
        { topicId: 'AL_OUTBOUND', resourceId: 'scope', contextId: effectId },
        'AL_OUTBOUND',
        { effectId }
    );
    return { effectId, observed: { ...entry, status }, servedRecipientPeerIds };
}

/** A waiting send as the commit ends it: named by the superseded copy it carried. */
function toEndedSend(copy: ALMessage, sent: ALOutboundObservedSend): ALOutboundEndedSend {
    return { effectId: sent.effectId, observed: sent.observed!, msgId: copy.id.msgId, traceId: copy.id.traceId };
}

function canonicalRow(copy: ALMessage): ResourceEntry {
    const entry = toResourceEntryWithKey(
        { topicId: 'AL_OUTBOUND_MESSAGE', resourceId: 'scope', contextId: copy.id.msgId },
        'AL_OUTBOUND_MESSAGE',
        copy
    );
    return { ...entry, status: EntityStatus.COMPLETED };
}

function observeAt(snapshot: ALOrderingTrackSnapshot | undefined, msg: ALMessage): ALOrderingAcceptance {
    return computeALOrderingObservation({
        msg,
        snapshot,
        nowMs: NOW_MS,
        trackTtlMs: 60_000,
        apply: true,
        role: 'recipient',
        observer: 'addressed',
        selfPeerId: 'b',
        bufferedPriorSeqs: {},
        evictedTrack: false,
        latestWins: true,
        repairsGaps: true
    });
}

function positionAt(lastContiguousSeq: number): ALOrderingTrackSnapshot {
    return { lastContiguousSeq, bufferedSeqs: [], updatedAtMs: NOW_MS };
}

/** Origin `a`'s copy of `seq` on its latest-wins pose track, its record naming each member's prior. */
function latestWinsCopy(seq: number, priorSeqByRecipient: Readonly<Record<string, number>>): ALMessage {
    const message = newALMulticastMessage(
        {
            createdAtEpochMs: NOW_MS,
            senderId: 'a',
            route: newALRoute('position', ROOM.groupId, 'pose'),
            groupRef: ROOM,
            typeId: 'position.frame.v1',
            resource: { seq }
        }
    );
    return { ...message, ordering: { orderingKey: 'pose-track', epoch: 0, seq, priorSeqByRecipient } };
}
