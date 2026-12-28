import type { PlayObject } from '../../play/play-object.ts';
import { groundLevel, terrainCell } from '../../terrain/voxel-world.ts';
import type { FjordWorld, GroundPoint } from '../../world/fjord-world.ts';

export function dry(world: FjordWorld, point: GroundPoint, y: number) {
    const terrain = world.terrain;
    if (!terrain) {
        return false;
    }
    const floor = groundLevel(terrain, point);
    return floor > -256 && Math.abs(y - floor) < .1 &&
        terrainCell(terrain, { x: Math.floor(point.x), y: floor - 1, z: Math.floor(point.z) }) !== 'Water';
}

export function follow(actor: PlayObject, point: GroundPoint, y: number) {
    actor.box = { ...actor.box, x: point.x, z: point.z };
    actor.altitude = y - actor.floor - actor.placementHeight;
}
