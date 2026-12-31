import { Path, Vector2 } from 'three';

import { outlineFrom, type Point } from '../creature/clay.ts';
import { drawingLimits } from '../creature/sketchbook.ts';

export function noodle(raw: readonly Point[]): Point[] | undefined {
    if (raw.length < 2 || raw.length > drawingLimits.raw || !raw.every(inBounds)) {
        return;
    }

    const points = raw.map(({ x, y }) => new Vector2(x, y)).filter((p, i, all) => !i || !p.equals(all[i - 1]));
    const gap = points[0].distanceTo(points[points.length - 1]);
    if (gap < .25 || intersectsItself(points)) {
        return;
    }

    // Evenly spaced Bézier controls keep slow pen movements from dominating the bend.
    const path = new Path(points);
    const controls = path.getSpacedPoints(10);
    const spine = Array.from({ length: 33 }, (_, i) => computeCentre(controls, i / 32));
    const radius = Math.min(path.getLength() * .17, gap * .4, .52);
    // A tight inside bend may only have room for a slimmer body.
    for (const width of [radius, radius * .7, radius * .45]) {
        const rim = computeRim(spine, width);
        const outline = outlineFrom([...rim, rim[0]], 0);
        if (outline?.every(inBounds)) {
            return outline;
        }
    }
}

function inBounds({ x, y }: Point): boolean {
    return Math.max(Math.abs(x), Math.abs(y)) <= drawingLimits.coordinate;
}

function intersectsItself(points: readonly Vector2[]) {
    // Clay's closed-loop check would also test a chord between the two ends.
    for (let i = 1; i < points.length; i++) {
        const a = points[i - 1];
        const b = points[i];
        const edge = b.clone().sub(a);
        if (i > 1) {
            const previous = a.clone().sub(points[i - 2]);
            if (edge.cross(previous) === 0 && edge.dot(previous) < 0) {
                return true;
            }
        }
        for (let j = i + 2; j < points.length; j++) {
            const c = points[j - 1];
            const d = points[j];
            if (
                Math.max(a.x, b.x) < Math.min(c.x, d.x) || Math.max(c.x, d.x) < Math.min(a.x, b.x) ||
                Math.max(a.y, b.y) < Math.min(c.y, d.y) || Math.max(c.y, d.y) < Math.min(a.y, b.y)
            ) {
                continue;
            }
            const other = d.clone().sub(c);
            if (
                edge.cross(c.clone().sub(a)) * edge.cross(d.clone().sub(a)) <= 0 &&
                other.cross(a.clone().sub(c)) * other.cross(b.clone().sub(c)) <= 0
            ) {
                return true;
            }
        }
    }
    return false;
}

function computeCentre(controls: readonly Vector2[], t: number): Vector2 {
    const row = controls.map((point) => point.clone());
    for (let count = row.length - 1; count > 0; count--) {
        for (let i = 0; i < count; i++) {
            row[i].lerp(row[i + 1], t);
        }
    }
    return row[0];
}

function computeRim(spine: readonly Vector2[], radius: number): Point[] {
    const left: Point[] = [];
    const right: Point[] = [];
    const last = spine.length - 1;
    const capSteps = 8;
    for (let step = -capSteps; step <= last + capSteps; step++) {
        const i = Math.min(last, Math.max(0, step));
        const tangent = spine[Math.min(last, i + 1)].clone().sub(spine[Math.max(0, i - 1)]).normalize();
        const angle = (step - i) * Math.PI / (2 * capSteps);
        const width = radius * (1 - .35 * i / last);
        const centre = spine[i].clone().addScaledVector(tangent, width * Math.sin(angle));
        const normal = new Vector2(-tangent.y, tangent.x).multiplyScalar(width * Math.cos(angle));
        left.push(centre.clone().add(normal));
        if (Math.abs(step - i) < capSteps) {
            right.push(centre.sub(normal));
        }
    }
    return left.concat(right.reverse());
}
