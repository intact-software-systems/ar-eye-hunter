import type { ClayBody, Point3 } from './clay.ts';
import { drawingLimits, type Creature, type Limb } from './sketchbook.ts';

export function mirror(body: Creature, part: Limb, shell: ClayBody): Limb | string {
    if (part.points.length < 2 || !body.parts.includes(part) || !body.outline.length) {
        return 'Choose a line on the body';
    }
    if (body.parts.length >= drawingLimits.parts) {
        return 'No room for more parts';
    }

    const root = part.points[0];
    const front = shell.surface(root.x, root.y);
    const back = shell.surface(root.x, root.y, true);
    const rear = back !== undefined && (front === undefined || Math.abs(back - root.z) < Math.abs(front - root.z));
    const depth = rear ? back : front;
    if (depth === undefined || Math.abs(depth - root.z) > part.radius) {
        return 'Choose a line that starts on the body';
    }
    const xs = body.outline.map((p) => p.x);
    const centre = (Math.min(...xs) + Math.max(...xs)) / 2;
    const match = computeMatchingRoot({ centre, rear }, part, shell);
    if (!match) {
        return 'No body on that side';
    }
    for (const existing of body.parts) {
        const start = existing.points[0];
        if (
            Math.hypot(match.x - start.x, match.y - start.y, match.z - start.z) <
                (part.widths?.[0] ?? part.radius) + (existing.widths?.[0] ?? existing.radius)
        ) {
            return 'That spot is already taken';
        }
    }
    const points = part.points.map(({ x, y, z }) => ({ x: match.x + (root.x - x), y, z: match.z + (z - root.z) }));
    if (points.some((p) => Math.max(Math.abs(p.x), Math.abs(p.y), Math.abs(p.z)) > drawingLimits.coordinate)) {
        return 'The match would be too far away';
    }
    return { ...part, id: 'mirror-preview', points };
}

interface Reflection {
    readonly centre: number;
    readonly rear: boolean;
}

function computeMatchingRoot({ centre, rear }: Reflection, part: Limb, shell: ClayBody): Point3 | undefined {
    const root = part.points[0];
    const reflected = 2 * centre - root.x;
    const direction = Math.sign(root.x - centre);
    // A hand-drawn edge may fall just short of the reflection. Stay within one brush radius.
    for (let step = 0; step <= 4; step++) {
        const x = reflected + direction * step * part.radius / 4;
        const depth = shell.surface(x, root.y, rear);
        if (depth !== undefined) {
            return { x, y: root.y, z: depth };
        }
    }
}
