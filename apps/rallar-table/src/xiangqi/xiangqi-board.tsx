import {
    SQUARES,
    type Piece,
    type PieceSymbol
} from '@weshell/xiangqi.js';
import { useMemo, useState } from 'react';

import type { CarvedPiece } from '../board/carved-pieces.ts';
import type { BoardProps } from '../table-match.ts';
import { useBoardScene } from '../use-board-scene.ts';
import {
    colours,
    legalMoves,
    toGame,
    type Position
} from './xiangqi.ts';
import './xiangqi.css';

const reverse = SQUARES.toReversed();
const symbols: Record<PieceSymbol, readonly [string, string, string, string]> = {
    k: ['general', 'G', '帥', '將'],
    a: ['advisor', 'A', '仕', '士'],
    b: ['elephant', 'E', '相', '象'],
    n: ['horse', 'H', '馬', '馬'],
    r: ['chariot', 'R', '車', '車'],
    c: ['cannon', 'C', '炮', '砲'],
    p: ['soldier', 'S', '兵', '卒']
};

export function XiangqiBoard(
    { position, seat, orientation = seat, disabled, ended, onTurn, onActionPending }: BoardProps<Position, string>
) {
    const game = useMemo(() => toGame(position), [position]);
    const moves = useMemo(() => disabled ? [] : legalMoves(position), [position, disabled]);
    const [source, setSource] = useState('');
    const [traditional, setTraditional] = useState(false);
    const order = orientation === 0 ? SQUARES : reverse;
    const pieces = order.map((point) => game.get(point));
    const { canvas, visible } = useBoardScene<readonly (CarvedPiece | undefined)[]>(
        pieces.map((piece) => piece ? { reversed: false, wood: 0xffda92 } : undefined),
        loadScene
    );
    function select(point: string) {
        const action = source + point;
        if (moves.includes(action)) {
            setSource('');
            onActionPending?.(false);
            onTurn(action);
        }
        else {
            setSource(source === point ? '' : point);
            onActionPending?.(source !== point);
        }
    }
    return (
        <div className="xiangqi">
            <div className="board-frame">
                <div className="board">
                    <Field />
                    <canvas ref={canvas} hidden={!visible} aria-hidden="true" />
                    <div className={visible ? 'squares' : 'squares flat'} role="group" aria-label="Xiangqi board">
                        {order.map((point, index) => (
                            <Intersection
                                key={point}
                                point={point}
                                index={index}
                                piece={pieces[index]}
                                selected={!disabled && source === point}
                                checked={position.checked && pieces[index]?.color === game.turn()}
                                target={moves.includes(source + point)}
                                movable={moves.some((move) => move.startsWith(point))}
                                traditional={traditional}
                                select={select}
                            />
                        ))}
                    </div>
                </div>
            </div>
            <div className="xiangqi-tools">
                <button aria-pressed={traditional} onClick={() => setTraditional(!traditional)}>
                    Chinese characters
                </button>
                <span aria-live="polite">{position.checked && !ended && colours[position.side] + ' in check'}</span>
            </div>
        </div>
    );
}

interface PointProps {
    readonly point: string;
    readonly index: number;
    readonly piece: Piece | undefined;
    readonly checked: boolean;
    readonly selected: boolean;
    readonly target: boolean;
    readonly movable: boolean;
    readonly traditional: boolean;
    select(point: string): void;
}

function Intersection({ point, index, piece, checked, selected, target, movable, traditional, select }: PointProps) {
    const side = piece?.color === 'w' ? 0 : 1;
    const label = piece ? colours[side] + ' ' + symbols[piece.type][0] : 'empty';
    const enabled = target || movable;
    return (
        <button
            aria-label={point + ' ' + label + (enabled ? ' available' : '')}
            disabled={!enabled}
            className={selected ? 'chosen' : target ? 'target' : checked && piece?.type === 'k' ? 'checked' : ''}
            onClick={() => select(point)}
        >
            {index % 9 === 0 && <span className="rank">{point[1]}</span>}
            {index < 9 && <span className="file">{point[0]}</span>}
            {piece && <b data-side={side}>{symbols[piece.type][traditional ? side + 2 : 1]}</b>}
        </button>
    );
}

function Field() {
    return (
        <svg viewBox="0 0 900 1000" aria-hidden="true">
            <g stroke="#5b2712" fill="none" strokeWidth="3">
                <rect x="50" y="50" width="800" height="900" />
                {Array.from({ length: 8 }, (_, i) => <path key={i} d={'M50 ' + (150 + i * 100) + 'h800'} />)}
                {Array.from({ length: 7 }, (_, i) => <path key={i} d={'M' + (150 + i * 100) + ' 50v400m0 100v400'} />)}
                <path d="M350 50l200 200m0 -200l-200 200M350 750l200 200m0 -200l-200 200" />
            </g>
            <text x="450" y="517" textAnchor="middle" fill="#88451b" fontSize="48" letterSpacing="24">楚河　漢界</text>
        </svg>
    );
}

async function loadScene() {
    const { CarvedPieces } = await import('../board/carved-pieces.ts');
    return (canvas: HTMLCanvasElement) => new CarvedPieces(canvas, 'disc');
}
