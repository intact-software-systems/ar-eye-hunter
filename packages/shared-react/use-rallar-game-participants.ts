import {
    readRallarGameRoomParticipants,
    type RallarGameServerClock
} from '@shared-web/game/match/rallar-game-participation.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import type { RallarGameParticipant } from '@shared/rallar-game/rematch.ts';
import { useEffect, useEffectEvent, useState } from 'react';

/** The room's present players, read again each second; the last ones read while the page holds no server time. */
export function useRallarGameParticipants(
    room: GroupSnapshot | undefined,
    serverClock: RallarGameServerClock
): readonly RallarGameParticipant[] {
    const [lastRead, setLastRead] = useState<readonly RallarGameParticipant[]>([]);
    const refresh = useEffectEvent(() =>
        setLastRead((previous) => readRallarGameRoomParticipants(room, serverClock) ?? previous)
    );
    useEffect(() => {
        refresh();
        const timer = setInterval(refresh, 1_000);
        return () => clearInterval(timer);
    }, [room]);
    return readRallarGameRoomParticipants(room, serverClock) ?? lastRead;
}
