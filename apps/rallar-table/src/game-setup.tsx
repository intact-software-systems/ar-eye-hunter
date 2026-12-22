import { useState, type ComponentType } from 'react';
import { ComputerMatch, type ComputerMatchProps, type Difficulty } from './computer-match.tsx';
import type { Seat, TurnState } from './table-match.ts';

export interface SetupProps {
    readonly leave: () => void;
    readonly friend: () => void;
    readonly game: { readonly name: string; readonly image: string; readonly duration: string; };
}

interface GameSetupProps<P extends TurnState, A>
    extends SetupProps, Omit<ComputerMatchProps<P, A>, 'initialSeat' | 'level' | 'title' | 'leave'> {
    readonly Help: ComponentType;
}

const levels = ['Easy', 'Medium', 'Hard'] as const;

export function GameSetup<P extends TurnState, A>({ game, leave, friend, Help, ...match }: GameSetupProps<P, A>) {
    const { colours, rules } = match;
    const [seat, setSeat] = useState<Seat>(0);
    const [level, setLevel] = useState<Difficulty>('Medium');
    const [started, setStarted] = useState(false);
    if (started) {
        return <ComputerMatch {...match} title={game.name} initialSeat={seat} level={level} leave={leave} />;
    }
    return (
        <main className="page">
            <button className="link back" onClick={leave}>← Game library</button>
            <section className="setup" data-game={rules.id}>
                <img src={game.image} alt="" />
                <div>
                    <h1>{game.name}</h1>
                    <p>2 players　•{game.duration}</p>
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
                    <Help />
                </div>
            </section>
        </main>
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
