import type { Terrain } from '../../terrain/landscapes.ts';
import { groundLevel, terrainCell } from '../../terrain/voxel-world.ts';
import type {
    FjordWorld,
    GroundPoint,
    WorldObject
} from '../../world/fjord-world.ts';
import { computeFootprint, onGround } from '../../world/geometry/footprint.ts';
import { materialFor } from '../physics/material-physics.ts';
import type { RoutineStop } from './companion-routine.ts';
import type { CompanionMovement } from './travelling-companion.ts';

// Only propose destinations. The normal collision sweep still owns every step there.
export function chooseCorner(world: FjordWorld, home: WorldObject, movement: CompanionMovement) {
    const { terrain } = world;
    const flying = movement === 'Fly';
    const bounds = computeFootprint(home);
    const attractors = world.objects.filter((item) =>
        movement === 'Swim'
            ? item.abilities?.enabled.includes('Float')
            : flying
            ? item.id !== home.id && materialFor(item) === 'Metal'
            : item.name === 'Bed' ||
                (terrain?.night && (item.name === 'Window' || item.abilities?.enabled.includes('Light up')))
    );
    let best = -Infinity;
    let spot: GroundPoint | undefined;
    for (const distance of [2, 3, 4, 5, 6]) {
        for (let turn = 0; turn < 8; turn++) {
            const x = home.x + Math.round(distance * Math.cos(turn * Math.PI / 4));
            const z = home.z + Math.round(distance * Math.sin(turn * Math.PI / 4));
            const y = terrain ? groundLevel(terrain, { x, z }) : 0;
            const water = terrain && terrainCell(terrain, { x: Math.floor(x), y: y - 1, z: Math.floor(z) }) === 'Water';
            if (
                y <= -256 || (!terrain && !onGround({ ...bounds, x, z })) || !!water !== (movement === 'Swim') ||
                world.objects.some((item) => Math.hypot(item.x - x, item.z - z) < 1.5)
            ) {
                continue;
            }
            const landmark = attractors.some((item) => Math.hypot(item.x - x, item.z - z) < 3);
            const shade = movement === 'Ground' && terrain && !terrain.night &&
                [[-1, 0], [1, 0], [0, 1], [0, -1]].some(([dx, dz]) =>
                    terrainCell(terrain, { x: Math.floor(x) + dx, y: y + 1, z: Math.floor(z) + dz }) === 'Leaves'
                );
            const ordinary = flying ? y - distance / 10 : -distance;
            const score = landmark || shade ? 10 - distance : ordinary;
            if (score > best) {
                spot = { x, z };
                best = score;
            }
        }
    }
    return spot;
}

export function outingMood(
    terrain: Terrain | undefined,
    place: Pick<RoutineStop, 'post' | 'personality'>,
    seconds: number
) {
    if (!terrain || place.post || !place.personality) {
        return;
    }
    const rain = terrain.weather === 'Rain' || terrain.weather === 'Snow' ||
        (terrain.weather === 'Showers' && seconds % 24 < 6);
    if (rain) {
        return place.personality === 'Playful' ? 'Explore' : place.personality === 'Brave' ? undefined : 'Shelter';
    }
    if (terrain.dayCycleMinutes && terrain.season !== 'Summer' && place.personality !== 'Playful') {
        const phase = (seconds / (terrain.dayCycleMinutes * 60) + (terrain.night ? .5 : 0)) % 1;
        if (phase > .22 && phase < .28) {
            return 'Sunset';
        }
    }
}
