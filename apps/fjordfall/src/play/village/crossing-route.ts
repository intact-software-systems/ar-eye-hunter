import { terrainCell } from '../../terrain/voxel-world.ts';
import type { GroundPoint } from '../../world/fjord-world.ts';
import { projectedRadius } from '../../world/geometry/footprint.ts';
import type { PlaySpace } from '../physics/play-space.ts';
import { canAdvance } from '../physics/travel-clearance.ts';
import type { PlayObject } from '../play-object.ts';
import { markedRoad } from './marked-road.ts';

// Try a nearby level crossing only when water interrupts the straight walk.
// A route is advice. The usual movement sweep still checks each actual step.
export function crossingRoute(body: PlayObject, destination: GroundPoint, space: PlaySpace) {
    const { terrain } = space;
    const home = body.box;
    if (!terrain || body.routine?.place.movement === 'Swim') {
        return;
    }
    const floor = body.floor;
    const free = { ...space, floor, objects: space.objects.filter((other) => other !== body) };
    const span = Math.hypot(home.x - destination.x, home.z - destination.z);
    if (span > 48 || span < 1) {
        return;
    }
    const width = projectedRadius(home, 0) - .00001;
    const depth = projectedRadius(home, Math.PI / 2) - .00001;
    const bridge = space.objects.find((o) => o.item.id === 'lift-span' && !o.item.solid && !o.open && !o.broken);
    const supported = (x: number, z: number, waterOnly = false) => {
        for (let a = Math.floor(x - width); a <= x + width; a++) {
            for (let b = Math.floor(z - depth); b <= z + depth; b++) {
                const cell = terrainCell(terrain, { x: a, z: b, y: floor - 1 });
                if (cell === 'Water' || (!waterOnly && cell === 'Air')) {
                    if (
                        bridge && Math.abs(a + .5 - bridge.box.x) + .5 <= projectedRadius(bridge.box, 0) &&
                        Math.abs(b + .5 - bridge.box.z) + .5 <= projectedRadius(bridge.box, Math.PI / 2)
                    ) {
                        continue;
                    }
                    return false;
                }
            }
        }
        return true;
    };
    function clear(from: GroundPoint, to: GroundPoint) {
        const steps = Math.ceil(Math.hypot(to.x - from.x, to.z - from.z) * 4);
        for (let i = 1; i <= steps; i++) {
            const x = from.x + (to.x - from.x) * i / steps;
            const z = from.z + (to.z - from.z) * i / steps;
            if (!supported(x, z) || !canAdvance({ ...home, x, z }, body, free)) {
                return false;
            }
        }
        return true;
    }
    const road = markedRoad({ terrain, floor, home, destination, clear });
    if (road !== undefined) {
        return road;
    }
    for (let i = 0; i < span; i += .5) {
        if (
            !supported(home.x + (destination.x - home.x) * i / span, home.z + (destination.z - home.z) * i / span, true)
        ) {
            return findLane(home, destination, clear);
        }
    }
    return;
}

function findLane(home: GroundPoint, destination: GroundPoint, clear: (from: GroundPoint, to: GroundPoint) => boolean) {
    const vertical = Math.abs(home.z - destination.z) > Math.abs(home.x - destination.x);
    const across = vertical ? 'x' : 'z';
    const middle = Math.round((home[across] + destination[across]) / 2);
    for (let i = 0; i <= 24; i++) {
        const lane = middle + ((i % 2) ? 1 : -1) * Math.ceil(i / 2) * .5;
        const entry = { x: home.x, z: home.z, [across]: lane };
        const exit = { x: destination.x, z: destination.z, [across]: lane };
        if (clear(home, entry) && clear(entry, exit) && clear(exit, destination)) {
            return [entry, exit];
        }
    }
    return null;
}
