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
import { PassAndPlay, type PassAndPlayProps } from './local/pass-and-play.tsx';
import { PlayerCount } from './party/player-count.tsx';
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
    return (
        <GameOptions<P, A, P>
            game={game}
            previous={previous}
            leave={leave}
            friend={friend}
            Help={Help}
            Board={match.Board}
            definition={{
                id: match.rules.id,
                counts: [2],
                colours: () => match.colours,
                rules: () => match.rules,
                view: publicView
            }}
            start={(_, seat, level) => (
                <ComputerMatch<P, A, P>
                    {...match}
                    view={publicView}
                    Board={(props) => <match.Board {...props} seat={props.seat === 0 ? 0 : 1} />}
                    title={game.name}
                    initialSeat={seat}
                    level={level}
                    leave={leave}
                />
            )}
        />
    );
}

interface GameOptionsProps<P extends TurnState<number>, A, V extends TurnState<number>>
    extends SetupProps, Pick<PassAndPlayProps<P, A, V>, 'definition' | 'Board'> {
    readonly Help: ComponentType;
    start(count: number, seat: number, level: Difficulty): ReactNode;
}

export function GameOptions<P extends TurnState<number>, A, V extends TurnState<number>>(
    { start, previous, definition, Board, ...props }: GameOptionsProps<P, A, V>
) {
    const navigation = useContext(LocalPath);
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
        <>
            {navigation && (
                <PassAndPlay
                    game={props.game}
                    definition={definition}
                    Board={Board}
                    navigation={navigation}
                />
            )}
            {(!navigation || navigation.screen === 'opponent') && (
                <GameChoices
                    key={owner}
                    {...props}
                    id={definition.id}
                    counts={definition.counts}
                    colours={definition.colours}
                    previous={previous?.owner === owner ? previous : undefined}
                    start={(count, seat, level) => setActive({ id: definition.id, owner, count, seat, level })}
                />
            )}
        </>
    );
}

interface GameChoicesProps extends SetupProps {
    readonly id: string;
    readonly Help: ComponentType;
    readonly counts: readonly number[];
    colours(count: number): readonly string[];
    start(count: number, seat: number, level: Difficulty): void;
}

function GameChoices({ game, leave, friend, previous, id, counts, colours, Help, start }: GameChoicesProps) {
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
                    {navigation && (
                        <button className="local-choice" onClick={navigation.setup}>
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

function SetupHelp({ Help }: Pick<GameChoicesProps, 'Help'>) {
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
                const summary = event.currentTarget.querySelector('details > summary');
                if (navigation && event.target instanceof Node && summary?.contains(event.target)) {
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
