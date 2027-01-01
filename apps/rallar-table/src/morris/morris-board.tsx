import { useLayoutEffect, useState } from 'react';

import type { BoardProps } from '../table-match.ts';
import { useBoardScene } from '../use-board-scene.ts';
import {
    colours,
    legalTurns,
    points,
    type Action,
    type Position
} from './morris.ts';
import './morris.css';

interface Selection {
    readonly from: number | null;
    readonly to: number | undefined;
}

interface SurfaceProps {
    readonly rotated: boolean;
    readonly board: Position['board'];
    readonly available: ReadonlySet<number | null>;
    readonly selected: number | undefined;
    readonly step: 'from' | 'to' | 'remove';
    readonly disabled: boolean;
    readonly select: (index: number) => void;
}

interface GuideProps {
    readonly prompt: string;
    readonly reserves: Position['reserves'];
}

const files = Array.from('abcdefg');
const centres = points.map((point) => ({ x: files.indexOf(point[0]) + 1, y: 8 - Number(point[1]) }));
const ivoryOrder = points.map((_, index) => index);
// Each ring lists eight points clockwise from its upper left corner.
const onyxOrder = ivoryOrder.map((index) => index % 8 < 4 ? index + 4 : index - 4);

export function MorrisBoard(
    { position, seat, orientation, disabled, onTurn, onActionPending }: BoardProps<Position, Action>
) {
    const [selection, setSelection] = useState<Selection>();
    const locked = disabled || position.side !== seat || !!position.result;
    // Idle snapshots recreate the same position while the player is choosing a capture.
    const boardKey = position.board.join(',');
    useLayoutEffect(() => setSelection(undefined), [boardKey, position.side, position.reserves[seat]]);
    // A player who is away for a moment locks the board, and the choice comes back with that player.
    const preview = locked ? undefined : selection;
    useLayoutEffect(() => {
        onActionPending?.(!!preview);
    }, [preview, onActionPending]);

    const turns = locked ? [] : legalTurns(position);
    const from = preview?.from ?? null;
    const to = preview?.to;
    const candidates = turns.filter((turn) => (!preview || turn.from === from) && (to === undefined || turn.to === to));
    const step = to !== undefined ? 'remove' : preview || position.reserves[seat] ? 'to' : 'from';
    const available = new Set(candidates.map((turn) => turn[step]));
    const { board, reserves } = computePreview(position, preview);

    function select(index: number) {
        const action = candidates.find((turn) => turn[step] === index);
        if (!action) {
            setSelection(undefined);
        }
        else if (step === 'from') {
            setSelection({ from: index, to: undefined });
        }
        else if (step === 'to' && action.remove !== null) {
            setSelection({ from, to: index });
        }
        else {
            setSelection(undefined);
            onTurn(action);
        }
    }

    return (
        <div className="morris">
            <div className="morris-frame">
                <Surface
                    rotated={orientation === 1}
                    board={board}
                    available={available}
                    selected={to ?? from ?? undefined}
                    step={step}
                    disabled={locked}
                    select={select}
                />
            </div>
            <Guide prompt={locked ? '' : computePrompt(position, preview)} reserves={reserves} />
        </div>
    );
}

function Guide({ prompt, reserves }: GuideProps) {
    return (
        <div className="morris-guide">
            <p aria-live="polite">{prompt}</p>
            <span>In hand</span>
            {reserves.map((count, index) => (
                <span key={index}>
                    <i className={'colour' + index} />
                    {colours[index]} {count}
                </span>
            ))}
        </div>
    );
}

function computePreview(position: Position, preview: Selection | undefined): Pick<Position, 'board' | 'reserves'> {
    if (preview?.to === undefined) {
        return position;
    }
    const board = [...position.board];
    const reserves: [number, number] = [...position.reserves];
    if (preview.from === null) {
        reserves[position.side]--;
    }
    else {
        board[preview.from] = null;
    }
    board[preview.to] = position.side;
    return { board, reserves };
}

function computePrompt(position: Position, preview: Selection | undefined) {
    if (preview?.to !== undefined) {
        return 'Mill! Remove a stone';
    }
    if (position.reserves[position.side]) {
        return 'Place a stone';
    }
    const flying = position.board.filter((piece) => piece === position.side).length === 3;
    if (!preview) {
        return flying ? 'Choose a stone to fly' : 'Choose a stone to slide';
    }
    return flying ? 'Fly to any empty point' : 'Slide to a linked point';
}

function Surface({ board, rotated, available, selected, step, disabled, select }: SurfaceProps) {
    const order = rotated ? onyxOrder : ivoryOrder;
    const { canvas, visible } = useBoardScene(board, loadScene);
    return (
        <div className="morris-surface" role="group" aria-label="Nine Men’s Morris board">
            <svg aria-hidden="true" viewBox="0 0 8 8">
                <g fill="#6a4328" fontSize=".28" fontWeight="600" textAnchor="middle" dominantBaseline="central">
                    {files.map((file, index) => (
                        <g key={file}>
                            <text x={rotated ? 7 - index : index + 1} y="7.73">{file}</text>
                            <text x=".27" y={rotated ? index + 1 : 7 - index}>{index + 1}</text>
                        </g>
                    ))}
                </g>
                <path
                    d="M1 1H7V7H1Z M2 2H6V6H2Z M3 3H5V5H3Z M1 4H3 M5 4H7 M4 1V3 M4 5V7"
                    strokeWidth=".043"
                    stroke="#402719"
                    fill="none"
                />
                <path d="M4 3.67L4.07 3.93L4.33 4L4.07 4.07L4 4.33L3.93 4.07L3.67 4L3.93 3.93Z" fill="#ac763d" />
                {centres.map(({ x, y }, index) => (
                    <circle key={index} cx={x} cy={y} r=".114" stroke="#b88c55" strokeWidth=".025" fill="#362315" />
                ))}
            </svg>
            <canvas
                ref={canvas}
                hidden={!visible}
                aria-hidden="true"
                style={{ transform: rotated ? 'rotate(180deg)' : undefined }}
            />
            {order.map((index, cell) => {
                const piece = board[index];
                const { x, y } = centres[cell];
                const hint = available.has(index);
                const name = piece === null ? 'empty' : colours[piece];
                const mark = index === selected ? 'chosen' : hint ? step : '';
                return (
                    <button
                        key={index}
                        type="button"
                        disabled={disabled}
                        aria-label={points[index] + ' ' + name + (hint ? ' available' : '')}
                        style={{ left: x * 12.5 + '%', top: y * 12.5 + '%' }}
                        data-mark={mark}
                        onClick={() => select(index)}
                    >
                        {!visible && piece !== null && <i className={'colour' + piece} />}
                    </button>
                );
            })}
        </div>
    );
}

async function loadScene() {
    const { MorrisScene } = await import('./morris-scene.ts');
    return (canvas: HTMLCanvasElement) => new MorrisScene(canvas, centres);
}
