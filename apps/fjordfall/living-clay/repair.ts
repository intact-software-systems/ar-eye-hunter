import type { Point } from '../creature/clay.ts';
import { Creation } from './creation.ts';

// Each half of the convex hull follows only outward turns.
function chain(points: Point[]) {
    const edge: Point[] = [];
    for (const p of points) {
        while (edge.length >= 2) {
            const a = edge[edge.length - 2], b = edge[edge.length - 1];
            if ((b.x - a.x) * (p.y - a.y) > (b.y - a.y) * (p.x - a.x)) {
                break;
            }
            edge.pop();
        }
        edge.push(p);
    }
    edge.pop();
    return edge;
}

export function outerShape(stroke: readonly Point[]) {
    if (stroke.length < 3 || stroke.length > 512) {
        return;
    }
    const sorted = [...stroke].sort((a, b) => a.x - b.x || a.y - b.y);
    const hull = [...chain(sorted), ...chain(sorted.reverse())];
    if (hull.length < 3) {
        return;
    }
    return Creation.draw([...hull, hull[0]]);
}
