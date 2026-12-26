import {
    useLayoutEffect,
    useRef,
    useState,
    type ReactNode
} from 'react';

import { useRecordGame } from './library/use-record-game.ts';
import type { Match, TurnState } from './table-match.ts';

export interface GameTableProps {
    readonly gameId: string;
    readonly title: string;
    readonly match: Match<TurnState<number>>;
    readonly seat: number;
    readonly players: readonly string[];
    readonly board: ReactNode;
    readonly status: string;
    readonly controls?: ReactNode;
    readonly onLeave: () => void;
    readonly onResign: () => void;
    readonly onRematch: () => void;
    readonly pending?: boolean;
}

export function GameTable(props: GameTableProps) {
    useRecordGame(props);
    const result = props.match.result;
    const status = result
        ? (result.winner === 'draw' ? 'Draw' : result.winner === props.seat ? 'You won' : 'You lost')
        : props.status;
    return <TableSurface {...props} status={status} />;
}

export function TableSurface(props: GameTableProps) {
    const { match, seat, players, status } = props;
    const result = match.result;
    const lastMove = match.history.at(-1);
    return (
        <main className="table" data-game={props.gameId}>
            <section className="play">{props.board}</section>
            <aside>
                <div className="table-head">
                    <h1>{props.title}</h1>
                    <button className="link" onClick={props.onLeave} aria-label="Game library">← Library</button>
                </div>
                <div className="players">
                    {players.map((_, i) => (seat + i + 1) % players.length).map((index) => (
                        <div key={index} className={index === match.position.side && !result ? 'active' : ''}>
                            <i className={'piece colour' + index} />
                            {players[index]}
                        </div>
                    ))}
                </div>
                <div role="status">
                    <strong>{status}</strong>
                    {result && <p>{result.reason}</p>}
                    {lastMove && <p>Last move: {lastMove}</p>}
                </div>
                {props.controls}
                <History match={match} />
                <MatchActions
                    key={seat}
                    match={match}
                    pending={props.pending}
                    onRematch={props.onRematch}
                    onResign={props.onResign}
                />
            </aside>
        </main>
    );
}

export function History({ match }: Pick<GameTableProps, 'match'>) {
    const moves = useRef<HTMLOListElement>(null);
    useLayoutEffect(() => {
        const list = moves.current;
        if (list) {
            list.scrollTop = list.scrollHeight;
        }
    }, [match.history.length]);

    return (
        <div className="history">
            <h2>Moves</h2>
            {match.history.length
                ? (
                    <ol ref={moves} aria-label="Moves">
                        {match.history.map((move, index) => <li key={index}>{move}</li>)}
                    </ol>
                )
                : <p>No moves yet</p>}
        </div>
    );
}

function MatchActions(props: Pick<GameTableProps, 'match' | 'pending' | 'onRematch' | 'onResign'>) {
    const [confirm, setConfirm] = useState(false);
    const result = props.match.result;
    return (
        <div className="actions">
            {result
                ? (
                    <button className="primary" disabled={props.pending} onClick={props.onRematch}>
                        Rematch
                    </button>
                )
                : confirm
                ? (
                    <>
                        <button onClick={() => setConfirm(false)}>Cancel</button>
                        <button
                            disabled={props.pending}
                            onClick={() => {
                                setConfirm(false);
                                props.onResign();
                            }}
                        >
                            Confirm resignation
                        </button>
                    </>
                )
                : <button disabled={props.pending} onClick={() => setConfirm(true)}>Resign</button>}
        </div>
    );
}
