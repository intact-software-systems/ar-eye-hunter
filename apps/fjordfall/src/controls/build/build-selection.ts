import { SELF } from '../../rules/object-rule.ts';
import type { FjordScene } from '../../scene/fjord-scene.ts';
import { localSculptName } from '../../world/build/brush-tools.tsx';
import { toggleMember } from '../../world/build/group-tools.tsx';
import type { GroundPoint } from '../../world/fjord-world.ts';
import type { StudioView } from '../../world/studio-view.ts';
import type { Studio } from '../../world/studio.ts';

export function selectInRectangle({ studio, scene }: Pick<GestureOptions, 'studio' | 'scene'>, rect?: DOMRect) {
    const { multi } = studio.snapshot();
    if (multi) {
        studio.multi([...new Set([...multi, ...scene.inRectangle(rect)])]);
    }
}

export function localSculpt(view: StudioView) {
    if (view.mode !== 'Create' || view.partTool) {
        return false;
    }
    if (view.tool === 'Paint') {
        return view.brush.shape === 'Wrap';
    }
    return (view.tool === 'Add' || view.tool === 'Remove') && !!localSculptName(view.brush.shape);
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
    if (view.multi) {
        const hit = scene.pick(point);
        if (hit) {
            studio.multi(toggleMember(view.multi, hit.id));
        }
        return;
    }
    if (view.target) {
        const hit = scene.pick(point);
        if (hit) {
            const self = view.target.action.kind !== 'Story' && hit.id === view.selected;
            studio.pickTarget(view.target.action, self ? SELF : hit.id);
        }
        return;
    }
    if (view.partTool || view.tool === 'Pan') {
        return;
    }
    const orbit = view.tool === 'Orbit' && !view.terrainTool;
    if (
        orbit && lastTap && event.timeStamp - lastTap.timeStamp < 360 &&
        Math.hypot(lastTap.clientX - event.clientX, lastTap.clientY - event.clientY) < 16 &&
        studio.selection
    ) {
        scene.focus(studio.selection);
        return;
    }
    selectAtPointer(point, gestures, view, pressedId);
    return orbit ? event : undefined;
}

export function previewPlacement(
    event: PointerEvent,
    { scene, studio }: GestureOptions,
    pending: NonNullable<StudioView['pending']>
) {
    const ground = scene.placement({ x: event.clientX, z: event.clientY }, pending, studio.gridSnap);
    if (ground) {
        studio.placeAt(ground);
    }
}

function selectAtPointer(point: GroundPoint, gestures: GestureOptions, view: StudioView, pressedId: string | undefined) {
    const { scene, studio } = gestures;
    const useFaces = view.editing || studio.room || view.world.game;
    const hit = useFaces || view.tool !== 'Orbit' ? scene.pick(point) : undefined;
    if (view.tool !== 'Orbit' && hit?.id === view.selected) {
        if (hit && pressedId === hit.id) {
            studio.sculpt(hit);
        }
        return;
    }
    if (view.mode !== 'Build') {
        return;
    }
    if (useFaces) {
        studio.select(hit?.id ?? '');
        return;
    }
    const choices = scene.pickCreations(point);
    if (choices.length > 1) {
        gestures.actions('', choices);
        return;
    }
    studio.select(choices[0] ?? '');
}
export function orbitGesture(previous: PointerEvent, event: PointerEvent, other: PointerEvent | undefined) {
    const dx = event.clientX - previous.clientX, dy = event.clientY - previous.clientY;
    const range = (point: PointerEvent) =>
        other ? Math.max(1, Math.hypot(other.clientX - point.clientX, other.clientY - point.clientY)) : 1;
    return { dx, dy, zoom: range(previous) / range(event) };
}
export interface GestureOptions {
    canvas: Pick<HTMLCanvasElement, 'addEventListener' | 'setPointerCapture'> & EventTarget & {
        getBoundingClientRect(): Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>;
    };
    scene: Pick<
        FjordScene,
        | 'showSculptFootprint'
        | 'finishMotion'
        | 'pick'
        | 'pickCreations'
        | 'placement'
        | 'inRectangle'
        | 'ground'
        | 'orbit'
        | 'pinch'
        | 'focus'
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
        | 'placeAt'
        | 'gridSnap'
        | 'pickTarget'
    >;
    actions(id: string, choices?: string[]): void;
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
