import {
    useEffect,
    useRef,
    type PointerEvent
} from 'react';

import {
    AREA,
    computeVolume,
    GRID_SIZE
} from '../drawing/extrusion.ts';
import type { RuleFocus } from '../rules/rule-editor.tsx';
import { computeColumnSelection, type PartTool } from './part-selection.ts';

interface ColumnFocus extends RuleFocus {
    readonly tool: PartTool;
}

const columnStyle = {
    position: 'relative',
    height: 'auto',
    borderRadius: '12px',
    cursor: 'crosshair',
    maxWidth: 'min(100%,32dvh)',
    alignSelf: 'center'
} as const;

function drawColumns(canvas: HTMLCanvasElement, { item, tool }: ColumnFocus) {
    const pen = canvas.getContext('2d')!;
    const selected = new Set(tool.blocks.map((block) => block % AREA));
    const { cells } = computeVolume(item.sketch);
    const unavailable = new Set<number>();
    for (const part of item.parts ?? []) {
        if (part.id === tool.part) {
            continue;
        }
        for (const block of part.blocks) {
            if (part.hidden) {
                cells[block] = 0;
            }
            else {
                unavailable.add(block);
            }
        }
    }
    const size = canvas.width / GRID_SIZE;
    pen.fillStyle = '#101a25';
    pen.fillRect(0, 0, canvas.width, canvas.height);
    for (let column = 0; column < AREA; column++) {
        const x = column % GRID_SIZE * size, y = Math.floor(column / GRID_SIZE) * size;
        pen.fillStyle = '#1d2c3a';
        for (let block = column; block < cells.length; block += AREA) {
            if (!cells[block] || tool.isolate && !selected.has(column)) {
                continue;
            }
            pen.fillStyle = unavailable.has(block) ? '#435363' : item.sketch.palette[cells[block] - 1].colour;
            if (!unavailable.has(block)) {
                break;
            }
        }
        if (selected.has(column)) {
            pen.fillStyle = '#60edc3';
        }
        pen.fillRect(x, y, size - 1, size - 1);
    }
}
function columnAt(event: PointerEvent<HTMLCanvasElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    const x = Math.floor((event.clientX - rect.left) * GRID_SIZE / rect.width);
    const y = Math.floor((event.clientY - rect.top) * GRID_SIZE / rect.height);
    return x < 0 || x >= GRID_SIZE || y < 0 || y >= GRID_SIZE ? -1 : y * GRID_SIZE + x;
}
function ColumnPicker(focus: ColumnFocus) {
    const canvas = useRef<HTMLCanvasElement>(null);
    const points = useRef<number[]>([]);
    const active = useRef<number | undefined>(undefined);
    const { studio, item, tool } = focus;
    useEffect(() => {
        active.current = undefined;
        points.current = [];
        drawColumns(canvas.current!, { studio, item, tool });
    }, [studio, item, tool.blocks, tool.part, tool.isolate]);
    function drag(event: PointerEvent<HTMLCanvasElement>) {
        if (
            active.current !== event.pointerId || !event.currentTarget.hasPointerCapture(event.pointerId) ||
            tool.shape === 'Orbit'
        ) {
            return;
        }
        const column = columnAt(event);
        if (column >= 0 && points.current.at(-1) !== column) {
            points.current.push(column);
        }
        const blocks = computeColumnSelection(item, tool, { tool: tool.shape, points: points.current });
        if (event.type === 'pointerup') {
            active.current = undefined;
            studio.partTool({ ...tool, blocks, pose: undefined });
        }
        else {
            drawColumns(event.currentTarget, { ...focus, tool: { ...tool, blocks } });
        }
    }
    function cancel(event: PointerEvent<HTMLCanvasElement>) {
        if (active.current === event.pointerId) {
            active.current = undefined;
            drawColumns(event.currentTarget, focus);
        }
    }
    return (
        <canvas
            ref={canvas}
            width={512}
            height={512}
            aria-label="Select painted columns"
            style={columnStyle}
            onPointerDown={(event) => {
                if (event.isPrimary && active.current === undefined && tool.shape !== 'Orbit') {
                    active.current = event.pointerId;
                    event.currentTarget.setPointerCapture(event.pointerId);
                    points.current = [];
                    drag(event);
                }
            }}
            onPointerMove={drag}
            onPointerUp={drag}
            onPointerCancel={cancel}
            onLostPointerCapture={cancel}
        />
    );
}

export function SelectionTools({ studio, item, tool }: ColumnFocus) {
    const { blocks, subtract, shape } = tool;
    return (
        <>
            <div className="part-selection" data-new={!tool.part}>
                {(['Brush', 'Rectangle', 'Lasso', 'Orbit'] as const).map((value) => (
                    <button
                        key={value}
                        aria-label={value}
                        className={value === 'Brush' ? 'column-brush' : undefined}
                        aria-pressed={shape === value}
                        onClick={() => studio.partTool({ ...tool, shape: value, pose: undefined })}
                    >
                        {value === 'Brush' && (
                            <svg viewBox="0 0 24 24" role="img" aria-label="A column from front to back">
                                {[12, 7, 2].map((x) => (
                                    <rect
                                        key={x}
                                        x={x}
                                        y={14 - x}
                                        width="10"
                                        height="10"
                                        rx="1"
                                        stroke="#0f2538"
                                        fill="#ffc860"
                                    />
                                ))}
                            </svg>
                        )}
                        {value}
                    </button>
                ))}

                <button aria-pressed={!subtract} onClick={() => studio.partTool({ ...tool, subtract: false })}>
                    Add
                </button>
                <button aria-pressed={subtract} onClick={() => studio.partTool({ ...tool, subtract: true })}>
                    Subtract
                </button>
                <button onClick={() => studio.partTool({ ...tool, blocks: [] })}>Clear</button>
                <strong>✓ {blocks.length} blocks selected</strong>
                <ColumnPicker studio={studio} item={item} tool={tool} />
            </div>
            <small>
                {shape === 'Orbit'
                    ? 'Drag in 3D to look around.'
                    : 'Draw here for whole columns. Tap one block or drag on a face in 3D.'}
            </small>
        </>
    );
}
