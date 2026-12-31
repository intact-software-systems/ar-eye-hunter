import type { Shore, Spot } from './shore.ts';
export const jetty: Spot = { x: 0, z: 3.95 };
export function atJetty(point: Spot) {
    return point.x === jetty.x && point.z === jetty.z;
}
function distance(a: Spot, b: Spot) {
    return Math.hypot(b.x - a.x, b.z - a.z);
}
function clear(shore: Shore, a: Spot, b: Spot) {
    const n = Math.ceil(distance(a, b) * 25);
    for (let i = 1; i < n; i++) {
        if (!shore.contains({ x: a.x + (b.x - a.x) * i / n, z: a.z + (b.z - a.z) * i / n })) {
            return false;
        }
    }
    return true;
}

function across(shore: Shore, start: Spot, end: Spot): Spot[] {
    if (clear(shore, start, end)) {
        return [end];
    }
    // Follow visible corners around inlets. Only the jetty crossing has a bridge.
    const queue = [{ spot: start, path: [] as Spot[] }];
    const remaining = new Set(shore.rim);
    for (const { spot, path } of queue) {
        for (const point of remaining) {
            if (!clear(shore, spot, point)) {
                continue;
            }
            remaining.delete(point);
            if (clear(shore, point, end)) {
                return [...path, point, end];
            }
            queue.push({ spot: point, path: [...path, point] });
        }
    }
    return [];
}

export function walk(shore: Shore, start: Spot, end: Spot) {
    if (distance(end, jetty) < .85) {
        if (!shore.contains(start)) {
            return [];
        }
        const steps = across(shore, start, shore.center);
        return steps.length ? [...steps, jetty] : [];
    }
    if (!shore.contains(end)) {
        return [];
    }
    if (!shore.contains(start)) {
        return [shore.center, ...across(shore, shore.center, end)];
    }
    return across(shore, start, end);
}
