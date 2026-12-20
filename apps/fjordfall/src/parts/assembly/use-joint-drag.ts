import { useRef, type PointerEvent } from 'react';
import type { Matrix4 } from 'three';

import type { Assembly } from './invention.ts';

interface JointDrag {
    readonly part: string | undefined;
    readonly fit: Required<Pick<Assembly, 'side' | 'offset'>>;
    readonly adjust: (change: Pick<Assembly, 'offset'>) => void;
}

interface DragSteps {
    readonly side: Assembly['side'];
    readonly frame: Matrix4 | undefined;
    readonly dx: number;
    readonly dy: number;
}

function dragSteps({ side, frame, dx, dy }: DragSteps) {
    if (!frame) {
        return [dx, dy];
    }
    // In the orthographic preview, each world matrix column projects onto screen X and inverted Y.
    // Match each drag direction to the stronger axis, including after turning the drawing around.
    const [xx, xy, , , yx, yy, , , zx, zy] = frame.elements;
    const [acrossX, acrossY] = side === 'Left' || side === 'Right' ? [zx, -zy] : [xx, -xy];
    const [downX, downY] = side === 'Top' || side === 'Bottom' ? [zx, -zy] : [-yx, yy];
    return Math.abs(acrossX * downY) >= Math.abs(acrossY * downX)
        ? [dx * Math.sign(acrossX), dy * Math.sign(downY)]
        : [dy * Math.sign(acrossY), dx * Math.sign(downX)];
}

export function useJointDrag({ adjust, fit, part }: JointDrag) {
    const frame = useRef<Matrix4 | undefined>(undefined);
    const start = useRef<{ id: number; x: number; y: number; } | undefined>(undefined);
    function finish(event: PointerEvent<HTMLDivElement>) {
        const origin = start.current;
        if (!origin || event.pointerId !== origin.id) {
            return;
        }
        start.current = undefined;
        event.currentTarget.style.removeProperty('--joint-drag');
        if (event.type === 'pointerup') {
            let dx = event.clientX - origin.x;
            let dy = event.clientY - origin.y;
            if (part && Math.hypot(dx, dy) < 5) {
                const marker = event.currentTarget.querySelector('.joint-marker')?.getBoundingClientRect();
                if (!marker) {
                    return;
                }
                dx = event.clientX - marker.x - marker.width / 2;
                dy = event.clientY - marker.y - marker.height / 2;
            }
            const [x, y] = dragSteps({
                side: fit.side,
                frame: frame.current,
                dx: Math.round(dx / 14),
                dy: Math.round(dy / 14)
            });
            if (x || y) {
                adjust({ offset: [fit.offset[0] + x, fit.offset[1] + y] });
            }
        }
    }
    return {
        joint: part ? { id: part, frame } : undefined,
        onPointerDown(event: PointerEvent<HTMLDivElement>) {
            if (event.isPrimary && event.button === 0 && !start.current) {
                event.currentTarget.setPointerCapture(event.pointerId);
                start.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
            }
        },
        onPointerMove(event: PointerEvent<HTMLDivElement>) {
            const origin = start.current;
            if (origin?.id === event.pointerId) {
                // Move the marker immediately. Rebuild and seat the copy only once, on release.
                event.currentTarget.style.setProperty(
                    '--joint-drag',
                    `${event.clientX - origin.x}px ${event.clientY - origin.y}px`
                );
            }
        },
        onPointerUp: finish,
        onPointerCancel: finish,
        onLostPointerCapture: finish
    };
}
