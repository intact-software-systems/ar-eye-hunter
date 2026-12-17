import { computeFaceSelection } from '../../parts/part-selection.ts';
import {
    finishSculpting,
    startSculpting,
    type SculptGesture
} from '../sculpt-gesture.ts';
import {
    extendStroke,
    orbitGesture,
    selectForActions,
    tap,
    type FaceStroke,
    type GestureOptions
} from './build-selection.ts';

export function bindBuildGestures(gestures: GestureOptions, cameraOnly: boolean) {
    const { canvas, scene } = gestures;
    const pointer = new BuildGestures(gestures, cameraOnly);
    const controller = new AbortController();
    const options = { signal: controller.signal };
    canvas.addEventListener('keydown', (event) => pointer.keyDown(event), options);
    canvas.addEventListener('contextmenu', (event) => event.preventDefault(), options);
    document.addEventListener('pointerdown', (event) => {
        if (event.pointerType === 'touch' && event.target !== canvas) {
            pointer.cancelGesture();
        }
    }, { ...options, capture: true });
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
    private readonly cameraOnly: boolean;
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

    constructor(gestures: GestureOptions, cameraOnly: boolean) {
        this.cameraOnly = cameraOnly;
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
    keyDown(event: KeyboardEvent) {
        const shortcut = event.key === 'ContextMenu' || event.key === 'F10' && event.shiftKey;
        if (this.cameraOnly || !shortcut) {
            return;
        }
        event.preventDefault();
        const item = this.gestures.studio.selection;
        if (item) {
            this.showActions(item.id);
        }
    }
    private showActions(id: string) {
        const { studio, actions } = this.gestures;
        if (!selectForActions(studio, id)) {
            return;
        }
        this.cancelGesture();
        actions(id);
    }

    press(event: PointerEvent) {
        const { canvas, scene, studio } = this.gestures;
        if (event.button !== 0 || (event.pointerType === 'touch' && !event.isPrimary && !this.contacts.size)) {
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
        if (this.cameraOnly) {
            return;
        }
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
        const stroke = this.sculpting ?? this.stroke;
        if (stroke) {
            extendStroke(stroke, event, scene);
            return;
        }
        if (other) {
            scene.pinch(dx / 2, dy / 2, zoom);
            return;
        }
        if (this.distance <= 4) {
            return;
        }
        const { tool, pending } = studio.snapshot();
        if (this.start) {
            this.drawRectangle(this.start, event);
        }
        else if (tool === 'Pan' || event.shiftKey) {
            scene.pinch(dx, dy, 1);
        }
        else if (pending && this.distance !== Infinity && !this.cameraOnly) {
            tap(event, this.gestures);
        }
        else {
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
        if (this.cameraOnly) {
            return;
        }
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
