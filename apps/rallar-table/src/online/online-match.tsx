import {
    useEffect,
    useState,
    type ComponentType
} from 'react';

import { GameTable } from '../game-table.tsx';
import { RememberOpponent } from '../opponents/remember-opponent.tsx';
import { GameChoice } from '../party/game-choice.tsx';
import type { GroupTableProps } from '../party/group-table.tsx';
import type { useTableConnection } from '../party/use-table-connection.ts';
import type { BoardProps, TurnState } from '../table-match.ts';
import { reconnectTable } from '../table-room.ts';
import { OnlineTable, type OnlineView } from './online-table.ts';

export interface FriendMatchProps extends GroupTableProps {
    readonly connection: ReturnType<typeof useTableConnection>;
}

interface OnlineMatchProps<P extends TurnState, A>
    extends FriendMatchProps, Pick<OnlineTable.Config<P, A>, 'rules' | 'isAction' | 'isPosition'> {
    readonly Board: ComponentType<BoardProps<P, A>>;
    readonly colours: readonly [string, string];
}

export function OnlineMatch<P extends TurnState, A>(props: OnlineMatchProps<P, A>) {
    const { table, leave, colours, Board, connection } = props;
    const { session, view, offline, error, reconnect } = useOnlineMatch(props);
    const controls = (
        <>
            {error && <p role="alert">{error}</p>}
            {view?.moveError && <p role="alert">{view.moveError}</p>}
            {(offline || !view?.connected) && <button onClick={() => void reconnect()}>Reconnect</button>}
        </>
    );
    if (!view?.match) {
        return (
            <main className="page lobby">
                <button className="link back" onClick={leave}>← Game library</button>
                <h1>{table.game.name}</h1>
                <p role="status">{view?.status ?? 'Connecting…'}</p>
                {controls}
            </main>
        );
    }
    const { match, seat } = view;
    return (
        <GameTable
            key={match.id}
            match={match}
            title={table.game.name}
            gameId={props.rules.id}
            seat={seat}
            status={offline
                ? 'Reconnecting…'
                : view.canPlay
                ? 'Your turn'
                : view.status === 'Connected'
                ? 'Friend’s turn'
                : view.status}
            players={[
                (seat === 0 ? 'You' : 'Friend') + ' · ' + colours[0],
                (seat === 1 ? 'You' : 'Friend') + ' · ' + colours[1]
            ]}
            board={
                <Board
                    key={view.boardGeneration}
                    position={match.position}
                    ended={!!match.result}
                    seat={seat}
                    disabled={offline || !view.canPlay}
                    onTurn={(action) => session.play(action)}
                />
            }
            controls={
                <div className="connection">
                    {view.connected && !offline ? '● Online' : '○ Offline'}
                    {match.result && <p>{view.status}</p>}
                    {view.principals && <RememberOpponent principals={view.principals} colours={colours} />}
                    {controls}
                    {match.result && view.connected && !offline && (
                        <GameChoice match={match} table={table} connection={connection} />
                    )}
                </div>
            }
            pending={offline || !view.connected || view.pending ||
                !!match.result && (!view.canRematch || !!connection.state?.proposal)}
            onResign={() => session.resign()}
            onRematch={() => session.rematch()}
            onLeave={leave}
        />
    );
}

function useOnlineMatch<P extends TurnState, A>(
    { table, connection, rules, isAction, isPosition, onEnd }: OnlineMatchProps<P, A>
) {
    const [view, setView] = useState<OnlineView<P>>();
    const [waitingForRoom, setWaitingForRoom] = useState(false);
    const [error, setError] = useState('');
    const [session] = useState(() =>
        new OnlineTable({
            room: table.room,
            series: connection.state?.series,
            rules,
            isAction,
            isPosition,
            changed: (next) => {
                if (next.ended) {
                    onEnd({ title: table.game.name, status: next.status });
                }
                else {
                    setView(next);
                }
            }
        })
    );
    const [lifetime] = useState(() => new AbortController());
    useEffect(() => {
        void session.start().catch(() => {
            if (!lifetime.signal.aborted) {
                onEnd({ title: table.game.name, status: 'Unable to start. Please rejoin the table.' });
            }
        });
        return () => {
            lifetime.abort();
            session.stop();
        };
    }, [session, lifetime]);

    useEffect(() => {
        if (waitingForRoom && !connection.offline) {
            session.sync();
            setWaitingForRoom(false);
        }
    }, [waitingForRoom, connection.offline, session]);

    async function reconnect() {
        setError('');
        if (connection.offline) {
            setWaitingForRoom(true);
            connection.reconnect();
            return;
        }
        try {
            await reconnectTable(table.room, lifetime.signal);
            if (!lifetime.signal.aborted) {
                session.sync();
            }
        }
        catch {
            if (!lifetime.signal.aborted) {
                setError('Reconnect failed. Try again.');
            }
        }
    }
    return { session, view, offline: connection.offline || waitingForRoom, error, reconnect };
}
