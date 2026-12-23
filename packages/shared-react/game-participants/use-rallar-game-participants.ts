import {
    readRallarGameRoomParticipants,
    type RallarGameServerClock
} from '@shared-web/game/match/rallar-game-participation.ts';
import { toScopedRoomKey } from '@shared/api/api-type-utils.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import type { RallarGameParticipant } from '@shared/rallar-game/rematch.ts';
import { useEffect, useEffectEvent, useState } from 'react';

interface RoomParticipants {
    readonly roomKey: string | undefined;
    readonly participants: readonly RallarGameParticipant[];
}

/** The room's present players, read again each second; the last ones read of it while the page holds no server time. */
export function useRallarGameParticipants(
    room: GroupSnapshot | undefined,
    serverClock: RallarGameServerClock
): readonly RallarGameParticipant[] {
    const roomKey = room && toScopedRoomKey(room.group);
    const [lastRead, setLastRead] = useState<RoomParticipants>({ roomKey: undefined, participants: [] });
    const refresh = useEffectEvent(() => {
        const participants = readRallarGameRoomParticipants(room, serverClock);
        if (participants) {
            setLastRead({ roomKey, participants });
        }
    });
    useEffect(() => {
        refresh();
        const timer = setInterval(refresh, 1_000);
        return () => clearInterval(timer);
    }, [room]);
    return readRallarGameRoomParticipants(room, serverClock) ??
        (lastRead.roomKey === roomKey ? lastRead.participants : []);
}
