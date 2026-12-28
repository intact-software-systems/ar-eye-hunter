import { useRef, useState, type PointerEvent } from 'react';
import type { FjordScene } from '../../scene/fjord-scene.ts';
import type { GroundPoint, WorldObject } from '../fjord-world.ts';
import { computeFootprint } from '../geometry/footprint.ts';
import type { Drag, StrokeEditor } from './repeat-button.tsx';
import { type RepeatStroke } from './repeat-creations.ts';

export function initialStroke(item: WorldObject): RepeatStroke {
    const box = computeFootprint(item);
    const spacing = Math.ceil(Math.max(box.width, box.depth) + .4);
    const z = item.z - spacing;
    return {
        source: item.id,
        mode: 'Line',
        points: [{ x: item.x - spacing, z }, { x: item.x + spacing, z }],
        spacing,
        seed: 1,
        radius: 9,
        count: 5
    };
}

export function useRepeatStroke(item: WorldObject, report: (error: string) => void): StrokeEditor {
    const scene = useRef<FjordScene | undefined>(undefined);
    const drag = useRef<Drag | undefined>(undefined);
    const trail = useRef<SVGPolylineElement>(null);
    const [stroke, change] = useState(() => initialStroke(item));
    function reset() {
        drag.current = undefined;
        trail.current?.removeAttribute('points');
    }
    function update(patch: Partial<RepeatStroke>) {
        reset();
        report('');
        change({ ...stroke, ...patch });
    }
    function applyPoints(points: GroundPoint[]) {
        if (!points.length) {
            return;
        }
        if (
            points.length === 1 && (stroke.mode === 'Paint' || (stroke.mode === 'Line' && stroke.points.length === 1))
        ) {
            update({ points: [...stroke.points, ...points] });
        }
        else {
            update({ points });
        }
    }
    function shift(dx: number, dz: number) {
        const points = stroke.points.length ? stroke.points : [item];
        update({ points: points.map((p) => ({ x: p.x + dx, z: p.z + dz })) });
    }
    return { scene, drag, trail, stroke, update, applyPoints, reset, shift };
}

export function addPoint({ scene, drag, trail, stroke }: StrokeEditor, event: PointerEvent<HTMLDivElement>) {
    const active = drag.current;
    if (!active || active.id !== event.pointerId) {
        return;
    }
    const point = scene.current?.ground({ x: event.clientX, z: event.clientY });
    if (!point) {
        return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const pixel = (event.clientX - rect.x) + ',' + (event.clientY - rect.y);
    if (stroke.mode === 'Scatter') {
        active.points.length = 0;
        active.pixels.length = 0;
    }
    if (stroke.mode === 'Line' && active.points.length > 1) {
        active.points.length = 1;
        active.pixels.length = 1;
    }
    const last = active.points.at(-1);
    if (last && Math.hypot(last.x - point.x, last.z - point.z) < .1) {
        return;
    }
    if (active.points.length >= 512) {
        return;
    }
    active.points.push(point);
    active.pixels.push(pixel);
    trail.current?.setAttribute('points', active.pixels.join(' '));
}
