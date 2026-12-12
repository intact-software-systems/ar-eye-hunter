import { Temporal } from '@js-temporal/polyfill';
import { describe, expect, it } from 'vitest';

import type {
    ALOutboundRecordedSequence,
    ALOutboundRecordedSetBackRead
} from '@shared/alm/outbound/admission/sequencing/resolve-al-outbound-recorded-set-back-seq.ts';
import {
    mayALOutboundSendsReach,
    type ALOutboundObservedSend
} from '@shared/alm/outbound/admission/sequencing/to-al-outbound-priors-past-superseded.ts';
import {
    toALOutboundRecordedSentPositionUnwinds,
    type ALOutboundReportTrackPositions
} from '@shared/alm/outbound/server-control/compute-al-outbound-ordering-report-admission.ts';
import { EntityStatus, type ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';

const EXPIRE_AT = 60_000;

describe('the recording carrier pair\'s positions a report sets back: only recipients no send of the handed-over message reached (D1108)', () => {
    it('sets back a dropped recipient whose every serving send was aborted before submission, or never attempted before the pair ended the message', () => {
        const sends = [
            send(EntityStatus.ABORTED, 1, ['d']),
            send(EntityStatus.RETRY, 0, ['d']),
            send(EntityStatus.NEW, 0, ['e'])
        ];

        expect(toUnwoundRecipients(track(sends, ['d', 'e']))).toEqual(['d', 'e']);
    });

    it('keeps a dropped recipient a send still waits to serve while the pair has not ended the message: its carrier still sends it', () => {
        const sends = [
            send(EntityStatus.ABORTED, 1, ['e']),
            send(EntityStatus.RETRY, 0, ['d']),
            send(EntityStatus.NEW, 0, ['f'])
        ];
        const live = track(sends, ['d', 'e', 'f']);

        expect(toUnwoundRecipients({ ...live, recordedSetBack: read([recorded(2, sends, { d: 1, e: 1, f: 1 }, false)]) }))
            .toEqual(['e']);
    });

    it.each(
        [
            ['completed', send(EntityStatus.COMPLETED, 1, ['d'])],
            ['in flight under its lease', send(EntityStatus.RESERVED, 1, ['d'])],
            ['retrying after an attempt ran', send(EntityStatus.RETRY, 1, ['d'])],
            ['failed', send(EntityStatus.FAILED, 20, ['d'])],
            ['serving every recipient', send(EntityStatus.COMPLETED, 1, null)],
            ['gone, so whom it served cannot be read', { effectId: 'send-gone', observed: undefined }]
        ] as const
    )('keeps a dropped recipient a send may have reached at its sequence: one %s', (_, reaching) => {
        expect(toUnwoundRecipients(track([send(EntityStatus.ABORTED, 1, ['d']), reaching], ['d']))).toEqual([]);
    });

    it('sets back nobody when the pair\'s row of the message, and so its sends, could not be read', () => {
        expect(toUnwoundRecipients({ ...track([], ['d']), recordedSetBack: undefined })).toEqual([]);
    });

    it('sets back a dropped recipient no send serves, and leaves one the server reached', () => {
        expect(toUnwoundRecipients(track([send(EntityStatus.COMPLETED, 1, ['b'])], ['b', 'd'], ['b']))).toEqual(['d']);
    });

    it('leaves a recipient the server reached though no RTC send reached it: the WS copy carried the sequence to it', () => {
        expect(toUnwoundRecipients(track([send(EntityStatus.ABORTED, 1, ['b', 'd'])], ['b', 'd'], ['b']))).toEqual(['d']);
    });

    it('leaves a recipient the pair holds at another sequence: its own later send moved it, or it was never sent this one', () => {
        const positions = track([send(EntityStatus.ABORTED, 1, null)], ['d']);

        expect(toUnwoundRecipients({ ...positions, recordedPositions: { c: 1, d: 2, e: 3 } })).toEqual(['d']);
    });
});

describe('the sequence a set-back leaves a recipient at: the highest the pair may have carried it (D1108)', () => {
    const aborted = [send(EntityStatus.ABORTED, 1, null)];
    const completed = [send(EntityStatus.COMPLETED, 1, null)];

    it('sets a recipient back to where the reported sequence\'s recording read it, when a send of that sequence may have reached it', () => {
        const sequences = [recorded(3, aborted, { d: 2 }), recorded(2, completed, { d: 1 })];

        expect(toSetBacks({ ...track(aborted, ['d'], [], 3), recordedSetBack: read(sequences) })).toEqual({ d: 2 });
    });

    it('walks past every lower sequence no send of the pair carried the recipient, and stops at one a send may have', () => {
        const sequences = [
            recorded(5, aborted, { d: 4, e: 4 }),
            recorded(4, aborted, { d: 3, e: 3 }),
            recorded(3, [send(EntityStatus.COMPLETED, 1, ['e']), send(EntityStatus.ABORTED, 1, ['d'])], { d: 1, e: 1 }),
            recorded(1, completed, { d: 0, e: 0 })
        ];

        expect(toSetBacks({ ...track(aborted, ['d', 'e'], [], 5), recordedSetBack: read(sequences) })).toEqual({ d: 1, e: 3 });
    });

    it('removes the row of a recipient the pair carried nothing: it stands at no sequence', () => {
        const sequences = [recorded(3, aborted, { d: 2 }), recorded(2, aborted, { d: 0 })];

        expect(toSetBacks({ ...track(aborted, ['d'], [], 3), recordedSetBack: read(sequences) })).toEqual({ d: 0 });
    });

    it.each(
        [
            ['the pair holds no row of, as after its message expired', [recorded(3, aborted, { d: 2 })]],
            ['whose row never recorded the recipient, with nothing the pair indexes below it', [
                recorded(3, aborted, { d: 2 }),
                recorded(2, aborted, { b: 1 })
            ]],
            ['whose row recorded nobody, with nothing the pair indexes below it', [recorded(3, aborted, { d: 2 }), recorded(2, aborted, null)]]
        ] as const
    )('stops at a sequence %s: it cannot be ruled out', (_, sequences) => {
        expect(toSetBacks({ ...track(aborted, ['d'], [], 3), recordedSetBack: read(sequences) })).toEqual({ d: 2 });
    });

    it('steps below a sequence the other carrier minted to the next one the pair indexes, and from a row there that never recorded the recipient to the one below it', () => {
        const sequences = [
            recorded(6, aborted, { d: 5 }),
            recorded(4, [send(EntityStatus.COMPLETED, 1, ['b'])], { b: 3 }),
            recorded(3, aborted, { d: 2 }),
            recorded(2, completed, { d: 1 })
        ];

        expect(toSetBacks({ ...track(aborted, ['d'], [], 6), recordedSetBack: read(sequences, [5]) })).toEqual({ d: 2 });
    });

    it('stops at a sequence the other carrier minted when the pair indexes nothing below it', () => {
        const sequences = [recorded(3, aborted, { d: 2 })];

        expect(toSetBacks({ ...track(aborted, ['d'], [], 3), recordedSetBack: read(sequences, [2]) })).toEqual({ d: 2 });
    });

    it('stops at a sequence the pair indexes whose row the read did not reach', () => {
        const sequences = [recorded(3, aborted, { d: 2 })];

        expect(toSetBacks({ ...track(aborted, ['d'], [], 3), recordedSetBack: read(sequences, [], [2]) })).toEqual({ d: 2 });
    });

    it('sets nobody back whose reported row recorded no position below the sequence', () => {
        const sequences = [recorded(3, aborted, { d: 3, e: 4 })];

        expect(toSetBacks({ ...track(aborted, ['d', 'e'], [], 3), recordedSetBack: read(sequences) })).toEqual({});
    });
});

describe('whether a message\'s sends may reach a recipient, when its row names no send (D1108)', () => {
    it('may, while the pair has not ended the message: a held row\'s dispatch still writes its sends', () => {
        expect(mayALOutboundSendsReach({ ended: false, sends: [] }, 'd')).toBe(true);
    });

    it('may not, once the pair ended the message: nothing was ever handed to a carrier', () => {
        expect(mayALOutboundSendsReach({ ended: true, sends: [] }, 'd')).toBe(false);
    });
});

function toUnwoundRecipients(positions: ALOutboundReportTrackPositions): readonly string[] {
    return Object.keys(toSetBacks(positions));
}

/** Each recipient the report sets back, with the sequence its row then holds. */
function toSetBacks(positions: ALOutboundReportTrackPositions): Readonly<Record<string, number>> {
    return Object.fromEntries(
        toALOutboundRecordedSentPositionUnwinds(positions, EXPIRE_AT).flatMap((mutation) =>
            mutation.kind === 'unwind-recorded-sent-position' ? [[mutation.recipientPeerId, mutation.seq]] : []
        )
    );
}

/**
 * A report of sequence `seq` on one track, of a copy the pair ended, whose recorded recipients it also recorded at
 * `seq`, each read at the sequence before it.
 */
function track(
    sends: readonly ALOutboundObservedSend[],
    recordedPeerIds: readonly string[],
    reached: readonly string[] = [],
    seq = 2
): ALOutboundReportTrackPositions {
    return {
        positions: {
            trackKey: 'track',
            seq,
            priorSeqByRecipient: Object.fromEntries(reached.map((peerId) => [peerId, seq - 1]))
        },
        roomFloor: undefined,
        recordedPositions: Object.fromEntries(recordedPeerIds.map((peerId) => [peerId, seq])),
        recordedSetBack: read([
            recorded(seq, sends, Object.fromEntries(recordedPeerIds.map((peerId) => [peerId, seq - 1])))
        ])
    };
}

/** A set-back's read whose pair indexes every row it found, and `indexedSeqs` beside them. */
function read(
    sequences: readonly ALOutboundRecordedSequence[],
    otherCarrierSeqs: readonly number[] = [],
    indexedSeqs: readonly number[] = []
): ALOutboundRecordedSetBackRead {
    const recordedSeqs = [...sequences.map((sequence) => sequence.seq), ...indexedSeqs].toSorted((left, right) => left - right);
    return { recordedSeqs, sequences, otherCarrierSeqs };
}

/** The pair's row of one sequence: its sends, where its recording read each recipient, and whether the pair ended it. */
function recorded(
    seq: number,
    sends: readonly ALOutboundObservedSend[],
    sentPositions: Readonly<Record<string, number>> | null,
    ended = true
): ALOutboundRecordedSequence {
    return { seq, ended, sends, sentPositions };
}

function send(
    status: EntityStatus,
    attempts: number,
    servedRecipientPeerIds: readonly string[] | null
): ALOutboundObservedSend {
    const observed: ResourceEntry = {
        key: { topicId: 'AL_OUTBOUND', resourceId: 'pair', contextId: `send-${status}-${attempts}` },
        resource: '{}',
        typeId: 'AL_OUTBOUND:send',
        audit: {
            date: Temporal.PlainTime.from('00:00'),
            createdBy: 'test',
            createdTs: Temporal.PlainDateTime.from('2026-12-12T00:00'),
            expiryTs: Temporal.Instant.fromEpochMilliseconds(EXPIRE_AT)
        },
        status,
        dequeueAudit: { attempts }
    };
    return { effectId: observed.key.contextId, observed, servedRecipientPeerIds };
}
