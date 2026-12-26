import {
    previewPlacement,
    selectInRectangle,
    type GestureOptions
} from './build-selection.ts';

interface Motion {
    readonly event: PointerEvent;
    readonly dx: number;
    readonly dy: number;
    readonly zoom: number;
    readonly pinch: boolean;
}

export class BuildDrag {
    private readonly gestures: GestureOptions;
    private readonly cameraOnly: boolean;
    private readonly rectangle = document.createElement('div');
    private start: PointerEvent | undefined;
    pressedId: string | undefined;
    private originX = 0;
    private originY = 0;
    private distance = 0;

    constructor(gestures: GestureOptions, cameraOnly: boolean) {
        this.gestures = gestures;
        this.cameraOnly = cameraOnly;
        this.rectangle.style.cssText =
            'position:fixed;pointer-events:none;border:2px solid #54ffd2;background:#54ffd224;z-index:12';
    }

    reset() {
        this.rectangle.remove();
        this.start = undefined;
        this.pressedId = undefined;
    }
    get moved() {
        return this.distance > 4;
    }
    beginPinch() {
        this.distance = Infinity;
    }
    startAt(event: PointerEvent) {
        this.distance = 0;
        this.originX = event.clientX;
        this.originY = event.clientY;
    }
    pick(event: PointerEvent) {
        const { scene, studio } = this.gestures;
        const { multi, target, pending, terrainTool, companions, partTool } = studio.snapshot();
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

        return { hit, partTool };
    }
    track(event: PointerEvent) {
        this.distance = Math.max(this.distance, Math.hypot(event.clientX - this.originX, event.clientY - this.originY));
    }
    move({ event, dx, dy, zoom, pinch }: Motion) {
        const { scene, studio } = this.gestures;
        if (pinch) {
            scene.pinch(dx / 2, dy / 2, zoom);
            return;
        }
        if (!this.moved) {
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

    finishSelection() {
        this.start = undefined;
        if (this.rectangle.isConnected) {
            selectInRectangle(this.gestures, this.rectangle.getBoundingClientRect());
            this.rectangle.remove();
            return true;
        }

        return false;
    }
}
