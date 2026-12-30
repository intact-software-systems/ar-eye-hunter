import { RoomMovePanel } from '@shared-react/room-move-panel.tsx';
import type { RallarParty } from '@shared-web/browser/parties/rallar-party.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import { RELIC_ROOM_SCOPE } from '../relic-hunters-browser.ts';
import type { RelicHuntersRuntime } from '../relic-hunters-runtime.ts';
import { resolveRelicMoveBlocker } from './resolve-relic-move-blocker.ts';

interface RelicRoomMoveProps {
    readonly party: RallarParty;
    readonly game: RelicHuntersRuntime.Connection;
}

export function RelicRoomMove({ game, party }: RelicRoomMoveProps) {
    return (
        <RoomMovePanel
            party={party}
            people={rallar.people}
            owner={game.roomMove}
            scope={RELIC_ROOM_SCOPE}
            session={game.session}
            roomId={game.roomId}
            rooms={game.rooms}
            destinations={game.directory.entries}
            connected={game.diagnostics.middlewareConnected}
            blockedReason={resolveRelicMoveBlocker(game)}
            serverClock={game.serverClock}
        />
    );
}
