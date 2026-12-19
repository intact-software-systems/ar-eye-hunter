import type { SceneHit } from '../../drawing/extrusion.ts';
import {
    startSculpting,
    type SculptGesture
} from '../sculpt-gesture.ts';
import {
    localSculpt,
    orbitGesture,
    pickSculptHover,
    previewPlacement,
    selectForActions,
    selectInRectangle,
    tapSelection,
    type GestureOptions
} from './build-selection.ts';
import { SculptCursor } from './sculpt-cursor.ts';
import { extendStroke, finishStroke, type FaceStroke } from './surface-stroke.ts';

export function bindBuildGestures(gestures: GestureOptions, cameraOnly: boolean) {
    const { canvas, scene } = gestures;
    const pointer = new BuildGestures(gestures, cameraOnly);
    const controller = new AbortController();
    const options = { signal: controller.signal };
    canvas.addEventListener('keydown', (event) => pointer.keyDown(event), options);
    canvas.addEventListener('blur', () => pointer.stopAiming(), options);
    document.defaultView?.addEventListener('resize', () => pointer.cancelGesture(), options);
    canvas.addEventListener('contextmenu', (event) => event.preventDefault(), options);
    document.addEventListener('pointerdown', (event) => {
        if (event.pointerType === 'touch' && event.target !== canvas) {
            pointer.cancelGesture();
        }
    }, { ...options, capture: true });
    canvas.addEventListener('pointerdown', (event) => pointer.press(event), options);
    canvas.addEventListener('pointermove', (event) => pointer.move(event), options);
    canvas.addEventListener('pointerleave', () => pointer.clearHover(), options);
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
    private readonly cursor = new SculptCursor();
    private aiming = false;
    private hover: SceneHit | undefined;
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
    private stroke: FaceStroke | SculptGesture | undefined;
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
    clearHover() {
        if (this.hover) {
            this.hover = undefined;
            this.gestures.scene.showSculptFootprint(undefined);
        }
    }

    stopAiming() {
        if (this.aiming) {
            this.resetStroke();
        }
    }
    private previewHover(event: PointerEvent) {
        this.stopAiming();
        const { scene, studio } = this.gestures;
        const hit = this.contacts.size || this.cameraOnly ? undefined : pickSculptHover(event, this.gestures);
        if (!hit) {
            this.clearHover();
            return;
        }
        if (this.hover?.block !== hit.block || this.hover.face !== hit.face) {
            this.hover = hit;
            scene.showSculptFootprint(startSculpting(studio, hit));
        }
    }

    private resetStroke() {
        this.aiming = false;
        this.cursor.clear();
        this.hover = undefined;
        this.gestures.scene.showSculptFootprint(undefined);
        this.clearHold();
        this.rectangle.remove();
        this.start = undefined;
        this.pressedId = undefined;
        this.stroke = undefined;
    }
    cancelGesture() {
        this.resetStroke();
        this.contacts.clear();
        this.lastTap = undefined;
    }
    keyDown(event: KeyboardEvent) {
        if (!this.cameraOnly && !this.contacts.size && this.cursor.key(event, this.gestures)) {
            this.aiming = true;
            return;
        }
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
        const { multi, target, pending, terrainTool, partTool, companions } = studio.snapshot();
        if (multi) {
            this.start = event;
            return;
        }
        if (target || terrainTool || event.shiftKey) {
            return;
        }
        const hit = scene.pick({ x: event.clientX, z: event.clientY });
        if (pending) {
            if (hit?.id === pending.id || companions?.some((item) => item.id === hit?.id)) {
                this.pressedId = pending.id;
            }
            return;
        }
        if (!hit) {
            return;
        }
        this.pressedId = hit.id;
        this.stroke = startSculpting(studio, hit);
        if (this.stroke && localSculpt(this.stroke.base)) {
            scene.showSculptFootprint(this.stroke);
            this.cursor.show(this.stroke, event);
            return;
        }
        this.hold = setTimeout(() => this.showActions(hit.id), 550);
        if (partTool && partTool.object === hit.id && partTool.shape !== 'Orbit' && !partTool.pose) {
            this.stroke = { tool: partTool, hits: [hit] };
        }
    }

    move(event: PointerEvent) {
        const { scene, studio } = this.gestures;
        const previous = this.contacts.get(event.pointerId);
        if (!previous) {
            this.previewHover(event);
            return;
        }
        const other = [...this.contacts.values()].find((point) => point.pointerId !== event.pointerId);
        this.contacts.set(event.pointerId, event);
        const { dx, dy, zoom } = orbitGesture(previous, event, other);
        this.distance = Math.max(this.distance, Math.hypot(event.clientX - this.originX, event.clientY - this.originY));
        if (this.distance > 4) {
            this.clearHold();
        }
        const stroke = this.stroke;
        if (stroke) {
            const count = stroke.hits.length;
            extendStroke(stroke, { previous, event }, this.gestures);
            if (count !== stroke.hits.length && 'item' in stroke && localSculpt(stroke.base)) {
                this.cursor.show(stroke, event);
            }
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
            if (this.pressedId !== pending.id) {
                scene.pinch(dx, dy, 1);
                return;
            }
            this.panAtEdge(event, dx, dy);
            previewPlacement(event, this.gestures, pending);
        }
        else {
            scene.orbit(-dx / 150, dy / 150, 1);
        }
    }

    private panAtEdge(event: PointerEvent, dx: number, dy: number) {
        const { canvas, scene } = this.gestures;
        const { left, top, width, height } = canvas.getBoundingClientRect();
        const x = event.clientX - left;
        const y = event.clientY - top;
        const horizontal = x < 24 && dx < 0 || x > width - 24 && dx > 0;
        const vertical = y < 24 && dy < 0 || y > height - 24 && dy > 0;
        if (horizontal || vertical) {
            scene.pinch(
                horizontal ? -Math.sign(dx) * Math.min(8, Math.abs(dx)) : 0,
                vertical ? -Math.sign(dy) * Math.min(8, Math.abs(dy)) : 0,
                1
            );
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
        const previous = this.contacts.get(event.pointerId);
        if (!previous) {
            return;
        }
        this.contacts.delete(event.pointerId);
        this.clearHold();
        if (this.cameraOnly) {
            return;
        }
        this.start = undefined;
        if (this.rectangle.isConnected) {
            selectInRectangle(this.gestures, this.rectangle.getBoundingClientRect());
            this.rectangle.remove();
            return;
        }
        const stroke = this.stroke;
        if (stroke) {
            this.cursor.clear();
            finishStroke(stroke, { previous, event }, this.gestures);
        }
        else if (this.distance <= 4) {
            const { lastTap, pressedId } = this;
            if (pressedId && this.gestures.studio.snapshot().pending?.id === pressedId) {
                return;
            }
            this.lastTap = tapSelection({ event, lastTap, pressedId }, this.gestures);
        }
        this.stroke = undefined;
    }
    cancel(event: PointerEvent) {
        if (this.contacts.delete(event.pointerId)) {
            this.resetStroke();
            this.lastTap = undefined;
        }
    }
}
