import type { SceneHit } from '../../drawing/extrusion.ts';
import { computeFaceSelection, type PartTool } from '../../parts/part-selection.ts';
import { SELF } from '../../rules/object-rule.ts';
import type { FjordScene } from '../../scene/fjord-scene.ts';
import { localSculptName } from '../../world/build/brush-tools.tsx';
import type { StudioView } from '../../world/studio-view.ts';
import { toggleMember } from '../../world/build/group-tools.tsx';
import type { Studio } from '../../world/studio.ts';
import type { SculptGesture } from '../sculpt-gesture.ts';

export interface FaceStroke {
    readonly tool: PartTool;
    readonly hits: SceneHit[];
}

export function localSculpt(view: StudioView) {
    return view.mode === 'Create' && (view.tool === 'Add' || view.tool === 'Remove') &&
        !view.partTool && !!localSculptName(view.brush.shape);
}

export function pickSculptHover(event: PointerEvent, { scene, studio }: GestureOptions) {
    if (event.pointerType === 'touch' || event.buttons || event.shiftKey || !localSculpt(studio.snapshot())) {
        return;
    }
    const hit = scene.pick({ x: event.clientX, z: event.clientY });
    return hit?.id === studio.selection?.id ? hit : undefined;
}

interface SelectionTap {
    readonly event: PointerEvent;
    readonly lastTap: PointerEvent | undefined;
    readonly pressedId: string | undefined;
}

export function tapSelection({ event, lastTap, pressedId }: SelectionTap, gestures: GestureOptions) {
    const { studio, scene } = gestures;
    const view = studio.snapshot();
    const orbit = view.tool === 'Orbit' && !view.multi && !view.target && !view.terrainTool && !view.partTool;
    if (orbit && lastTap && event.timeStamp - lastTap.timeStamp < 360 &&
        Math.hypot(lastTap.clientX - event.clientX, lastTap.clientY - event.clientY) < 16 &&
        studio.selection) {
        scene.focus(studio.selection);
        return;
    }
    selectAtPointer(event, gestures, pressedId);
    return orbit ? event : undefined;
}

export function previewPlacement(event: PointerEvent, { scene, studio }: GestureOptions, pending: NonNullable<StudioView['pending']>) {
    const ground = scene.placement({ x: event.clientX, z: event.clientY }, pending, studio.gridSnap);
    if (ground) {
        studio.preview(ground);
    }
}

function selectAtPointer(event: PointerEvent, gestures: GestureOptions, pressedId: string | undefined) {
    const { scene, studio } = gestures;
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
        previewPlacement(event, gestures, view.pending);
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
    if (hit?.id !== id || hit.block === stroke.hits.at(-1)?.block) {
        return;
    }
    stroke.hits.push(hit);
    if ('item' in stroke && localSculpt(stroke.base)) {
        scene.showSculptFootprint(stroke);
    }
}

export function finishPartSelection(stroke: FaceStroke, event: PointerEvent, { studio, scene }: GestureOptions) {
    const item = studio.selection;
    if (item && studio.snapshot().partTool === stroke.tool) {
        extendStroke(stroke, event, scene);
        studio.partTool({ ...stroke.tool, blocks: computeFaceSelection(item, stroke.tool, stroke.hits) });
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
        'showSculptFootprint' | 'finishMotion' | 'pick' | 'placement' | 'inRectangle' | 'ground' | 'orbit' | 'pinch' | 'focus'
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
