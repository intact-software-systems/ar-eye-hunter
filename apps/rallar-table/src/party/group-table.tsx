import type { TableRoom } from '../table-room.ts';
import { ReconnectFailed } from './reconnect-failed.tsx';
import { useTableConnection } from './use-table-connection.ts';

export interface EndedTable {
    readonly title: string;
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
                {connection.failed && <ReconnectFailed />}
                {connection.offline && <button onClick={connection.reconnect}>Reconnect</button>}
            </main>
        );
    }
    const Friend = game.friend;
    return (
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
