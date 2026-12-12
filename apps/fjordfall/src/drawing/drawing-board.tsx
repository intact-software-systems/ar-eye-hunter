import { useEffect, useRef } from 'react';

import { GRID_SIZE, type Sketch } from './extrusion.ts';
import { computeStroke, type Stroke } from './stroke.ts';

interface BoardProps {
    readonly sketch: Sketch;
    readonly tool: Stroke['tool'];
    readonly ink: number;
    readonly commit: (sketch: Sketch) => void;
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
function renderBoard(canvas: HTMLCanvasElement, view: View, sketch: Sketch) {
    const scale = Math.min(devicePixelRatio, 2);
    canvas.width = Math.round(canvas.clientWidth * scale);
    canvas.height = Math.round(canvas.clientHeight * scale);
    const pen = canvas.getContext('2d')!;
    const { step, x, y } = transform(canvas, view);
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
    for (let i = 0; i <= GRID_SIZE; i++) {
        pen.fillStyle = i % 8 === 0 ? '#92b4d34a' : '#92b4d31a';
        pen.fillRect(i * step, 0, 1, step * GRID_SIZE);
        pen.fillRect(0, i * step, step * GRID_SIZE, 1);
    }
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
function bindBoard(canvas: HTMLCanvasElement, view: View, props: BoardProps) {
    const contacts = new Map<number, Contact>();
    let points: number[] = [];
    const redraw = () => renderBoard(canvas, view, props.sketch);
    const preview = () => ({ ...props.sketch, grid: computeStroke(props.sketch.grid, { ...props, points }) });
    const controller = new AbortController();
    const options = { signal: controller.signal };
    function move(event: PointerEvent) {
        if (!contacts.has(event.pointerId)) {
            return;
        }
        const before = contacts.size === 2 ? midpoint(contacts) : undefined;
        contacts.set(event.pointerId, { x: event.offsetX, y: event.offsetY });
        if (before) {
            const after = midpoint(contacts);
            zoomAt(view, after.d / before.d, {
                x: before.x - canvas.clientWidth / 2,
                y: before.y - canvas.clientHeight / 2
            });
            view.x += after.x - before.x;
            view.y += after.y - before.y;
            redraw();
        }
        else if (points.length) {
            const index = cell(canvas, view, event);
            if (index >= 0 && points.at(-1) !== index) {
                points.push(index);
                renderBoard(canvas, view, preview());
            }
        }
    }
    canvas.addEventListener('pointerdown', (event) => {
        canvas.setPointerCapture(event.pointerId);
        contacts.set(event.pointerId, { x: event.offsetX, y: event.offsetY });
        const index = cell(canvas, view, event);
        points = contacts.size === 1 && index >= 0 ? [index] : [];
        renderBoard(canvas, view, preview());
    }, options);
    canvas.addEventListener('pointermove', move, options);
    function end(event: PointerEvent) {
        if (!contacts.delete(event.pointerId)) {
            return;
        }
        if (points.length && event.type === 'pointerup') {
            props.commit(preview());
        }
        points = [];
        redraw();
    }
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
        canvas.addEventListener(type, end, options);
    }
    bindWheel(canvas, view, { signal: controller.signal, redraw });
    const observer = new ResizeObserver(redraw);
    observer.observe(canvas);
    redraw();
    return () => {
        observer.disconnect();
        controller.abort();
    };
}
export function DrawingBoard({ sketch, tool, ink, commit }: BoardProps) {
    const board = useRef<HTMLCanvasElement>(null);
    const view = useRef<View>({ x: 0, y: 0, zoom: 1 });
    useEffect(() => bindBoard(board.current!, view.current, { sketch, tool, ink, commit }), [
        sketch,
        tool,
        ink,
        commit
    ]);
    return <canvas ref={board} className="drawing-board" aria-label="Drawing canvas" />;
}
