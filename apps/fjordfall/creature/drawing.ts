import { bend, outlineFrom, type Point, type Point3 } from './clay.ts';
import { drawingLimits } from './sketchbook.ts';
import type { Creature, Limb } from './sketchbook.ts';
import type { Stage } from './stage.ts';

export function near(a: Point, b: Point, tolerance: number) {
    return Math.hypot(a.x - b.x, a.y - b.y) <= tolerance;
}

export function startPath(raw: readonly Point[], start: Point, tolerance: number) {
    if (!raw.length) {
        return [start];
    }
    if (near(raw[raw.length - 1], start, tolerance)) {
        return [...raw, start];
    }
    if (near(raw[0], start, tolerance)) {
        return [...raw].reverse().concat(start);
    }
    return [start];
}

export function inflate(path: readonly Point[], colour: string, tolerance: number): Creature {
    const outline = outlineFrom(path, tolerance) ?? [];
    return { raw: path, outline, colour, fullness: 1, parts: [] };
}

export function addPart(body: Creature, part: Limb): Creature {
    return { ...body, parts: [...body.parts, part] };
}

interface Pull {
    body: Creature;
    part: Limb | undefined;
    delta: Point3;
    vertical: number;
}
export function reshape({ body, part, delta, vertical }: Pull): Creature {
    if (!part) {
        return { ...body, fullness: Math.max(.35, Math.min(2.2, body.fullness + vertical)) };
    }
    const moved = { ...part, points: bend(part.points, delta) };
    return { ...body, parts: body.parts.map((p) => p === part ? moved : p) };
}

// The hit arrives in the current view's thickness. Store the root at unit thickness.
// The stage carries the whole limb with its root as the belly changes size.
export function anchor(point: Point3, fullness: number): Point3 {
    return { x: point.x, y: point.y, z: point.z / fullness };
}

interface Extension {
    stage: Stage;
    root: Point3;
    start: Point;
    point: Point;
    fullness: number;
}
export function extend({ stage, root, start, point, fullness }: Extension): Point3 {
    const delta = stage.offset(point.x - start.x, point.y - start.y);
    const x = root.x + delta.x;
    const y = root.y + delta.y;
    let z = root.z + delta.z;
    const outward = stage.offset(1, 0).cross(stage.offset(0, -1)).normalize();
    if (Math.abs(outward.z) > .3) {
        const height = stage.shell?.surface(x, y);
        if (height !== undefined) {
            const front = (Math.sign(outward.z) * height - root.z) * fullness + root.z;
            if ((front - z) * outward.z > 0) {
                const shift = (front - z) / outward.z;
                return { x: x + outward.x * shift, y: y + outward.y * shift, z: front };
            }
        }
    }
    return { x, y, z };
}
export function drawingLimitMessage(next: Creature) {
    if (next.parts.length > drawingLimits.parts) {
        return 'Part limit reached. Undo a part to add more.';
    }
    if (next.raw.length > drawingLimits.raw || next.parts.some((part) => part.points.length > drawingLimits.points)) {
        return 'Try a shorter stroke.';
    }
    return '';
}
