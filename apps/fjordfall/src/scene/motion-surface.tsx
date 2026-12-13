import { useRef } from 'react';
import type { PointerEvent } from 'react';
import { restPose, type AnimationKey } from '../parts/animation.ts';
import type { PartTool } from '../parts/part-selection.ts';
import { recordedClip, recordMotion } from '../parts/record-motion.ts';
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
        studio.partTool({ ...tool, gesture: { kind: 'Record' }, pose: undefined });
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
        if (active.keys.length === 1 && Math.hypot(x, y) < 3) {
            return;
        }
        const elapsed = (event.timeStamp - active.start) / 1000;
        active.keys = recordMotion(active.keys, elapsed, x / 10, y / 10);
        const finished = end || elapsed >= 60;
        if (finished) {
            drag.current = undefined;
        }
        const clip = finished ? recordedClip(active.keys) : undefined;
        studio.partTool({ ...tool, pose: active.keys[active.keys.length - 1], gesture: { kind: 'Record', clip } });
    }
    function cancel(event: PointerEvent<HTMLDivElement>) {
        if (drag.current?.id === event.pointerId) {
            drag.current = undefined;
            studio.partTool({ ...tool, pose: undefined, gesture: { kind: 'Record' } });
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
