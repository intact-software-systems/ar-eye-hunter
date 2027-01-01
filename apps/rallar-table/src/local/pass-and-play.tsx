import {
    useLayoutEffect,
    useRef,
    useState,
    type ComponentType
} from 'react';

import { festivalFacesMetadata } from '../festival-faces/festival-faces-metadata.ts';
import type { SetupProps } from '../game-setup.tsx';
import { History, MatchActions } from '../game-table.tsx';
import {
    backgammonGame,
    checkersGame,
    chessGame,
    fourInARowGame,
    hexGame,
    hnefataflGame,
    mancalaGame,
    morrisGame,
    reversiGame,
    shogiGame,
    xiangqiGame
} from '../games.ts';
import { mistPatrolMetadata } from '../mist-patrol/mist-patrol-metadata.ts';
import {
    battleshipGame,
    chineseCheckersGame,
    dominoesGame,
    goGames,
    ludoGame,
    stigespillGames,
    sugorokuGame
} from '../party/games.ts';
import type { PartyGame } from '../party/party-game.ts';
import { PlayerCount } from '../party/player-count.tsx';
import { ridgeLinesMetadata } from '../ridge-lines/ridge-lines-metadata.ts';
import type {
    BoardProps,
    Match,
    TurnState
} from '../table-match.ts';
import { layouts } from './handover.ts';
import type { LocalNavigation } from './local-navigation.ts';
import {
    isPrivateGame,
    PrivateChoice,
    showsPublicFinish,
    type PrivateDraft
} from './private-turn.ts';
import {
    useLocalTurn,
    type LayoutOptions,
    type LocalSetup,
    type LocalTurn
} from './use-local-turn.ts';
import './pass-and-play.css';

export interface PassAndPlayProps<P extends TurnState<number>, A, V extends TurnState<number>>
    extends Pick<SetupProps, 'game'> {
    readonly definition: Pick<PartyGame<P, A, V>, 'id' | 'counts' | 'colours' | 'rules' | 'view'>;
    readonly Board: ComponentType<BoardProps<V, A, P['side']>>;
    readonly navigation: LocalNavigation;
}

interface LocalPlayersProps {
    readonly counts: readonly number[];
    readonly colours: readonly string[];
    readonly id: string;
    readonly setup: LocalSetup;
    change(setup: LocalSetup): void;
    start(setup: LocalSetup): void;
}

interface LayoutChoiceProps extends LayoutOptions {
    readonly locked: boolean;
    readonly canRotate: boolean;
    change(options: LayoutOptions): void;
}

interface LocalRoundProps<P extends TurnState<number>, A, V extends TurnState<number>>
    extends PassAndPlayProps<P, A, V> {
    readonly setup: LocalSetup;
    readonly round: number;
    readonly colours: readonly string[];
    change(options: LayoutOptions): void;
    rematch(): void;
}

export function PassAndPlay<P extends TurnState<number>, A, V extends TurnState<number>>(
    props: PassAndPlayProps<P, A, V>
) {
    const { navigation, game, definition } = props;
    const [setup, setSetup] = useState<LocalSetup>({
        names: computeRoster([], 2),
        layout: 'Tabletop',
        rotate: false
    });
    const [round, setRound] = useState(0);
    const colours = definition.colours(setup.names.length);
    if (navigation.screen === 'playing' || navigation.screen === 'result') {
        return (
            <LocalRound
                key={round}
                colours={colours}
                {...props}
                setup={setup}
                round={round}
                change={(options) => setSetup({ ...setup, ...options })}
                rematch={() => {
                    setSetup({ ...setup, names: [...setup.names.slice(-1), ...setup.names.slice(0, -1)] });
                    setRound(round + 1);
                    navigation.rematch();
                }}
            />
        );
    }
    if (navigation.screen !== 'setup') {
        return null;
    }
    return (
        <SetupScreen
            game={game}
            id={definition.id}
            counts={definition.counts}
            navigation={navigation}
            colours={colours}
            setup={setup}
            change={setSetup}
            start={(draft) => {
                setSetup(draft);
                setRound(round + 1);
                navigation.start();
            }}
        />
    );
}

function canRotateBoard(id: string, count: number) {
    if (count !== 2) {
        return false;
    }
    return [
        checkersGame,
        chessGame,
        fourInARowGame,
        hexGame,
        hnefataflGame,
        morrisGame,
        reversiGame,
        ...goGames,
        battleshipGame,
        dominoesGame,
        festivalFacesMetadata,
        mistPatrolMetadata,
        chineseCheckersGame,
        ludoGame,
        ...stigespillGames,
        sugorokuGame,
        backgammonGame,
        mancalaGame,
        shogiGame,
        xiangqiGame,
        ridgeLinesMetadata
    ].some((game) => game.id === id);
}

function SetupScreen(
    { game, id, navigation, ...players }: Pick<SetupProps, 'game'> & {
        readonly id: string;
        readonly navigation: LocalNavigation;
    } & Omit<LocalPlayersProps, 'id'>
) {
    return (
        <main className="page">
            <LocalLinks navigation={navigation} />
            <section className="setup" data-game={id}>
                <img src={game.image} alt="" />
                <div>
                    <h1>{game.name}</h1>
                    <h2 tabIndex={-1} ref={focusHeading}>Same Screen</h2>
                    <p>{players.setup.names.length} players · Leaving or reloading ends this game.</p>
                    {isPrivateGame(id) && (
                        <p>
                            A TV shows everyone your private turn. Choose Pass and play on a handheld device, or ask
                            everyone else to look away before Ready.
                        </p>
                    )}
                    <LocalPlayers {...players} id={id} />
                </div>
            </section>
        </main>
    );
}

function focusHeading(heading: HTMLHeadingElement | null) {
    heading?.focus();
}

function LocalLinks({ navigation }: { readonly navigation: LocalNavigation; }) {
    return (
        <nav className="local-links">
            <button className="link" onClick={navigation.back}>Back</button>
            <button className="link" onClick={navigation.library}>Game library</button>
        </nav>
    );
}

function LocalPlayers({ counts, colours, id, setup, change, start }: LocalPlayersProps) {
    const names = setup.names.map((name) => name.trim());
    const ready = counts.includes(names.length) && names.length === colours.length && names.every(Boolean) &&
        new Set(names.map((name) => name.toLowerCase())).size === names.length;
    return (
        <form
            className="local-players"
            onSubmit={(event) => {
                event.preventDefault();
                if (ready) {
                    start({ ...setup, names });
                }
            }}
        >
            <PlayerCount
                counts={counts}
                count={names.length}
                select={(count) =>
                    change({
                        ...setup,
                        rotate: setup.rotate && canRotateBoard(id, count),
                        names: computeRoster(setup.names, count)
                    })}
            />
            {setup.names.map((name, index) => (
                <label key={index}>
                    Player {index + 1} · {colours[index]}
                    <input
                        autoComplete="off"
                        maxLength={18}
                        value={name}
                        onChange={(event) => {
                            change({ ...setup, names: setup.names.with(index, event.target.value) });
                        }}
                    />
                </label>
            ))}
            <LayoutChoice
                {...setup}
                locked={false}
                canRotate={canRotateBoard(id, names.length)}
                change={(options) => change({ ...setup, ...options })}
            />
            <p aria-live="polite">
                {!ready
                    ? 'Choose different names for each player.'
                    : id === backgammonGame.id
                    ? 'The higher opening die decides who starts.'
                    : names[0] + ' starts as ' + colours[0] + '.'}
            </p>
            <button type="submit" className="primary" disabled={!ready}>Start game →</button>
        </form>
    );
}

function computeRoster(names: readonly string[], count: number) {
    return Array.from({ length: count }, (_, index) => names[index] ?? 'Player ' + (index + 1));
}

function LayoutChoice({ layout, rotate, canRotate, locked, change }: LayoutChoiceProps) {
    return (
        <div>
            <div className="local-layout" role="group" aria-label="Layout">
                {layouts.map((value) => (
                    <button
                        type="button"
                        key={value}
                        aria-pressed={layout === value}
                        disabled={locked}
                        onClick={() => change({ layout: value, rotate })}
                    >
                        {value}
                    </button>
                ))}
            </div>
            {canRotate && layout === 'Pass and play' && (
                <label className="local-rotation">
                    <input
                        type="checkbox"
                        checked={rotate}
                        disabled={locked}
                        onChange={(event) => change({ layout, rotate: event.target.checked })}
                    />
                    Face the active player
                </label>
            )}
        </div>
    );
}

function LocalRound<P extends TurnState<number>, A, V extends TurnState<number>>(props: LocalRoundProps<P, A, V>) {
    const { turn, waiting, privateTurn, change, play, ready, resignTurn } = useLocalTurn(props);
    const [pending, setPending] = useState(false);
    return (
        <main
            className="table local-table"
            data-game={props.definition.id}
            data-layout={props.setup.layout}
            onKeyDown={preventRepeatedTurn}
        >
            <LocalBoard
                key={privateTurn ? turn.match.position.side : 0}
                {...props}
                turn={turn}
                waiting={waiting}
                setPending={setPending}
                play={play}
            />
            <LocalControls
                {...props}
                match={turn.match}
                waiting={waiting}
                pending={pending}
                change={change}
                ready={ready}
                resignTurn={resignTurn}
            />
        </main>
    );
}

function preventRepeatedTurn(event: React.KeyboardEvent) {
    if (event.key === 'Enter' && event.repeat) {
        event.preventDefault();
    }
}

interface LocalControlsProps<P extends TurnState<number>, A, V extends TurnState<number>>
    extends LocalRoundProps<P, A, V> {
    readonly match: Match<P>;
    readonly waiting: boolean;
    readonly pending: boolean;
    ready(): void;
    resignTurn(): void;
}

function LocalControls<P extends TurnState<number>, A, V extends TurnState<number>>(
    { game, navigation, match, setup, waiting, ready, resignTurn, pending, definition, change, rematch }:
        LocalControlsProps<P, A, V>
) {
    const covered = isPrivateGame(definition.id) && waiting;
    return (
        <aside>
            <LocalLinks navigation={navigation} />
            <div className="table-head">
                <h1>{game.name}</h1>
            </div>
            <TurnPrompt match={match} setup={setup} waiting={waiting} covered={covered} />
            {covered && <p>Everyone else, look away before Ready.</p>}
            {waiting && (
                <button
                    className="primary local-ready"
                    autoFocus
                    onClick={(event) => {
                        if (event.detail < 2 && !document.hidden && !navigation.overlay) {
                            ready();
                        }
                    }}
                >
                    Ready · {setup.names[match.position.side]}
                </button>
            )}
            {!match.result && (
                <LayoutChoice
                    {...setup}
                    locked={pending}
                    canRotate={canRotateBoard(definition.id, setup.names.length)}
                    change={change}
                />
            )}
            {!covered && <History match={match} />}
            <MatchActions
                match={match}
                pending={waiting && navigation.overlay !== 'resign'}
                onRematch={rematch}
                onResign={resignTurn}
            />
        </aside>
    );
}

interface LocalBoardProps<P extends TurnState<number>, A, V extends TurnState<number>>
    extends LocalRoundProps<P, A, V> {
    readonly turn: LocalTurn<P>;
    readonly waiting: boolean;
    setPending(pending: boolean): void;
    play(action: A): void;
}

function LocalBoard<P extends TurnState<number>, A, V extends TurnState<number>>(
    { Board, definition, turn, waiting, setup, colours, play, setPending }: LocalBoardProps<P, A, V>
) {
    const { match, previous } = turn;
    const { position, result } = match;
    const draft = useState<PrivateDraft>({});
    const publicFinish = !!position.result && showsPublicFinish(definition.id);
    if (isPrivateGame(definition.id) && (waiting || (result && !publicFinish))) {
        return null;
    }
    const facing = previous ?? position.side;
    const orientation = setup.layout === 'Pass and play' && setup.rotate && facing === 1 ? 1 : 0;
    const seats = colours.map((_, seat) => seat);
    const split = 1 + Math.floor(seats.length / 2);
    const top = orientation === 1 ? [0] : seats.slice(1, split);
    const bottom = [orientation, ...seats.slice(split)];
    function label(seat: number) {
        return (
            <div key={seat} className="local-seat" aria-current={!result && seat === position.side}>
                <i className={'piece colour' + seat} />
                <span>{setup.names[seat]} · {colours[seat]}</span>
            </div>
        );
    }
    return (
        <section className="play">
            <div className="local-seats">
                {top.map(label)}
            </div>
            <PrivateChoice.Provider value={isPrivateGame(definition.id) ? draft : undefined}>
                <Board
                    position={definition.view(position, position.side)}
                    seat={position.side}
                    orientation={orientation}
                    ended={!!result}
                    disabled={waiting || !!result}
                    onTurn={play}
                    onActionPending={setPending}
                />
            </PrivateChoice.Provider>
            <div className="local-seats">
                {bottom.map(label)}
            </div>
        </section>
    );
}

interface TurnPromptProps {
    readonly covered: boolean;
    readonly match: Match<TurnState<number>>;
    readonly setup: LocalSetup;
    readonly waiting: boolean;
}

function TurnPrompt({ match, setup, waiting, covered }: TurnPromptProps) {
    const prompt = useRef<HTMLDivElement>(null);
    const { result, position, history } = match;
    const name = setup.names[position.side];
    const status = result
        ? result.winner === 'draw' ? 'Draw' : setup.names[result.winner] + ' won'
        : waiting
        ? 'Pass to ' + name
        : name + '’s turn';
    useLayoutEffect(() => {
        if (!waiting) {
            prompt.current?.focus({ preventScroll: true });
        }
    }, [result, waiting]);
    return (
        <div role="status" tabIndex={-1} ref={prompt}>
            <strong>{status}</strong>
            {result && <p>{result.reason}</p>}
            {!covered && history.length > 0 && <p>Last move: {history.at(-1)}</p>}
        </div>
    );
}
