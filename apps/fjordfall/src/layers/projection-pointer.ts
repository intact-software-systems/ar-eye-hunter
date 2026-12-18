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
    { view, latest, cursor, points, paint, signal, trace }: ProjectionGesture
) {
    let drag: { id: number; commit: typeof latest.current.apply; } | undefined;
    let frame: number | undefined;
    let hover = -1;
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
    canvas.addEventListener('pointerdown', (e) => {
        if (!e.isPrimary || e.button !== 0 || drag !== undefined) {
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
        drag = { id: e.pointerId, commit: latest.current.apply };
        latest.current.preview?.([]);
        extend(e);
    }, { signal });
    canvas.addEventListener('pointermove', (e) => {
        if (e.pointerId === drag?.id) {
            extend(e);
        }
        else if (!drag && e.isPrimary && latest.current.sample) {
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
        if (e.pointerId !== drag?.id) {
            return;
        }
        const commit = drag.commit;
        extend(e);
        const stroke = points.slice();
        stop();
        if (stroke.length) {
            commit(stroke);
        }
    }, { signal });
    canvas.addEventListener('lostpointercapture', (e) => e.pointerId === drag?.id && stop(), { signal });
    canvas.addEventListener('pointercancel', (e) => e.pointerId === drag?.id && stop(), { signal });
    return () => drag !== undefined;
}
