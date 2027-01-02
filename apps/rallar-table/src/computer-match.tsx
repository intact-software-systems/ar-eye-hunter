import {
    useEffect,
    useRef,
    useState,
    type ComponentType,
    type Dispatch,
    type SetStateAction
} from 'react';

import { createDefaultTimers } from '@shared/resilience/timers.ts';

import { GameTable } from './game-table.tsx';
import type { computerLevels } from './library/computer-levels.ts';
import {
    createMatch,
    playTurn,
    resign,
    type BoardProps,
    type Match,
    type TableRules,
    type Turn,
    type TurnState
} from './table-match.ts';

export type Difficulty = typeof computerLevels[number];

export interface SearchRequest<P> {
    readonly id: string;
    readonly revision: number;
    readonly position: P;
    readonly level: Difficulty;
}

export interface ComputerMatchProps<P extends TurnState<number>, A, V extends TurnState<number>> {
    readonly rules: TableRules<P, A>;
    readonly view: (position: P, seat: number) => V;
    readonly Board: ComponentType<BoardProps<V, A, number>>;
    readonly colours: readonly string[];
    readonly createWorker: () => Worker;
    readonly title: string;
    readonly initialSeat: number;
    readonly level: Difficulty;
    readonly leave: () => void;
}

const timers = createDefaultTimers();
const searchTimeoutMs = 10_000;
const searchStatus = {
    first: 'Thinking…',
    retrying: 'Retrying computer move…',
    failed: 'Search interrupted'
};
type SearchState = keyof typeof searchStatus;

export function ComputerMatch<P extends TurnState<number>, A, V extends TurnState<number>>(
    { initialSeat, level, leave, rules, view, Board, colours, createWorker, title }: ComputerMatchProps<P, A, V>
) {
    const [seat, setSeat] = useState(initialSeat);
    const [match, setMatch] = useState(() => createMatch(rules, crypto.randomUUID()));
    const [search, setSearch] = useState<SearchState>('first');
    const thinking = !match.result && seat !== match.position.side;
    useComputerTurn({ rules, view, createWorker, match, thinking, search, setSearch, setMatch, level });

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
            players={players}
            status={thinking ? searchStatus[search] : 'Your turn'}
            controls={search === 'failed' && !match.result
                ? <button onClick={() => setSearch('first')}>Retry</button>
                : null}
            board={
                <Board
                    position={view(match.position, seat)}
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
            onResign={() => setMatch(resign(match, seat, colours.length))}
            onRematch={() => {
                setSearch('first');
                setSeat((seat + 1) % colours.length);
                setMatch(createMatch(rules, crypto.randomUUID()));
            }}
        />
    );
}

interface ComputerTurnInput<P extends TurnState<number>, A, V extends TurnState<number>> {
    readonly rules: TableRules<P, A>;
    readonly view: (position: P, seat: number) => V;
    readonly createWorker: () => Worker;
    readonly match: Match<P>;
    readonly thinking: boolean;
    readonly search: SearchState;
    readonly setSearch: (search: SearchState) => void;
    readonly setMatch: Dispatch<SetStateAction<Match<P>>>;
    readonly level: Difficulty;
}

function useComputerTurn<P extends TurnState<number>, A, V extends TurnState<number>>(
    { rules, view, createWorker, match, thinking, search, setSearch, setMatch, level }: ComputerTurnInput<P, A, V>
) {
    // Keep the loaded engine through human turns, even if the device loses its connection.
    const engine = useRef<Worker | null>(null);
    function stopEngine() {
        engine.current?.terminate();
        engine.current = null;
    }
    useEffect(() => stopEngine, [match.id, match.result, createWorker]);
    useEffect(() => {
        if (!thinking || search === 'failed') {
            return;
        }
        function interrupt(reason: 'silence' | 'failure') {
            stopEngine();
            setSearch(reason === 'silence' && search === 'first' ? 'retrying' : 'failed');
        }
        try {
            engine.current ??= createWorker();
        }
        catch {
            interrupt('failure');
            return;
        }
        return startSearch({
            worker: engine.current,
            request: {
                id: match.id,
                revision: match.revision,
                position: view(match.position, match.position.side),
                level
            },
            interrupt,
            accept(turn: Turn<A, number>) {
                const next = playTurn(rules, match, turn);
                if (next === match) {
                    interrupt('failure');
                    return;
                }
                setSearch('first');
                setMatch((current) => current === match ? next : current);
            }
        });
    }, [rules, view, createWorker, match, level, thinking, search, setSearch, setMatch]);
}

interface ComputerSearch<V, A> {
    readonly worker: Worker;
    readonly request: SearchRequest<V>;
    interrupt(reason: 'silence' | 'failure'): void;
    accept(turn: Turn<A, number>): void;
}

function startSearch<V, A>({ worker, request, interrupt, accept }: ComputerSearch<V, A>) {
    let active = true;
    const cancelTimeout = timers.schedule(() => {
        if (stop()) {
            interrupt('silence');
        }
    }, searchTimeoutMs);
    function stop() {
        if (!active) {
            return false;
        }
        active = false;
        cancelTimeout();
        worker.onmessage = null;
        worker.onerror = null;
        worker.onmessageerror = null;
        return true;
    }
    function fail() {
        if (stop()) {
            interrupt('failure');
        }
    }
    worker.onerror = fail;
    worker.onmessageerror = fail;
    worker.onmessage = ({ data }: MessageEvent<Turn<A, number>>) => {
        if (stop()) {
            accept(data);
        }
    };
    try {
        worker.postMessage(request);
    }
    catch {
        fail();
    }
    return () => {
        stop();
    };
}
