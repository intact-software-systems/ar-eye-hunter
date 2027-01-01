import { deriveRallarMatchStandings } from '../../rallar-match/standings.ts';
import { isSameGroupRef } from '../api-type-utils.ts';
import { requireEpoch, requireExactKeys, requireOneOf, requireRecord } from '../exact-object-decoding.ts';
import { assertValidRallarRouteId } from '../rallar-validation.ts';
import { isGuestInvitationVerifier } from '../room-guests/invitation.ts';
import { decodeCourtDestination, type CourtDestination } from './court-destination.ts';
import type { RoomEvent } from './room-event.ts';

/** Who vouches for a collected result: the game's server, or the players of the match together. */
export const COURT_RECEIPT_TRUSTS = ['server-validated', 'player-agreed'] as const;

export interface CourtReceipt {
    readonly destination: CourtDestination;
    readonly trust: typeof COURT_RECEIPT_TRUSTS[number];
    readonly digest: string;
    readonly awards: readonly { readonly principalId: string; readonly points: number; }[];
}

export function decodeCourtReceipt(value: unknown): CourtReceipt {
    const row = requireRecord(value, 'Result receipt');
    requireExactKeys(row, ['destination', 'trust', 'digest', 'awards'], 'Result receipt');
    if (!isGuestInvitationVerifier(row.digest) || !Array.isArray(row.awards) || !row.awards.length) {
        throw new TypeError('Missing match result.');
    }
    const awards = row.awards.map((entry) => {
        const award = requireRecord(entry, 'Evening points');
        requireExactKeys(award, ['principalId', 'points'], 'Evening points');
        requireEpoch(award.points, 'Evening points');
        return { principalId: assertValidRallarRouteId(award.principalId), points: award.points };
    });
    if (
        new Set(awards.map((a) => a.principalId)).size !== awards.length ||
        awards.some((a) => a.points >= awards.length)
    ) {
        throw new TypeError('Invalid match awards.');
    }
    return {
        destination: decodeCourtDestination(row.destination),
        trust: requireOneOf(row.trust, COURT_RECEIPT_TRUSTS, 'Result trust'),
        digest: row.digest,
        awards
    };
}

export function assertCourtReceipts(event: RoomEvent) {
    const matches = new Set<string>();
    const occurrences = new Set<string>();
    for (const { destination, awards } of event.receipts ?? []) {
        const court = event.courts.find((c) => c.groupId === destination.courtId);
        const occurrence = JSON.stringify([destination.courtId, destination.occurrence]);
        if (
            !court || !isSameGroupRef(event.lobby, destination.lobby) || destination.occurrence > court.occurrence ||
            awards.length > court.capacity || matches.has(destination.matchId) || occurrences.has(occurrence)
        ) {
            throw new TypeError('Invalid receipt binding.');
        }
        matches.add(destination.matchId);
        occurrences.add(occurrence);
    }
}

/** The collected result of the court's current round. The court then waits for its release. */
export function getCourtReceipt(
    { receipts }: Pick<RoomEvent, 'receipts'>,
    { groupId, occurrence }: Pick<RoomEvent.Court, 'groupId' | 'occurrence'>
): CourtReceipt | undefined {
    return receipts?.find(({ destination }) =>
        destination.courtId === groupId && destination.occurrence === occurrence
    );
}

export function assertCourtRelease(
    event: RoomEvent,
    court: RoomEvent.Court,
    command: Extract<RoomEvent.Command, { action: 'release'; }>
) {
    if (command.activity && event.courts.some((c) => c.capacity !== court.capacity)) {
        throw new TypeError('Unequal courts cannot exchange activities.');
    }
    const launch = event.destinations?.find(({ destination }) => destination.courtId === court.groupId);
    if (
        launch && !command.abandon &&
        !event.receipts?.some(({ destination }) => destination.matchId === launch.destination.matchId)
    ) {
        throw new TypeError('Collect the result or abandon the match explicitly.');
    }
}

export function eveningAward(
    event: RoomEvent,
    principalId: string
): Pick<RoomEvent.View, 'eveningPoints' | 'eveningStanding'> {
    const totals = new Map<string, number>();
    for (const receipt of event.receipts ?? []) {
        for (const award of receipt.awards) {
            totals.set(award.principalId, (totals.get(award.principalId) ?? 0) + award.points);
        }
    }
    const eveningPoints = totals.get(principalId);
    if (eveningPoints === undefined) {
        return event.receipts ? { eveningPoints: 0 } : {};
    }
    const standings = deriveRallarMatchStandings({
        rows: Array.from(totals, ([participantId, points]) => ({ participantId, sessionIds: [], metrics: { points } }))
    });
    const player = standings.find((row) => row.participantId === principalId);
    if (!player) {
        throw new Error('Missing award recipient in evening standings.');
    }
    const tied = standings.some((row) => row !== player && row.tieGroup === player.tieGroup);
    return { eveningPoints, eveningStanding: { rank: player.rank, tied, participants: standings.length } };
}
