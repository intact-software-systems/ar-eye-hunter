import { useRef } from 'react';

interface HandleProps {
    readonly index: number;
    readonly position: { x: number; y: number; };
    readonly selected: boolean;
    readonly choose: () => void;
    readonly nudge: (x: number, z: number) => void;
    readonly move: (x: number, y: number) => void;
    readonly drop: (x: number, y: number) => void;
    readonly cancel: () => void;
}
const keys = new Map([['ArrowLeft', [-.5, 0]], ['ArrowRight', [.5, 0]], ['ArrowUp', [0, -.5]], ['ArrowDown', [0, .5]]]);
export function LoopHandle({ index, position, selected, choose, nudge, move, drop, cancel }: HandleProps) {
    const drag = useRef<{ id: number; x: number; y: number; left: number; top: number; moving: boolean; } | undefined>(
        undefined
    );
    return (
        <g
            role="button"
            aria-label={'Move point ' + (index + 1)}
            aria-pressed={selected}
            tabIndex={0}
            className="loop-handle"
            transform={'translate(' + position.x + ' ' + position.y + ')'}
            onClick={(event) => {
                event.stopPropagation();
                if (event.detail === 0) {
                    choose();
                }
            }}
            onKeyDown={(event) => {
                const step = keys.get(event.key);
                if (step) {
                    event.preventDefault();
                    nudge(step[0], step[1]);
                }
                if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    choose();
                }
            }}
            onPointerDown={(event) => {
                if (!event.isPrimary || event.button !== 0) {
                    return;
                }
                event.currentTarget.setPointerCapture(event.pointerId);
                drag.current = {
                    id: event.pointerId,
                    x: event.clientX,
                    y: event.clientY,
                    left: position.x,
                    top: position.y,
                    moving: false
                };
            }}
            onPointerMove={(event) => {
                const start = drag.current;
                if (start?.id !== event.pointerId) {
                    return;
                }
                const dx = event.clientX - start.x, dy = event.clientY - start.y;
                if (!start.moving && Math.hypot(dx, dy) < 4) {
                    return;
                }
                start.moving = true;
                move(start.left + dx, start.top + dy);
            }}
            onPointerUp={(event) => {
                const start = drag.current;
                if (start?.id !== event.pointerId) {
                    return;
                }
                drag.current = undefined;
                if (start.moving) {
                    drop(start.left + event.clientX - start.x, start.top + event.clientY - start.y);
                }
                else {
                    choose();
                }
            }}
            onPointerCancel={(event) => {
                if (drag.current?.id === event.pointerId) {
                    drag.current = undefined;
                    cancel();
                }
            }}
            onLostPointerCapture={(event) => {
                if (drag.current?.id === event.pointerId) {
                    drag.current = undefined;
                    cancel();
                }
            }}
        >
            <rect x="-12" y="-12" width="24" height="24" fill="transparent" />
            <circle r={selected ? 11 : 7} stroke="white" strokeWidth="2" fill={selected ? 'orange' : 'var(--mint)'} />
            {selected && (
                <text y="4" fontSize="12" fontWeight="bold" textAnchor="middle" fill="#102033">{index + 1}</text>
            )}
        </g>
    );
}
