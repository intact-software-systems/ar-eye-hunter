import {
    useLayoutEffect,
    useRef,
    type RefObject
} from 'react';

import type { Sketch } from '../drawing/extrusion.ts';
import type { BlockGrid, BlockProjection } from './block-projections.ts';
import { outlineBlocks } from './outline-blocks.ts';

interface ProjectionProps {
    readonly side: string;
    readonly view: BlockGrid;
    readonly palette: Sketch['palette'];
}
interface CanvasProps extends ProjectionProps {
    readonly trace?: boolean;
    readonly apply: (points: number[]) => void;
}
export interface FaceSelection {
    readonly view: BlockProjection;
    readonly side: string;
    readonly point: number;
}
interface FacePreviewProps extends FaceSelection {
    readonly palette: Sketch['palette'];
}
function fit(canvas: HTMLCanvasElement, view: BlockGrid) {
    const step = Math.min(canvas.clientWidth / (view.width + 2), canvas.clientHeight / (view.height + 2));
    return { step, x: (canvas.clientWidth - view.width * step) / 2, y: (canvas.clientHeight - view.height * step) / 2 };
}
interface ProjectionFrame {
    readonly view: BlockGrid;
    readonly palette: Sketch['palette'];
    readonly cursor: number;
}
interface CanvasBinding {
    readonly trace?: boolean;
    readonly view: BlockGrid;
    readonly palette: Sketch['palette'];
    readonly cursor: RefObject<number>;
    readonly apply: RefObject<CanvasProps['apply']>;
}

export function paintProjection(
    canvas: HTMLCanvasElement,
    { view, palette, cursor }: ProjectionFrame,
    points: readonly number[]
) {
    const pen = canvas.getContext('2d')!;
    const { step, x, y } = fit(canvas, view);
    const scale = Math.min(devicePixelRatio, 2);
    const width = Math.round(canvas.clientWidth * scale), height = Math.round(canvas.clientHeight * scale);
    if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
    }
    pen.resetTransform();
    pen.clearRect(0, 0, width, height);
    pen.setTransform(scale, 0, 0, scale, x * scale, y * scale);
    const gap = step > 7 ? 0.7 : 0;
    view.blocks.forEach((block, i) => {
        if (block < 0) {
            return;
        }
        pen.fillStyle = palette[view.inks[i] - 1].colour;
        pen.fillRect(i % view.width * step, Math.floor(i / view.width) * step, step - gap, step - gap);
    });
    outlineBlocks(pen, view, { step });
    pen.fillStyle = '#60edc390';
    for (const i of points) {
        pen.fillRect(i % view.width * step, Math.floor(i / view.width) * step, step, step);
    }
    if (cursor >= 0) {
        const size = Math.max(6, step);
        const left = (cursor % view.width + .5) * step - size / 2;
        const top = (Math.floor(cursor / view.width) + .5) * step - size / 2;
        pen.strokeStyle = '#091720';
        pen.lineWidth = 4;
        pen.strokeRect(left, top, size, size);
        pen.strokeStyle = '#fff';
        pen.lineWidth = 2;
        pen.strokeRect(left, top, size, size);
    }
    return { pen, step };
}

export function FacePreview({ side, view, palette, point }: FacePreviewProps) {
    const ref = useRef<HTMLCanvasElement>(null);
    useLayoutEffect(() => {
        const canvas = ref.current!;
        const paint = () => paintProjection(canvas, { view, palette, cursor: point }, []);
        const resize = new ResizeObserver(paint);
        resize.observe(canvas);
        paint();
        return () => resize.disconnect();
    }, [view, palette, point]);
    const column = point % view.width + 1;
    const row = Math.floor(point / view.width) + 1;
    return <canvas role="img" aria-label={`${side} · column ${column}, row ${row}`} ref={ref} />;
}

interface ProjectionGesture extends CanvasBinding {
    readonly signal: AbortSignal;
    readonly paint: () => void;
    readonly points: number[];
}
function projectionCell(canvas: HTMLCanvasElement, view: BlockGrid, event: PointerEvent) {
    const { step, x, y } = fit(canvas, view);
    const col = Math.floor((event.offsetX - x) / step), row = Math.floor((event.offsetY - y) / step);
    return col < 0 || row < 0 || col >= view.width || row >= view.height ? -1 : row * view.width + col;
}

function bindPointer(
    canvas: HTMLCanvasElement,
    { view, apply, cursor, points, paint, signal, trace }: ProjectionGesture
) {
    let drag: { id: number; commit: CanvasProps['apply']; } | undefined;
    function stop() {
        points.length = 0;
        drag = undefined;
        paint();
    }
    function extend(e: PointerEvent) {
        const i = projectionCell(canvas, view, e);
        if (i < 0) {
            if (trace) {
                stop();
                apply.current([]);
            }
        }
        else if (points.at(-1) !== i) {
            points.push(i);
            paint();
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
        cursor.current = -1;
        points.length = 0;
        drag = { id: e.pointerId, commit: apply.current };
        extend(e);
    }, { signal });
    canvas.addEventListener('pointermove', (e) => {
        if (e.pointerId === drag?.id) {
            extend(e);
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

function startCell(view: BlockGrid) {
    const first = view.blocks.findIndex((b) => b >= 0);
    return first >= 0 ? first : Math.floor(view.height / 2) * view.width + Math.floor(view.width / 2);
}

function bindProjectionKeys(canvas: HTMLCanvasElement, binding: ProjectionGesture, dragging: () => boolean) {
    const { view, cursor, apply, signal, points, paint, trace } = binding;
    canvas.addEventListener('keydown', (e) => {
        if (dragging()) {
            return;
        }
        if (!['ArrowLeft', 'ArrowRight', 'ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) {
            return;
        }
        e.preventDefault();
        if (cursor.current < 0) {
            cursor.current = startCell(view);
        }
        if (trace && e.key === ' ') {
            points.splice(0, points.length, cursor.current);
            paint();
            return;
        }
        if (e.key === 'Enter' || e.key === ' ') {
            apply.current(points.length ? points.slice() : [cursor.current]);
            points.length = 0;
            paint();
            return;
        }
        const dx = Number(e.key === 'ArrowRight') - Number(e.key === 'ArrowLeft');
        const dy = Number(e.key === 'ArrowDown') - Number(e.key === 'ArrowUp');
        const col = Math.max(0, Math.min(view.width - 1, cursor.current % view.width + dx));
        const row = Math.max(0, Math.min(view.height - 1, Math.floor(cursor.current / view.width) + dy));
        cursor.current = row * view.width + col;
        if (points.length && points.at(-1) !== cursor.current) {
            points.push(cursor.current);
        }
        paint();
    }, { signal });
}

function bind(canvas: HTMLCanvasElement, binding: CanvasBinding) {
    const { view, cursor } = binding;
    const controller = new AbortController();
    const { signal } = controller;
    const points: number[] = [];
    if (cursor.current >= view.blocks.length) {
        cursor.current = -1;
    }
    const paint = () => paintProjection(canvas, { view, palette: binding.palette, cursor: cursor.current }, points);
    const gesture = { ...binding, signal, points, paint };
    const dragging = bindPointer(canvas, gesture);
    bindProjectionKeys(canvas, gesture, dragging);
    const resize = new ResizeObserver(paint);
    resize.observe(canvas);
    paint();
    return () => {
        controller.abort();
        resize.disconnect();
    };
}
export function ProjectionCanvas(props: CanvasProps) {
    const ref = useRef<HTMLCanvasElement>(null);
    const cursor = useRef(-1);
    const apply = useRef(props.apply);
    useLayoutEffect(() => {
        apply.current = props.apply;
    }, [props.apply]);
    useLayoutEffect(
        () => bind(ref.current!, { view: props.view, palette: props.palette, cursor, apply, trace: props.trace }),
        [
            props.view,
            props.trace,
            props.palette
        ]
    );
    return <canvas tabIndex={0} aria-label={props.side + ' blocks'} ref={ref} />;
}
