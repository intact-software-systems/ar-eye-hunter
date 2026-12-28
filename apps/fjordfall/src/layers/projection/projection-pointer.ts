import type { BlockGrid } from './block-projections.ts';
import type { ProjectionGesture } from './projection-canvas.tsx';

export function fitProjection(canvas: HTMLCanvasElement, view: BlockGrid) {
    const step = Math.min(canvas.clientWidth / (view.width + 2), canvas.clientHeight / (view.height + 2));
    return { step, x: (canvas.clientWidth - view.width * step) / 2, y: (canvas.clientHeight - view.height * step) / 2 };
}
function projectionCell(canvas: HTMLCanvasElement, view: BlockGrid, event: PointerEvent) {
    const { step, x, y } = fitProjection(canvas, view);
    const col = Math.floor((event.offsetX - x) / step), row = Math.floor((event.offsetY - y) / step);
    return col < 0 || row < 0 || col >= view.width || row >= view.height ? -1 : row * view.width + col;
}

export function bindProjectionPointer(
    canvas: HTMLCanvasElement,
    gesture: ProjectionGesture
) {
    const { view, latest, cursor, points, paint, signal } = gesture;
    const stroke = createStroke(canvas, gesture);
    let hover = -1;
    canvas.addEventListener('pointerdown', (e) => {
        if (!e.isPrimary || e.button !== 0 || stroke.active()) {
            return;
        }
        // A touch may open a dialog on release. Suppress the synthetic mouse press on its controls.
        if (e.pointerType === 'touch') {
            e.preventDefault();
        }
        canvas.setPointerCapture(e.pointerId);
        hover = -1;
        cursor.current = -1;
        points.length = 0;
        stroke.start(e.pointerId);
        latest.current.preview?.([]);
        stroke.extend(e);
    }, { signal });
    canvas.addEventListener('pointermove', (e) => {
        if (e.pointerId === stroke.drag?.id) {
            stroke.extend(e);
        }
        else if (!stroke.active() && e.isPrimary && latest.current.sample) {
            const cell = projectionCell(canvas, view, e);
            if (cell !== hover) {
                hover = cell;
                paint(hover);
            }
        }
    }, { signal });
    canvas.addEventListener('pointerleave', () => {
        if (hover >= 0) {
            hover = -1;
            paint();
        }
    }, { signal });
    canvas.addEventListener('pointerup', (e) => {
        if (e.pointerId !== stroke.drag?.id) {
            return;
        }
        const { commit } = stroke.drag;
        stroke.extend(e);
        const samples = points.slice();
        stroke.stop();
        if (samples.length) {
            commit(samples);
        }
    }, { signal });
    canvas.addEventListener('lostpointercapture', (e) => e.pointerId === stroke.drag?.id && stroke.stop(), { signal });
    canvas.addEventListener('pointercancel', (e) => e.pointerId === stroke.drag?.id && stroke.stop(), { signal });
    return stroke.active;
}

interface ProjectionStroke {
    readonly drag:
        | { readonly id: number; readonly commit: ProjectionGesture['latest']['current']['apply']; }
        | undefined;
    start(id: number): void;
    active(): boolean;
    extend(event: PointerEvent): void;
    stop(): void;
}
function createStroke(
    canvas: HTMLCanvasElement,
    { view, latest, points, paint, signal, trace }: ProjectionGesture
): ProjectionStroke {
    let drag: ProjectionStroke['drag'];
    let frame: number | undefined;

    function cancelPreview() {
        if (frame !== undefined) {
            cancelAnimationFrame(frame);
            frame = undefined;
        }
        if (drag) {
            latest.current.preview?.(undefined);
        }
    }
    signal.addEventListener('abort', cancelPreview);
    function stop() {
        cancelPreview();
        points.length = 0;
        drag = undefined;
        paint();
    }
    function schedulePreview() {
        if (!latest.current.preview || frame !== undefined) {
            return;
        }
        frame = requestAnimationFrame(() => {
            frame = undefined;
            latest.current.preview?.(points.slice());
        });
    }
    function extend(e: PointerEvent) {
        const i = projectionCell(canvas, view, e);
        if (i < 0) {
            if (trace) {
                stop();
                if (!latest.current.preview) {
                    latest.current.apply([]);
                }
            }
        }
        else if (points.at(-1) !== i) {
            points.push(i);
            paint();
            schedulePreview();
        }
    }
    return {
        extend,
        stop,
        start(id: number) {
            drag = { id, commit: latest.current.apply };
        },
        active: () => drag !== undefined,
        get drag() {
            return drag;
        }
    };
}
