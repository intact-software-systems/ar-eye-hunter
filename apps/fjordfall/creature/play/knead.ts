import { MathUtils } from 'three';

import { hasConnectedInterior } from '../clay-shell.ts';
import {
    ClayBody,
    crosses,
    type Point,
    type Point3
} from '../clay.ts';
import {
    drawingLimits,
    type Creature,
    type Limb
} from '../sketchbook.ts';

export function knead(body: Creature, contact: Point3, delta: Point3): Creature {
    const distance = Math.hypot(delta.x, delta.y);
    if (!distance || !Number.isFinite(distance) || body.outline.length < 3) {
        return body;
    }

    // The smoothstep slope peaks at 1.5 / radius. Keep displacement below its
    // reciprocal so even a long drag cannot reverse the order of nearby points.
    const reach = Math.max(...body.outline.map((p) => Math.hypot(p.x - contact.x, p.y - contact.y)));
    const radius = .52 * reach;
    const scale = Math.min(1, .6 * radius / distance);
    function move(point: Point): Point {
        const offset = Math.hypot(point.x - contact.x, point.y - contact.y);
        const weight = scale * (1 - MathUtils.smoothstep(offset, 0, radius));
        return { x: point.x + delta.x * weight, y: point.y + delta.y * weight };
    }

    const outline = body.outline.map(move);
    if (outline.every((p, i) => p.x === body.outline[i].x && p.y === body.outline[i].y)) {
        return body;
    }
    if (!outline.every(inRange) || crosses(outline) || !hasConnectedInterior(outline)) {
        return body;
    }
    if (!body.parts.length) {
        return { ...body, outline };
    }

    const shell = new ClayBody(outline, 1);
    try {
        const parts = computeAttachments(body.parts, body.parts.map((part) => move(part.points[0])), shell);
        return parts ? { ...body, outline, parts } : body;
    }
    finally {
        shell.geometry.dispose();
    }
}

function inRange(point: Point): boolean {
    return Math.max(Math.abs(point.x), Math.abs(point.y)) <= drawingLimits.coordinate;
}

function computeAttachments(parts: readonly Limb[], roots: readonly Point[], shell: ClayBody): Limb[] | undefined {
    const attached: Limb[] = [];
    for (const [i, part] of parts.entries()) {
        const { x, y } = roots[i];
        const height = shell.surface(x, y);
        if (height === undefined || height <= 0) {
            return;
        }
        const root = part.points[0];
        const dx = x - root.x;
        const dy = y - root.y;
        const dz = (root.z < 0 ? -height : height) - root.z;
        const points = part.points.map((p) => ({ x: p.x + dx, y: p.y + dy, z: p.z + dz }));
        if (!points.every((p) => inRange(p) && Math.abs(p.z) <= drawingLimits.coordinate)) {
            return;
        }
        attached.push({ ...part, points });
    }
    return attached;
}
