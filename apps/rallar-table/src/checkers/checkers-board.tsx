import { useEffect, useRef, useState } from 'react';

import type { Seat } from '../table-match.ts';

import type { CheckersScene } from './checkers-scene.ts';
import { preview, type Piece, type Position } from './checkers.ts';

interface BoardProps {
    readonly position: Position;
    readonly seat: Seat;
    readonly disabled: boolean;
    readonly onTurn: (path: readonly string[]) => void;
}
const squares = Array.from({ length: 64 }, (_, i) => 'abcdefgh'[i % 8] + (8 - Math.floor(i / 8)));

export function CheckersBoard({ position, seat, disabled, onTurn }: BoardProps) {
    const [selection, setSelection] = useState<readonly string[]>([]);
    const [flipped, setFlipped] = useState(false);
    const path = disabled ? [] : selection;
    const { board, next } = preview(position, path);
    const order = flipped !== (seat === 1) ? squares.toReversed() : squares;
    const { visible, canvas } = useScene(order.map((square) => board[square]));
    function select(square: string) {
        if (!next.includes(square)) {
            if (path.length === 1) {
                setSelection(preview(position, []).next.includes(square) && square !== path[0] ? [square] : []);
            }
            return;
        }
        const steps = [...path, square];
        if (preview(position, steps).next.length) {
            setSelection(steps);
            return;
        }
        setSelection([]);
        onTurn(steps);
    }
    return (
        <div className="board-frame">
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
            <button
                className="flip"
                onClick={() => setFlipped(!flipped)}
                aria-label="Rotate board"
                title="Rotate board"
            >
                ↻
            </button>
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

function useScene(pieces: readonly (Piece | undefined)[]) {
    const [visible, setVisible] = useState(false);
    const canvas = useRef<HTMLCanvasElement>(null);
    const scene = useRef<CheckersScene | undefined>(undefined);
    useEffect(() => {
        const element = canvas.current!;
        let disposed = false;
        const lost = (event: Event) => {
            event.preventDefault();
            setVisible(false);
        };
        const restore = () => setVisible(true);
        element.addEventListener('webglcontextlost', lost);
        element.addEventListener('webglcontextrestored', restore);
        void import('./checkers-scene.ts').then(({ CheckersScene }) => {
            if (disposed) {
                return;
            }
            scene.current = new CheckersScene(element);
            setVisible(true);
        }).catch(() => {
            if (!disposed) {
                setVisible(false);
            }
        });
        return () => {
            disposed = true;
            scene.current?.dispose();
            scene.current = undefined;
            element.removeEventListener('webglcontextlost', lost);
            element.removeEventListener('webglcontextrestored', restore);
        };
    }, []);
    useEffect(() => {
        if (visible) {
            scene.current?.draw(pieces);
        }
    }, [visible, pieces]);
    return { canvas, visible };
}
