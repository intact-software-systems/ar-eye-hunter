import type { RallarRoomState } from '@shared-web/browser/rallar.ts';
import { toShownRooms } from '@shared-web/browser/rooms/room-group-state-translation.ts';
import type { RallarGameAuthorityClientStatus } from '@shared/rallar-game/mod.ts';

import type { RelicHuntersRuntime } from '../relic-hunters-runtime.ts';
import { toRelicRoomDiagnostics } from '../relic-runtime-diagnostics.ts';

interface RelicRoomConnectionInput {
    readonly connection: RelicHuntersRuntime.Connection;
    readonly room: RallarRoomState;
    readonly clientId: string;
    readonly authority: RallarGameAuthorityClientStatus | undefined;
}

interface RelicRoomConnection {
    readonly change: 'none' | 'role' | 'room';
    readonly connection: RelicHuntersRuntime.Connection;
}

/** The connection in the room the platform shows; another room or role ends what belonged to the previous one. */
export function toRelicRoomConnection(
    { connection, room, clientId, authority }: RelicRoomConnectionInput
): RelicRoomConnection {
    const participation = toParticipation(room, clientId);
    const roomId = room.shownRoom?.group.groupId;
    const roomChanged = roomId !== connection.roomId;
    const changed = roomChanged || participation !== connection.participation;
    const next = {
        ...connection,
        rooms: toShownRooms(room),
        participation,
        onlinePlayerCount: room.shownRoom && !room.currentRoom
            ? connection.onlinePlayerCount
            : room.members.filter((member) =>
                member.status === 'active' && member.role !== 'spectator' && member.isOnline
            ).length,
        roomId,
        snapshot: roomChanged ? undefined : connection.snapshot,
        roundTransition: roomChanged ? undefined : connection.roundTransition,
        lastHunterEvent: changed ? undefined : connection.lastHunterEvent
    };
    return {
        change: roomChanged ? 'room' : changed ? 'role' : 'none',
        connection: {
            ...next,
            diagnostics: {
                ...next.diagnostics,
                ...toRelicRoomDiagnostics(next, authority),
                lastSnapshotSource: roomChanged ? undefined : next.diagnostics.lastSnapshotSource,
                commandInFlight: changed ? undefined : next.diagnostics.commandInFlight
            }
        }
    };
}

function toParticipation(
    room: RallarRoomState,
    clientId: string
): RelicHuntersRuntime.Connection['participation'] {
    const member = room.shownRoom?.members.find((entry) => entry.principalId === clientId && entry.status === 'active');
    return member && (member.role === 'spectator' ? 'spectator' : 'player');
}
