import type { TableRoom } from '../table-room.ts';
import { ReconnectControls } from './reconnect-controls.tsx';
import { useTableConnection } from './use-table-connection.ts';

export interface EndedTable {
    readonly title: string;
    /** The finished match, which the closed table no longer shows. */
    readonly result: string | undefined;
    readonly status: string;
}

export interface GroupTableProps {
    readonly table: TableRoom;
    readonly leave: () => void;
    readonly onEnd: (ended: EndedTable) => void;
}

export function GroupTable(props: GroupTableProps) {
    const connection = useTableConnection(props);
    const { game, seriesKey } = connection;
    // A player-hosted board can start independently. Wait until the referee confirms its series first.
    if (!connection.state && (props.table.resuming || !('counts' in game))) {
        return (
            <main className="page lobby">
                <button className="link back" onClick={props.leave}>← Game library</button>
                <p role="status">
                    {props.table.resuming || connection.offline ? 'Reconnecting…' : 'Connecting to table…'}
                </p>
                <ReconnectControls connection={connection} />
            </main>
        );
    }
    // The table server refuses a game that the room keeps, so each game here has its board.
    const Friend = 'friend' in game ? game.friend : undefined;
    return Friend && (
        <Friend
            key={seriesKey}
            table={{ ...props.table, game }}
            connection={connection}
            onEnd={props.onEnd}
            leave={() => {
                connection.leave();
                props.leave();
            }}
        />
    );
}
