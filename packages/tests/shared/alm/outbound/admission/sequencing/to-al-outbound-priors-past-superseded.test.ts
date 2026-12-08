import { describe, expect, it } from 'vitest';

import { newALMulticastMessage, newALRoute, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALOrderingTrackSnapshot } from '@shared/al-contracts/al-runtime.ts';
import { computeALOrderingObservation, type ALOrderingAcceptance } from '@shared/alm/compute-al-ordering-observation.ts';
import type { ALStoredOutboundMessage } from '@shared/alm/outbound/admission/al-outbound-admission-validation.ts';
import {
    toALOutboundPriorsPastUnsent,
    toALOutboundUnsentSuperseded,
    type ALOutboundEndedSend,
    type ALOutboundSupersededSend
} from '@shared/alm/outbound/admission/sequencing/to-al-outbound-priors-past-superseded.ts';
import { EntityStatus, toResourceEntryWithKey, type ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';

const ROOM = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' };
const NOW_MS = 1_000;

describe('the superseded rows a latest-wins admission names a recipient past', () => {
    it('reads the stamped copy of a held row, which has no send: no carrier has it, and the commit ends nothing', () => {
        const copy = latestWinsCopy(2, 1);

        expect(toALOutboundUnsentSuperseded('track', [superseded(2, canonicalRow(copy, EntityStatus.RESERVED), [])]))
            .toEqual({ copies: [copy], endedSends: [] });
    });

    it('reads the stamped copy of a dispatched row whose every send still waits for a carrier, and ends each send', () => {
        const copy = latestWinsCopy(2, 1);
        const sends = [
            send('send-new', EntityStatus.NEW),
            send('send-retry', EntityStatus.RETRY),
            send('send-leased', EntityStatus.RESERVED)
        ];

        expect(toALOutboundUnsentSuperseded('track', [superseded(2, canonicalRow(copy, EntityStatus.COMPLETED), sends)]))
            .toEqual({ copies: [copy], endedSends: sends });
    });

    it('keeps the place of a row a carrier finished a send of, or whose send row is gone, and ends none of its sends', () => {
        const copy = latestWinsCopy(2, 1);
        const dispatched = canonicalRow(copy, EntityStatus.COMPLETED);

        expect(toALOutboundUnsentSuperseded('track', [
            superseded(2, dispatched, [send('send-retry', EntityStatus.RETRY), send('send-done', EntityStatus.COMPLETED)]),
            superseded(2, dispatched, [send('send-retry', EntityStatus.RETRY), { effectId: 'send-gone', observed: undefined }])
        ])).toEqual({ copies: [], endedSends: [] });
    });

    it('skips a row on another track, and a row whose canonical row or stored row the read did not find', () => {
        const copy = latestWinsCopy(2, 1);

        expect(toALOutboundUnsentSuperseded('track', [
            superseded(2, canonicalRow(copy, EntityStatus.NEW), [], 'other'),
            superseded(2, undefined, []),
            { stored: undefined, canonical: undefined, sends: [] }
        ])).toEqual({ copies: [], endedSends: [] });
    });
});

describe('the priors a latest-wins copy names past the unsent sequences it supersedes', () => {
    it('names a recipient last recorded at the unsent sequence the prior that sequence\'s stamped copy named', () => {
        expect(toALOutboundPriorsPastUnsent({ b: 2 }, [latestWinsCopy(2, 1)])).toEqual({ b: 1 });
    });

    it('carries a chain down: the unsent sequence\'s own copy already names the prior below its predecessor', () => {
        expect(toALOutboundPriorsPastUnsent({ b: 3 }, [latestWinsCopy(3, 1)])).toEqual({ b: 1 });
    });

    it('keeps a recipient recorded at another sequence', () => {
        expect(toALOutboundPriorsPastUnsent({ b: 1, c: 3 }, [latestWinsCopy(2, 1)])).toEqual({ b: 1, c: 3 });
    });
});

describe('a member reading the replacement of sequence 2, which names the prior 1 sequence 2 kept', () => {
    it('delivers the replacement as an omission while it holds 1: sequence 2 is not owed', () => {
        const acceptance = observeAt(positionAt(1), latestWinsCopy(3, 1));

        expect(acceptance.observation).toMatchObject({ status: 'omitted', lastContiguousSeq: 3, missingRanges: [] });
    });

    it('delivers the replacement in order once it holds 2', () => {
        const acceptance = observeAt(positionAt(2), latestWinsCopy(3, 1));

        expect(acceptance.observation).toMatchObject({ status: 'in-order', lastContiguousSeq: 3, missingRanges: [] });
    });

    it('reads a late sequence 2 after the replacement as stale: it is behind the position', () => {
        const passed = observeAt(positionAt(1), latestWinsCopy(3, 1)).nextSnapshot;

        const acceptance = observeAt(passed, latestWinsCopy(2, 1));

        expect(acceptance.observation).toMatchObject({ status: 'stale', lastContiguousSeq: 3 });
    });
});

function superseded(
    seq: number,
    canonical: ResourceEntry | undefined,
    sends: readonly ALOutboundSupersededSend[],
    trackKey = 'track'
) {
    const stored: ALStoredOutboundMessage = {
        msgId: `msg-${seq}`,
        reference: {
            key: { topicId: 'AL_OUTBOUND_MESSAGE', resourceId: 'scope', contextId: `msg-${seq}` },
            typeId: 'AL_OUTBOUND_MESSAGE',
            scope: 'scope',
            msgId: `msg-${seq}`,
            senderId: 'a',
            identity: `msg-${seq}`,
            expiresAtMs: 60_000
        },
        supersedenceKey: 'pose',
        unicastPeerId: null,
        orderingTrackKey: trackKey,
        orderingSeq: seq,
        sentPositions: { b: seq - 1 },
        policy: { persist: true, ackTracking: null, retryTracking: null, repairTracking: null, supersedenceTracking: null },
        creationExpiry: 'creation-expiry',
        sendEffectIds: sends.map((row) => row.effectId),
        ended: false
    };
    return { stored, canonical, sends };
}

function send(effectId: string, status: EntityStatus): ALOutboundEndedSend {
    const entry = toResourceEntryWithKey(
        { topicId: 'AL_OUTBOUND', resourceId: 'scope', contextId: effectId },
        'AL_OUTBOUND',
        { effectId }
    );
    return { effectId, observed: { ...entry, status } };
}

function canonicalRow(copy: ALMessage, status: EntityStatus): ResourceEntry {
    const entry = toResourceEntryWithKey(
        { topicId: 'AL_OUTBOUND_MESSAGE', resourceId: 'scope', contextId: copy.id.msgId },
        'AL_OUTBOUND_MESSAGE',
        copy
    );
    return { ...entry, status };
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

/** Origin `a`'s copy of `seq` on its latest-wins pose track, its record naming `priorSeq` for the member `b`. */
function latestWinsCopy(seq: number, priorSeq: number): ALMessage {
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
    return { ...message, ordering: { orderingKey: 'pose-track', epoch: 0, seq, priorSeqByRecipient: { b: priorSeq } } };
}
