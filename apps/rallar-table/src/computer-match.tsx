import { useEffect, useState, type ComponentType, type Dispatch, type SetStateAction } from 'react';
import { GameTable } from './game-table.tsx';
import {
    createMatch,
    playTurn,
    resign,
    type BoardProps,
    type Match,
    type Seat,
    type TableRules,
    type Turn,
    type TurnState
} from './table-match.ts';

export type Difficulty = 'Easy' | 'Medium' | 'Hard';
export interface SearchRequest<P> {
    readonly id: string;
    readonly revision: number;
    readonly position: P;
    readonly level: Difficulty;
}

export interface ComputerMatchProps<P extends TurnState, A> {
    readonly rules: TableRules<P, A>;
    readonly Board: ComponentType<BoardProps<P, A>>;
    readonly colours: readonly [string, string];
    readonly createWorker: () => Worker;
    readonly title: string;
    readonly initialSeat: Seat;
    readonly level: Difficulty;
    readonly leave: () => void;
}

export function ComputerMatch<P extends TurnState, A>(
    { initialSeat, level, leave, rules, Board, colours, createWorker, title }: ComputerMatchProps<P, A>
) {
    const [seat, setSeat] = useState(initialSeat);
    const [match, setMatch] = useState(() => createMatch(rules, crypto.randomUUID()));
    const [failed, setFailed] = useState(false);
    const thinking = !match.result && seat !== match.position.side;
    useComputerTurn({ rules, createWorker, match, thinking, failed, setFailed, setMatch, level });
    const players = colours.map((colour, index) =>
        (index === seat ? 'You' : 'Computer (' + level + ')') + ' · ' + colour
    );
    return (
        <GameTable
            key={match.id}
            title={title}
            gameId={rules.id}
            match={match}
            seat={seat}
            players={[players[0], players[1]]}
            status={failed ? 'Search interrupted' : thinking ? 'Thinking…' : 'Your turn'}
            controls={failed && !match.result
                ? <button onClick={() => setFailed(false)}>Retry</button>
                : null}
            board={
                <Board
                    position={match.position}
                    ended={!!match.result}
                    seat={seat}
                    disabled={thinking || !!match.result}
                    onTurn={(action) =>
                        setMatch((current) =>
                            playTurn(rules, current, { id: match.id, revision: match.revision, seat, action })
                        )}
                />
            }
            onLeave={leave}
            onResign={() => setMatch(resign(match, seat))}
            onRematch={() => {
                setFailed(false);
                setSeat(seat === 0 ? 1 : 0);
                setMatch(createMatch(rules, crypto.randomUUID()));
            }}
        />
    );
}

interface ComputerTurnInput<P extends TurnState, A> {
    readonly rules: TableRules<P, A>;
    readonly createWorker: () => Worker;
    readonly match: Match<P>;
    readonly thinking: boolean;
    readonly failed: boolean;
    readonly setFailed: (failed: boolean) => void;
    readonly setMatch: Dispatch<SetStateAction<Match<P>>>;
    readonly level: Difficulty;
}
function useComputerTurn<P extends TurnState, A>(
    { rules, createWorker, match, thinking, failed, setFailed, setMatch, level }: ComputerTurnInput<P, A>
) {
    useEffect(() => {
        if (!thinking || failed) {
            return;
        }
        let worker: Worker;
        try {
            worker = createWorker();
        }
        catch {
            setFailed(true);
            return;
        }
        let active = true;
        const fail = () => {
            if (active) {
                setFailed(true);
            }
        };
        worker.onerror = fail;
        worker.onmessageerror = fail;
        worker.onmessage = ({ data }: MessageEvent<Turn<A>>) => {
            if (!active) {
                return;
            }
            const next = playTurn(rules, match, data);
            if (next === match) {
                setFailed(true);
                return;
            }
            setMatch((current) => current === match ? next : current);
        };
        worker.postMessage(
            { id: match.id, revision: match.revision, position: match.position, level } satisfies SearchRequest<P>
        );
        return () => {
            active = false;
            worker.terminate();
        };
    }, [rules, createWorker, match, level, thinking, failed]);
}
