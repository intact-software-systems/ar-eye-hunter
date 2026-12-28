import type { Terrain } from '../../terrain/landscapes.ts';
import type { GroundPoint } from '../../world/fjord-world.ts';

interface Waypoint extends GroundPoint {
    readonly previous?: Waypoint;
}
interface MarkedTrip {
    readonly terrain: Terrain;
    readonly floor: number;
    readonly home: GroundPoint;
    readonly destination: GroundPoint;
    readonly clear: (from: GroundPoint, to: GroundPoint) => boolean;
}

// Both ends must opt into the marked network. An interrupted route waits for repairs.
export function markedRoad({ terrain, floor, home, destination, clear }: MarkedTrip) {
    const key = (point: GroundPoint) => [Math.floor(point.x), floor - 1, Math.floor(point.z)].join(',');
    const start = key(home);
    const end = key(destination);
    if (start === end || terrain.edits[start] !== 'Road' || terrain.edits[end] !== 'Road') {
        return;
    }
    const first = { x: Math.floor(home.x) + .5, z: Math.floor(home.z) + .5 };
    if (!clear(home, first)) {
        return null;
    }
    const queue: Waypoint[] = [first];
    const seen = new Set([start]);
    for (let i = 0; i < queue.length && i < 512; i++) {
        const point = queue[i];
        if (key(point) === end && clear(point, destination)) {
            const road: GroundPoint[] = [];
            for (let step: Waypoint | undefined = point; step; step = step.previous) {
                road.push({ x: step.x, z: step.z });
            }
            return road.reverse();
        }
        for (const [x, z] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const next = { x: point.x + x, z: point.z + z, previous: point };
            const cell = key(next);
            if (!seen.has(cell) && terrain.edits[cell] === 'Road' && clear(point, next)) {
                seen.add(cell);
                queue.push(next);
            }
        }
    }
    return null;
}
