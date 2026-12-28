import {
    useLayoutEffect,
    useRef,
    useState,
    type ComponentType
} from 'react';

import type { SetupProps } from '../game-setup.tsx';
import { History, MatchActions } from '../game-table.tsx';
import { checkersGame } from '../games.ts';
import {
    createMatch,
    playTurn,
    resign,
    type BoardProps,
    type Match,
    type Seat,
    type TableRules,
    type TurnState
} from '../table-match.ts';
import { layouts, resolveHandover, type Layout } from './handover.ts';
import type { LocalNavigation } from './local-navigation.ts';
import './pass-and-play.css';

interface PassAndPlayProps<P extends TurnState, A> extends Pick<SetupProps, 'game'> {
    readonly rules: TableRules<P, A>;
    readonly Board: ComponentType<BoardProps<P, A>>;
    readonly colours: readonly string[];
    readonly navigation: LocalNavigation;
}

interface LayoutOptions {
    readonly layout: Layout;
    readonly rotate: boolean;
}

interface LocalSetup extends LayoutOptions {
    readonly names: readonly [string, string];
}

interface LocalPlayersProps {
    readonly colours: readonly string[];
    readonly canRotate: boolean;
    readonly setup: LocalSetup;
    change(setup: LocalSetup): void;
    start(setup: LocalSetup): void;
}

interface LayoutChoiceProps extends LayoutOptions {
    readonly locked: boolean;
    readonly canRotate: boolean;
    change(options: LayoutOptions): void;
}

interface LocalRoundProps<P extends TurnState, A> extends PassAndPlayProps<P, A> {
    readonly setup: LocalSetup;
    readonly round: number;
    change(options: LayoutOptions): void;
    rematch(): void;
}

interface LocalTurn<P extends TurnState> {
    readonly match: Match<P>;
    readonly previous: Seat | undefined;
}

export function PassAndPlay<P extends TurnState, A>(props: PassAndPlayProps<P, A>) {
    const { navigation, game, rules, colours } = props;
    const [setup, setSetup] = useState<LocalSetup>({
        names: ['Player 1', 'Player 2'],
        layout: 'Tabletop',
        rotate: false
    });
    const [round, setRound] = useState(0);
    if (navigation.screen === 'playing' || navigation.screen === 'result') {
        return (
            <LocalRound
                key={round}
                {...props}
                setup={setup}
                round={round}
                change={(options) => setSetup({ ...setup, ...options })}
                rematch={() => {
                    setSetup({ ...setup, names: [setup.names[1], setup.names[0]] });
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
            rules={rules}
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

function SetupScreen<P extends TurnState, A>(
    { game, rules, navigation, ...players }:
        & Omit<PassAndPlayProps<P, A>, 'Board'>
        & Omit<LocalPlayersProps, 'canRotate'>
) {
    return (
        <main className="page">
            <LocalLinks navigation={navigation} />
            <section className="setup" data-game={rules.id}>
                <img src={game.image} alt="" />
                <div>
                    <h1>{game.name}</h1>
                    <h2 tabIndex={-1} ref={focusHeading}>Same Screen</h2>
                    <p>2 players · Leaving or reloading ends this game.</p>
                    <LocalPlayers {...players} canRotate={rules.id === checkersGame.id} />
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

function LocalPlayers({ colours, canRotate, setup, change, start }: LocalPlayersProps) {
    const names = [setup.names[0].trim(), setup.names[1].trim()] as const;
    const ready = names.every(Boolean) && names[0].toLowerCase() !== names[1].toLowerCase();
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
            {setup.names.map((name, index) => (
                <label key={index}>
                    Player {index + 1} · {colours[index]}
                    <input
                        autoComplete="off"
                        maxLength={18}
                        value={name}
                        onChange={(event) => {
                            const names: [string, string] = [...setup.names];
                            names[index] = event.target.value;
                            change({ ...setup, names });
                        }}
                    />
                </label>
            ))}
            <LayoutChoice
                {...setup}
                locked={false}
                canRotate={canRotate}
                change={(options) => change({ ...setup, ...options })}
            />
            <p aria-live="polite">
                {ready ? names[0] + ' starts as ' + colours[0] + '.' : 'Choose two different names.'}
            </p>
            <button type="submit" className="primary" disabled={!ready}>Start game →</button>
        </form>
    );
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

function LocalRound<P extends TurnState, A>(props: LocalRoundProps<P, A>) {
    const { rules, round, setup, navigation } = props;
    const [turn, setTurn] = useState<LocalTurn<P>>(() => ({
        match: createMatch(rules, String(round)),
        previous: undefined
    }));
    const [pending, setPending] = useState(false);
    const { match, previous } = turn;
    const { result, position } = match;
    const waiting =
        resolveHandover({ layout: setup.layout, previous, next: position.side, privateTurn: false, result }) ===
            'ready';
    useLayoutEffect(() => {
        if (result && navigation.screen === 'playing') {
            navigation.finish();
        }
    }, [result, navigation]);

    return (
        <main className="table local-table" data-game={rules.id} data-layout={setup.layout}>
            <LocalBoard
                {...props}
                turn={turn}
                waiting={waiting}
                setPending={setPending}
                play={(action) =>
                    setTurn((current) => current === turn && !waiting ? advanceTurn(rules, turn, action) : current)}
            />
            <LocalControls
                {...props}
                match={match}
                waiting={waiting}
                pending={pending}
                ready={() => setTurn((current) => current === turn ? { match, previous: position.side } : current)}
                resignTurn={() =>
                    setTurn((current) => current === turn ? { ...turn, match: resign(match, position.side) } : current)}
            />
        </main>
    );
}

interface LocalControlsProps<P extends TurnState, A> extends LocalRoundProps<P, A> {
    readonly match: Match<P>;
    readonly waiting: boolean;
    readonly pending: boolean;
    ready(): void;
    resignTurn(): void;
}

function LocalControls<P extends TurnState, A>(
    { game, navigation, match, setup, waiting, ready, resignTurn, pending, rules, change, rematch }: LocalControlsProps<
        P,
        A
    >
) {
    return (
        <aside>
            <LocalLinks navigation={navigation} />
            <div className="table-head">
                <h1>{game.name}</h1>
            </div>
            <TurnPrompt match={match} setup={setup} waiting={waiting} />
            {waiting && (
                <button
                    className="primary local-ready"
                    autoFocus
                    onClick={ready}
                >
                    Ready · {setup.names[match.position.side]}
                </button>
            )}
            {!match.result && (
                <LayoutChoice
                    {...setup}
                    locked={pending}
                    canRotate={rules.id === checkersGame.id}
                    change={change}
                />
            )}
            <History match={match} />
            <MatchActions
                match={match}
                pending={waiting}
                onRematch={rematch}
                onResign={resignTurn}
            />
        </aside>
    );
}

function advanceTurn<P extends TurnState, A>(rules: TableRules<P, A>, turn: LocalTurn<P>, action: A): LocalTurn<P> {
    const { id, revision, position } = turn.match;
    const match = playTurn(rules, turn.match, { id, revision, seat: position.side, action });
    return match === turn.match ? turn : { match, previous: position.side };
}

interface LocalBoardProps<P extends TurnState, A> extends LocalRoundProps<P, A> {
    readonly turn: LocalTurn<P>;
    readonly waiting: boolean;
    setPending(pending: boolean): void;
    play(action: A): void;
}

function LocalBoard<P extends TurnState, A>(
    { Board, turn, waiting, setup, colours, play, setPending }: LocalBoardProps<P, A>
) {
    const { match, previous } = turn;
    const { position, result } = match;
    const facing = waiting && previous !== undefined ? previous : position.side;
    const orientation = setup.layout === 'Pass and play' && setup.rotate ? facing : 0;
    function label(seat: Seat) {
        return (
            <div className="local-seat" aria-current={!result && seat === position.side}>
                <i className={'piece colour' + seat} />
                <span>{setup.names[seat]} · {colours[seat]}</span>
            </div>
        );
    }
    return (
        <section className="play">
            {label(orientation === 0 ? 1 : 0)}
            <Board
                position={position}
                seat={position.side}
                orientation={orientation}
                ended={!!result}
                disabled={waiting || !!result}
                onTurn={play}
                onActionPending={setPending}
            />
            {label(orientation)}
        </section>
    );
}

interface TurnPromptProps {
    readonly match: Match<TurnState>;
    readonly setup: LocalSetup;
    readonly waiting: boolean;
}

function TurnPrompt({ match, setup, waiting }: TurnPromptProps) {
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
            {history.length > 0 && <p>Last move: {history.at(-1)}</p>}
        </div>
    );
}
