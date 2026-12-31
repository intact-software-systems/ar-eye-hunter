import type { ClayBody, Point3 } from '../creature/clay.ts';
import {
    drawingLimits,
    type Creature,
    type Limb
} from '../creature/sketchbook.ts';

const stripeRadius = .055;

export function skinStroke(body: Creature, shell: ClayBody, part: Limb): Limb {
    const root = part.points[0];
    if (
        body.strokes?.length || part.widths || part.points.length < 2 || root.z <= 0 ||
        part.colour.toLowerCase() === body.colour.toLowerCase()
    ) {
        return part;
    }

    // Attachments translates the whole stroke by the root's change in depth.
    const lift = root.z * (body.fullness - 1);
    const points: Point3[] = [root];
    for (let i = 1; i < part.points.length; i++) {
        const from = part.points[i - 1];
        const to = part.points[i];
        const dx = to.x - from.x;
        const dy = to.y - from.y;
        // Sample long jumps so a fast drag still curves around the belly.
        const steps = Math.ceil(Math.hypot(dx, dy) / (2 * stripeRadius));
        if (points.length + steps > drawingLimits.points) {
            return part;
        }
        for (let step = 1; step <= steps; step++) {
            const x = step === steps ? to.x : from.x + dx * step / steps;
            const y = step === steps ? to.y : from.y + dy * step / steps;
            const depth = shell.surface(x, y);
            if (depth === undefined || depth <= 0) {
                return part;
            }
            points.push({ x, y, z: depth * body.fullness - lift });
        }
    }
    return points.length > 1 ? { ...part, points, radius: stripeRadius } : part;
}

export function isStripe(part: Limb): boolean {
    return part.radius === stripeRadius && !part.widths && part.points.length > 1;
}

// The renderer moves the root separately. Scale only the paint's depth relative to its root.
export function fitStripes(body: Creature, previousFullness: number): Creature {
    const ratio = body.fullness / previousFullness;
    const parts = body.parts.map((part) => {
        if (!isStripe(part)) {
            return part;
        }
        const root = part.points[0];
        const points = part.points.map(({ x, y, z }) => ({ x, y, z: root.z + (z - root.z) * ratio }));
        return { ...part, points };
    });
    return { ...body, parts };
}
