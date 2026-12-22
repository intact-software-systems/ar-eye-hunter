import { useEffect, useRef, useState } from 'react';

import { GameTable } from '../game-table.tsx';
import { OnlineTable, type OnlineView } from '../online/online-table.ts';
import { reconnectTable, type TableRoom } from '../table-room.ts';

import { CheckersBoard } from './checkers-board.tsx';
import { checkers } from './checkers-game.tsx';
import type { Position } from './checkers.ts';
import { isPath, isPosition } from './is-position.ts';

export function FriendMatch({ table, leave }: { readonly table: TableRoom; readonly leave: () => void; }) {
    const [view, setView] = useState<OnlineView<Position>>();
    const [offline, setOffline] = useState(!navigator.onLine);
    const [error, setError] = useState('');
    const [session] = useState(() =>
        new OnlineTable({ room: table.room, rules: checkers, isAction: isPath, isPosition, changed: setView })
    );
    const lifetime = useRef(new AbortController());
    useEffect(() => {
        const owner = lifetime.current;
        window.addEventListener('offline', () => setOffline(true), { signal: owner.signal });
        void session.start().catch(() => setError('Unable to start. Please rejoin the table.'));
        return () => {
            owner.abort();
            session.stop();
        };
    }, [session]);
    async function reconnect() {
        setError('');
        try {
            await reconnectTable(table.room, lifetime.current.signal);
            if (!lifetime.current.signal.aborted) {
                setOffline(false);
                session.sync();
            }
        }
        catch {
            setError('Reconnect failed. Try again.');
        }
    }
    const controls = (
        <>
            {error && <p role="alert">{error}</p>}
            {!view?.ended && (offline || !view?.connected) && (
                <button onClick={() => void reconnect()}>Reconnect</button>
            )}
        </>
    );
    if (!view?.match || view.ended) {
        return (
            <main className="page lobby">
                <button className="link back" onClick={leave}>← Game library</button>
                <h1>Checkers</h1>
                <p role="status">{view?.ended ? 'Table closed' : view?.status ?? 'Connecting…'}</p>
                {controls}
            </main>
        );
    }
    const { match, seat } = view;
    return (
        <GameTable
            key={match.id}
            match={match}
            title="Checkers"
            seat={seat}
            status={offline
                ? 'Reconnecting…'
                : view.canPlay
                ? 'Your turn'
                : view.status === 'Connected'
                ? 'Friend’s turn'
                : view.status}
            players={[0 === seat ? 'You · Red' : 'Friend · Red', 1 === seat ? 'You · Ivory' : 'Friend · Ivory']}
            board={
                <CheckersBoard
                    position={match.position}
                    seat={seat}
                    disabled={offline || !view.canPlay}
                    onTurn={(action) => session.play(action)}
                />
            }
            controls={
                <div className="connection">
                    {view.connected && !offline ? '● Online' : '○ Offline'}
                    {match.result && <p>{view.status}</p>}
                    {controls}
                </div>
            }
            pending={offline || !view.connected || view.pending || !!match.result && !view.canRematch}
            onResign={() => session.resign()}
            onRematch={() => session.rematch()}
            onLeave={leave}
        />
    );
}
