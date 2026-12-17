import type { SceneHit } from '../../drawing/extrusion.ts';
import { type PartTool } from '../../parts/part-selection.ts';
import { SELF } from '../../rules/object-rule.ts';
import type { FjordScene } from '../../scene/fjord-scene.ts';
import { toggleMember } from '../../world/build/group-tools.tsx';
import type { Studio } from '../../world/studio.ts';
import type { SculptGesture } from '../sculpt-gesture.ts';

export interface FaceStroke {
    readonly tool: PartTool;
    readonly hits: SceneHit[];
}
export function tap(event: PointerEvent, { scene, studio }: GestureOptions, pressedId?: string) {
    const view = studio.snapshot();
    const point = { x: event.clientX, z: event.clientY };
    if (view.terrainTool && view.world.terrain) {
        const ground = scene.ground(point);
        if (ground) {
            studio.terrainTool({
                ...view.terrainTool,
                center: { ...view.terrainTool.center, x: Math.floor(ground.x), z: Math.floor(ground.z) }
            });
        }
        return;
    }
    if (view.pending) {
        const ground = scene.placement(point, view.pending, studio.gridSnap);
        if (ground) {
            studio.preview(ground);
        }
        return;
    }
    const hit = scene.pick(point);
    if (view.multi) {
        if (hit) {
            studio.multi(toggleMember(view.multi, hit.id));
        }
        return;
    }
    if (view.target) {
        if (hit) {
            studio.pickTarget(view.target.action, hit.id === view.selected ? SELF : hit.id);
        }
        return;
    }
    if (view.partTool || view.tool === 'Pan') {
        return;
    }
    if (view.tool === 'Orbit' || hit?.id !== view.selected) {
        if (view.mode !== 'Create') {
            studio.select(hit?.id ?? '');
        }
    }
    else if (hit && pressedId === hit.id) {
        studio.sculpt(hit);
    }
}
export function extendStroke(stroke: FaceStroke | SculptGesture, event: PointerEvent, scene: GestureOptions['scene']) {
    const id = 'item' in stroke ? stroke.item.id : stroke.tool.object;
    const hit = scene.pick({ x: event.clientX, z: event.clientY });
    if (hit?.id === id && hit.block !== stroke.hits.at(-1)?.block) {
        stroke.hits.push(hit);
    }
}
export function orbitGesture(previous: PointerEvent, event: PointerEvent, other: PointerEvent | undefined) {
    const dx = event.clientX - previous.clientX, dy = event.clientY - previous.clientY;
    const range = (point: PointerEvent) =>
        other ? Math.max(1, Math.hypot(other.clientX - point.clientX, other.clientY - point.clientY)) : 1;
    return { dx, dy, zoom: range(previous) / range(event) };
}
export interface GestureOptions {
    canvas: Pick<HTMLCanvasElement, 'addEventListener' | 'setPointerCapture'> & EventTarget;
    scene: Pick<
        FjordScene,
        'finishMotion' | 'pick' | 'placement' | 'inRectangle' | 'ground' | 'orbit' | 'pinch' | 'focus'
    >;
    studio: Pick<
        Studio,
        | 'room'
        | 'snapshot'
        | 'selection'
        | 'sculpt'
        | 'paint'
        | 'message'
        | 'select'
        | 'multi'
        | 'partTool'
        | 'reshape'
        | 'terrainTool'
        | 'preview'
        | 'gridSnap'
        | 'pickTarget'
    >;
    actions(id: string): void;
}

export function selectForActions(studio: GestureOptions['studio'], id: string) {
    const view = studio.snapshot();
    if (view.multi || view.pending || view.target || view.terrainTool) {
        return false;
    }
    if (view.mode === 'Create') {
        return studio.selection?.id === id;
    }
    if (view.mode !== 'Build' || !view.world.objects.some((item) => item.id === id)) {
        return false;
    }
    if (view.selected !== id) {
        studio.select(id);
    }
    return true;
}
