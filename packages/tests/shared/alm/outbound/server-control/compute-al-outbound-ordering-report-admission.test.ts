import { Temporal } from '@js-temporal/polyfill';
import { describe, expect, it } from 'vitest';

import type { ALOutboundObservedSend } from '@shared/alm/outbound/admission/sequencing/to-al-outbound-priors-past-superseded.ts';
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

        expect(toUnwoundRecipients({ ...live, recordedSends: { ended: false, sends } })).toEqual(['e']);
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
        expect(toUnwoundRecipients({ ...track([], ['d']), recordedSends: undefined })).toEqual([]);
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

function toUnwoundRecipients(positions: ALOutboundReportTrackPositions): readonly string[] {
    return toALOutboundRecordedSentPositionUnwinds(positions, EXPIRE_AT).flatMap((mutation) =>
        mutation.kind === 'unwind-recorded-sent-position' ? [mutation.recipientPeerId] : []
    );
}

/** A report of sequence 2 on one track, of a copy the pair ended, whose recorded recipients it also recorded at 2. */
function track(
    sends: readonly ALOutboundObservedSend[],
    recorded: readonly string[],
    reached: readonly string[] = []
): ALOutboundReportTrackPositions {
    return {
        positions: {
            trackKey: 'track',
            seq: 2,
            priorSeqByRecipient: Object.fromEntries(reached.map((peerId) => [peerId, 1]))
        },
        roomFloor: undefined,
        recordedPositions: Object.fromEntries(recorded.map((peerId) => [peerId, 2])),
        originPriorSeqByRecipient: {},
        recordedSends: { ended: true, sends }
    };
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
