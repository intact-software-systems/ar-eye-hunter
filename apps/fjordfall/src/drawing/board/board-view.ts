import type { DrawingOptions } from '../../layers/drawing-options.tsx';
import type { Studio } from '../../world/studio.ts';
import { GRID_SIZE, type Sketch } from '../extrusion.ts';

export interface View {
    // Pan in unzoomed board widths so docking and rotation keep the same drawing point centred.
    x: number;
    y: number;
    zoom: number;
}
export interface Contact {
    x: number;
    y: number;
}
export function toBoardContact(canvas: HTMLCanvasElement, event: MouseEvent): Contact {
    const size = Math.max(1, Math.min(canvas.clientWidth, canvas.clientHeight));
    return {
        x: (event.offsetX - canvas.clientWidth / 2) / size,
        y: (event.offsetY - canvas.clientHeight / 2) / size
    };
}
function transform(canvas: HTMLCanvasElement, view: View) {
    const size = Math.min(canvas.clientWidth, canvas.clientHeight);
    const step = size * view.zoom / GRID_SIZE;
    return {
        step,
        x: (canvas.clientWidth - step * GRID_SIZE) / 2 + view.x * size,
        y: (canvas.clientHeight - step * GRID_SIZE) / 2 + view.y * size
    };
}
export function renderBoard(canvas: HTMLCanvasElement, view: View & { options: DrawingOptions; }, sketch: Sketch) {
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
export function cell(canvas: HTMLCanvasElement, view: View, event: PointerEvent) {
    const { step, x, y } = transform(canvas, view);
    const column = Math.floor((event.offsetX - x) / step);
    const row = Math.floor((event.offsetY - y) / step);
    return column < 0 || row < 0 || column >= GRID_SIZE || row >= GRID_SIZE ? -1 : row * GRID_SIZE + column;
}
export function midpoint(canvas: HTMLCanvasElement, contacts: Map<number, Contact>) {
    const [a, b] = Array.from(contacts.values());
    const pixel = 1 / Math.max(1, Math.min(canvas.clientWidth, canvas.clientHeight));
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.max(pixel, Math.hypot(a.x - b.x, a.y - b.y)) };
}
export function zoomAt(view: View, scale: number, point: Contact) {
    const zoom = Math.min(8, Math.max(1, view.zoom * scale));
    const ratio = zoom / view.zoom;
    view.x = point.x + (view.x - point.x) * ratio;
    view.y = point.y + (view.y - point.y) * ratio;
    view.zoom = zoom;
}
export function bindWheel(
    canvas: HTMLCanvasElement,
    view: View,
    options: { signal: AbortSignal; redraw: () => void; }
) {
    canvas.addEventListener('wheel', (event) => {
        event.preventDefault();
        zoomAt(view, Math.exp(-event.deltaY / 500), toBoardContact(canvas, event));
        options.redraw();
    }, { signal: options.signal, passive: false });
}

export function drawPointer(pen: CanvasRenderingContext2D, point: Contact, colour: string) {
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

interface BoardHints {
    readonly pen: CanvasRenderingContext2D;
    readonly step: number;
    readonly guide?: Sketch;
    readonly visible: Sketch;
    readonly studio: Studio;
}

export function drawHints({ pen, step, guide, visible, studio }: BoardHints) {
    if (guide) {
        pen.save();
        pen.fillStyle = '#5cecc35c';
        guide.grid.forEach((ink, index) => {
            if (ink && !visible.grid[index]) {
                pen.fillRect(index % GRID_SIZE * step, Math.floor(index / GRID_SIZE) * step, step, step);
            }
        });
        pen.restore();
    }
    const signals = studio.room?.signals;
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
}
