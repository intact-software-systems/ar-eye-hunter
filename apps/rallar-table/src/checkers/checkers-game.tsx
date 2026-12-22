import { useEffect, useState, type Dispatch, type SetStateAction } from 'react';

import { GameTable } from '../game-table.tsx';
import { createMatch, playTurn, resign, type Match, type Seat, type TableRules, type Turn } from '../table-match.ts';

import { CheckersBoard } from './checkers-board.tsx';
import { applyTurn, createPosition, type Position } from './checkers.ts';
import type { Difficulty, SearchRequest } from './search.ts';

export const checkers: TableRules<Position, readonly string[]> = {
    id: 'checkers',
    version: 1,
    initial: () => createPosition(),
    apply: applyTurn,
    describe: (path) => path.join('–')
};
export const colours = ['Red', 'Ivory'] as const;
const levels = ['Easy', 'Medium', 'Hard'] as const;

export function CheckersGame({ leave, friend }: { readonly leave: () => void; readonly friend: () => void; }) {
    const [seat, setSeat] = useState<Seat>(0);
    const [level, setLevel] = useState<Difficulty>('Medium');
    const [started, setStarted] = useState(false);
    if (started) {
        return <ComputerGame initialSeat={seat} level={level} leave={leave} />;
    }
    return (
        <main className="page">
            <button className="link back" onClick={leave}>← Game library</button>
            <section className="setup">
                <img src="/checkers.webp" alt="Red and ivory wooden checkers on a maple board" />
                <div>
                    <h1>Checkers</h1>
                    <p>2 players　•　15–30 min</p>
                    <hr />
                    <h2>Choose opponent</h2>
                    <OpponentChoice friend={friend} />
                    <h2>Difficulty</h2>
                    <div className="levels">
                        {levels.map((value) => (
                            <button
                                key={value}
                                aria-pressed={level === value}
                                onClick={() => setLevel(value)}
                            >
                                {value}
                            </button>
                        ))}
                    </div>
                    <h2>Your pieces</h2>
                    <div className="colours">
                        {colours.map((name, index) => (
                            <button
                                key={name}
                                aria-pressed={seat === index}
                                onClick={() => setSeat(index === 0 ? 0 : 1)}
                            >
                                <i className={'piece colour' + index} />
                                {name}
                            </button>
                        ))}
                    </div>
                    <button className="primary" onClick={() => setStarted(true)}>Start game　→</button>
                    <CheckersHelp />
                </div>
            </section>
        </main>
    );
}

interface ComputerGameProps {
    readonly initialSeat: Seat;
    readonly level: Difficulty;
    readonly leave: () => void;
}
function ComputerGame({ initialSeat, level, leave }: ComputerGameProps) {
    const [seat, setSeat] = useState(initialSeat);
    const [match, setMatch] = useState(() => createMatch(checkers, crypto.randomUUID()));
    const [failed, setFailed] = useState(false);
    const thinking = !match.result && seat !== match.position.side;
    useComputerTurn({ match, thinking, failed, setFailed, setMatch, level });
    const players = colours.map((colour, index) =>
        (index === seat ? 'You' : 'Computer (' + level + ')') + ' · ' + colour
    );
    return (
        <GameTable
            key={match.id}
            title="Checkers"
            match={match}
            seat={seat}
            players={[players[0], players[1]]}
            status={failed ? 'Search interrupted' : thinking ? 'Thinking…' : 'Your turn'}
            controls={failed && !match.result
                ? <button onClick={() => setFailed(false)}>Retry</button>
                : null}
            board={
                <CheckersBoard
                    position={match.position}
                    seat={seat}
                    disabled={thinking || !!match.result}
                    onTurn={(action) =>
                        setMatch((current) =>
                            playTurn(checkers, current, { id: match.id, revision: match.revision, seat, action })
                        )}
                />
            }
            onLeave={leave}
            onResign={() => setMatch(resign(match, seat))}
            onRematch={() => {
                setFailed(false);
                setSeat(seat === 0 ? 1 : 0);
                setMatch(createMatch(checkers, crypto.randomUUID()));
            }}
        />
    );
}

export function CheckersHelp() {
    return (
        <details>
            <summary>How to play</summary>
            <p>
                Red moves first. Select a piece and move one dark square diagonally forward. If you can jump an
                opponent, you must. Finish all jumps with that piece. Choose any complete route. Reach the far edge to
                become a king and end your turn. Kings also move and jump backwards.
            </p>
            <p>
                Win by leaving your opponent no legal turn. A third identical position with the same player to move, or
                80 turns without a capture or a man moving, is a draw.
            </p>
        </details>
    );
}

function OpponentChoice({ friend }: { readonly friend: () => void; }) {
    return (
        <div className="modes">
            <div className="selected">
                <svg
                    width="38"
                    height="38"
                    viewBox="0 0 32 32"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.2"
                    aria-hidden="true"
                >
                    <rect x="4" y="10" width="24" height="18" rx="6" />
                    <path d="M16 10V5M1 17v5m30-5v5M11 17v4m10-4v4" strokeLinecap="round" />
                    <circle cx="16" cy="4" r="2" />
                </svg>Computer
            </div>
            <button onClick={friend}>
                <svg
                    width="38"
                    height="38"
                    viewBox="0 0 32 32"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    aria-hidden="true"
                >
                    <circle cx="12" cy="10" r="5" />
                    <path d="M2 27v-2a10 10 0 0 1 20 0v2M21 5a5 5 0 0 1 0 10m4 2q6 3 5 10" />
                </svg>Friend
            </button>
        </div>
    );
}

interface ComputerTurnInput {
    readonly match: Match<Position>;
    readonly thinking: boolean;
    readonly failed: boolean;
    readonly setFailed: (failed: boolean) => void;
    readonly setMatch: Dispatch<SetStateAction<Match<Position>>>;
    readonly level: Difficulty;
}
function useComputerTurn({ match, thinking, failed, setFailed, setMatch, level }: ComputerTurnInput) {
    useEffect(() => {
        if (!thinking || failed) {
            return;
        }
        let worker: Worker;
        try {
            worker = new Worker(new URL('./computer.worker.ts', import.meta.url), { type: 'module' });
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
        worker.onmessage = ({ data }: MessageEvent<Turn<readonly string[]>>) => {
            if (!active) {
                return;
            }
            const next = playTurn(checkers, match, data);
            if (next === match) {
                setFailed(true);
                return;
            }
            setMatch((current) => current === match ? next : current);
        };
        worker.postMessage(
            { id: match.id, revision: match.revision, position: match.position, level } satisfies SearchRequest
        );
        return () => {
            active = false;
            worker.terminate();
        };
    }, [match, level, thinking, failed]);
}
