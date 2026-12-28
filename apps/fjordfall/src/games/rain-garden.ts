import { starter } from '../drawing/guide/starters.ts';
import type { SoloFrame } from '../play/solo-play.ts';
import type { Daylight } from '../scene/landscape/daylight.ts';
import { baseLevel, type Terrain, type TerrainMaterial } from '../terrain/landscapes.ts';
import { terrainCell } from '../terrain/voxel-world.ts';
import { createObject, type FjordWorld, type WorldObject } from '../world/fjord-world.ts';

export const rainBloom = { id: 'rain-bloom', x: -11, z: -15 } as const;

export function rainGarden(world: FjordWorld): FjordWorld {
    const terrain = world.terrain!;
    const edits: Record<string, TerrainMaterial> = { ...terrain.edits };
    for (let x = rainBloom.x - 1; x < -3; x++) {
        for (let z = rainBloom.z - 1; z <= rainBloom.z + 1; z++) {
            const channel = x >= rainBloom.x && x < rainBloom.x + 3 && z === rainBloom.z + 1;
            edits[[x, -1, z].join(',')] = channel ? 'Sand' : 'Grass';
            for (let y = 0; y < baseLevel(terrain, x, z); y++) {
                edits[[x, y, z].join(',')] = 'Air';
            }
        }
    }
    for (let y = 0; y < 3; y++) {
        edits[[-10, y, -17].join(',')] = 'Wood';
    }
    edits['-10,2,-16'] = 'Leaves';
    edits['-10,3,-17'] = 'Leaves';
    const flower: WorldObject = {
        ...createObject(world, rainBloom.id, { x: rainBloom.x, z: rainBloom.z }),
        name: 'Rain lily',
        scale: .55,
        sketch: { ...starter(['  RRR  ', 'RRRYRRR', 'RYYYRRR', ' RRRRR ', '  RRR  ']), depth: 4 },
        turns: 1,
        solid: false
    };
    const cloud: WorldObject = {
        ...createObject(world, 'rain-cloud', { x: -7.4, z: -13.68 }),
        name: 'Rain cloud',
        sketch: {
            ...starter(['    WWW', '   WWWWW', ' WWWWWWWW', 'WWWWWWWWWW', ' BBBBBBBB', '  B B B', '  B B B']),
            depth: 4
        },
        height: 1,
        scale: .5,
        turns: 1,
        solid: false,
        worldEffect: 'Rain'
    };
    return { ...world, terrain: { ...terrain, weather: 'Showers', edits }, objects: [...world.objects, flower, cloud] };
}

// A player can water the lily with any drawing that makes rain.
export function gardenInRain(frame: Pick<SoloFrame, 'poses' | 'effect'>, precipitation: Daylight['precipitation']) {
    if (precipitation === 'Rain') {
        return true;
    }
    const { effect } = frame;
    if (effect?.kind !== 'Rain') {
        return false;
    }
    const cloud = frame.poses.find((pose) => pose.id === effect.source);
    return !!cloud && Math.hypot(cloud.x - rainBloom.x, cloud.z - rainBloom.z) <= effect.radius;
}

// Water reaches the roots through a short surface channel on the sunny side.
export function irrigatedGarden(terrain: Terrain) {
    for (let x = rainBloom.x; x < rainBloom.x + 3; x++) {
        const z = rainBloom.z + 1;
        if (terrainCell(terrain, { x, z, y: -1 }) !== 'Water' || terrainCell(terrain, { x, z, y: 0 }) !== 'Air') {
            return false;
        }
    }
    return true;
}
