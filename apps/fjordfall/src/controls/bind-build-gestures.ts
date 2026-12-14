import type { SceneHit } from '../drawing/extrusion.ts';
import { computeFaceSelection, type PartTool } from '../parts/part-selection.ts';
import { SELF } from '../rules/object-rule.ts';
import type { FjordScene } from '../scene/fjord-scene.ts';
import { toggleMember } from '../world/group-tools.tsx';
import type { Studio } from '../world/studio.ts';
import {
    finishSculpting,
    startSculpting,
    type SculptGesture
} from './sculpt-gesture.ts';

interface FaceStroke {
    readonly tool: PartTool;
    readonly hits: SceneHit[];
}
function tap(event: PointerEvent, { scene, studio }: GestureOptions, pressedId?: string) {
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
function extendStroke(stroke: FaceStroke, event: PointerEvent, scene: GestureOptions['scene']) {
    const hit = scene.pick({ x: event.clientX, z: event.clientY });
    if (hit?.id === stroke.tool.object && hit.block !== stroke.hits.at(-1)?.block) {
        stroke.hits.push(hit);
    }
}
function orbitGesture(previous: PointerEvent, event: PointerEvent, other: PointerEvent | undefined) {
    const dx = event.clientX - previous.clientX, dy = event.clientY - previous.clientY;
    const range = (point: PointerEvent) =>
        other ? Math.max(1, Math.hypot(other.clientX - point.clientX, other.clientY - point.clientY)) : 1;
    return { dx, dy, zoom: range(previous) / range(event) };
}
interface GestureOptions {
    canvas: Pick<HTMLCanvasElement, 'addEventListener' | 'setPointerCapture'>;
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

function selectForActions(studio: GestureOptions['studio'], id: string) {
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

export function bindBuildGestures(gestures: GestureOptions) {
    const { canvas, studio, scene } = gestures;
    const pointer = new BuildGestures(gestures);
    const controller = new AbortController();
    const options = { signal: controller.signal };
    canvas.addEventListener('keydown', (event) => {
        if (event.key === 'ContextMenu' || event.key === 'F10' && event.shiftKey) {
            event.preventDefault();
            const item = studio.selection;
            if (item) {
                pointer.showActions(item.id);
            }
        }
    }, options);
    canvas.addEventListener('contextmenu', (event) => event.preventDefault(), options);
    canvas.addEventListener('pointerdown', (event) => pointer.press(event), options);
    canvas.addEventListener('pointermove', (event) => pointer.move(event), options);
    canvas.addEventListener('pointerup', (event) => pointer.release(event), options);
    canvas.addEventListener('pointercancel', (event) => pointer.cancel(event), options);
    canvas.addEventListener('lostpointercapture', (event) => pointer.cancel(event), options);
    canvas.addEventListener('wheel', (event) => {
        event.preventDefault();
        pointer.cancelGesture();
        scene.orbit(0, 0, Math.exp(event.deltaY / 600));
    }, { ...options, passive: false });
    return () => {
        pointer.cancelGesture();
        controller.abort();
    };
}

class BuildGestures {
    private readonly gestures: GestureOptions;
    private readonly contacts = new Map<number, PointerEvent>();
    private readonly rectangle = document.createElement('div');
    private start: PointerEvent | undefined;
    private pressedId: string | undefined;
    private originX = 0;
    private originY = 0;
    private distance = 0;
    private lastTap: PointerEvent | undefined;
    private sculpting: SculptGesture | undefined;
    private stroke: FaceStroke | undefined;
    private hold: ReturnType<typeof setTimeout> | undefined;

    constructor(gestures: GestureOptions) {
        this.gestures = gestures;
        this.rectangle.style.cssText =
            'position:fixed;pointer-events:none;border:2px solid #54ffd2;background:#54ffd224;z-index:12';
    }
    private clearHold() {
        clearTimeout(this.hold);
        this.hold = undefined;
    }
    private resetStroke() {
        this.clearHold();
        this.rectangle.remove();
        this.start = undefined;
        this.pressedId = undefined;
        this.stroke = undefined;
        this.sculpting = undefined;
    }
    cancelGesture() {
        this.resetStroke();
        this.contacts.clear();
        this.lastTap = undefined;
    }
    showActions(id: string) {
        const { studio, actions } = this.gestures;
        if (!selectForActions(studio, id)) {
            return;
        }
        this.cancelGesture();
        actions(id);
    }

    press(event: PointerEvent) {
        const { canvas, scene, studio } = this.gestures;
        if (event.button !== 0) {
            return;
        }
        scene.finishMotion();
        canvas.setPointerCapture(event.pointerId);
        this.contacts.set(event.pointerId, event);
        this.resetStroke();
        if (this.contacts.size > 1) {
            this.distance = Infinity;
            this.lastTap = undefined;
            return;
        }
        this.distance = 0;
        this.originX = event.clientX;
        this.originY = event.clientY;
        const { multi, target, pending, terrainTool, partTool } = studio.snapshot();
        if (multi) {
            this.start = event;
            return;
        }
        if (target || pending || terrainTool || event.shiftKey) {
            return;
        }
        const hit = scene.pick({ x: event.clientX, z: event.clientY });
        if (!hit) {
            return;
        }
        this.pressedId = hit.id;
        this.hold = setTimeout(() => this.showActions(hit.id), 550);
        this.sculpting = startSculpting(studio, hit);
        if (partTool && partTool.object === hit.id && partTool.shape !== 'Orbit' && !partTool.pose) {
            this.stroke = { tool: partTool, hits: [hit] };
        }
    }

    move(event: PointerEvent) {
        const { scene, studio } = this.gestures;
        const previous = this.contacts.get(event.pointerId);
        if (!previous) {
            return;
        }
        const other = [...this.contacts.values()].find((point) => point.pointerId !== event.pointerId);
        this.contacts.set(event.pointerId, event);
        const { dx, dy, zoom } = orbitGesture(previous, event, other);
        this.distance = Math.max(this.distance, Math.hypot(event.clientX - this.originX, event.clientY - this.originY));
        if (this.distance > 4) {
            this.clearHold();
        }
        if (this.sculpting) {
            const hit = scene.pick({ x: event.clientX, z: event.clientY });
            if (hit?.id === this.sculpting.item.id && hit.block !== this.sculpting.hits.at(-1)?.block) {
                this.sculpting.hits.push(hit);
            }
            return;
        }
        if (this.stroke) {
            extendStroke(this.stroke, event, scene);
            return;
        }
        if (this.start && this.distance > 4) {
            this.drawRectangle(this.start, event);
            return;
        }
        if (other) {
            scene.pinch(dx / 2, dy / 2, zoom);
        }
        else if (this.distance > 4 && (studio.snapshot().tool === 'Pan' || event.shiftKey)) {
            scene.pinch(dx, dy, 1);
        }
        else if (this.distance > 4 && this.distance !== Infinity && studio.snapshot().pending) {
            tap(event, this.gestures);
        }
        else if (this.distance > 4) {
            scene.orbit(-dx / 150, dy / 150, 1);
        }
    }

    private drawRectangle(start: PointerEvent, event: PointerEvent) {
        const x = start.clientX, y = start.clientY;
        Object.assign(this.rectangle.style, {
            left: Math.min(x, event.clientX) + 'px',
            top: Math.min(y, event.clientY) + 'px',
            width: Math.abs(x - event.clientX) + 'px',
            height: Math.abs(y - event.clientY) + 'px'
        });
        document.body.append(this.rectangle);
    }

    release(event: PointerEvent) {
        const { scene, studio } = this.gestures;
        if (!this.contacts.delete(event.pointerId)) {
            return;
        }
        this.clearHold();
        this.start = undefined;
        if (this.rectangle.isConnected) {
            const ids = scene.inRectangle(this.rectangle.getBoundingClientRect());
            this.rectangle.remove();
            const { multi } = studio.snapshot();
            if (multi) {
                studio.multi([...new Set([...multi, ...ids])]);
            }
            return;
        }
        const item = studio.selection;
        if (this.sculpting) {
            const edit = this.sculpting;
            this.sculpting = undefined;
            finishSculpting(studio, edit, scene.pick({ x: event.clientX, z: event.clientY }));
            return;
        }
        if (this.stroke && item && studio.snapshot().partTool === this.stroke.tool) {
            extendStroke(this.stroke, event, scene);
            studio.partTool({
                ...this.stroke.tool,
                blocks: computeFaceSelection(item, this.stroke.tool, this.stroke.hits)
            });
        }
        else if (!this.stroke && this.distance <= 4) {
            this.tapSelection(event);
        }
        this.stroke = undefined;
    }
    private tapSelection(event: PointerEvent) {
        const { scene, studio } = this.gestures;
        const view = studio.snapshot();
        if (view.tool === 'Orbit' && !view.multi && !view.target && !view.terrainTool && !view.partTool) {
            if (
                this.lastTap && event.timeStamp - this.lastTap.timeStamp < 360 &&
                Math.hypot(this.lastTap.clientX - event.clientX, this.lastTap.clientY - event.clientY) < 16 &&
                studio.selection
            ) {
                scene.focus(studio.selection);
                this.lastTap = undefined;
                return;
            }
            this.lastTap = event;
        }
        tap(event, this.gestures, this.pressedId);
    }

    cancel(event: PointerEvent) {
        if (this.contacts.delete(event.pointerId)) {
            this.resetStroke();
            this.lastTap = undefined;
        }
    }
}
