import { useEffect, useRef, type RefObject } from 'react';
import type { DrawingFeed } from '../layers/live-drawing.tsx';

import { drawOnLayer, type Drawing } from '../layers/drawing-layers.ts';
import type { DrawingOptions } from '../layers/drawing-options.tsx';
import { mergeWorld } from '../multiplayer/merge-world.ts';
import { replaceObject, type FjordWorld } from '../world/fjord-world.ts';
import type { Studio } from '../world/studio.ts';
import { GRID_SIZE, type Sketch } from './extrusion.ts';
import { StrokePath, type Stroke } from './stroke.ts';

interface BoardProps {
    readonly feed: RefObject<DrawingFeed>;
    readonly options: DrawingOptions;
    readonly layer: string;
    readonly guide?: Sketch;
    readonly studio: Studio;
    readonly tool: Stroke['tool'];
}
interface View {
    x: number;
    y: number;
    zoom: number;
}
interface Contact {
    x: number;
    y: number;
}
function transform(canvas: HTMLCanvasElement, view: View) {
    const step = Math.min(canvas.clientWidth, canvas.clientHeight) * view.zoom / GRID_SIZE;
    return {
        step,
        x: (canvas.clientWidth - step * GRID_SIZE) / 2 + view.x,
        y: (canvas.clientHeight - step * GRID_SIZE) / 2 + view.y
    };
}
function renderBoard(canvas: HTMLCanvasElement, view: View & { options: DrawingOptions; }, sketch: Sketch) {
    const scale = Math.min(devicePixelRatio, 2);
    const width = Math.round(canvas.clientWidth * scale);
    const height = Math.round(canvas.clientHeight * scale);
    if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
    }
    const pen = canvas.getContext('2d')!;
    const { step, x, y } = transform(canvas, view);
    pen.resetTransform();
    pen.clearRect(0, 0, canvas.width, canvas.height);
    pen.setTransform(scale, 0, 0, scale, x * scale, y * scale);
    pen.fillStyle = '#172330';
    pen.fillRect(0, 0, step * GRID_SIZE, step * GRID_SIZE);
    sketch.grid.forEach((ink, index) => {
        if (!ink) {
            return;
        }
        pen.fillStyle = sketch.palette[ink - 1].colour;
        pen.fillRect(index % GRID_SIZE * step, Math.floor(index / GRID_SIZE) * step, step + 0.5, step + 0.5);
    });
    const { grid, symmetry } = view.options;
    if (grid) {
        for (let i = 0; i <= GRID_SIZE; i++) {
            pen.fillStyle = i % 8 === 0 ? '#92b4d34a' : '#92b4d31a';
            pen.fillRect(i * step, 0, 1, step * GRID_SIZE);
            pen.fillRect(0, i * step, step * GRID_SIZE, 1);
        }
    }
    pen.fillStyle = '#60edc3ac';
    const extent = GRID_SIZE * step;
    if (symmetry === 'Left and right' || symmetry === 'Both') {
        pen.fillRect(extent / 2, 0, 1, extent);
    }
    if (symmetry === 'Top and bottom' || symmetry === 'Both') {
        pen.fillRect(0, extent / 2, extent, 1);
    }
    return { pen, step };
}
function cell(canvas: HTMLCanvasElement, view: View, event: PointerEvent) {
    const { step, x, y } = transform(canvas, view);
    const column = Math.floor((event.offsetX - x) / step);
    const row = Math.floor((event.offsetY - y) / step);
    return column < 0 || row < 0 || column >= GRID_SIZE || row >= GRID_SIZE ? -1 : row * GRID_SIZE + column;
}
function midpoint(contacts: Map<number, Contact>) {
    const [a, b] = Array.from(contacts.values());
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) };
}
function zoomAt(view: View, scale: number, point: Contact) {
    const zoom = Math.min(8, Math.max(1, view.zoom * scale));
    const ratio = zoom / view.zoom;
    view.x = point.x + (view.x - point.x) * ratio;
    view.y = point.y + (view.y - point.y) * ratio;
    view.zoom = zoom;
}
function bindWheel(canvas: HTMLCanvasElement, view: View, options: { signal: AbortSignal; redraw: () => void; }) {
    canvas.addEventListener('wheel', (event) => {
        event.preventDefault();
        zoomAt(view, Math.exp(-event.deltaY / 500), {
            x: event.offsetX - canvas.clientWidth / 2,
            y: event.offsetY - canvas.clientHeight / 2
        });
        options.redraw();
    }, { signal: options.signal, passive: false });
}

function drawPointer(pen: CanvasRenderingContext2D, point: Contact, colour: string) {
    pen.save();
    pen.translate(point.x, point.y);
    const { a, d, e, f } = pen.getTransform();
    pen.scale(e + 20 * a > pen.canvas.width ? -1 : 1, f + 20 * d > pen.canvas.height ? -1 : 1);
    pen.beginPath();
    pen.moveTo(0, 0);
    pen.lineTo(18, 8);
    pen.lineTo(10, 10);
    pen.lineTo(8, 18);
    pen.closePath();
    pen.fillStyle = colour;
    pen.strokeStyle = '#12212c';
    pen.lineWidth = 3;
    pen.lineJoin = 'round';
    pen.stroke();
    pen.fill();
    pen.restore();
}

class BoardGesture {
    private readonly feed: RefObject<DrawingFeed>;
    private readonly canvas: HTMLCanvasElement;
    private readonly view: View;
    private readonly options: DrawingOptions;
    private readonly layer: string;
    private readonly guide?: Sketch;
    private readonly studio: Studio;
    private readonly tool: Stroke['tool'];
    private readonly contacts = new Map<number, Contact>();
    private readonly object: string;
    private readonly pointers;
    private path?: StrokePath;
    private penPointer?: number;
    private markerPointer?: number;
    private base: FjordWorld | undefined;

    constructor(canvas: HTMLCanvasElement, view: View, { studio, tool, guide, layer, options, feed }: BoardProps) {
        this.options = options;
        this.feed = feed;
        this.canvas = canvas;
        this.view = view;
        this.studio = studio;
        this.tool = tool;
        this.guide = guide;
        this.layer = layer;
        this.object = studio.snapshot().selected;
        this.pointers = studio.room?.pointers;
    }

    bind() {
        const controller = new AbortController();
        const { signal } = controller;
        this.canvas.addEventListener('pointerdown', this.start, { signal });
        this.canvas.addEventListener('pointermove', this.move, { signal });
        this.canvas.addEventListener('pointerleave', this.hidePointer, { signal });
        for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
            this.canvas.addEventListener(type, this.end, { signal });
        }
        bindWheel(this.canvas, this.view, { signal, redraw: this.redraw });
        const observer = new ResizeObserver(this.redraw);
        observer.observe(this.canvas);
        const stopPointers = this.pointers?.subscribe(this.redraw);
        const stopStudio = this.studio.subscribe(this.redraw);
        this.redraw();
        return () => {
            controller.abort();
            observer.disconnect();
            stopStudio();
            stopPointers?.();
            this.hidePointer();
        };
    }

    private readonly hidePointer = () => this.pointers?.point(this.object, -1);

    private readonly start = (event: PointerEvent) => {
        if (this.penPointer !== undefined) {
            return;
        }
        const room = this.studio.room;
        const index = cell(this.canvas, this.view, event);
        if (room?.signals.marking) {
            this.markerPointer = event.isPrimary && index >= 0 ? event.pointerId : undefined;
            if (this.markerPointer !== undefined) {
                this.canvas.setPointerCapture(event.pointerId);
            }
            return;
        }
        this.canvas.setPointerCapture(event.pointerId);
        if (event.pointerType === 'pen') {
            this.contacts.clear();
            this.penPointer = event.pointerId;
        }
        this.contacts.set(event.pointerId, { x: event.offsetX, y: event.offsetY });
        this.path = undefined;
        const active = this.studio.snapshot().world.sketch.layers?.find((l) => l.id === this.layer);
        if (!this.object && active && (active.locked || !active.visible)) {
            this.studio.message(
                active.locked ? 'Unlock this layer before drawing.' : 'Show this layer before drawing.'
            );
        }
        else if (this.contacts.size === 1 && index >= 0) {
            const varyWidth = this.penPointer !== undefined && this.options.pressure &&
                (this.tool === 'Brush' || this.tool === 'Eraser');
            this.path = new StrokePath(index, varyWidth ? event.pressure : undefined);
        }
        this.base = this.path ? this.studio.snapshot().world : undefined;
        this.pointers?.point(this.object, this.path ? index : -1);
        this.redraw();
    };

    private readonly move = (event: PointerEvent) => {
        const index = cell(this.canvas, this.view, event);
        if (!this.contacts.size || this.contacts.size === 1 && this.contacts.has(event.pointerId)) {
            this.pointers?.point(this.object, index);
        }
        if (!this.contacts.has(event.pointerId)) {
            return;
        }
        const before = this.contacts.size === 2 ? midpoint(this.contacts) : undefined;
        this.contacts.set(event.pointerId, { x: event.offsetX, y: event.offsetY });
        if (before) {
            const after = midpoint(this.contacts);
            zoomAt(this.view, after.d / before.d, {
                x: before.x - this.canvas.clientWidth / 2,
                y: before.y - this.canvas.clientHeight / 2
            });
            this.view.x += after.x - before.x;
            this.view.y += after.y - before.y;
            this.redraw();
        }
        else if (index >= 0 && this.path?.append(index, event.pressure)) {
            this.redraw();
        }
    };

    private readonly end = (event: PointerEvent) => {
        if (event.pointerId === this.markerPointer) {
            this.markerPointer = undefined;
            const room = this.studio.room;
            const index = cell(this.canvas, this.view, event);
            if (event.type === 'pointerup' && room?.signals.marking && index >= 0) {
                room.signals.send(room.round, room.signals.marking, index);
            }
            return;
        }
        if (!this.contacts.delete(event.pointerId)) {
            return;
        }
        const base = this.base;
        this.penPointer = undefined;
        this.base = undefined;
        if (base && event.type === 'pointerup' && this.object === this.studio.snapshot().selected) {
            this.commit(base);
        }
        this.path = undefined;
        this.redraw();
    };

    private preview(sketch: Drawing): Drawing {
        if (!this.path) {
            return sketch;
        }
        const stroke = {
            symmetry: this.options.symmetry,
            size: this.options.width || undefined,
            tool: this.tool,
            ink: this.studio.snapshot().ink,
            pressures: this.path.pressures,
            points: this.path.points
        };
        return drawOnLayer(sketch, this.layer, stroke);
    }

    private commit(base: FjordWorld) {
        const { world } = this.studio.snapshot();
        if (base === world) {
            this.studio.paint(this.preview(this.studio.sketch));
            return;
        }
        const item = base.objects.find((entry) => entry.id === this.object);
        const sketch = this.preview(item?.sketch ?? base.sketch);
        const proposal = item ? replaceObject(base, { ...item, sketch }) : { ...base, sketch };
        mergeWorld(base, world, proposal).fold<void>(
            (notice) => this.studio.message(notice),
            (merged) => this.studio.commit(merged)
        );
    }

    private readonly redraw = () => {
        const sketch = this.studio.sketch;
        const visible = this.base ? this.preview(sketch) : sketch;
        this.feed.current.latest = visible;
        this.feed.current.render?.(visible);
        const { pen, step } = renderBoard(this.canvas, { ...this.view, options: this.options }, visible);
        if (this.guide) {
            pen.save();
            pen.fillStyle = '#5cecc35c';
            this.guide.grid.forEach((ink, index) => {
                if (ink && !visible.grid[index]) {
                    pen.fillRect(index % GRID_SIZE * step, Math.floor(index / GRID_SIZE) * step, step, step);
                }
            });
            pen.restore();
        }
        const signals = this.studio.room?.signals;
        const marker = signals?.marking ? signals.markerCell : signals?.latest?.cell;
        if (marker !== undefined && marker >= 0) {
            const x = (marker % GRID_SIZE + .5) * step, y = (Math.floor(marker / GRID_SIZE) + .5) * step;
            pen.save();
            pen.beginPath();
            pen.arc(x, y, Math.max(11, step * .7), 0, 2 * Math.PI);
            pen.strokeStyle = '#071b23';
            pen.lineWidth = 6;
            pen.stroke();
            pen.strokeStyle = '#ffca4c';
            pen.lineWidth = 3;
            pen.stroke();
            pen.restore();
        }
        for (const pointer of this.pointers?.visible(this.object) ?? []) {
            const x = (pointer.cell % GRID_SIZE + 0.5) * step;
            const y = (Math.floor(pointer.cell / GRID_SIZE) + 0.5) * step;
            drawPointer(pen, { x, y }, pointer.colour);
        }
    };
}

export function DrawingBoard({ studio, tool, guide, layer, options, feed }: BoardProps) {
    const board = useRef<HTMLCanvasElement>(null);
    const view = useRef<View>({ x: 0, y: 0, zoom: 1 });
    const { selected, world, ink } = studio.snapshot();
    useEffect(
        () => new BoardGesture(board.current!, view.current, { studio, tool, guide, layer, options, feed }).bind(),
        [
            studio,
            tool,
            selected,
            feed,
            options,
            layer,
            guide,
            world.id,
            ink,
            studio.room
        ]
    );
    const room = studio.room;
    const marking = room?.signals.marking;
    useEffect(() => {
        if (!room || !marking) {
            return;
        }
        board.current?.focus();
        return () => {
            if (room.signals.marking === marking) {
                room.signals.mark();
            }
        };
    }, [room, marking]);
    return (
        <canvas
            ref={board}
            className="drawing-board"
            aria-label="Drawing canvas"
            tabIndex={marking ? 0 : -1}
            onKeyDown={(event) => {
                if (!room || !marking) {
                    return;
                }
                if (event.key === 'Escape') {
                    room.signals.mark();
                }
                else if (event.key === 'Enter') {
                    room.signals.send(room.round, marking, room.signals.markerCell);
                }
                else if (event.key.startsWith('Arrow')) {
                    room.signals.moveMarker(event.key);
                }
                else {
                    return;
                }
                event.preventDefault();
            }}
        />
    );
}
