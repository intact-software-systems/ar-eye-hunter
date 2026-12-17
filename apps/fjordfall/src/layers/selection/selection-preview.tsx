import {
    useRef,
    useState,
    type KeyboardEvent,
    type PointerEvent
} from 'react';

import { GRID_SIZE } from '../../drawing/extrusion.ts';
import { DrawingPixels } from '../drawing-pixels.tsx';
import { selectArea, selectLasso, type Selection, type SelectionTransform } from './drawing-selection.ts';

interface PreviewProps {
    readonly area: Selection;
    readonly select: (next: Selection) => void;
    readonly preview: SelectionTransform;
    readonly lasso: boolean;
}

interface Drag {
    readonly id: number;
    readonly points: number[];
    readonly before: Selection;
}

function pixel(event: PointerEvent<SVGSVGElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    const cell = (n: number) => Math.max(0, Math.min(GRID_SIZE - 1, Math.floor(n * GRID_SIZE / rect.width)));
    return cell(event.clientX - rect.left) + GRID_SIZE * cell(event.clientY - rect.top);
}

export function SelectionPreview({ preview, area, select, lasso }: PreviewProps) {
    const drag = useRef<Drag | undefined>(undefined);
    const keys = useRef<number[]>([]);
    const [cursor, setCursor] = useState(32 * GRID_SIZE + 32);
    function trace(points: number[]) {
        select(lasso ? selectLasso(points) : selectArea(points[0], points[points.length - 1]));
    }
    function moveCursor(event: KeyboardEvent<SVGSVGElement>) {
        const dx = Number(event.key === 'ArrowRight') - Number(event.key === 'ArrowLeft');
        const dy = Number(event.key === 'ArrowDown') - Number(event.key === 'ArrowUp');
        if (drag.current || (!dx && !dy && event.key !== ' ' && event.key !== 'Enter')) {
            return;
        }
        event.preventDefault();
        const cell = (n: number) => Math.max(0, Math.min(GRID_SIZE - 1, n));
        const next = cell(cursor % GRID_SIZE + dx) + GRID_SIZE * cell(Math.floor(cursor / GRID_SIZE) + dy);
        setCursor(next);
        if (!dx && !dy) {
            trace([cursor]);
        }
        else if (event.shiftKey && next !== cursor) {
            if (!keys.current.length) {
                keys.current.push(cursor);
            }
            keys.current.push(next);
            trace(keys.current);
        }
    }
    function extend(event: PointerEvent<SVGSVGElement>) {
        if (drag.current?.id !== event.pointerId) {
            return;
        }
        const { points } = drag.current;
        const next = pixel(event);
        if (next !== points.at(-1)) {
            points.push(next);
            trace(points);
        }
    }
    function start(event: PointerEvent<SVGSVGElement>) {
        if (drag.current) {
            return;
        }
        event.currentTarget.setPointerCapture(event.pointerId);
        const points = [pixel(event)];
        keys.current = [];
        setCursor(points[0]);
        drag.current = { id: event.pointerId, points, before: area };
        trace(points);
    }
    function finish(event: PointerEvent<SVGSVGElement>) {
        if (drag.current?.id !== event.pointerId) {
            return;
        }
        if (event.type === 'pointerup') {
            extend(event);
        }
        else {
            select(drag.current.before);
        }
        drag.current = undefined;
    }
    return (
        <svg
            className="selection-preview"
            viewBox="0 0 64 64"
            aria-label="Selection preview"
            tabIndex={0}
            onKeyDown={moveCursor}
            onKeyUp={(event) => {
                if (event.key === 'Shift') {
                    keys.current = [];
                }
            }}
            onBlur={() => {
                keys.current = [];
            }}
            onPointerDown={start}
            onPointerMove={extend}
            onPointerUp={finish}
            onLostPointerCapture={finish}
            onPointerCancel={finish}
        >
            <DrawingPixels drawing={preview.drawing} />
            <path
                d={selectionOutline(preview.source)}
                className={area.mode === 'Erase' ? 'selection-erase' : 'selection-source'}
            />
            <path d={selectionOutline(preview.destination)} className="selection-destination" />
            <rect
                className="selection-cursor"
                x={cursor % GRID_SIZE}
                y={Math.floor(cursor / GRID_SIZE)}
                width={1}
                height={1}
            />
        </svg>
    );
}

function selectionOutline(pixels: ReadonlySet<number>) {
    let path = '';
    for (const pixel of pixels) {
        const x = pixel % GRID_SIZE;
        const y = Math.floor(pixel / GRID_SIZE);
        if (x === 0 || !pixels.has(pixel - 1)) {
            path += 'M' + x + ' ' + y + 'v1';
        }
        if (x === GRID_SIZE - 1 || !pixels.has(pixel + 1)) {
            path += 'M' + (x + 1) + ' ' + y + 'v1';
        }
        if (!pixels.has(pixel - GRID_SIZE)) {
            path += 'M' + x + ' ' + y + 'h1';
        }
        if (!pixels.has(pixel + GRID_SIZE)) {
            path += 'M' + x + ' ' + (y + 1) + 'h1';
        }
    }
    return path;
}
