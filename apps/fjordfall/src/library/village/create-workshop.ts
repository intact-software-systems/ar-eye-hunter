import type { FjordWorld, GroundPoint } from '../../world/fjord-world.ts';
import { findBuildingSite } from '../../world/release/find-spot.ts';
import { createVillageDrawing } from './village-drawing.ts';
import type { VillagePart } from './village-part.ts';

interface WorkshopPiece extends GroundPoint {
    readonly part: VillagePart;
    readonly turns?: number;
    readonly height?: number;
    readonly scale?: number;
}

// Metres from the centre of an eight-metre plot. The doorway faces spawn (+Z).
const workshop: readonly WorkshopPiece[] = [
    { part: 'Door', x: 0, z: -1.2 },
    { part: 'Wall', x: -2, z: -1.2 },
    { part: 'Window', x: 2, z: -1.2 },
    { part: 'Window', x: -2.8, z: -2.4, turns: 3 },
    { part: 'Wall', x: 2.8, z: -2.4, turns: 1 },
    { part: 'Wall', x: -2, z: -3.6, turns: 2 },
    { part: 'Window', x: 0, z: -3.6, turns: 2 },
    { part: 'Wall', x: 2, z: -3.6, turns: 2 },
    { part: 'Roof', x: 0, z: -1.6, height: 2.6 },
    { part: 'Roof', x: 0, z: -3.2, height: 2.6 },
    { part: 'Chimney', x: 0, z: -2.4, height: 4.8 },
    { part: 'Waterwheel', x: -2.4, z: -.68, scale: .7 },
    { part: 'Seat', x: 2, z: -.4 },
    { part: 'Lamp', x: 3.3, z: .85 },
    { part: 'Garden', x: -2.4, z: .8 },
    { part: 'Path', x: 0, z: -.36, scale: .8 },
    { part: 'Path', x: 0, z: .92, scale: .8 },
    { part: 'Path', x: 0, z: 2.2, scale: .8 }
];

export function createWorkshop(world: FjordWorld, nextId: () => string): FjordWorld | string {
    const site = findBuildingSite(world, { x: world.terrain ? 0 : 8, z: -4, width: 8, depth: 8, yaw: 0 });
    if (!site) {
        return 'Clear a flat 8 × 8 m plot on land near spawn or place individual village drawings.';
    }
    const pieces = workshop.map(({ part, x, z, ...placement }) => ({
        ...createVillageDrawing(world, part),
        ...placement,
        id: nextId(),
        x: site.x + x,
        z: site.z + z
    }));
    return { ...world, objects: [...world.objects, ...pieces] };
}
