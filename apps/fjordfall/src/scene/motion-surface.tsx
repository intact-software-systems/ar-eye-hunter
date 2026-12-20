import { useRef } from 'react';
import type { PointerEvent } from 'react';

import { restPose, type AnimationKey } from '../parts/animation/animation.ts';
import {
    recordedClip,
    recordingLimit,
    recordMotion
} from '../parts/animation/record-motion.ts';
import type { PartTool } from '../parts/part-selection.ts';
import type { Studio } from '../world/studio.ts';
import type { FjordScene } from './fjord-scene.ts';

import { PathSurface } from './path-surface.tsx';

export interface SurfaceProps {
    readonly tool: PartTool;
    readonly scene: FjordScene;
    readonly studio: Studio;
}
export function MotionSurface({ tool, scene, studio }: SurfaceProps) {
    if (tool.gesture?.kind === 'Record') {
        return (
            <>
                <RecordSurface tool={tool} studio={studio} />
                <button className="record-front" onClick={() => scene.snap('Front')}>Front</button>
            </>
        );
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
