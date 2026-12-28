import {
    Chess,
    SQUARES,
    type Move,
    type Piece,
    type Square
} from 'chess.js';
import { useMemo, useState } from 'react';

import type { BoardProps } from '../table-match.ts';
import { useBoardScene } from '../use-board-scene.ts';
import { colours, legalMoves, type Position } from './chess.ts';
import './chess.css';

const names = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
const symbols = { p: '♟︎', n: '♞', b: '♝', r: '♜', q: '♛', k: '♚' };
const blackOrder = SQUARES.toReversed();

export function ChessBoard(
    { position, seat, orientation = seat, disabled, ended, onTurn, onActionPending }: BoardProps<Position, string>
) {
    const [from, select] = useState<Square>();
    const [promotion, offer] = useState<readonly Move[]>([]);
    const game = useMemo(() => new Chess(position.fen), [position.fen]);
    const order = orientation === 0 ? SQUARES : blackOrder;
    const moves = disabled || ended ? [] : legalMoves(position);
    const choosing = !disabled && !ended && promotion.length > 0;
    const check = game.inCheck();
    function updateSelection(square: Square | undefined) {
        select(square);
        onActionPending?.(square !== undefined);
    }
    function submit(move: Move) {
        updateSelection(undefined);
        offer([]);
        onTurn(move.san);
    }
    function click(square: Square) {
        const choices = moves.filter((move) => move.from === from && move.to === square);
        if (choices.length > 1) {
            offer(choices);
        }
        else if (choices.length) {
            submit(choices[0]);
        }
        else {
            updateSelection(from === square ? undefined : square);
        }
    }
    return (
        <div className="chess">
            <ChessGrid
                game={game}
                order={order}
                moves={choosing ? [] : moves}
                from={disabled ? undefined : from}
                check={check}
                click={click}
            />
            <div className="chess-check" aria-live="polite">
                {check && !ended && colours[position.side] + ' in check'}
            </div>
            {choosing && <Promotion moves={promotion} submit={submit} cancel={() => offer([])} />}
        </div>
    );
}

interface ChessGridProps {
    readonly game: Chess;
    readonly order: readonly Square[];
    readonly moves: readonly Move[];
    readonly from: Square | undefined;
    readonly check: boolean;
    click(square: Square): void;
}

function ChessGrid({ game, order, moves, from, check, click }: ChessGridProps) {
    const pieces = useMemo(() => order.map((square) => game.get(square)), [game, order]);
    const { canvas, visible } = useBoardScene(pieces, loadScene);
    return (
        <div className="board-frame">
            <div className="board">
                <canvas hidden={!visible} ref={canvas} aria-hidden="true" />
                <div className="squares" aria-label="Chess board" role="group">
                    {order.map((square, index) => (
                        <ChessSquare
                            key={square}
                            square={square}
                            index={index}
                            piece={pieces[index]}
                            moves={moves}
                            from={from}
                            visible={visible}
                            check={check && pieces[index]?.color === game.turn()}
                            onClick={click}
                        />
                    ))}
                </div>
            </div>
        </div>
    );
}

interface SquareProps {
    readonly square: Square;
    readonly piece: Piece | undefined;
    readonly index: number;
    readonly moves: readonly Move[];
    readonly from: Square | undefined;
    readonly visible: boolean;
    readonly check: boolean;
    readonly onClick: (square: Square) => void;
}

function ChessSquare({ square, piece, index, moves, from, visible, check, onClick }: SquareProps) {
    const target = moves.some((move) => move.from === from && move.to === square);
    const enabled = target || moves.some((move) => move.from === square);
    const label = piece ? colours[piece.color === 'w' ? 0 : 1] + ' ' + names[piece.type] : 'empty';
    const threatened = check && piece?.type === 'k';
    return (
        <button
            aria-label={square + ' ' + label + (enabled ? ' available' : '')}
            disabled={!enabled}
            className={[
                from === square ? 'chosen' : '',
                target ? (piece ? 'capture' : 'target') : '',
                threatened ? 'threatened' : ''
            ].join(' ')}
            onClick={() => onClick(square)}
        >
            {index % 8 === 0 && <span className="rank" aria-hidden="true">{square[1]}</span>}
            {index >= 56 && <span className="file" aria-hidden="true">{square[0]}</span>}
            {!visible && piece && <i className={piece.color}>{symbols[piece.type]}</i>}
        </button>
    );
}

interface PromotionProps {
    readonly moves: readonly Move[];
    readonly submit: (move: Move) => void;
    readonly cancel: () => void;
}
function Promotion({ moves, submit, cancel }: PromotionProps) {
    return (
        <div className="promotion" role="group" aria-label="Promote pawn">
            {moves.map((move) =>
                move.promotion && (
                    <button key={move.san} onClick={() => submit(move)}>Promote to {names[move.promotion]}</button>
                )
            )}
            <button onClick={cancel}>Cancel</button>
        </div>
    );
}

async function loadScene() {
    const { ChessScene } = await import('./chess-scene.ts');
    return (canvas: HTMLCanvasElement) => new ChessScene(canvas);
}
