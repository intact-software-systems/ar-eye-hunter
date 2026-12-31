import type { Point, Point3 } from '../creature/clay.ts';
import type { Edit } from './creation.ts';
import type { Journey } from './journey.ts';
import type { Lagoon } from './lagoon.ts';

export interface Stroke {
    points: Point[];
    anchor: Point3 | undefined;
    lastSurface: Point;
    edit: Edit | undefined;
    hint: string;
    yaw: number;
    held: boolean;
    onFriend: boolean;
}

const line = document.querySelector('polyline')!;
const seam = document.querySelector('line')!;
const halo = document.querySelector('circle')!;

export function resetTrace() {
    line.removeAttribute('points');
    seam.style.visibility = 'hidden';
    halo.style.visibility = 'hidden';
}
export function ring(p: Point, radius: number) {
    halo.style.visibility = 'visible';
    halo.setAttribute('r', String(radius));
    halo.setAttribute('cx', String(p.x));
    halo.setAttribute('cy', String(p.y));
}

export function trace(points: Point[], showSeam: boolean) {
    line.setAttribute('points', points.map((p) => p.x + ',' + p.y).join(' '));
    const a = points[0];
    const b = points[points.length - 1];
    if (showSeam && points.length > 6 && Math.hypot(a.x - b.x, a.y - b.y) < 58) {
        seam.style.visibility = 'visible';
        seam.setAttribute('x1', String(a.x));
        seam.setAttribute('y1', String(a.y));
        seam.setAttribute('x2', String(b.x));
        seam.setAttribute('y2', String(b.y));
    }
    else {
        seam.style.visibility = 'hidden';
    }
}

function squaredDistance(a: Point | Point3, b: Point | Point3) {
    const dz = 'z' in a && 'z' in b ? a.z - b.z : 0;
    return (a.x - b.x) ** 2 + (a.y - b.y) ** 2 + dz ** 2;
}

export function computeStrokePoints<T extends Point>(points: readonly T[], next: T, limit: number): T[] {
    const samples = [...points, next];
    if (samples.length <= limit) {
        return samples;
    }

    // Thin the densest interior span, preserving both endpoints and sparse stretches.
    let remove = 1;
    let smallest = Infinity;
    let previous = squaredDistance(samples[0], samples[1]);
    for (let i = 1; i < samples.length - 1; i++) {
        const following = squaredDistance(samples[i], samples[i + 1]);
        if (previous + following < smallest) {
            smallest = previous + following;
            remove = i;
        }
        previous = following;
    }
    samples.splice(remove, 1);
    return samples;
}

export function sculpt(view: Lagoon, stroke: Stroke, from: Point3): Stroke {
    const point = stroke.points.at(-1)!;
    const dx = point.x - stroke.points[0].x;
    const dy = point.y - stroke.points[0].y;
    const distance = Math.hypot(dx, dy);
    if (!stroke.held && stroke.edit?.kind === 'paint') {
        const surface = view.hit(point);
        if (surface) {
            const mark = { x: surface.x, y: surface.y, z: surface.z };
            const ink = stroke.edit.points;
            const points = squaredDistance(ink.at(-1)!, mark) > 0 ? computeStrokePoints(ink, mark, 256) : ink;
            return { ...stroke, lastSurface: point, edit: { kind: 'paint', points } };
        }
        // Measure drift from the last hit, even after a long sweep along the rim.
        if (distance < 8 || squaredDistance(point, stroke.lastSurface) < 12 ** 2) {
            return stroke;
        }
    }

    const kind = !stroke.held ? 'pull' : distance < 8 ? 'press' : 'bend';
    const delta = kind === 'press' ? view.localDrag(0, 0, -1).setLength(.18) : view.localDrag(dx, dy);
    if (kind === 'bend') {
        delta.clampLength(0, .55);
    }
    const to = delta.add(from).clampScalar(-1.68, 1.68);
    return { ...stroke, edit: { kind, from, to: { x: to.x, y: to.y, z: to.z } } };
}

export function createStroke(game: Journey, point: Point): Stroke | undefined {
    const view = game.view;
    const contact = view.hit(point);
    if (view.transitioning && !contact && (view.mode === 'play' || view.mode === 'shape')) {
        return;
    }
    const anchor = view.mode === 'shape' && contact ? game.friend?.volume.contact(contact) : undefined;
    return {
        points: [point],
        anchor,
        lastSurface: point,
        edit: anchor && contact ? { kind: 'paint', points: [{ x: contact.x, y: contact.y, z: contact.z }] } : undefined,
        yaw: view.yaw,
        held: false,
        hint: game.hint.textContent,
        onFriend: !!contact
    };
}
