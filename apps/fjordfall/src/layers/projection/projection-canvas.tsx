import {
    useLayoutEffect,
    useRef,
    type RefObject
} from 'react';

import type { Sketch } from '../../drawing/extrusion.ts';
import { outlineBlocks } from '../outline-blocks.ts';
import type { BlockGrid, BlockProjection } from './block-projections.ts';
import { bindProjectionPointer, fitProjection } from './projection-pointer.ts';
import type { texturePreview } from './texture-preview.ts';

interface ProjectionProps {
    readonly texture?: ReturnType<typeof texturePreview>;
    readonly side: string;
    readonly view: BlockGrid;
    readonly palette: Sketch['palette'];
}
interface CanvasProps extends ProjectionProps {
    readonly sample?: (points: readonly number[]) => ProjectionSample;
    readonly start?: number;
    readonly trace?: boolean;
    readonly preview?: (points: readonly number[] | undefined) => void;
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
export interface ProjectionSample {
    readonly texture?: ReturnType<typeof texturePreview>;
    readonly cursor: number;
}
interface ProjectionFrame extends ProjectionSample {
    readonly view: BlockGrid;
    readonly palette: Sketch['palette'];
}
interface CanvasBinding {
    readonly start?: number;
    readonly trace?: boolean;
    readonly view: BlockGrid;
    readonly cursor: RefObject<number>;
    readonly latest: RefObject<CanvasProps>;
}

export function paintProjection(
    canvas: HTMLCanvasElement,
    { view, palette, cursor, texture }: ProjectionFrame,
    points: readonly number[]
) {
    const pen = canvas.getContext('2d')!;
    const { step, x, y } = fitProjection(canvas, view);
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
        const left = i % view.width * step, top = Math.floor(i / view.width) * step;
        pen.fillStyle = palette[view.inks[i] - 1].colour;
        pen.fillRect(left, top, step - gap, step - gap);
        const depth = view.depthAt?.(block);
        if (depth) {
            pen.fillStyle = '#041025';
            pen.globalAlpha = .55 * depth / (depth + 3);
            pen.fillRect(left, top, step - gap, step - gap);
            pen.globalAlpha = 1;
        }
        texture?.(pen, block, { left, top, step });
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

export interface ProjectionGesture extends CanvasBinding {
    readonly signal: AbortSignal;
    readonly paint: (hover?: number) => void;
    readonly points: number[];
}
function startCell(view: BlockGrid) {
    const first = view.blocks.findIndex((b) => b >= 0);
    return first >= 0 ? first : Math.floor(view.height / 2) * view.width + Math.floor(view.width / 2);
}

function bindProjectionKeys(canvas: HTMLCanvasElement, binding: ProjectionGesture, dragging: () => boolean) {
    const { view, cursor, latest, signal, points, paint, trace } = binding;
    canvas.addEventListener('keydown', (e) => {
        if (dragging()) {
            return;
        }
        if (!['ArrowLeft', 'ArrowRight', 'ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) {
            return;
        }
        e.preventDefault();
        if (cursor.current < 0) {
            cursor.current = binding.start ?? startCell(view);
        }
        if (trace && e.key === ' ') {
            points.splice(0, points.length, cursor.current);
            paint();
            return;
        }
        if (e.key === 'Enter' || e.key === ' ') {
            latest.current.apply(points.length ? points.slice() : [cursor.current]);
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
    function paint(hover = -1) {
        const props = binding.latest.current;
        const stroke = hover >= 0 ? [hover] : points;
        if (props.sample && stroke.length) {
            paintProjection(canvas, { ...props, ...props.sample(stroke) }, []);
            return;
        }
        paintProjection(canvas, { ...props, cursor: cursor.current }, points);
    }
    const gesture = { ...binding, signal, points, paint };
    const dragging = bindProjectionPointer(canvas, gesture);
    bindProjectionKeys(canvas, gesture, dragging);
    const resize = new ResizeObserver(() => paint());
    resize.observe(canvas);
    paint();
    return {
        paint,
        dispose() {
            controller.abort();
            resize.disconnect();
        }
    };
}
export function ProjectionCanvas(props: CanvasProps) {
    const ref = useRef<HTMLCanvasElement>(null);
    const cursor = useRef(-1);
    const latest = useRef(props);
    const binding = useRef<ReturnType<typeof bind> | undefined>(undefined);
    useLayoutEffect(() => {
        latest.current = props;
    });
    // Recolouring a live guide must not drop its captured pointer or keyboard path.
    useLayoutEffect(() => {
        const { view, start, trace } = latest.current;
        const active = bind(ref.current!, { view, start, trace, cursor, latest });
        binding.current = active;
        return active.dispose;
    }, [props.view.blocks, props.view.width, props.view.height, props.trace, props.start]);
    useLayoutEffect(() => {
        binding.current?.paint();
    }, [props.view, props.palette, props.texture]);
    return <canvas tabIndex={0} aria-label={props.side + ' blocks'} ref={ref} />;
}
