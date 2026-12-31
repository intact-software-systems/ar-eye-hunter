import type { Point } from '../../creature/clay.ts';
import { profile } from './profile.ts';
import type { Part } from './sketchbook.ts';

function distance(a: Point, b: Point) {
    return Math.hypot(a.x - b.x, a.y - b.y);
}

function midpoint(a: Point, b: Point): Point {
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

function ribbon(points: Point[]) {
    if (points.length !== 4) {
        return false;
    }
    const [a, b, c, d] = points;
    return Math.abs(distance(b, c) - .31 * distance(a, d)) < .001;
}

interface Anchor {
    target: Point;
    corner: boolean;
}
export function anchor(point: Point, parts: readonly Part[], unit: number): Anchor {
    let nearest: Point | undefined;
    let radius = Math.min(.13, 12 / unit);
    for (const { points } of parts) {
        const [a, b, c, d] = points;
        const targets = ribbon(points) ? [midpoint(a, d), midpoint(b, c)] : points;
        for (const target of targets) {
            const gap = distance(point, target);
            if (gap < radius) {
                nearest = target;
                radius = gap;
            }
        }
    }
    if (nearest) {
        return { target: nearest, corner: true };
    }
    // One grid interval spans 5% of the short edge of a 4.3-unit sheet.
    const grid = (value: number) => {
        const tick = Math.round(value / .215) * .215;
        return Math.abs(value - tick) < Math.min(.062, 6 / unit) ? tick : value;
    };
    return { target: { x: grid(point.x), y: grid(point.y) }, corner: false };
}

function squareSide(points: Point[]) {
    if (points.length !== 4) {
        return undefined;
    }
    const [a, b, c, d] = points;
    const side = distance(a, b);
    const lengths = [
        distance(b, c),
        distance(c, d),
        distance(d, a),
        distance(a, c) / Math.SQRT2,
        distance(b, d) / Math.SQRT2
    ];
    return lengths.every((length) => Math.abs(length - side) < .0001) ? side : undefined;
}

export function cubeSide(points: Point[], depth: number) {
    const side = squareSide(points);
    if (side && side <= 3 && Math.abs(depth - side) < Math.min(.13, side * .15)) {
        return side;
    }
    return undefined;
}

export function guideName(points: Point[]) {
    if (squareSide(points)) {
        return 'Square';
    }
    if (ribbon(points)) {
        return 'Straight line';
    }
    if (points.length === 48) {
        const center = midpoint(points[0], points[24]);
        const radius = distance(center, points[0]);
        if (points.every((p) => Math.abs(distance(center, p) - radius) < .0001)) {
            return 'Circle';
        }
    }
    return 'Snap on';
}

export function guidedProfile(path: Point[], parts: readonly Part[], unit: number) {
    // Fit before aligning the ends, so a nearby grid dot cannot turn a straight stroke into a bend.
    const outline = profile(path, true);
    if (!outline || !ribbon(outline)) {
        return outline;
    }
    const [a, b, c, d] = outline;
    const first = path[0], last = path[path.length - 1];
    const start = anchor(first, parts, unit);
    const end = anchor(last, parts, unit);
    const base = midpoint(a, d), tip = midpoint(b, c);
    const from = { ...start.target }, to = { ...end.target };
    if (!start.corner || !end.corner) {
        const dx = tip.x - base.x, dy = tip.y - base.y;
        if (Math.abs(Math.abs(dx) - Math.abs(dy)) < .0001) {
            const rise = Math.sign(dx * dy) * (to.x - from.x);
            if (end.corner) {
                from.y = to.y - rise;
            }
            else {
                to.y = from.y + rise;
            }
        }
        for (const axis of ['x', 'y'] as const) {
            if (Math.abs(base[axis] - tip[axis]) < .0001) {
                const holdStart = start.corner || (!end.corner && from[axis] !== first[axis]);
                if (holdStart) {
                    to[axis] = from[axis];
                }
                else {
                    from[axis] = to[axis];
                }
            }
        }
    }
    const line = profile([from, to], false);
    return line ?? outline;
}
