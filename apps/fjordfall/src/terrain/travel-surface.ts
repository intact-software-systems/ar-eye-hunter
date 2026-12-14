import type { PlayObject, PlaySpace } from '../play/play-space.ts';
import { onGround, type Footprint } from '../world/footprint.ts';
import { inside, supportAt, terrainCell } from './voxel-world.ts';

export interface VehicleTravel {
    readonly diving?: boolean;
    readonly altitude: number;
    readonly height: number;
    readonly bottom?: number;
    readonly afloat?: boolean;
}

export function supportedTravel(body: Footprint, space: PlaySpace, travel: VehicleTravel | false) {
    if (space.terrain) {
        if (!inside(space.terrain, body.x, body.z)) {
            return false;
        }
        if (travel && travel.altitude >= .1) {
            return true;
        }
        return supportAt({
            world: space.terrain,
            point: body,
            feet: space.floor ?? 0,
            diving: travel ? travel.diving : space.diving
        }) !== undefined;
    }
    if (travel && (travel.afloat || travel.altitude >= .1)) {
        return true;
    }
    return onGround(body);
}

export function surfaceAllows(driver: PlayObject, box: Footprint, space: PlaySpace) {
    if (driver.altitude >= 0.1) {
        return true;
    }
    const terrain = space.terrain;
    const floor = terrain ? supportAt({ world: terrain, point: box, feet: driver.floor }) : 0;
    if (floor === undefined) {
        return false;
    }
    const water = terrain
        ? terrainCell(terrain, { x: Math.floor(box.x), z: Math.floor(box.z), y: floor - 1 }) === 'Water'
        : !onGround(box);
    const enabled = driver.item.abilities?.enabled;
    if (water) {
        return driver.material === 'Wood' || enabled?.includes('Float');
    }
    return !enabled || enabled.includes('Drive') || !enabled.some((name) => name === 'Fly' || name === 'Float');
}
