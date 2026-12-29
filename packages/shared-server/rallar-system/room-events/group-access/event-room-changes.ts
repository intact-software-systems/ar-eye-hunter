import type { RoomChange } from './compute-event-room-change.ts';
import type { EventRoomAccessEffects } from './event-room-access-effects.ts';

export function eventRoomChanges(input: EventRoomAccessEffects.Input): Map<string, RoomChange[]> {
    const { before, after, command, lobbyRef } = input;
    const changes = new Map<string, RoomChange[]>();
    const add = (id: string, change: RoomChange) => changes.set(id, [...(changes.get(id) ?? []), change]);
    if (!before) {
        add(
            lobbyRef.groupId,
            input.guestCreation ? { kind: 'open', capacity: input.guestCreation.capacity } : { kind: 'attach' }
        );
        for (const court of after.courts) {
            add(court.groupId, { kind: 'open', capacity: court.capacity });
        }
        return changes;
    }
    if (before.organizerId !== after.organizerId) {
        for (const id of [lobbyRef.groupId, ...after.courts.map((court) => court.groupId)]) {
            add(id, { kind: 'handover', priorOrganizer: before.organizerId });
        }
    }
    for (const court of after.courts) {
        const old = before.courts.find((c) => c.groupId === court.groupId)!;
        const previous = new Set(old.seats.filter((seat) => seat.deadline === null).map((seat) => seat.principalId));
        const current = new Set(court.seats.filter((seat) => seat.deadline === null).map((seat) => seat.principalId));
        for (const principal of previous) {
            if (!current.has(principal)) {
                add(court.groupId, { kind: 'release', principal });
            }
        }
        for (const principal of current) {
            if (!previous.has(principal)) {
                add(court.groupId, { kind: 'admit', principal });
            }
        }
        if (after.closed && !before.closed) {
            add(court.groupId, { kind: 'close' });
        }
    }
    for (const { destination, grants } of after.destinations ?? []) {
        const old = before.destinations?.find((launch) => launch.destination.matchId === destination.matchId);
        if (!old) {
            const court = after.courts.find((court) => court.groupId === destination.courtId);
            if (!court) {
                throw new TypeError('No host court.');
            }
            add(destination.room.groupId, { kind: 'open', capacity: court.capacity, destination });
        }
        for (const grant of grants) {
            if (grant.sessionId && !old?.grants.some((previous) => previous.sessionId === grant.sessionId)) {
                add(destination.room.groupId, { kind: 'admit', principal: grant.clientId });
            }
        }
    }
    for (const { destination, grants } of before.destinations ?? []) {
        const next = after.destinations?.find((launch) => launch.destination.matchId === destination.matchId);
        for (const grant of grants) {
            if (grant.sessionId && !next?.grants.some((current) => current.sessionId === grant.sessionId)) {
                add(destination.room.groupId, { kind: 'release', principal: grant.clientId });
            }
        }
        if (!next) {
            add(destination.room.groupId, { kind: 'close' });
        }
    }
    if (command.action === 'redeem-transfer' && input.actor) {
        const source = before.guestTransfers?.find((candidate) => candidate.digest === command.transferDigest);
        if (!source) {
            throw new TypeError('No guest transfer to commit.');
        }
        add(lobbyRef.groupId, { kind: 'remove', principal: source.principalId });
        add(lobbyRef.groupId, { kind: 'admit', principal: input.actor.principalId });
    }
    if (command.action === 'remove') {
        add(lobbyRef.groupId, { kind: 'remove', principal: command.targetId });
        if (command.rotateVerifier && !after.opposingInvitationId) {
            add(lobbyRef.groupId, { kind: 'rotate', verifier: command.rotateVerifier });
        }
    }
    if (after.closed && !before.closed) {
        add(lobbyRef.groupId, { kind: 'close' });
    }
    return changes;
}
