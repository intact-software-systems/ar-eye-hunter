import { useRef, type PointerEvent } from 'react';
import type { SurfaceProps } from './motion-surface.tsx';

export function PathSurface({ tool, scene, studio }: SurfaceProps) {
    const drag = useRef<{ pointer: number; index?: number; } | undefined>(undefined);
    const lesson = tool.gesture;
    if (lesson?.kind !== 'Path') {
        return null;
    }
    const { points } = lesson;
    const markers = points.map((point) => scene.projectGround(point));
    function add(event: PointerEvent<HTMLDivElement>) {
        if (!event.isPrimary) {
            return;
        }
        if (event.type === 'pointerdown' && event.button === 0) {
            const id = event.target instanceof HTMLElement ? event.target.dataset.stop : undefined;
            event.currentTarget.setPointerCapture(event.pointerId);
            drag.current = { pointer: event.pointerId, index: id === undefined ? undefined : Number(id) };
        }
        if (drag.current?.pointer !== event.pointerId) {
            return;
        }
        const { index } = drag.current;
        if (index === undefined && points.length >= 32) {
            return;
        }
        if (!onRoute(event, index === undefined ? markers.at(-1) : undefined)) {
            return;
        }
        const ground = scene.ground({ x: event.clientX, z: event.clientY });
        if (!ground) {
            studio.message('Tap the ground to add a point.');
            return;
        }
        const route = index === undefined ? [...points, ground] : points.toSpliced(index, 1, ground);
        studio.partTool({ ...tool, gesture: { kind: 'Path', nearby, points: route, cursor: index ?? points.length } });
    }
    const { nearby, cursor } = lesson;
    function stop(event: PointerEvent<HTMLDivElement>) {
        if (drag.current?.pointer === event.pointerId) {
            drag.current = undefined;
            const current = studio.snapshot().partTool;
            if (current?.gesture?.kind === 'Path') {
                studio.partTool({ ...current, gesture: { ...current.gesture, cursor: undefined } });
            }
        }
    }
    return (
        <div
            className="motion-surface"
            aria-label="Motion surface"
            onPointerDown={add}
            onPointerMove={add}
            onPointerUp={stop}
            onPointerCancel={stop}
            onLostPointerCapture={stop}
        >
            <svg width="100%" height="100%" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
                <polyline
                    points={markers.map((p) => p.left + ',' + p.top).join(' ')}
                    fill="none"
                    stroke="#60edc3"
                    vectorEffect="non-scaling-stroke"
                    strokeWidth="4"
                />
            </svg>
            {markers.map((point, i) => (
                <span
                    key={i}
                    data-stop={i}
                    aria-current={i === cursor}
                    aria-label={'Route point ' + (i + 1)}
                    style={{ left: point.left + '%', top: point.top + '%' }}
                >
                    {i + 1}
                </span>
            ))}
        </div>
    );
}

function onRoute(
    event: PointerEvent<HTMLDivElement>,
    last: { readonly left: number; readonly top: number; } | undefined
) {
    const box = event.currentTarget.getBoundingClientRect();
    const left = (event.clientX - box.left) * 100 / box.width;
    const top = (event.clientY - box.top) * 100 / box.height;
    if (left < 0 || left > 100 || top < 0 || top > 100) {
        return false;
    }

    if (
        last && event.type === 'pointermove' &&
        Math.hypot((left - last.left) * box.width / 100, (top - last.top) * box.height / 100) < 26
    ) {
        return false;
    }
    return true;
}
