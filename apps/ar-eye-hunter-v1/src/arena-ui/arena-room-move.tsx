import type { RallarParty } from '@shared-web/browser/parties/rallar-party.ts';
import { useRef, useState } from 'react';

import { RoomMovePanel } from '@shared-react/room-move-panel.tsx';
import { rallar } from '@shared-web/browser/rallar.ts';
import { RallarRoomMove } from '@shared-web/browser/rooms/move/rallar-room-move.ts';
import type { ArenaConnection } from '../game/arena-runtime/arena-connection-contracts.ts';
import { ARENA_ROOM_SCOPE } from '../game/arena-runtime/arena-room-entry.ts';

interface ArenaRoomMoveProps {
    readonly party: RallarParty;
    readonly arena: ArenaConnection;
}

export function ArenaRoomMove({ arena, party }: ArenaRoomMoveProps) {
    const current = useRef(arena);
    current.current = arena;
    const [owner] = useState(() =>
        RallarRoomMove.createBrowser(rallar, async (_destination, run) => {
            const reason = toMoveBlocker(current.current);
            if (reason) {
                throw new Error(reason);
            }
            return await run();
        }, { scope: ARENA_ROOM_SCOPE })
    );
    return (
        <RoomMovePanel
            party={party}
            people={rallar.people}
            owner={owner}
            scope={ARENA_ROOM_SCOPE}
            session={arena.session}
            roomId={arena.roomId}
            rooms={arena.rooms}
            destinations={arena.openRooms}
            connected={arena.connectionState === 'connected'}
            blockedReason={toMoveBlocker(arena)}
            serverClock={rallar}
        />
    );
}

function toMoveBlocker(arena: ArenaConnection): string | null {
    if (arena.leaving) {
        return 'Wait until you have left the arena before moving together.';
    }
    if (arena.spectating) {
        return 'Spectators stay. Join as player before proposing or confirming a move.';
    }
    if (arena.arenaSnapshot?.match?.status === 'active') {
        return 'Finish the current match before moving together.';
    }
    return null;
}
