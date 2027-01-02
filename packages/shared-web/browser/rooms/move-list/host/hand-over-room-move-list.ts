import { computePresentRoomPlayers } from '@shared/api/group-presence/present-room-players.ts';

import { toObservedRoomPresence } from '../../../state-read/to-observed-room-presence.ts';
import type { GroupSnapshot } from '../../room-group-state-translation.ts';
import type { RoomMoveListPlace } from '../room-move-list-place.ts';
import type { RoomMoveListDirector } from './room-move-list-director.ts';
import type { RoomMoveListHost } from './room-move-list-host.ts';

const SUCCESSOR_WAIT_MS = 10_000;

export interface HandOverRoomMoveListInput {
    readonly host: RoomMoveListHost;
    readonly director: RoomMoveListDirector;
    readonly snapshot: GroupSnapshot;
    readonly nowEpochMs: number;
    /** The host's own principal, which cannot succeed itself. */
    readonly hostPrincipalId: string;
    readonly principalId: string | null;
    readonly signal: AbortSignal | undefined;
}

/**
 * Stops taking changes, waits until the successor confirms the whole list, and only then changes the appointment. So the
 * next host starts with every accepted move. When it cannot, this browser stays the host. It stays so too, and the promise
 * rejects, when the signal aborts before the appointment is asked for. Aborted later, a hand-over that comes about is answered
 * as one.
 */
export async function handOverRoomMoveList(input: HandOverRoomMoveListInput): Promise<RoomMoveListPlace.HandOver> {
    const { host, director, signal } = input;
    const successor = findSuccessor(input);
    if (successor === undefined) {
        return { status: 'refused', code: 'no-successor' };
    }
    host.startHandOver(successor.principalId);
    const isHeld = await host.followers.waitUntilHeld(successor.sessionId, SUCCESSOR_WAIT_MS, signal);
    if (!isHeld || signal?.aborted) {
        host.cancelHandOver();
        signal?.throwIfAborted();
        return { status: 'refused', code: 'successor-behind' };
    }
    if (await director.appoint(successor, signal)) {
        return { status: 'handed-over', principalId: successor.principalId };
    }
    signal?.throwIfAborted();
    return { status: 'refused', code: 'appointment-refused' };
}

/** A present player whose browser runs the list; one that already holds everything comes first. */
function findSuccessor(
    { host, snapshot, nowEpochMs, hostPrincipalId, principalId }: HandOverRoomMoveListInput
): RoomMoveListDirector.Seat | undefined {
    const players = computePresentRoomPlayers(toObservedRoomPresence(snapshot, nowEpochMs), nowEpochMs)
        .map((member) => member.principalId)
        .filter((player) => player !== hostPrincipalId && (principalId === null || player === principalId));
    const seats = players.flatMap((player) =>
        snapshot.activeSessions
            .filter((session) => session.principalId === player && host.followers.hasSpoken(session.sessionId))
            .map((session) => ({ principalId: player, sessionId: session.sessionId }))
    );
    return seats.find((seat) => host.followers.holdsAll(seat.sessionId)) ?? seats[0];
}
