import { paintStroke } from '../drawing-scene.js';
import { BOARD_SIZE, BRUSHES, computeSimplifiedStroke } from '../drawing/ink.ts';

// The overlay owns physical input and temporary ink until the board confirms it.
export class DrawingInput {
    pointer = null;
    points = [];
    pending = new Map();
    peers = new Map();
    style = 'paint';
    lastPreview = 0;

    constructor(canvas, viewport, callbacks, listen) {
        this.canvas = canvas;
        this.context = canvas.getContext('2d');
        this.viewport = viewport;
        this.callbacks = callbacks;
        const palette = document.querySelector('.brushes');
        this.buttons = Object.entries(BRUSHES).map(([key, brush]) => {
            const button = document.createElement('button');
            button.className = 'brush';
            button.dataset.style = key;
            button.setAttribute('aria-pressed', String(key === this.style));
            const swatch = document.createElement('i');
            swatch.className = key;
            swatch.style.backgroundColor = brush.color;
            button.append(swatch, brush.label);
            button.addEventListener('click', () => {
                this.style = key;
                for (const option of this.buttons) {
                    option.setAttribute('aria-pressed', String(option === button));
                }
            }, listen);
            return button;
        });
        palette.replaceChildren(...this.buttons);
        canvas.addEventListener('pointerdown', (event) => this.begin(event), listen);
        canvas.addEventListener('pointermove', (event) => this.move(event), listen);
        for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) {
            canvas.addEventListener(name, (event) => this.finish(event), listen);
        }
    }

    begin(event) {
        if (this.pointer !== null || event.button !== 0) {
            return;
        }
        const reservation = this.callbacks.begin();
        if (!reservation) {
            return;
        }
        this.reservation = reservation;
        this.pointer = event.pointerId;
        this.canvas.setPointerCapture(this.pointer);
        this.points = [this.viewport.pointAt(event)];
        this.callbacks.changed();
        this.paint();
    }

    move(event) {
        if (this.pointer !== event.pointerId || this.points.length >= 512) {
            return;
        }
        const point = this.viewport.pointAt(event);
        const previous = this.points.at(-1);
        if (Math.hypot(point.x - previous.x, point.y - previous.y) <= 0.045) {
            return;
        }
        this.points.push(point);
        const now = performance.now();
        if (now - this.lastPreview > 120) {
            this.lastPreview = now;
            this.callbacks.preview(this.points, this.style);
        }
        this.paint();
    }

    finish(event) {
        if (this.pointer !== event.pointerId) {
            return;
        }
        const completed = event.type === 'pointerup' && this.callbacks.canDraw();
        if (completed) {
            this.move(event);
        }
        const stroke = completed ? { points: computeSimplifiedStroke(this.points), style: this.style } : null;
        const reservation = this.reservation;
        if (stroke && reservation.strokeId) {
            this.pending.set(reservation.strokeId, stroke);
        }
        this.clearPointer();
        this.callbacks.finish(stroke, reservation);
        this.paint();
    }

    clearPointer() {
        const captured = this.pointer;
        this.pointer = null;
        this.reservation = undefined;
        this.points = [];
        if (captured !== null && this.canvas.hasPointerCapture(captured)) {
            this.canvas.releasePointerCapture(captured);
        }
    }

    showPeer(sender, stroke) {
        clearTimeout(this.peers.get(sender)?.expiry);
        this.peers.delete(sender);
        if (stroke) {
            const expiry = setTimeout(() => this.showPeer(sender, null), 1600);
            this.peers.set(sender, { stroke, expiry });
        }
        this.paint();
    }

    reset() {
        this.clearPointer();
        this.pending.clear();
        for (const { expiry } of this.peers.values()) {
            clearTimeout(expiry);
        }
        this.peers.clear();
        this.paint();
    }

    paint() {
        const ctx = this.context;
        const { width, height } = this.canvas;
        const visible = this.points.length || this.pending.size || this.peers.size;
        this.canvas.style.opacity = visible ? '1' : '0';
        ctx.resetTransform();
        ctx.clearRect(0, 0, width, height);
        if (!visible) {
            return;
        }
        ctx.setTransform(width / BOARD_SIZE.width, 0, 0, -height / BOARD_SIZE.height, 0, height);
        for (const { stroke } of this.peers.values()) {
            paintStroke(ctx, stroke.points, stroke.style, BOARD_SIZE.strokeRadius);
        }
        ctx.save();
        ctx.globalAlpha = .6;
        for (const stroke of this.pending.values()) {
            paintStroke(ctx, stroke.points, stroke.style, BOARD_SIZE.strokeRadius);
        }
        ctx.restore();
        if (this.points.length) {
            paintStroke(ctx, this.points, this.style, BOARD_SIZE.strokeRadius);
        }
    }
}
