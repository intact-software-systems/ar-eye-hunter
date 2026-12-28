import { useState, type ComponentType } from 'react';

import type { SetupProps } from '../game-setup.tsx';
import { TableSurface } from '../game-table.tsx';
import { checkersGame } from '../games.ts';
import {
    createMatch,
    playTurn,
    resign,
    type BoardProps,
    type TableRules,
    type TurnState
} from '../table-match.ts';
import './pass-and-play.css';

interface SharedGameProps<P extends TurnState, A> extends Pick<SetupProps, 'game' | 'leave'> {
    readonly rules: TableRules<P, A>;
    readonly Board: ComponentType<BoardProps<P, A>>;
    readonly colours: readonly string[];
}

interface PassAndPlayProps<P extends TurnState, A> extends SharedGameProps<P, A> {
    back(): void;
}

interface LocalSetup {
    readonly names: readonly [string, string];
    readonly rotate: boolean;
}

interface LocalRoundProps<P extends TurnState, A> extends SharedGameProps<P, A>, LocalSetup {
    readonly round: number;
    rematch(): void;
}

export function PassAndPlay<P extends TurnState, A>({ back, ...shared }: PassAndPlayProps<P, A>) {
    const [setup, setSetup] = useState<LocalSetup>();
    const [round, setRound] = useState(1);
    if (setup) {
        return (
            <LocalRound
                key={round}
                {...shared}
                {...setup}
                round={round}
                rematch={() => {
                    setSetup({ names: [setup.names[1], setup.names[0]], rotate: setup.rotate });
                    setRound(round + 1);
                }}
            />
        );
    }
    return (
        <main className="page">
            <button className="link back" onClick={back}>← Choose opponent</button>
            <section className="setup" data-game={shared.rules.id}>
                <img src={shared.game.image} alt="" />
                <div>
                    <h1>{shared.game.name}</h1>
                    <h2>Pass and play</h2>
                    <p>Share one screen. Leaving or reloading ends this game.</p>
                    <LocalPlayers
                        colours={shared.colours}
                        canRotate={shared.rules.id === checkersGame.id}
                        start={setSetup}
                    />
                </div>
            </section>
        </main>
    );
}

interface LocalPlayersProps {
    readonly colours: readonly string[];
    readonly canRotate: boolean;
    start(setup: LocalSetup): void;
}

function LocalPlayers({ colours, canRotate, start }: LocalPlayersProps) {
    const [first, setFirst] = useState('Player 1');
    const [second, setSecond] = useState('Player 2');
    const [rotate, setRotate] = useState(false);
    const names = [first.trim(), second.trim()] as const;
    const same = names[0].toLowerCase() === names[1].toLowerCase();
    const ready = names.every(Boolean) && !same;
    return (
        <form
            className="local-players"
            onSubmit={(event) => {
                event.preventDefault();
                if (ready) {
                    start({ names, rotate });
                }
            }}
        >
            <label>
                Player 1 · {colours[0]}
                <input
                    autoComplete="off"
                    maxLength={18}
                    value={first}
                    onChange={(event) => setFirst(event.target.value)}
                />
            </label>
            <label>
                Player 2 · {colours[1]}
                <input
                    autoComplete="off"
                    maxLength={18}
                    value={second}
                    onChange={(event) => setSecond(event.target.value)}
                />
            </label>
            {canRotate && (
                <label>
                    <input type="checkbox" checked={rotate} onChange={(event) => setRotate(event.target.checked)} />
                    Face the active player
                </label>
            )}
            <p aria-live="polite">
                {ready ? names[0] + ' starts as ' + colours[0] + '.' : 'Choose two different names.'}
            </p>
            <button type="submit" className="primary" disabled={!ready}>Start game →</button>
        </form>
    );
}

function LocalRound<P extends TurnState, A>(
    { game, rules, colours, Board, names, rotate, leave, round, rematch }: LocalRoundProps<P, A>
) {
    const [match, setMatch] = useState(() => createMatch(rules, String(round)));
    const [readyRevision, setReadyRevision] = useState(0);
    const { side } = match.position;
    const { result, revision, id } = match;
    const waiting = !result && readyRevision !== revision;
    const status = result
        ? result.winner === 'draw' ? 'Draw' : names[result.winner] + ' won'
        : waiting
        ? 'Pass to ' + names[side]
        : names[side] + '’s turn';
    return (
        <TableSurface
            title={game.name}
            gameId={rules.id}
            players={names.map((name, seat) => name + ' · ' + colours[seat])}
            match={match}
            seat={side}
            status={status}
            pending={waiting}
            board={
                <Board
                    position={match.position}
                    ended={!!result}
                    seat={rotate ? side : 0}
                    disabled={waiting || !!result}
                    onTurn={(action) =>
                        setMatch((current) => playTurn(rules, current, { id, revision, seat: side, action }))}
                />
            }
            controls={waiting && (
                <button className="primary local-ready" onClick={() => setReadyRevision(revision)}>
                    Ready · {names[side]}
                </button>
            )}
            onLeave={() => {
                if (result || window.confirm('Leave this game? Your moves will be lost.')) {
                    leave();
                }
            }}
            onResign={() => setMatch(resign(match, side))}
            onRematch={rematch}
        />
    );
}
