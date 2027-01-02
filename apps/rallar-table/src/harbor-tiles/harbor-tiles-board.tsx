import { useLayoutEffect, useState } from 'react';

import type { BoardProps } from '../table-match.ts';
import {
    canPlace,
    colours,
    docks,
    type Position
} from './harbor-tiles.ts';
import {
    computeOffsets,
    facings,
    labels,
    lighthouses,
    placements,
    shapes,
    type Placement
} from './placements.ts';
import './harbor-tiles.css';

interface HarborBoardProps extends BoardProps<Position, string, number> {
    readonly history?: readonly string[];
    readonly watching?: boolean;
}

interface HarborTurnProps extends HarborBoardProps {
    readonly zoom: boolean;
}

interface TileProps {
    readonly path: number[][];
    readonly index: number;
    readonly rotated: boolean;
}

interface ShapeTrayProps {
    readonly legal: readonly Placement[];
    readonly selected: string;
    readonly index: number;
    readonly rotated: boolean;
    select(shape: string, index: number): void;
}

interface SquareProps {
    readonly cell: number;
    readonly position: Position;
    readonly preview: Placement | undefined;
    readonly available: boolean;
    select(cell: number): void;
}

const cells = labels.map((_, cell) => cell);
const blueCells = cells.toReversed();

export function HarborTilesBoard(props: HarborBoardProps) {
    const { position, history, watching } = props;
    const [zoom, setZoom] = useState(false);
    return (
        <div role="group" aria-label="Harbor Tiles board" className="harbor">
            <div className="harbor-score">
                {position.scores.map((score, seat) => (
                    <strong key={seat} className={'colour' + seat}>{colours[seat]} {score}</strong>
                ))}
                {!watching && <button onClick={() => setZoom(!zoom)}>{zoom ? 'Fit board' : 'Zoom in'}</button>}
            </div>
            {watching && <div>{history?.at(-1)}</div>}
            {history && position.result && <div>{position.result.reason}</div>}
            <HarborTurn key={position.remaining.flat().length} {...props} zoom={zoom} />
        </div>
    );
}

function HarborTurn({ position, onTurn, onActionPending, orientation, disabled, ended, zoom }: HarborTurnProps) {
    const { side } = position;
    const rotated = orientation === 1;
    const displayCells = rotated ? blueCells : cells;
    const legal = disabled || ended ? [] : placements.filter((move) => canPlace(position, side, move));
    const [shape, setShape] = useState<string>();
    const [index, setIndex] = useState(0);
    const [anchor, setAnchor] = useState<number>();
    const selected = shape ?? legal[0]?.shape;
    const targets = legal.filter((move) => move.shape === selected && move.facing === facings[index]);
    const starts = new Set(targets.map((move) => move.cells[0]));
    const preview = targets.find((move) => move.cells[0] === anchor);
    useLayoutEffect(() => {
        onActionPending?.(!!preview);
    }, [preview, onActionPending]);

    function select(shape: string, index: number) {
        setShape(shape);
        setIndex(index);
        setAnchor(undefined);
    }

    return (
        <>
            {legal.length > 0 && (
                <>
                    <ShapeTray legal={legal} selected={selected} index={index} select={select} rotated={rotated} />
                    <div className="harbor-tools">
                        <button onClick={() => select(selected, index - index % 4 + (index + 1) % 4)}>Rotate</button>
                        <button aria-pressed={index >= 4} onClick={() => select(selected, index ^ 4)}>Flip</button>
                        <button disabled={!preview} onClick={() => preview && onTurn(preview.action)}>
                            Place {selected}
                            {preview ? ' +' + preview.points : ''}
                        </button>
                    </div>
                    <div aria-live="polite">{toPlacementPrompt(preview, targets.length, facings[index])}</div>
                </>
            )}
            <div className="harbor-scroll">
                <div className="harbor-grid" data-zoom={zoom}>
                    {displayCells.map((cell) => (
                        <Square
                            key={cell}
                            position={position}
                            cell={cell}
                            preview={preview}
                            available={starts.has(cell)}
                            select={setAnchor}
                        />
                    ))}
                </div>
            </div>
        </>
    );
}

function ShapeTray({ legal, selected, index, select, rotated }: ShapeTrayProps) {
    return (
        <div className="harbor-tools">
            {shapes.map(({ name, path }) => (
                <button
                    key={name}
                    aria-pressed={name === selected}
                    disabled={!legal.some((move) => move.shape === name)}
                    onClick={() => select(name, 0)}
                >
                    <Tile path={path} index={name === selected ? index : 0} rotated={rotated} />
                    {name}
                </button>
            ))}
        </div>
    );
}

function Tile({ path, index, rotated }: TileProps) {
    // Two extra quarter turns preserve the flip and the canonical action in history.
    const offsets = computeOffsets(path, rotated ? index ^ 2 : index);
    const columns = offsets.map(([x]) => x);
    const x = (Math.min(...columns) + Math.max(...columns)) / 2 - 1;
    const rows = offsets.map(([, y]) => y);
    const y = (Math.min(...rows) + Math.max(...rows)) / 2 - 1;
    return (
        <svg viewBox={[x, y, 3, 3].join(' ')} aria-hidden="true">
            {offsets.map(([x, y], step) => (
                <g key={step} transform={'translate(' + x + ' ' + y + ')'}>
                    <rect x=".04" y=".04" width=".92" height=".92" rx=".15" fill="currentColor" />
                    {(step === 0 || step === path.length - 1) && (
                        <circle
                            cx=".5"
                            cy=".5"
                            r=".27"
                            fill={step ? 'none' : '#ffce65'}
                            stroke="white"
                            strokeWidth=".12"
                        />
                    )}
                </g>
            ))}
        </svg>
    );
}

function Square({ cell, position, preview, available, select }: SquareProps) {
    const owner = position.board[cell];
    const dock = owner >= 0 && docks[owner] === cell;
    const last = position.last.includes(cell);
    const ghost = preview?.cells.includes(cell);
    const port = ghost ? preview?.ends.includes(cell) : position.ports[cell];
    const light = lighthouses[cell];
    const name = owner >= 0
        ? colours[owner] + (dock ? ' dock' : port ? ' port' : ' tile')
        : ghost
        ? 'preview'
        : available
        ? 'available'
        : 'water';
    const description = labels[cell] + ' ' + name + (last ? ' last move' : '') + (light ? ' lighthouse +' + light : '');
    return (
        <button
            disabled={!available}
            aria-label={description}
            data-last={last}
            data-ghost={!!ghost}
            className={owner >= 0 ? 'colour' + owner : ''}
            onClick={() => select(cell)}
        >
            <span data-port={!!port} data-dock={dock}>
                {dock ? '⚓' + colours[owner][0] : owner >= 0 ? colours[owner][0] : light ? '✦' + light : labels[cell]}
            </span>
        </button>
    );
}

function toPlacementPrompt(preview: Placement | undefined, targetCount: number, facing: string) {
    if (preview) {
        return preview.action + ' · ' + preview.cells.map((cell) => labels[cell]).join(' → ');
    }
    return targetCount ? 'Choose a dashed start · ' + facing : 'No fit · rotate or flip';
}
