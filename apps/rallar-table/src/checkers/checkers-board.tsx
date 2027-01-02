import { useState } from 'react';

import type { BoardProps } from '../table-match.ts';
import { useBoardScene } from '../use-board-scene.ts';

import { preview, type Board, type Piece, type Position } from './checkers.ts';

/** In the order of somebody who plays Red. */
const squares = Array.from({ length: 64 }, (_, i) => 'abcdefgh'[i % 8] + (8 - Math.floor(i / 8)));

export function CheckersBoard(
    { position, seat, orientation, disabled, onTurn, onActionPending }: BoardProps<Position, readonly string[]>
) {
    const [selection, setSelection] = useState<readonly string[]>([]);
    const [flipped, setFlipped] = useState(false);
    const path = disabled ? [] : selection;
    const { board, next } = preview(position, path);
    const order = flipped !== ((orientation ?? seat) === 1) ? squares.toReversed() : squares;
    function updateSelection(path: readonly string[]) {
        setSelection(path);
        onActionPending?.(path.length > 0);
    }
    function select(square: string) {
        if (!next.includes(square)) {
            if (path.length === 1) {
                updateSelection(preview(position, []).next.includes(square) && square !== path[0] ? [square] : []);
            }
            return;
        }
        const steps = [...path, square];
        if (preview(position, steps).next.length) {
            updateSelection(steps);
            return;
        }
        updateSelection([]);
        onTurn(steps);
    }
    return (
        <div className="board-frame">
            <CheckersGrid board={board} order={order} next={next} path={path} select={select} disabled={disabled} />
            {orientation === undefined && (
                <button
                    className="flip"
                    onClick={() => setFlipped(!flipped)}
                    aria-label="Rotate board"
                    title="Rotate board"
                >
                    ↻
                </button>
            )}
        </div>
    );
}

/** The board of a match that the page only shows. */
export function ShownCheckersBoard({ board }: Pick<CheckersGridProps, 'board'>) {
    return (
        <div className="board-frame">
            <CheckersGrid board={board} order={squares} next={[]} path={[]} disabled select={() => {}} />
        </div>
    );
}

interface CheckersGridProps {
    readonly board: Board;
    readonly order: readonly string[];
    readonly next: readonly string[];
    readonly path: readonly string[];
    readonly disabled: boolean;
    select(square: string): void;
}
function CheckersGrid({ board, order, next, path, disabled, select }: CheckersGridProps) {
    const { visible, canvas } = useBoardScene(order.map((square) => board[square]), loadScene);

    return (
        <div className="board">
            <canvas hidden={!visible} ref={canvas} aria-hidden="true" />
            <div className={'squares ' + (visible ? '' : 'flat')} aria-label="Checkers board" role="group">
                {order.map((square, index) => {
                    const piece = board[square];
                    const hint = !disabled && next.includes(square);
                    return (
                        <button
                            key={square}
                            disabled={disabled}
                            onClick={() => select(square)}
                            className={[
                                ((index % 8) + Math.floor(index / 8)) % 2 ? 'dark' : 'light',
                                path.at(-1) === square ? 'chosen' : '',
                                hint && path.length ? 'target' : ''
                            ].join(' ')}
                            aria-label={square + ' ' + (piece?.replace('King', ' king') ?? 'empty') +
                                (hint ? ' available' : '')}
                        >
                            {!visible && piece && <FlatPiece piece={piece} />}
                        </button>
                    );
                })}
            </div>
        </div>
    );
}

function FlatPiece({ piece }: { readonly piece: Piece; }) {
    return (
        <i className={'piece colour' + (piece.startsWith('red') ? 0 : 1)}>
            {piece.endsWith('King') ? '♛' : ''}
        </i>
    );
}

async function loadScene() {
    const { CheckersScene } = await import('./checkers-scene.ts');
    return (canvas: HTMLCanvasElement) => new CheckersScene(canvas);
}
