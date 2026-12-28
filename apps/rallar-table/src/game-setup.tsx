import {
    useContext,
    useLayoutEffect,
    useRef,
    useState,
    type ComponentType,
    type ReactNode
} from 'react';

import {
    ComputerMatch,
    type ComputerMatchProps,
    type Difficulty
} from './computer-match.tsx';
import { levelsFor } from './library/difficulty.ts';
import type { SavedSetup } from './library/library-preferences.ts';
import { useLibraryOwner } from './library/library-store.ts';
import { ComputerSetup } from './library/use-record-game.ts';
import { LocalPath } from './local/local-navigation.ts';
import { PassAndPlay } from './local/pass-and-play.tsx';
import type { BoardProps, TurnState } from './table-match.ts';

export interface SetupProps {
    readonly previous?: SavedSetup;
    readonly leave: () => void;
    readonly friend: () => void;
    readonly game: { readonly name: string; readonly image: string; readonly duration: string; };
}

interface GameSetupProps<P extends TurnState, A>
    extends
        SetupProps,
        Omit<ComputerMatchProps<P, A, P>, 'view' | 'Board' | 'initialSeat' | 'level' | 'title' | 'leave'> {
    readonly Board: ComponentType<BoardProps<P, A>>;
    readonly Help: ComponentType;
}

function publicView<P>(position: P) {
    return position;
}

export function GameSetup<P extends TurnState, A>(
    { game, leave, friend, previous, Help, ...match }: GameSetupProps<P, A>
) {
    const navigation = useContext(LocalPath);
    return (
        <>
            {navigation && (
                <PassAndPlay
                    game={game}
                    rules={match.rules}
                    colours={match.colours}
                    Board={match.Board}
                    navigation={navigation}
                />
            )}
            {(!navigation || navigation.screen === 'opponent') && (
                <GameOptions
                    share={navigation?.setup}
                    previous={previous}
                    game={game}
                    leave={leave}
                    friend={friend}
                    Help={Help}
                    id={match.rules.id}
                    counts={[2]}
                    colours={() => match.colours}
                    start={(_, seat, level) => (
                        <ComputerMatch<P, A, P>
                            {...match}
                            view={publicView}
                            Board={(props) => <match.Board {...props} seat={props.seat === 0 ? 0 : 1} />}
                            title={game.name}
                            initialSeat={seat === 0 ? 0 : 1}
                            level={level}
                            leave={leave}
                        />
                    )}
                />
            )}
        </>
    );
}

interface GameOptionsProps extends SetupProps {
    readonly id: string;
    readonly share?: () => void;
    readonly Help: ComponentType;
    readonly counts: readonly number[];
    colours(count: number): readonly string[];
    start(count: number, seat: number, level: Difficulty): ReactNode;
}

export function PlayerCount(
    { counts, count, select }: {
        readonly counts: readonly number[];
        readonly count: number;
        readonly select: (count: number) => void;
    }
) {
    if (counts.length === 1) {
        return null;
    }
    return (
        <>
            <h2>Players</h2>
            <div className="levels">
                {counts.map((n) => (
                    <button
                        type="button"
                        key={n}
                        aria-label={n + ' players'}
                        aria-pressed={count === n}
                        onClick={() => select(n)}
                    >
                        {n}
                    </button>
                ))}
            </div>
        </>
    );
}

export function GameOptions({ start, previous, ...props }: GameOptionsProps) {
    const owner = useLibraryOwner();
    const [active, setActive] = useState<SavedSetup>();
    if (active) {
        return (
            <ComputerSetup.Provider value={active}>
                {start(active.count, active.seat, active.level)}
            </ComputerSetup.Provider>
        );
    }
    return (
        <GameChoices
            key={owner}
            {...props}
            previous={previous?.owner === owner ? previous : undefined}
            start={(count, seat, level) => setActive({ id: props.id, owner, count, seat, level })}
        />
    );
}

interface GameChoicesProps extends Omit<GameOptionsProps, 'start'> {
    start(count: number, seat: number, level: Difficulty): void;
}

function GameChoices({ game, leave, friend, previous, id, counts, colours, Help, start, share }: GameChoicesProps) {
    const [count, setCount] = useState(previous?.count ?? counts[0]);
    const [seat, setSeat] = useState(previous?.seat ?? 0);
    const [level, setLevel] = useState<Difficulty>(previous?.level ?? 'Medium');
    const navigation = useContext(LocalPath);
    const heading = useRef<HTMLHeadingElement>(null);
    useLayoutEffect(() => {
        if (navigation) {
            heading.current?.focus({ preventScroll: true });
        }
    }, [navigation]);
    return (
        <main className="page">
            <button className="link back" onClick={leave}>← Game library</button>
            <section className="setup" data-game={id}>
                <img src={game.image} alt="" />
                <div>
                    <h1>{game.name}</h1>
                    <p>{count} players　•{game.duration}</p>
                    <hr />
                    <h2 ref={heading} tabIndex={-1}>Choose opponent</h2>
                    <OpponentChoice friend={friend} />
                    {share && (
                        <button className="local-choice" onClick={share}>
                            Same Screen <span aria-hidden="true">Share this device</span>
                        </button>
                    )}
                    <PlayerCount
                        counts={counts}
                        count={count}
                        select={(value) => {
                            setCount(value);
                            setSeat(0);
                        }}
                    />
                    <ComputerChoices
                        id={id}
                        level={level}
                        setLevel={setLevel}
                        colours={colours(count)}
                        seat={seat}
                        setSeat={setSeat}
                    />
                    <button
                        className="primary"
                        onClick={() => {
                            navigation?.startComputer();
                            start(count, seat, level);
                        }}
                    >
                        Start game　→
                    </button>
                    <SetupHelp Help={Help} />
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

interface ComputerChoicesProps {
    readonly id: string;
    readonly level: Difficulty;
    readonly colours: readonly string[];
    readonly seat: number;
    setSeat(seat: number): void;
    setLevel(level: Difficulty): void;
}
function ComputerChoices({ id, level, setLevel, colours, seat, setSeat }: ComputerChoicesProps) {
    return (
        <>
            <h2>Difficulty</h2>
            <div className="levels">
                {levelsFor(id).map((value) => (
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
                        onClick={() => setSeat(index)}
                    >
                        <i className={'piece colour' + index} />
                        {name}
                    </button>
                ))}
            </div>
        </>
    );
}

function SetupHelp({ Help }: Pick<GameOptionsProps, 'Help'>) {
    const navigation = useContext(LocalPath);
    const section = useRef<HTMLDivElement>(null);
    useLayoutEffect(() => {
        if (!navigation) {
            return;
        }
        const details = section.current?.querySelector('details');
        if (details && details.open !== (navigation.overlay === 'help')) {
            details.open = navigation.overlay === 'help';
            details.querySelector('summary')?.focus();
        }
    }, [navigation, navigation?.overlay]);
    return (
        <div
            ref={section}
            onClick={(event) => {
                if (navigation && event.target instanceof HTMLElement && event.target.closest('summary')) {
                    event.preventDefault();
                    if (navigation.overlay === 'help') {
                        navigation.back();
                    }
                    else {
                        navigation.show('help');
                    }
                }
            }}
        >
            <Help />
        </div>
    );
}
