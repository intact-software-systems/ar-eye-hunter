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
    const { game, state } = connection;
    const Friend = game.friend;
    return (
        <Friend
            key={state?.series ?? ''}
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
