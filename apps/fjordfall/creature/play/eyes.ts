import {
    type ClayBody,
    type Point,
    type Point3
} from '../clay.ts';
import {
    drawingLimits,
    type Creature,
    type Limb
} from '../sketchbook.ts';

interface FaceSpan {
    readonly centre: number;
    readonly width: number;
}

interface EyePair {
    readonly left: Point3;
    readonly right: Point3;
    readonly radius: number;
}

export function wake(body: Creature, shell: ClayBody): Creature | string {
    if (!body.outline.length) {
        return 'Draw a body first';
    }
    if (awake(body)) {
        return 'Already awake!';
    }
    if (body.parts.length + 2 > drawingLimits.parts) {
        return 'Undo a part to make room for two eyes';
    }
    const pair = computeEyePair(body, shell);
    if (!pair) {
        return 'Try a rounder body for eyes';
    }

    const { left, right, radius } = pair;
    const parts = [
        ...body.parts,
        { id: 'eye-left-' + crypto.randomUUID(), colour: '#30364d', radius, points: [left] },
        { id: 'eye-right-' + crypto.randomUUID(), colour: '#30364d', radius, points: [right] }
    ];
    return { ...body, parts };
}

export function isEye(part: Limb | undefined): boolean {
    return part?.points.length === 1 && /^eye-(left|right)-[a-f0-9-]{36}$/.test(part.id);
}

export function awake(body: Creature): boolean {
    return body.parts.some(isEye);
}

function computeEyePair(body: Creature, shell: ClayBody): EyePair | undefined {
    const ys = body.outline.map((point) => point.y);
    const bottom = Math.min(...ys);
    const height = Math.max(...ys) - bottom;
    let fallback: EyePair | undefined;
    for (const level of [.55, .7, .4, .62, .48, .8, .3, .2, .9, .1]) {
        const y = bottom + level * height;
        const { centre, width } = computeWidestSpan(body.outline, y);
        const radius = Math.min(width * .08, height * .18, 1);
        if (radius <= 0) {
            continue;
        }
        const offset = Math.min(width * .17, radius * 3);
        const left = computeEyeRoot(shell, centre - offset, y);
        const right = computeEyeRoot(shell, centre + offset, y);
        if (!left || !right) {
            continue;
        }

        const pair = { left, right, radius };
        if (!body.parts.some((part) => overlaps(part, left, radius) || overlaps(part, right, radius))) {
            return pair;
        }
        fallback ??= pair;
    }
    return fallback;
}

function computeWidestSpan(outline: readonly Point[], y: number): FaceSpan {
    const crossings: number[] = [];
    let a = outline[outline.length - 1];
    for (const b of outline) {
        if ((a.y > y) !== (b.y > y)) {
            crossings.push(a.x + (b.x - a.x) * (y - a.y) / (b.y - a.y));
        }
        a = b;
    }

    // Consecutive entry and exit crossings keep the eyes together on one lobe.
    crossings.sort((a, b) => a - b);
    let centre = 0;
    let width = 0;
    for (let i = 1; i < crossings.length; i += 2) {
        if (crossings[i] - crossings[i - 1] > width) {
            width = crossings[i] - crossings[i - 1];
            centre = crossings[i - 1] + width / 2;
        }
    }
    return { centre, width };
}

function computeEyeRoot(shell: ClayBody, x: number, y: number): Point3 | undefined {
    const z = shell.surface(x, y);
    if (z !== undefined && z > 0 && Math.max(Math.abs(x), Math.abs(y), z) <= drawingLimits.coordinate) {
        return { x, y, z };
    }
}

function overlaps(part: Limb, eye: Point3, radius: number): boolean {
    let a = part.points[0];
    for (const b of part.points) {
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const lengthSquared = dx * dx + dy * dy;
        const projection = (eye.x - a.x) * dx + (eye.y - a.y) * dy;
        const t = lengthSquared ? Math.max(0, Math.min(1, projection / lengthSquared)) : 0;
        if (Math.hypot(eye.x - a.x - dx * t, eye.y - a.y - dy * t) <= part.radius + radius) {
            return true;
        }
        a = b;
    }
    return false;
}
