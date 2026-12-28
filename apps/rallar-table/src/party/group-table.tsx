import type { TableRoom } from '../table-room.ts';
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
    if (props.table.resuming && !connection.state) {
        return (
            <main className="page lobby">
                <button className="link back" onClick={props.leave}>← Game library</button>
                <p role="status">Reconnecting…</p>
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
