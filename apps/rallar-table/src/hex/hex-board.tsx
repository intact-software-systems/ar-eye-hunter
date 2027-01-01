import { useState, type KeyboardEvent } from 'react';

import { BoardViewport } from '../board/board-viewport.tsx';
import type { BoardProps } from '../table-match.ts';
import { useBoardScene } from '../use-board-scene.ts';
import type { HexFrame } from './hex-scene.ts';
import {
    colours,
    coordinate,
    isSwapAvailable,
    size,
    transpose,
    winningPath,
    type Action,
    type Position
} from './hex.ts';
import './hex.css';

const width = 19;
const height = 13;
const rowStep = Math.sqrt(3) / 2;
const centers = Array.from({ length: size * size }, (_, index) => {
    const row = Math.floor(index / size);
    const column = index % size;
    return { x: 2 + column + row / 2, y: height / 2 + (row - 5) * rowStep };
});

const cells = Array.from(centers.keys());
const oppositeCells = cells.toReversed();

interface HexSurfaceProps extends BoardProps<Position, Action> {
    readonly zoom: boolean;
    readonly path: readonly number[];
}

export function HexBoard(props: BoardProps<Position, Action>) {
    const { position, disabled, onTurn } = props;
    const [zoom, setZoom] = useState(false);
    const path = winningPath(position);
    const opening = position.board.indexOf(0);
    return (
        <div className="hex">
            <div className="hex-tools">
                <span>Red ↕ Top to bottom</span>
                <span>Blue ↔ Left to right</span>
                <button onClick={() => setZoom(!zoom)}>{zoom ? 'Fit board' : 'Zoom in'}</button>
            </div>
            <HexSurface {...props} path={path} zoom={zoom} />
            <div aria-live="polite">
                {path.length > 0 && <p>Winning chain · {path.map(coordinate).join(' → ')}</p>}
                {!disabled && isSwapAvailable(position) && (
                    <div className="hex-swap">
                        <button onClick={() => onTurn('swap')}>Swap opening</button>
                        <p>
                            Replace Red at {coordinate(opening)} with Blue at{' '}
                            {coordinate(transpose(opening))}. Red moves next.
                        </p>
                    </div>
                )}
            </div>
        </div>
    );
}

function HexSurface({ zoom, path, ...props }: HexSurfaceProps) {
    const order = props.orientation === 1 ? oppositeCells : cells;
    const { canvas, visible } = useBoardScene<HexFrame>(
        { width, height, centers, board: order.map((index) => props.position.board[index]) },
        loadScene
    );
    return (
        <BoardViewport
            className={zoom ? 'hex-window zoom' : 'hex-window'}
        >
            <div className="hex-surface" style={{ aspectRatio: width + '/' + height }}>
                <Goals order={order} />
                <canvas ref={canvas} hidden={!visible} aria-hidden="true" />
                <HexCells {...props} order={order} path={path} visible={visible} />
            </div>
        </BoardViewport>
    );
}

interface HexCellsProps extends BoardProps<Position, Action> {
    readonly order: readonly number[];
    readonly visible: boolean;
    readonly path: readonly number[];
}

function HexCells({ position, disabled, onTurn, order, path, visible }: HexCellsProps) {
    const [focus, setFocus] = useState(0);
    return (
        <div
            className={visible ? 'hex-cells' : 'hex-cells flat'}
            role="group"
            aria-label="Hex board"
        >
            {order.map((index, slot) => {
                const side = position.board[index];
                const { x, y } = centers[slot];
                const available = !disabled && side === null;
                const name = side === null ? 'empty' : colours[side];
                const last = position.last === index;
                const winning = path.includes(index);
                return (
                    <button
                        key={index}
                        style={{ left: x / width * 100 + '%', top: y / height * 100 + '%' }}
                        tabIndex={focus === index ? 0 : -1}
                        onFocus={() => setFocus(index)}
                        onKeyDown={(event) => navigate(event, slot)}
                        aria-label={coordinate(index) + ' ' + name + (available ? ' available' : '')}
                        aria-disabled={!available}
                        aria-description={winning ? 'Winning chain' : last ? 'Last move' : undefined}
                        data-winning={winning}
                        data-last={last}
                        onClick={() => {
                            if (available) {
                                onTurn(index);
                            }
                        }}
                    >
                        {side !== null && <i className={'colour' + side} />}
                    </button>
                );
            })}
        </div>
    );
}

function navigate(event: KeyboardEvent<HTMLButtonElement>, slot: number) {
    const column = slot % size;
    let next = slot;
    switch (event.key) {
        case 'ArrowRight':
            next += column === size - 1 ? 0 : 1;
            break;
        case 'ArrowLeft':
            next -= column === 0 ? 0 : 1;
            break;
        case 'ArrowDown':
            next += size;
            break;
        case 'ArrowUp':
            next -= size;
            break;
        case 'Home':
            next = event.ctrlKey ? 0 : slot - column;
            break;
        case 'End':
            next = event.ctrlKey ? size * size - 1 : slot - column + size - 1;
            break;
        default:
            return;
    }
    event.preventDefault();
    const cell = event.currentTarget.parentElement?.children[next];
    if (cell instanceof HTMLButtonElement) {
        cell.focus();
    }
}

function Goals({ order }: { readonly order: readonly number[]; }) {
    return (
        <svg aria-hidden="true" viewBox={`0 0 ${width} ${height}`} className="hex-goals">
            <path fill="#633d20" d="M1.1 1.5 H12.5 L17.9 11.5 H6.5 Z" />
            <g strokeWidth=".53">
                <path stroke="#a21e16" d="M1 .65 h11.6 M6.4 12.35 H18" />
                <path stroke="#104e94" d="M.4 2 l5 8.66 M13.6 2 l5 8.66" />
            </g>
            <g stroke="#fff3d6" strokeWidth=".06">
                <path d="M1 .65 h11.6 M6.4 12.35 H18" strokeDasharray=".24 .12" />
                <path
                    d="M.4 2 l5 8.66 M13.6 2 l5 8.66"
                    strokeLinecap="round"
                    strokeWidth=".12"
                    strokeDasharray=".01 .21"
                />
            </g>
            <text x="7" y=".65">RED</text>
            <text x="12" y="12.35">RED</text>
            <text transform="translate(2.9 6.33) rotate(60)">BLUE</text>
            <text transform="translate(16.1 6.33) rotate(60)">BLUE</text>
            {centers.slice(0, size).map(({ x }, index) => (
                <text key={index} x={x} y="1.27">{coordinate(order[index])[0]}</text>
            ))}
            {Array.from({ length: size }, (_, index) => {
                const { x, y } = centers[index * size];
                return <text key={index} x={x - .92} y={y}>{coordinate(order[index * size]).slice(1)}</text>;
            })}
        </svg>
    );
}

async function loadScene() {
    const { HexScene } = await import('./hex-scene.ts');
    return (canvas: HTMLCanvasElement) => new HexScene(canvas);
}
