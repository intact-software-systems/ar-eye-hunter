import type { GroupRef } from '@shared/api/group-types.ts';
import type { RoomEvent } from '@shared/api/room-events/room-event.ts';
import type { RoomChange } from './compute-event-room-change.ts';
export function appendDestinationChanges(
    before: RoomEvent,
    after: RoomEvent,
    add: (ref: GroupRef, change: RoomChange) => void
) {
    for (const { destination, grants } of after.destinations ?? []) {
        const old = before.destinations?.find((launch) => launch.destination.matchId === destination.matchId);
        if (!old) {
            const court = after.courts.find((court) => court.groupId === destination.courtId);
            if (!court) {
                throw new TypeError('No host court.');
            }
            add(destination.room, { kind: 'open', capacity: court.capacity, destination });
        }
        for (const grant of grants) {
            if (grant.sessionId && !old?.grants.some((previous) => previous.sessionId === grant.sessionId)) {
                add(destination.room, { kind: 'admit', principal: grant.clientId });
            }
        }
    }
    for (const { destination, grants } of before.destinations ?? []) {
        const next = after.destinations?.find((launch) => launch.destination.matchId === destination.matchId);
        for (const grant of grants) {
            if (grant.sessionId && !next?.grants.some((current) => current.sessionId === grant.sessionId)) {
                add(destination.room, { kind: 'release', principal: grant.clientId });
            }
        }
        if (!next) {
            add(destination.room, { kind: 'close' });
        }
    }
}
