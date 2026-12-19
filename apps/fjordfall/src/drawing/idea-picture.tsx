import { useRef, type ReactNode } from 'react';
import { DrawingPixels } from '../layers/drawing-pixels.tsx';
import { inkBounds } from '../layers/selection/drawing-selection.ts';
import { GRID_SIZE, type Sketch } from './extrusion.ts';
import type { DrawingJoint } from './fit-drawing-part.ts';

export function IdeaPicture({ drawing, children }: { readonly drawing: Sketch; readonly children?: ReactNode; }) {
    const { left, top, width, height } = inkBounds(drawing.grid);
    return (
        <svg aria-hidden={!children} viewBox={`${left - 2} ${top - 2} ${width + 4} ${height + 4}`}>
            <DrawingPixels drawing={drawing} />
            {children}
        </svg>
    );
}

interface JointProps {
    readonly grid: readonly number[];
    readonly joint: DrawingJoint;
    readonly move: (edge: DrawingJoint['edge'], value: number) => void;
}

interface NextInkInput {
    readonly grid: readonly number[];
    readonly vertical: boolean;
    readonly value: number;
    readonly delta: number;
}
function nextInk({ grid, vertical, value, delta }: NextInkInput) {
    let nearest = value;
    for (let pixel = 0; pixel < grid.length; pixel++) {
        if (!grid[pixel]) {
            continue;
        }
        const track = vertical ? Math.floor(pixel / GRID_SIZE) : pixel % GRID_SIZE;
        if ((track - value) * delta > 0 && (nearest === value || Math.abs(track - value) < Math.abs(nearest - value))) {
            nearest = track;
        }
    }
    return nearest;
}
export function Joint({ grid, joint: { edge, anchor }, move }: JointProps) {
    const x = anchor % GRID_SIZE;
    const y = Math.floor(anchor / GRID_SIZE);
    const vertical = edge === 'left' || edge === 'right';
    const value = vertical ? y : x;
    const drag = useRef<{ start: number; value: number; scale: number; } | undefined>(undefined);
    return (
        <g
            role="slider"
            aria-label={edge[0].toUpperCase() + edge.slice(1) + ' joint'}
            aria-valuemin={0}
            aria-valuemax={GRID_SIZE - 1}
            aria-valuenow={value}
            aria-orientation={vertical ? 'vertical' : 'horizontal'}
            tabIndex={0}
            className="idea-joint"
            transform={`translate(${x + .5} ${y + .5})`}
            onKeyDown={(event) => {
                const delta = event.key === 'ArrowUp' || event.key === 'ArrowLeft'
                    ? -1
                    : event.key === 'ArrowDown' || event.key === 'ArrowRight'
                    ? 1
                    : 0;
                if (delta) {
                    event.preventDefault();
                    move(edge, nextInk({ grid, vertical, value, delta }));
                }
            }}
            onPointerDown={(event) => {
                event.currentTarget.setPointerCapture(event.pointerId);
                drag.current = {
                    start: vertical ? event.clientY : event.clientX,
                    value,
                    scale: event.currentTarget.getBoundingClientRect().width / 8
                };
            }}
            onPointerMove={(event) => {
                const active = drag.current;
                if (active && event.currentTarget.hasPointerCapture(event.pointerId)) {
                    const distance = (vertical ? event.clientY : event.clientX) - active.start;
                    move(edge, active.value + Math.round(distance / active.scale));
                }
            }}
        >
            <circle r={4} fill="transparent" />
            <circle r={1.5} fill="#ffce56" stroke="#192737" strokeWidth={.5} />
        </g>
    );
}
