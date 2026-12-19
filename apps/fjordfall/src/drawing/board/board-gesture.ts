import { type RefObject } from 'react';

import { jsonEquals } from '@shared/repository/state-utils.ts';

import type { DrawingFeed } from '../../layers/live-drawing.tsx';
import {
    bindWheel,
    cell,
    drawHints,
    drawPointer,
    midpoint,
    renderBoard,
    revealCursor,
    toBoardContact,
    zoomAt,
    type Contact,
    type DrawingView
} from './board-view.ts';

import { drawOnLayer, type Drawing } from '../../layers/drawing-layers.ts';
import type { DrawingOptions } from '../../layers/drawing-options.tsx';
import { mergeWorld } from '../../multiplayer/publication/merge-world.ts';
import { cursorAfterKey } from '../../terrain/map/cursor-after-key.ts';
import { replaceObject, type FjordWorld } from '../../world/fjord-world.ts';
import type { Studio } from '../../world/studio.ts';
import { GRID_SIZE, type Sketch } from '../extrusion.ts';
import { StrokePath } from './stroke-path.ts';
import { type Stroke } from './stroke.ts';

export interface BoardProps {
    readonly feed: RefObject<DrawingFeed>;
    readonly options: DrawingOptions;
    readonly layer: string;
    readonly guide?: Sketch;
    readonly studio: Studio;
    readonly tool: Stroke['tool'];
}

function magnifyFill(pen: CanvasRenderingContext2D, step: number, index: number) {
    const { width, height } = pen.canvas;
    const { a: scale, e, f } = pen.getTransform();
    const pixel = step * scale;
    const x = e + (index % GRID_SIZE + .5) * pixel;
    const y = f + (Math.floor(index / GRID_SIZE) + .5) * pixel;
    const size = Math.min(112 * scale, Math.min(width, height) * .42);
    const span = Math.min(7 * pixel, size / 2);
    const pad = 8 * scale;
    const left = x < width / 2 ? width - pad - size : pad;
    const top = y < height / 2 ? height - pad - size : pad;
    pen.save();
    pen.resetTransform();
    pen.imageSmoothingEnabled = false;
    pen.drawImage(pen.canvas, x - span / 2, y - span / 2, span, span, left, top, size, size);
    pen.lineWidth = 2 * scale;
    pen.strokeStyle = '#60edc3';
    pen.strokeRect(left, top, size, size);
    pen.restore();
}

export class BoardGesture {
    private readonly feed: RefObject<DrawingFeed>;
    private readonly canvas: HTMLCanvasElement;
    private readonly view: DrawingView;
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

    constructor(
        canvas: HTMLCanvasElement,
        view: DrawingView,
        { studio, tool, guide, layer, options, feed }: BoardProps
    ) {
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
        this.feed.current.busy = () => this.contacts.size > 0 || this.markerPointer !== undefined;
        const controller = new AbortController();
        const { signal } = controller;
        if (!this.studio.room) {
            this.canvas.addEventListener('keydown', this.key, { signal });
            this.canvas.addEventListener('focus', this.redraw, { signal });
            this.canvas.addEventListener('blur', this.redraw, { signal });
        }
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
            this.feed.current.busy = undefined;
            controller.abort();
            observer.disconnect();
            stopStudio();
            stopPointers?.();
            this.hidePointer();
        };
    }

    private readonly hidePointer = () => this.pointers?.point(this.object, -1);

    private readonly key = (event: KeyboardEvent) => {
        if (event.altKey || event.isComposing || this.contacts.size) {
            return;
        }
        if (event.ctrlKey || event.metaKey) {
            if (event.key.toLowerCase() === 'z' && !this.studio.snapshot().pending) {
                event.preventDefault();
                this.studio.history(event.shiftKey);
            }
            return;
        }
        const next = cursorAfterKey(this.view.cursor, event.key);
        if (next !== undefined) {
            this.view.cursor = next;
        }
        else if (event.key === ' ' || event.key === 'Enter') {
            if (!event.repeat && this.writable()) {
                this.path = new StrokePath(this.view.cursor);
                this.commit(this.studio.snapshot().world);
                this.path = undefined;
            }
        }
        else {
            return;
        }
        event.preventDefault();
        this.redraw();
    };

    private writable() {
        const active = this.studio.snapshot().world.sketch.layers?.find((layer) => layer.id === this.layer);
        if (this.object || !active || (!active.locked && active.visible)) {
            return true;
        }
        this.studio.message(active.locked ? 'Unlock this layer before drawing.' : 'Show this layer before drawing.');
        return false;
    }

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
        this.contacts.set(event.pointerId, toBoardContact(this.canvas, event));
        this.path = undefined;
        if (this.contacts.size === 1 && index >= 0 && this.writable()) {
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
        const before = this.contacts.size === 2 ? midpoint(this.canvas, this.contacts) : undefined;
        this.contacts.set(event.pointerId, toBoardContact(this.canvas, event));
        if (before) {
            const after = midpoint(this.canvas, this.contacts);
            zoomAt(this.view, after.d / before.d, before);
            this.view.x += after.x - before.x;
            this.view.y += after.y - before.y;
            this.redraw();
        }
        else if (this.tool === 'Fill' && this.base) {
            if (this.targetFill(event, index)) {
                this.redraw();
            }
        }
        else if (index >= 0 && this.path?.append(index, event.pressure)) {
            this.redraw();
        }
    };

    private targetFill(event: PointerEvent, index: number) {
        const visible = event.offsetX >= 0 && event.offsetX < this.canvas.clientWidth && event.offsetY >= 0 &&
            event.offsetY < this.canvas.clientHeight;
        const target = visible && index >= 0 ? index : undefined;
        if (this.path?.points[0] === target) {
            return false;
        }
        this.path = target === undefined ? undefined : new StrokePath(target);
        return true;
    }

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
            if (this.tool === 'Fill') {
                this.targetFill(event, cell(this.canvas, this.view, event));
            }
            if (this.path) {
                this.commit(base);
            }
        }
        this.path = undefined;
        this.redraw();
    };

    private preview(sketch: Drawing): Drawing {
        if (!this.path) {
            return sketch;
        }
        const stroke: Stroke = {
            symmetry: this.options.symmetry,
            size: this.options.width || undefined,
            steady: this.options.steady,
            taper: this.options.taper,
            curve: this.options.curve,
            join: this.options.join,
            tolerance: this.options.tolerance,
            tool: this.tool,
            ink: this.studio.snapshot().ink,
            pressures: this.path.pressures,
            points: this.path.points
        };
        return drawOnLayer(sketch, this.layer, stroke);
    }

    private commit(base: FjordWorld) {
        const { world } = this.studio.snapshot();
        const item = base.objects.find((entry) => entry.id === this.object);
        const source = item?.sketch ?? base.sketch;
        const sketch = this.preview(source);
        if (this.tool === 'Fill' && this.options.tolerance && jsonEquals(source, sketch)) {
            this.studio.message('Nothing filled. Tap another colour or check for a wider gap.');
            return;
        }
        if (base === world) {
            this.studio.paint(sketch);
            return;
        }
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
        const cursor = !this.studio.room && this.canvas.matches(':focus-visible') ? this.view.cursor : undefined;
        if (cursor !== undefined && !this.contacts.size) {
            revealCursor(this.canvas, this.view);
        }
        const { pen, step } = renderBoard(this.canvas, { ...this.view, options: this.options }, visible);
        if (this.tool === 'Fill' && this.path && this.base) {
            magnifyFill(pen, step, this.path.points[0]);
        }
        drawHints({ pen, step, guide: this.guide, visible, studio: this.studio, cursor });
        for (const pointer of this.pointers?.visible(this.object) ?? []) {
            const x = (pointer.cell % GRID_SIZE + 0.5) * step;
            const y = (Math.floor(pointer.cell / GRID_SIZE) + 0.5) * step;
            drawPointer(pen, { x, y }, pointer.colour);
        }
    };
}
