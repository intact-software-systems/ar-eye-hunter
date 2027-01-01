import { decodeExactGroupRef } from '../../encoding/decode-exact-group-ref.ts';
import type { PlainJsonRecord, PlainJsonValue } from '../../repository/compare-plain-json.ts';
import {
    requireEpoch,
    requireExactKeys,
    requireExactOptionalKeys,
    requirePositiveInteger
} from '../exact-object-decoding.ts';
import { assertValidRallarRouteId } from '../rallar-validation.ts';
import { decodeCourtActivity } from './court-setup.ts';
import {
    decodeEventOffer,
    decodeEventParty,
    decodeEventProposal,
    decodeEventRecord,
    decodeExpiredEventOffer
} from './decode-room-event.ts';
import { decodeEventHandover } from './room-event-handover.ts';
import type { RoomEvent } from './room-event.ts';

const privateViewFields = {
    required: [
        'isOrganizer',
        'principalId',
        'lobby',
        'revision',
        'closesAt',
        'closed',
        'courts',
        'queue',
        'proposals',
        'offer',
        'handover',
        'lastExpiredOffer'
    ],
    optional: ['recoveryClaim', 'matchedActivity', 'eveningPoints', 'eveningStanding', 'queuePosition']
};

function decodeCourt(value: PlainJsonValue): RoomEvent.View['courts'][number] {
    const row = decodeEventRecord(value, 'Event court');
    requireExactOptionalKeys({
        value: row,
        required: ['groupId', 'capacity', 'occurrence', 'availableSeats'],
        optional: ['activity', 'accepted', 'playersNeeded'],
        label: 'Event court'
    });
    requireEpoch(row.capacity, 'Court capacity');
    requireEpoch(row.occurrence, 'Court occurrence');
    requireEpoch(row.availableSeats, 'Available seats');
    const { playersNeeded } = row;
    if (playersNeeded !== undefined) {
        requireEpoch(playersNeeded, 'Players needed');
    }
    if (
        (playersNeeded !== undefined && playersNeeded > row.capacity) ||
        (row.accepted !== undefined && row.accepted !== true) || !row.capacity || !row.occurrence ||
        row.availableSeats > row.capacity
    ) {
        throw new TypeError('Invalid court availability.');
    }
    return {
        groupId: assertValidRallarRouteId(row.groupId),
        capacity: row.capacity,
        ...(playersNeeded !== undefined && { playersNeeded }),
        ...(row.accepted === true && { accepted: true }),
        ...decodeCourtActivity(row.activity),
        occurrence: row.occurrence,
        availableSeats: row.availableSeats
    };
}

function decodePlayerProgress(row: PlainJsonRecord, queue: RoomEvent.Party | null) {
    const { eveningPoints, eveningStanding, queuePosition } = row;
    if (eveningPoints !== undefined) {
        requireEpoch(eveningPoints, 'Evening points');
    }
    if (queuePosition !== undefined) {
        requirePositiveInteger(queuePosition, 'Queue position');
    }
    if (
        (queuePosition !== undefined) !== !!queue?.activity ||
        (eveningStanding !== undefined && eveningPoints === undefined)
    ) {
        throw new TypeError('Inconsistent private event view.');
    }
    return {
        ...(queuePosition !== undefined && { queuePosition }),
        ...(eveningStanding !== undefined && { eveningStanding: decodeEveningStanding(eveningStanding) }),
        ...(eveningPoints !== undefined && { eveningPoints })
    };
}

function decodeEveningStanding(value: PlainJsonValue) {
    const row = decodeEventRecord(value, 'Evening standing');
    requireExactKeys(row, ['rank', 'tied', 'participants'], 'Evening standing');
    const { rank, tied, participants } = row;
    requirePositiveInteger(rank, 'Evening rank');
    requirePositiveInteger(participants, 'Evening participants');
    if (typeof tied !== 'boolean' || rank > participants || (tied && rank === participants)) {
        throw new TypeError('Invalid evening standing.');
    }
    return { rank, tied, participants };
}

export function decodeRoomEventView(value: unknown): RoomEvent.View {
    const row = decodeEventRecord(value, 'Private event view');
    requireExactOptionalKeys({
        value: row,
        ...privateViewFields,
        label: 'Private event view'
    });
    const { recoveryClaim, matchedActivity } = row;
    const lobby = decodeExactGroupRef(row.lobby, 'Event lobby');
    const principalId = assertValidRallarRouteId(row.principalId);
    requireEpoch(row.revision, 'Event revision');
    requireEpoch(row.closesAt, 'Event closing time');
    if (
        !row.revision || typeof row.isOrganizer !== 'boolean' || typeof row.closed !== 'boolean' ||
        (row.closed && row.isOrganizer) || !Array.isArray(row.proposals) || !Array.isArray(row.courts)
    ) {
        throw new TypeError('Invalid private event view.');
    }
    const courts = row.courts.map(decodeCourt);
    const proposals = row.proposals.map(decodeEventProposal);
    const queue = row.queue === null ? null : decodeEventParty(row.queue);
    const offer = row.offer === null ? null : decodeEventOffer(row.offer);
    const lastExpiredOffer = row.lastExpiredOffer === null ? null : decodeExpiredEventOffer(row.lastExpiredOffer);
    const handover = row.handover === null ? null : decodeEventHandover(row.handover);
    const view = {
        ...decodePlayerProgress(row, queue),
        ...(matchedActivity !== undefined && { matchedActivity: assertValidRallarRouteId(matchedActivity) }),
        ...(recoveryClaim !== undefined && { recoveryClaim: assertValidRallarRouteId(recoveryClaim) }),
        isOrganizer: row.isOrganizer,
        principalId,
        handover,
        lastExpiredOffer,
        lobby,
        courts,
        proposals,
        queue,
        offer,
        closed: row.closed,
        revision: row.revision,
        closesAt: row.closesAt
    };
    assertConsistentView(view);
    return view;
}

function assertConsistentView(view: RoomEvent.View) {
    const { lobby, courts, proposals, principalId, offer, lastExpiredOffer, queue, handover } = view;
    const selected = courts.some((court) => court.activity);
    if (
        selected && view.matchedActivity !== undefined ||
        [...courts, ...proposals, ...(queue ? [queue] : [])].some((entry) => !!entry.activity !== selected)
    ) {
        throw new TypeError('Inconsistent court activities.');
    }
    if (
        lastExpiredOffer && (view.closed || offer || queue || lastExpiredOffer.deadline > view.closesAt ||
            lastExpiredOffer.offerRevision > view.revision || !courts.some((c) =>
                c.groupId === lastExpiredOffer.groupId && c.occurrence >= lastExpiredOffer.occurrence
            ))
    ) {
        throw new TypeError('Inconsistent expired court offer.');
    }
    if (
        handover &&
        (view.closed || handover.expiresAt > view.closesAt ||
            (handover.offeredBy !== principalId && handover.recipientId !== principalId))
    ) {
        throw new TypeError('Handover belongs to a different player or event.');
    }
    if (
        !courts.length || new Set([lobby.groupId, ...courts.map((c) => c.groupId)]).size !== courts.length + 1 ||
        (queue && !queue.players.includes(principalId)) || proposals.some((p) => !p.players.includes(principalId)) ||
        (offer &&
            (offer.offerRevision > view.revision || queue ||
                !courts.some((c) => c.groupId === offer.groupId && c.occurrence === offer.occurrence) ||
                (offer.deadline !== null && offer.deadline > view.closesAt))) ||
        (view.closed &&
            (offer || queue || proposals.length ||
                courts.some((c) => c.availableSeats > 0 || c.playersNeeded !== undefined)))
    ) {
        throw new TypeError('Inconsistent private event view.');
    }
}
