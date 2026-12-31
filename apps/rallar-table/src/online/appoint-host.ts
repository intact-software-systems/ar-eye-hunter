import { rallar, type RallarRoomSession } from '@shared-web/browser/rallar.ts';
import {
    PLAYER_HOSTED_ROOM_DIRECTOR_POLICY,
    RoomDirectorSuccessionRuntime
} from '@shared-web/game/director/room-director-succession-runtime.ts';

export async function appointHost(room: Pick<RallarRoomSession, 'roomRef' | 'snapshot'>, signal: AbortSignal) {
    const session = rallar.session();
    if (!session?.guestRoom) {
        return rallar.director.appoint(room.roomRef, { signal, heartbeatTtlMs: 10_000 });
    }
    const seat = { principalId: session.clientId, sessionId: session.sessionId };
    const succession = new RoomDirectorSuccessionRuntime({
        rooms: rallar.rooms,
        session: room,
        seat,
        policy: PLAYER_HOSTED_ROOM_DIRECTOR_POLICY,
        compareDeadline: (deadline) => rallar.compareDeadline(deadline),
        appointed: () => {}
    });
    const result = await succession.appoint(seat, signal);
    if (result.left) {
        throw new Error(result.left.reason);
    }
    await rallar.rooms.session(room.roomRef).refresh({ signal });
    return rallar.director.status(room.roomRef);
}
