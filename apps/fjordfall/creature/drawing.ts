import { bend, type Point, type Point3 } from './clay.ts';
import { assistedOutline } from './play/assist.ts';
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
}

export function pullOutline(raw: readonly Point[], start: Point, end: Point) {
    const radius = Math.max(.5, Math.max(...raw.map((p) => Math.hypot(p.x - start.x, p.y - start.y))) * .52);
    return raw.map((point) => {
        const t = Math.min(1, Math.hypot(point.x - start.x, point.y - start.y) / radius);
        const weight = (1 - t) ** 2 * (1 + 2 * t);
        return { x: point.x + (end.x - start.x) * weight, y: point.y + (end.y - start.y) * weight };
    });
}

export function inflate(path: readonly Point[], colour: string, tolerance: number): Creature {
    const outline = assistedOutline(path, tolerance) ?? [];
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
}
export function extend({ stage, root, start, point }: Extension): Point3 {
    const delta = stage.offset(point.x - start.x, point.y - start.y);
    const x = root.x + delta.x;
    const y = root.y + delta.y;
    return { x, y, z: root.z + delta.z };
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
