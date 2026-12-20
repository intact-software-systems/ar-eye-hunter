import type { RefObject } from 'react';

import type { DrawingOptions } from '../../layers/drawing-options.tsx';
import type { DrawingFeed } from '../../layers/live-drawing.tsx';
import { cursorAfterKey } from '../../terrain/map/cursor-after-key.ts';
import type { Studio } from '../../world/studio.ts';
import type { Sketch } from '../extrusion.ts';
import { BoardStroke } from './board-stroke.ts';
import {
    bindWheel,
    cell,
    midpoint,
    toBoardContact,
    zoomAt,
    type Contact,
    type DrawingView
} from './board-view.ts';
import type { Stroke } from './stroke.ts';

export interface BoardProps {
    readonly feed: RefObject<DrawingFeed>;
    readonly options: DrawingOptions;
    readonly layer: string;
    readonly guide?: Sketch;
    readonly studio: Studio;
    readonly tool: Stroke['tool'];
}

export class BoardGesture {
    private readonly feed: RefObject<DrawingFeed>;
    private readonly canvas: HTMLCanvasElement;
    private readonly view: DrawingView;
    private readonly studio: Studio;
    private readonly contacts = new Map<number, Contact>();
    private readonly stroke: BoardStroke;
    private penPointer?: number;
    private markerPointer?: number;

    constructor(canvas: HTMLCanvasElement, view: DrawingView, props: BoardProps) {
        this.canvas = canvas;
        this.view = view;
        this.studio = props.studio;
        this.feed = props.feed;
        this.stroke = new BoardStroke(canvas, view, props);
    }

    private readonly redraw = () => this.stroke.redraw(this.contacts.size === 0);

    bind() {
        this.feed.current.busy = () => this.contacts.size > 0 || this.markerPointer !== undefined;
        const controller = new AbortController();
        const { signal } = controller;
        window.matchMedia('(orientation: landscape)').addEventListener('change', this.cancel, { signal });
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
        const stopPointers = this.stroke.pointers?.subscribe(this.redraw);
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

    private readonly hidePointer = () => this.stroke.pointers?.point(this.stroke.object, -1);

    private readonly cancel = () => {
        this.contacts.clear();
        this.penPointer = undefined;
        this.markerPointer = undefined;
        this.stroke.finish(undefined);
        this.hidePointer();
        this.redraw();
    };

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
            if (!event.repeat) {
                this.stroke.stamp();
            }
        }
        else {
            return;
        }
        event.preventDefault();
        this.redraw();
    };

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
        this.stroke.begin(this.contacts.size === 1 ? index : -1, event);
        this.redraw();
    };

    private readonly move = (event: PointerEvent) => {
        const index = cell(this.canvas, this.view, event);
        if (!this.contacts.size || this.contacts.size === 1 && this.contacts.has(event.pointerId)) {
            this.stroke.pointers?.point(this.stroke.object, index);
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
        else if (this.stroke.extend(index, event)) {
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

        this.penPointer = undefined;
        this.stroke.finish(event);
        this.redraw();
    };
}
