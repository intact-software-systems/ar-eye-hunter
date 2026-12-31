import { Vector3 } from 'three';
import type { Point, Point3 } from '../creature/clay.ts';
import type { Edit } from './creation.ts';
import type { Lagoon } from './lagoon.ts';
export interface Stroke {
    points: Point[];
    anchor?: Point3;
    ink: Point3[];
    yaw: number;
    held: boolean;
    onFriend: boolean;
    pull: boolean;
}

const line = document.querySelector('polyline')!;
const seam = document.querySelector('line')!;
export const halo = document.querySelector('circle')!;

export function resetTrace() {
    line.removeAttribute('points');
    seam.style.visibility = 'hidden';
    halo.style.visibility = 'hidden';
}
export function ring(p: Point) {
    halo.style.visibility = 'visible';
    halo.setAttribute('r', '17');
    halo.setAttribute('cx', String(p.x));
    halo.setAttribute('cy', String(p.y));
}

export function trace(points: Point[]) {
    line.setAttribute('points', points.map((p) => p.x + ',' + p.y).join(' '));
    const a = points[0];
    const b = points[points.length - 1];
    if (points.length > 6 && Math.hypot(a.x - b.x, a.y - b.y) < 58) {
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

export function sculpt(view: Lagoon, s: Stroke, p: Point): Edit {
    const from = s.anchor!;
    const dx = p.x - s.points[0].x;
    const dy = p.y - s.points[0].y;
    const distance = Math.hypot(dx, dy);
    const surface = view.hit(p);
    if (!surface) {
        s.pull = true;
    }
    if (!s.held && !s.pull && surface) {
        if (s.ink.length < 256) {
            s.ink.push({ x: surface.x, y: surface.y, z: surface.z });
        }
        trace(s.points);
        return { kind: 'paint', points: s.ink } as const;
    }
    line.removeAttribute('points');
    seam.style.visibility = 'hidden';
    const delta = new Vector3(dx, -dy, 0).divideScalar(view.scale).applyAxisAngle(new Vector3(0, 1, 0), -view.yaw);
    let kind: 'pull' | 'bend' | 'press' = s.held ? 'bend' : 'pull';
    if (s.held && distance < 8) {
        kind = 'press';
        delta.set(0, 0, -.18).applyAxisAngle(new Vector3(0, 1, 0), -view.yaw);
    }
    if (kind === 'bend') {
        delta.clampLength(0, .55);
    }
    const to = delta.add(from).clampScalar(-1.68, 1.68);
    return { kind, from, to: { x: to.x, y: to.y, z: to.z } };
}
