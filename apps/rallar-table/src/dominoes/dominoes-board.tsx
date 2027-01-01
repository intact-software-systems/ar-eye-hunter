import { usePrivateDraft } from '../local/private-turn.ts';
import type { BoardProps } from '../table-match.ts';
import {
    dominoes,
    legalTurns,
    type Action,
    type PublicView,
    type Tile,
    type View
} from './dominoes.ts';
import './dominoes.css';

interface DominoesBoardProps extends BoardProps<View | PublicView, Action, number> {
    readonly lastMove?: string;
}

export function DominoesBoard({ position, lastMove, ...controls }: DominoesBoardProps) {
    const names = dominoes.colours(2);
    const reversed = controls.orientation === 1;
    const chain = reversed ? position.chain.toReversed().map(([left, right]): Tile => [right, left]) : position.chain;
    return (
        <div className="bones" role="group" aria-label="Dominoes board">
            <div className="bones-counts">
                {'hand' in position
                    ? <span>Opponent · {position.opponentCount}</span>
                    : position.counts.map((count, index) => <span key={names[index]}>{names[index]} · {count}</span>)}
                <span>Stock · {position.stockCount}</span>
            </div>
            <Chain chain={chain} />
            {reversed && <small>Moves use Ruby’s view. Your left is recorded as right, and your right as left.</small>}
            {'hand' in position
                ? <PlayerHand {...controls} position={position} />
                : <div className="bones-options">{position.result?.reason ?? lastMove}</div>}
        </div>
    );
}

function PlayerHand(
    { position, disabled, ended, onTurn, onActionPending, orientation }: BoardProps<View, Action, number>
) {
    const { chain, hand } = position;
    const [{ tile: selection }, save] = usePrivateDraft();
    const selected = selection ? hand.findIndex(([low, high]) => low === selection[0] && high === selection[1]) : -1;
    const moves = disabled ? [] : legalTurns(position);
    function choose(tile?: Tile) {
        save({ tile });
        onActionPending?.(!!tile);
    }
    function play(action: Action) {
        choose();
        onTurn(action);
    }
    return (
        <>
            <div className="bones-options" aria-live="polite">
                <TurnOptions
                    {...{ ended, disabled, selected, orientation, play }}
                    firstMove={moves[0]}
                    opening={!chain.length}
                    cancel={choose}
                />
            </div>
            <div className="bones-hand" role="group" aria-label="Your hand">
                {hand.map((tile, index) => {
                    const choices = moves.filter((move) => move[0] === index);
                    const label = tile.join('–');
                    return (
                        <button
                            key={label}
                            aria-label={'Tile ' + label}
                            aria-pressed={index === selected}
                            disabled={!choices.length || index === selected}
                            onClick={() => choices.length === 1 ? play(choices[0]) : choose(tile)}
                        >
                            <Face tile={tile} />
                        </button>
                    );
                })}
            </div>
        </>
    );
}

interface TurnOptionsProps extends Pick<DominoesBoardProps, 'ended' | 'disabled' | 'orientation'> {
    readonly firstMove: Action | undefined;
    readonly opening: boolean;
    readonly selected: number;
    play(action: Action): void;
    cancel(): void;
}

function TurnOptions({ ended, disabled, firstMove, selected, opening, orientation, play, cancel }: TurnOptionsProps) {
    if (ended) {
        return 'Round over';
    }
    if (disabled) {
        return 'Your hand';
    }
    if (firstMove === 'draw' || firstMove === 'pass') {
        return <button onClick={() => play(firstMove)}>{firstMove === 'draw' ? 'Draw tile' : 'Pass'}</button>;
    }
    if (selected < 0) {
        return <span>{opening ? 'Lead with any tile' : 'Choose a highlighted tile'}</span>;
    }
    return (
        <>
            <button onClick={() => play([selected, orientation === 1 ? 'right' : 'left'])}>Play left</button>
            <button onClick={() => play([selected, orientation === 1 ? 'left' : 'right'])}>Play right</button>
            <button onClick={() => cancel()}>Cancel</button>
        </>
    );
}

function Chain({ chain }: { readonly chain: readonly Tile[]; }) {
    const last = chain.at(-1);
    return (
        <div className="bones-felt" role="group" aria-label="Chain">
            {last
                ? (
                    <>
                        <div className="bones-ends">
                            <span>Left · {chain[0][0]}</span>
                            <span>Right · {last[1]}</span>
                        </div>
                        <div className="bones-line">
                            {chain.map((tile, index) => (
                                <span
                                    key={tile.join('-')}
                                    className={'domino' + (index === 0 || index === chain.length - 1 ? ' tip' : '')}
                                    role="img"
                                    aria-label={tile.join('–')}
                                >
                                    <Face tile={tile} />
                                </span>
                            ))}
                        </div>
                    </>
                )
                : <div className="bones-empty">Opening tile</div>}
        </div>
    );
}

function Face({ tile }: { readonly tile: Tile; }) {
    return (
        <>
            <Pips count={tile[0]} />
            <Pips count={tile[1]} />
        </>
    );
}

const dots = [[], [4], [0, 8], [0, 4, 8], [0, 2, 6, 8], [0, 2, 4, 6, 8], [0, 2, 3, 5, 6, 8]];

function Pips({ count }: { readonly count: number; }) {
    return (
        <svg viewBox="0 0 30 30" aria-hidden="true">
            {dots[count].map((dot) => (
                <circle
                    key={dot}
                    cx={7 + 8 * (dot % 3)}
                    cy={7 + 8 * Math.floor(dot / 3)}
                    r={3}
                />
            ))}
        </svg>
    );
}
