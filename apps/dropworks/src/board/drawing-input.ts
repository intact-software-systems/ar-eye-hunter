import {
    BOARD_SIZE,
    BRUSH_STYLES,
    BRUSHES,
    computeSimplifiedStroke
} from '../drawing/ink.ts';
import type {
    BoardPoint,
    BoardStroke,
    BrushStyle
} from '../drawing/ink.ts';
import { paintStroke } from '../scene/paint-stroke.ts';
import type { BoardViewport } from './board-viewport.ts';

export namespace DrawingInput {
    /** A started stroke. A shared-workshop stroke has an id; its ink stays pending until the room confirms it. */
    export interface Reservation {
        readonly strokeId: string | undefined;
    }

    export interface Callbacks {
        canDraw(): boolean;
        /** Reserves the stroke a pointer starts; undefined refuses the pointer. */
        begin(): Reservation | undefined;
        changed(): void;
        preview(points: readonly BoardPoint[], style: BrushStyle): void;
        /** The stroke is undefined when the pointer was cancelled or drawing is no longer allowed. */
        finish(stroke: BoardStroke | undefined, reservation: Reservation): void;
    }

    export interface Elements {
        /** The transparent overlay that captures pointers and shows ink until the board renders it. */
        readonly canvas: HTMLCanvasElement;
        readonly palette: HTMLElement;
    }

    export interface Input {
        readonly elements: Elements;
        readonly viewport: BoardViewport;
        readonly callbacks: Callbacks;
        readonly signal: AbortSignal;
    }
}

interface ActiveStroke {
    readonly pointerId: number;
    readonly reservation: DrawingInput.Reservation;
}

interface PeerPreview {
    readonly stroke: BoardStroke;
    readonly expiry: ReturnType<typeof setTimeout>;
}

const MAX_POINTS = 512;
const MIN_POINT_SPACING = 0.045;
const PREVIEW_INTERVAL_MS = 120;
const PEER_PREVIEW_MS = 1600;

// The overlay owns physical input and temporary ink until the board confirms it.
export class DrawingInput {
    /** Finished strokes the room has not confirmed yet, by stroke id. */
    readonly pending = new Map<string, BoardStroke>();
    readonly buttons: readonly HTMLButtonElement[];
    private readonly canvas: HTMLCanvasElement;
    private readonly context: CanvasRenderingContext2D;
    private readonly viewport: BoardViewport;
    private readonly callbacks: DrawingInput.Callbacks;
    private readonly peers = new Map<string, PeerPreview>();
    private active: ActiveStroke | undefined = undefined;
    private points: BoardPoint[] = [];
    private style: BrushStyle = 'paint';
    private lastPreview = 0;

    constructor(input: DrawingInput.Input) {
        const { canvas, palette } = input.elements;
        const context = canvas.getContext('2d');
        if (context === null) {
            throw new Error('The drawing overlay has no 2D context.');
        }
        this.canvas = canvas;
        this.context = context;
        this.viewport = input.viewport;
        this.callbacks = input.callbacks;
        const signal = input.signal;
        this.buttons = BRUSH_STYLES.map((style) => this.createBrushButton(style, signal));
        palette.replaceChildren(...this.buttons);
        canvas.addEventListener('pointerdown', (event) => this.begin(event), { signal });
        canvas.addEventListener('pointermove', (event) => this.move(event), { signal });
        for (const name of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
            canvas.addEventListener(name, (event) => this.finish(event), { signal });
        }
    }

    isDrawing(): boolean {
        return this.active !== undefined;
    }

    getReservation(): DrawingInput.Reservation | undefined {
        return this.active?.reservation;
    }

    clearPointer(): void {
        const captured = this.active?.pointerId;
        this.active = undefined;
        this.points = [];
        if (captured !== undefined && this.canvas.hasPointerCapture(captured)) {
            this.canvas.releasePointerCapture(captured);
        }
    }

    /** Shows a peer's in-progress stroke until the next preview, or briefly if none follows. */
    showPeer(sender: string, stroke: BoardStroke | undefined): void {
        clearTimeout(this.peers.get(sender)?.expiry);
        this.peers.delete(sender);
        if (stroke !== undefined) {
            const expiry = setTimeout(() => this.showPeer(sender, undefined), PEER_PREVIEW_MS);
            this.peers.set(sender, { stroke, expiry });
        }
        this.paint();
    }

    reset(): void {
        this.clearPointer();
        this.pending.clear();
        for (const { expiry } of this.peers.values()) {
            clearTimeout(expiry);
        }
        this.peers.clear();
        this.paint();
    }

    paint(): void {
        const context = this.context;
        const { width, height } = this.canvas;
        const visible = this.points.length > 0 || this.pending.size > 0 || this.peers.size > 0;
        this.canvas.style.opacity = visible ? '1' : '0';
        context.resetTransform();
        context.clearRect(0, 0, width, height);
        if (!visible) {
            return;
        }
        context.setTransform(width / BOARD_SIZE.width, 0, 0, -height / BOARD_SIZE.height, 0, height);
        for (const { stroke } of this.peers.values()) {
            paintStroke(context, stroke);
        }
        context.save();
        context.globalAlpha = 0.6;
        for (const stroke of this.pending.values()) {
            paintStroke(context, stroke);
        }
        context.restore();
        if (this.points.length > 0) {
            paintStroke(context, { points: this.points, style: this.style });
        }
    }

    private createBrushButton(style: BrushStyle, signal: AbortSignal): HTMLButtonElement {
        const brush = BRUSHES[style];
        const button = document.createElement('button');
        button.className = 'brush';
        button.dataset.style = style;
        button.setAttribute('aria-pressed', String(style === this.style));
        const swatch = document.createElement('i');
        swatch.className = style;
        swatch.style.backgroundColor = brush.color;
        button.append(swatch, brush.label);
        button.addEventListener('click', () => {
            this.style = style;
            for (const option of this.buttons) {
                option.setAttribute('aria-pressed', String(option === button));
            }
        }, { signal });
        return button;
    }

    private begin(event: PointerEvent): void {
        if (this.active !== undefined || event.button !== 0) {
            return;
        }
        const reservation = this.callbacks.begin();
        if (!reservation) {
            return;
        }
        this.active = { pointerId: event.pointerId, reservation };
        this.canvas.setPointerCapture(event.pointerId);
        this.points = [this.viewport.pointAt(event)];
        this.callbacks.changed();
        this.paint();
    }

    private move(event: PointerEvent): void {
        if (this.active?.pointerId !== event.pointerId || this.points.length >= MAX_POINTS) {
            return;
        }
        const point = this.viewport.pointAt(event);
        const previous = this.points[this.points.length - 1];
        if (Math.hypot(point.x - previous.x, point.y - previous.y) <= MIN_POINT_SPACING) {
            return;
        }
        this.points.push(point);
        const now = performance.now();
        if (now - this.lastPreview > PREVIEW_INTERVAL_MS) {
            this.lastPreview = now;
            this.callbacks.preview(this.points, this.style);
        }
        this.paint();
    }

    private finish(event: PointerEvent): void {
        const active = this.active;
        if (active?.pointerId !== event.pointerId) {
            return;
        }
        const completed = event.type === 'pointerup' && this.callbacks.canDraw();
        if (completed) {
            this.move(event);
        }
        const stroke = completed ? { points: computeSimplifiedStroke(this.points), style: this.style } : undefined;
        const strokeId = active.reservation.strokeId;
        if (stroke !== undefined && strokeId) {
            this.pending.set(strokeId, stroke);
        }
        this.clearPointer();
        this.callbacks.finish(stroke, active.reservation);
        this.paint();
    }
}
