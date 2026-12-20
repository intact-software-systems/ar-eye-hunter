import type { SceneHit } from '../../drawing/extrusion.ts';
import { startSculpting, type SculptGesture } from '../sculpt-gesture.ts';
import { BuildDrag } from './build-drag.ts';
import {
    localSculpt,
    orbitGesture,
    pickCreation,
    pickSculptHover,
    selectForActions,
    tapSelection,
    type GestureOptions
} from './build-selection.ts';
import { SculptCursor } from './sculpt-cursor.ts';
import {
    extendStroke,
    finishStroke,
    type FaceStroke
} from './surface-stroke.ts';

export function bindBuildGestures(gestures: GestureOptions, cameraOnly: boolean) {
    const { canvas, scene } = gestures;
    const pointer = new BuildGestures(gestures, cameraOnly);
    const controller = new AbortController();
    const options = { signal: controller.signal };
    canvas.addEventListener('keydown', (event) => pointer.keyDown(event), options);
    canvas.addEventListener('blur', () => pointer.stopAiming(), options);
    document.defaultView?.addEventListener('resize', () => pointer.cancelGesture(), options);
    canvas.addEventListener('contextmenu', (event) => event.preventDefault(), options);
    canvas.addEventListener('touchstart', (event) => {
        // Placement uses pointer events. If its warning shrinks the canvas, WebKit can
        // send the follow-up click to Undo where the finger landed.
        if (gestures.studio.snapshot().pending) {
            event.preventDefault();
        }
    }, { ...options, passive: false });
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
    private readonly drag: BuildDrag;
    private lastTap: PointerEvent | undefined;
    private stroke: FaceStroke | SculptGesture | undefined;
    private hold: ReturnType<typeof setTimeout> | undefined;

    constructor(gestures: GestureOptions, cameraOnly: boolean) {
        this.cameraOnly = cameraOnly;
        this.gestures = gestures;
        this.drag = new BuildDrag(gestures, cameraOnly);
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
        this.drag.reset();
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
        this.showActions(this.gestures.studio.selection?.id);
    }
    private showActions(face: string | undefined, event?: PointerEvent) {
        const { studio, actions } = this.gestures;
        const view = studio.snapshot();
        if (view.multi || view.pending || view.target || view.terrainTool) {
            return;
        }
        const id = event ? pickCreation({ x: event.clientX, z: event.clientY }, this.gestures, face) : face;
        // Leave an empty background press available for a later drag.
        if (!face && id === '') {
            return;
        }
        this.cancelGesture();
        if (id && selectForActions(studio, id)) {
            actions(id);
        }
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
            this.drag.beginPinch();
            this.lastTap = undefined;
            return;
        }
        this.drag.startAt(event);
        if (this.cameraOnly) {
            return;
        }
        const target = this.drag.pick(event);
        if (!event.shiftKey) {
            this.hold = setTimeout(() => this.showActions(target?.hit.id, event), 550);
        }
        if (!target) {
            return;
        }
        const { hit, partTool } = target;
        this.stroke = startSculpting(studio, hit);
        if (this.stroke && localSculpt(this.stroke.base)) {
            this.clearHold();
            scene.showSculptFootprint(this.stroke);
            this.cursor.show(this.stroke, event);
            return;
        }
        if (partTool && partTool.object === hit.id && partTool.shape !== 'Orbit' && !partTool.pose) {
            this.stroke = { tool: partTool, hits: [hit] };
        }
    }

    move(event: PointerEvent) {
        const previous = this.contacts.get(event.pointerId);
        if (!previous) {
            this.previewHover(event);
            return;
        }
        const other = [...this.contacts.values()].find((point) => point.pointerId !== event.pointerId);
        this.contacts.set(event.pointerId, event);
        const { dx, dy, zoom } = orbitGesture(previous, event, other);
        this.drag.track(event);
        if (this.drag.moved) {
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
        this.drag.move({ event, dx, dy, zoom, pinch: !!other });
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
        if (this.drag.finishSelection()) {
            return;
        }
        const stroke = this.stroke;
        if (stroke) {
            this.cursor.clear();
            finishStroke(stroke, { previous, event }, this.gestures);
        }
        else if (!this.drag.moved) {
            const { lastTap } = this;
            const { pressedId } = this.drag;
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
