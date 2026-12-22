import { useState, type ReactNode } from 'react';

import type { Match, Seat, TurnState } from './table-match.ts';

export interface GameTableProps {
    readonly title: string;
    readonly match: Match<TurnState>;
    readonly seat: Seat;
    readonly players: readonly [string, string];
    readonly board: ReactNode;
    readonly status: string;
    readonly controls?: ReactNode;
    readonly onLeave: () => void;
    readonly onResign: () => void;
    readonly onRematch: () => void;
    readonly pending?: boolean;
}
export function GameTable(props: GameTableProps) {
    const { match, seat, players, status } = props;
    const [confirm, setConfirm] = useState(false);
    const result = match.result;
    const lastMove = match.history.at(-1);
    const headline = result
        ? (result.winner === 'draw' ? 'Draw' : result.winner === seat ? 'You won' : 'You lost')
        : status;
    return (
        <main className="table">
            <section className="play">{props.board}</section>
            <aside>
                <div className="table-head">
                    <h1>{props.title}</h1>
                    <button className="link" onClick={props.onLeave} aria-label="Game library">← Library</button>
                </div>
                <div className="players">
                    {([1 - seat, seat] as const).map((index) => (
                        <div key={index} className={index === match.position.side && !result ? 'active' : ''}>
                            <i className={'piece colour' + index} />
                            {players[index]}
                        </div>
                    ))}
                </div>
                <div role="status">
                    <strong>{headline}</strong>
                    {result && <p>{result.reason}</p>}
                    {lastMove && <p>Last move: {lastMove}</p>}
                </div>
                {props.controls}
                <History match={match} />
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
            </aside>
        </main>
    );
}

function History({ match }: Pick<GameTableProps, 'match'>) {
    return (
        <div className="history">
            <h2>Moves</h2>
            {match.history.length
                ? (
                    <ol
                        ref={(list) => {
                            if (list) {
                                list.scrollTop = list.scrollHeight;
                            }
                        }}
                    >
                        {match.history.map((move, index) => <li key={index}>{move}</li>)}
                    </ol>
                )
                : <p>No moves yet</p>}
        </div>
    );
}
