import { Box2, Vector2 } from 'three';

import { outlineFrom, type Point } from '../creature/clay.ts';
import { assistedOutline } from '../creature/play/assist.ts';

export function softOutline(raw: readonly Point[], tolerance: number): Point[] | undefined {
    if (raw.length < 3 || raw.some(({ x, y }) => !Number.isFinite(x) || !Number.isFinite(y))) {
        return;
    }

    const path = raw.map(({ x, y }) => new Vector2(x, y));
    const distances = [0];
    for (let i = 1; i < path.length; i++) {
        distances.push(distances[i - 1] + path[i].distanceTo(path[i - 1]));
    }

    // Limit missing ink by stroke length so drawing slowly doesn't earn a larger join.
    const last = path.length - 1;
    const size = new Box2().setFromPoints(path).getSize(new Vector2());
    const maxGap = Math.max(size.x, size.y) * .45;
    const budget = Math.min(maxGap, Math.max(tolerance, distances[last] * .13));
    if (path[0].distanceTo(path[last]) > budget) {
        return;
    }
    const outline = assistedOutline(raw, budget);
    if (outline) {
        return outline;
    }

    // A densely sampled pen-down can put the crossing several segments past the first edge.
    for (let i = 1; i < last - 1 && distances[i] < budget; i++) {
        for (let j = last; j >= i + 3; j--) {
            const tails = distances[i] + (distances[last] - distances[j]);
            if (tails > budget) {
                break;
            }
            const seam = computeCrossing(path, i, j);
            if (seam && tails + seam.distanceTo(path[i]) + seam.distanceTo(path[j]) <= budget) {
                return outlineFrom([seam, ...raw.slice(i + 1, j), seam], 0);
            }
        }
    }
}

function computeCrossing(path: readonly Vector2[], i: number, j: number): Vector2 | undefined {
    const start = path[i];
    const end = path[j];
    const forward = path[i + 1].clone().sub(start);
    const backward = path[j - 1].clone().sub(end);
    const determinant = forward.cross(backward);
    if (!determinant) {
        return;
    }
    const gap = end.clone().sub(start);
    const alongStart = gap.cross(backward) / determinant;
    const alongEnd = gap.cross(forward) / determinant;
    if (alongStart >= 0 && alongStart <= 1 && alongEnd >= 0 && alongEnd <= 1) {
        return start.clone().addScaledVector(forward, alongStart);
    }
}
