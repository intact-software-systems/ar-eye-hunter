import { useMemo, useState } from 'react';

import type { BoardProps } from '../table-match.ts';
import { useBoardScene } from '../use-board-scene.ts';
import {
    squares,
    type Action,
    type Piece,
    type Position
} from './hnefatafl.ts';
import {
    corners,
    legalTurns,
    throne
} from './movement.ts';
import './hnefatafl.css';

interface SquareProps {
    readonly index: number;
    readonly cell: number;
    readonly piece: Piece | null;
    readonly visible: boolean;
    readonly chosen: boolean;
    readonly movable: boolean;
    readonly target: boolean;
    readonly choose: (index: number) => void;
}

const attackerOrder = squares.map((_, index) => index);
const defenderOrder = attackerOrder.toReversed();

export function HnefataflBoard(
    { position, orientation, disabled, onTurn, onActionPending }: BoardProps<Position, Action>
) {
    const [from, select] = useState<number>();
    const order = orientation === 1 ? defenderOrder : attackerOrder;
    const pieces = useMemo(() => order.map((index) => position.board[index]), [order, position.board]);
    const { canvas, visible } = useBoardScene(pieces, loadScene);
    const turns = disabled ? [] : legalTurns(position);
    const sources = new Set(turns.map((turn) => turn.from));
    const destinations = new Map(turns.filter((turn) => turn.from === from).map((turn) => [turn.to, turn]));
    function choose(index: number) {
        const move = destinations.get(index);
        if (move) {
            select(undefined);
            onActionPending?.(false);
            onTurn(move);
        }
        else {
            select(index === from ? undefined : index);
            onActionPending?.(index !== from);
        }
    }
    return (
        <div className="tafl">
            <div className="board-frame">
                <div className="board">
                    <canvas ref={canvas} hidden={!visible} aria-hidden="true" />
                    <div className={visible ? 'squares' : 'squares flat'} role="group" aria-label="Hnefatafl board">
                        {order.map((index, cell) => (
                            <TaflSquare
                                key={index}
                                piece={pieces[cell]}
                                cell={cell}
                                index={index}
                                visible={visible}
                                chosen={!disabled && index === from}
                                movable={sources.has(index)}
                                target={destinations.has(index)}
                                choose={choose}
                            />
                        ))}
                    </div>
                </div>
            </div>
            <div className="tafl-count" aria-live="polite">
                Attackers {position.board.filter((piece) => piece === 'attacker').length} · Defenders{' '}
                {position.board.filter((piece) => piece === 'defender').length} + king
            </div>
        </div>
    );
}

function TaflSquare({ index, cell, piece, visible, chosen, movable, target, choose }: SquareProps) {
    const square = squares[index];
    const special = index === throne ? 'throne' : corners.includes(index) ? 'escape' : '';
    const enabled = movable || target;
    const state = chosen ? 'chosen' : target ? 'target' : '';
    return (
        <button
            className={(piece ? '' : special) + ' ' + state}
            aria-label={square + ' ' + (piece ?? 'empty') + (enabled ? ' available' : '')}
            aria-description={special || undefined}
            aria-pressed={movable ? chosen : undefined}
            disabled={!enabled}
            onClick={() => choose(index)}
        >
            {!visible && piece && <i className={'piece ' + piece}>{piece === 'king' ? '✚' : ''}</i>}
            {cell % 11 === 0 && <span className="rank" aria-hidden="true">{square.slice(1)}</span>}
            {cell >= 110 && <span className="file" aria-hidden="true">{square[0]}</span>}
        </button>
    );
}

async function loadScene() {
    const { HnefataflScene } = await import('./hnefatafl-scene.ts');
    return (canvas: HTMLCanvasElement) => new HnefataflScene(canvas);
}
