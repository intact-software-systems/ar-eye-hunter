import type { PointerEvent } from 'react';
import type { PartTool } from '../parts/part-selection.ts';
import type { Studio } from '../world/studio.ts';
import type { FjordScene } from './fjord-scene.ts';

interface SurfaceProps {
    readonly tool: PartTool;
    readonly scene: FjordScene;
    readonly studio: Studio;
}
export function MotionSurface({ tool, scene, studio }: SurfaceProps) {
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
