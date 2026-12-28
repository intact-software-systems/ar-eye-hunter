import type { MatchSide } from '../matchmaking/match-side.ts';
import type { RoomEvent } from './room-event.ts';

export function requireOpposingCourtLayout(courtCapacities: unknown): asserts courtCapacities is readonly number[] {
    if (
        !Array.isArray(courtCapacities) || courtCapacities.length > 32 ||
        !courtCapacities.includes(2) || Array.from(courtCapacities).some((seats) => seats !== 1 && seats !== 2)
    ) {
        throw new TypeError('Opposing play needs a two-seat court and supports only single and two-seat courts');
    }
}

export function opposingSides(event: RoomEvent) {
    if (!event.opposingInvitationId) {
        return;
    }
    return new Map(event.guestClaims?.map((claim) => [claim.principalId, claim.matchSide]));
}

function playerSide(sides: ReadonlyMap<string, MatchSide | undefined>, principalId: string) {
    const side = sides.get(principalId);
    if (!side) {
        throw new TypeError('An opposing player must have an invitation claim.');
    }
    return side;
}

export function assertOpposingQueueEntry(players: readonly string[]): void {
    if (players.length !== 1) {
        throw new TypeError('Opposing players queue individually.');
    }
}

export function assertStoredOpposingCourts(event: RoomEvent): void {
    const sides = opposingSides(event);
    if (!sides) {
        return;
    }
    requireOpposingCourtLayout(event.courts.map((court) => court.capacity));
    for (const party of [...event.queue, ...event.proposals]) {
        assertOpposingQueueEntry(party.players);
        playerSide(sides, party.players[0]);
    }
    for (const { principalId } of event.expiredOffers ?? []) {
        playerSide(sides, principalId);
    }
    for (const court of event.courts) {
        const occupied = court.seats.map((seat) => playerSide(sides, seat.principalId));
        if (new Set(occupied).size !== occupied.length) {
            throw new TypeError('Players on the same side cannot occupy one court.');
        }
    }
}

export function resolveOpposingCourt(
    courts: readonly RoomEvent.Court[],
    party: RoomEvent.Party,
    sides: ReadonlyMap<string, MatchSide | undefined>
) {
    const side = playerSide(sides, party.players[0]);
    let empty: RoomEvent.Court | undefined;
    let waiting: RoomEvent.Court | undefined;
    for (const court of courts) {
        const first = court.seats[0];
        if (!first) {
            empty ??= court;
        }
        else if (
            court.seats.length < court.capacity && playerSide(sides, first.principalId) !== side &&
            (!waiting || first.offerRevision < waiting.seats[0].offerRevision)
        ) {
            waiting = court;
        }
    }
    // A newly emptied earlier court must not jump ahead of an opponent already waiting.
    return waiting ?? empty;
}
