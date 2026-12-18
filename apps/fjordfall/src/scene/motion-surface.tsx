import { useRef } from 'react';
import type { PointerEvent } from 'react';
import { restPose, type AnimationKey } from '../parts/animation.ts';
import type { PartTool } from '../parts/part-selection.ts';
import { recordedClip, recordingLimit, recordMotion } from '../parts/record-motion.ts';
import type { Studio } from '../world/studio.ts';
import type { FjordScene } from './fjord-scene.ts';

interface SurfaceProps {
    readonly tool: PartTool;
    readonly scene: FjordScene;
    readonly studio: Studio;
}
export function MotionSurface({ tool, scene, studio }: SurfaceProps) {
    if (tool.gesture?.kind === 'Record') {
        return <RecordSurface tool={tool} studio={studio} />;
    }
    if (tool.gesture?.kind === 'Path') {
        return <PathSurface tool={tool} scene={scene} studio={studio} />;
    }
    const marker = tool.gesture?.hit;
    function pick(event: PointerEvent<HTMLDivElement>) {
        if (!event.isPrimary || event.button !== 0) {
            return;
        }
        const hit = scene.pick({ x: event.clientX, z: event.clientY });
        if (hit?.id !== tool.object) {
            studio.message('Tap a visible block on your creation.');
            return;
        }
        const box = event.currentTarget.getBoundingClientRect();
        const x = (event.clientX - box.left) / box.width * 100;
        const y = (event.clientY - box.top) / box.height * 100;
        studio.partTool({ ...tool, gesture: { kind: 'Pivot', hit: { block: hit.block, x, y } } });
    }
    return (
        <div className="motion-surface" aria-label="Motion surface" onPointerDown={pick}>
            {marker && <span aria-label="Pivot marker" style={{ left: marker.x + '%', top: marker.y + '%' }} />}
        </div>
    );
}

interface Drag {
    readonly id: number;
    readonly x: number;
    readonly y: number;
    readonly start: number;
    keys: readonly AnimationKey[];
}
function RecordSurface({ tool, studio }: Pick<SurfaceProps, 'tool' | 'studio'>) {
    const drag = useRef<Drag | undefined>(undefined);
    const axis = tool.gesture?.kind === 'Record' ? tool.gesture.axis : undefined;
    function clear() {
        studio.partTool({ ...tool, gesture: { kind: 'Record', axis }, pose: undefined });
    }
    function begin(event: PointerEvent<HTMLDivElement>) {
        if (!event.isPrimary || event.button !== 0 || drag.current) {
            return;
        }
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = {
            id: event.pointerId,
            x: event.clientX,
            y: event.clientY,
            start: event.timeStamp,
            keys: [{ ...restPose, time: 0 }]
        };
        clear();
    }
    function sample(event: PointerEvent<HTMLDivElement>) {
        const active = drag.current;
        if (!active || active.id !== event.pointerId) {
            return;
        }
        const end = event.type === 'pointerup';
        if (end) {
            drag.current = undefined;
        }
        const x = event.clientX - active.x, y = active.y - event.clientY;
        if (active.keys.length === 1 && (axis ? Math.abs(x) : Math.hypot(x, y)) < 3) {
            return;
        }
        const elapsed = (event.timeStamp - active.start) / 1000;
        active.keys = recordMotion(active.keys, { elapsed, x: x / 10, y: y / 10, axis });
        const finished = end || elapsed >= recordingLimit;
        if (finished) {
            drag.current = undefined;
        }
        const clip = finished ? recordedClip(active.keys, axis) : undefined;
        studio.partTool({ ...tool, pose: active.keys.at(-1), gesture: { kind: 'Record', clip, axis } });
    }
    function cancel(event: PointerEvent<HTMLDivElement>) {
        if (drag.current?.id === event.pointerId) {
            drag.current = undefined;
            clear();
        }
    }
    return (
        <div
            className="motion-surface"
            aria-label="Motion surface"
            onPointerDown={begin}
            onPointerMove={sample}
            onPointerUp={sample}
            onPointerCancel={cancel}
            onLostPointerCapture={cancel}
        />
    );
}

function PathSurface({ tool, scene, studio }: SurfaceProps) {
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
        const box = event.currentTarget.getBoundingClientRect();
        const left = (event.clientX - box.left) * 100 / box.width;
        const top = (event.clientY - box.top) * 100 / box.height;
        if (left < 0 || left > 100 || top < 0 || top > 100) {
            return;
        }
        const last = markers.at(-1);
        if (
            index === undefined && last && event.type === 'pointermove' &&
            Math.hypot((left - last.left) * box.width / 100, (top - last.top) * box.height / 100) < 26
        ) {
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
