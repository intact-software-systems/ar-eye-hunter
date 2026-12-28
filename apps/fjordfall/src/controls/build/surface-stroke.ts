import type { SceneHit } from '../../drawing/extrusion.ts';
import { computeFaceSelection, type PartTool } from '../../parts/part-selection.ts';
import { finishSculpting, startSculpting, type SculptGesture } from '../sculpt-gesture.ts';
import { localSculpt, type GestureOptions } from './build-selection.ts';

export interface FaceStroke {
    readonly tool: PartTool;
    readonly hits: SceneHit[];
}

interface PointerSegment {
    readonly previous: PointerEvent;
    readonly event: PointerEvent;
}

export function startStroke(studio: GestureOptions['studio'], hit: SceneHit, partTool: PartTool | undefined) {
    if (!partTool) {
        return startSculpting(studio, hit);
    }
    if (partTool.object === hit.id && partTool.shape !== 'Orbit' && !partTool.pose) {
        return { tool: partTool, hits: [hit] };
    }
}

// Sample the surface under the pointer. A silhouette gap or a turn can change
// the visible face without a corresponding path across the voxel grid.
function traceWrap(edit: SculptGesture, { previous, event }: PointerSegment, { canvas, scene }: GestureOptions) {
    const dx = event.clientX - previous.clientX, dy = event.clientY - previous.clientY;
    const { left, top, width, height } = canvas.getBoundingClientRect();
    // Pointer capture continues off canvas. Intersect the segment with both axis
    // ranges before sampling so work scales with the visible distance only.
    let start = 0, end = 1;
    function clip(origin: number, delta: number, size: number) {
        if (!delta) {
            return origin >= 0 && origin < size;
        }
        const a = -origin / delta, b = (size - origin) / delta;
        start = Math.max(start, Math.min(a, b));
        end = Math.min(end, Math.max(a, b));
        return start <= end;
    }
    if (!clip(previous.clientX - left, dx, width) || !clip(previous.clientY - top, dy, height)) {
        return;
    }
    const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) * (end - start)));
    for (let i = start > 0 ? 0 : 1; i <= steps; i++) {
        const t = start + (end - start) * i / steps;
        const x = previous.clientX + dx * t, z = previous.clientY + dy * t;
        if (x < left || x >= left + width || z < top || z >= top + height) {
            continue;
        }
        const hit = scene.pick({ x, z });
        const last = edit.hits.at(-1);
        if (hit?.id === edit.item.id && (last?.block !== hit.block || last.face !== hit.face)) {
            edit.hits.push(hit);
        }
    }
}

export function extendStroke(
    stroke: FaceStroke | SculptGesture,
    segment: PointerSegment,
    gestures: GestureOptions
) {
    const { scene } = gestures;
    const count = stroke.hits.length;
    if ('item' in stroke && stroke.stroke.shape === 'Wrap') {
        traceWrap(stroke, segment, gestures);
    }
    else {
        const id = 'item' in stroke ? stroke.item.id : stroke.tool.object;
        const hit = scene.pick({ x: segment.event.clientX, z: segment.event.clientY });
        if (hit?.id === id && hit.block !== stroke.hits.at(-1)?.block) {
            stroke.hits.push(hit);
        }
    }
    if (count !== stroke.hits.length && 'item' in stroke && localSculpt(stroke.base)) {
        return stroke;
    }
}

export function finishStroke(
    stroke: FaceStroke | SculptGesture,
    segment: PointerSegment,
    gestures: GestureOptions
) {
    const { studio, scene } = gestures;
    if ('item' in stroke) {
        scene.showSculptFootprint(undefined);
        if (stroke.stroke.shape === 'Wrap') {
            traceWrap(stroke, segment, gestures);
            finishSculpting(studio, stroke);
        }
        else {
            finishSculpting(studio, stroke, scene.pick({ x: segment.event.clientX, z: segment.event.clientY }));
        }
        return;
    }
    const item = studio.selection;
    if (item && studio.snapshot().partTool === stroke.tool) {
        extendStroke(stroke, segment, gestures);
        studio.partTool({ ...stroke.tool, blocks: computeFaceSelection(item, stroke.tool, stroke.hits) });
    }
}
