import type { Participant } from '../play/participant.ts';
import type { PlaySpace } from '../play/physics/play-space.ts';
import type { PlayObject } from '../play/play-object.ts';
import { onGround, overlaps, type Footprint } from '../world/geometry/footprint.ts';
import { inside, supportAt, terrainCell } from './voxel-world.ts';

export interface VehicleTravel {
    readonly diving?: boolean;
    readonly altitude: number;
    readonly height: number;
    readonly bottom?: number;
    readonly afloat?: boolean;
}

export function supportedTravel(body: Footprint, space: PlaySpace, travel: VehicleTravel | false) {
    if (!travel && onRainbowBridge(body, space)) {
        return true;
    }
    if (space.terrain) {
        if (!inside(space.terrain, body.x, body.z)) {
            return false;
        }
        if (travel && travel.altitude >= .1) {
            return true;
        }
        const floor = supportAt({
            world: space.terrain,
            point: body,
            feet: space.floor ?? 0,
            diving: travel ? travel.diving : space.diving
        });
        if (!travel && space.walkingFrom && onRainbowBridge(space.walkingFrom, space)) {
            return floor !== undefined && floor >= (space.floor ?? 0);
        }
        return floor !== undefined;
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
    const floor = terrain ? supportAt({ world: terrain, point: box, feet: driver.floor, diving: driver.submarine }) : 0;
    if (floor === undefined) {
        return false;
    }
    if (driver.submarine) {
        const top = Math.floor(floor + driver.placementHeight + driver.bounds.height);
        return !!terrain && terrainCell(terrain, { x: Math.floor(box.x), z: Math.floor(box.z), y: top }) === 'Water';
    }
    const water = terrain
        ? terrainCell(terrain, { x: Math.floor(box.x), z: Math.floor(box.z), y: floor - 1 }) === 'Water'
        : !onGround(box);
    const enabled = driver.item.abilities?.enabled;
    if (water) {
        const bridge = space.objects.find((o) =>
            o.item.id === 'lift-span' && !o.item.solid && !o.broken && overlaps(box, o.box)
        );
        if (bridge) {
            return bridge.open ===
                (driver.item.id === 'mail-boat' && driver.item.behavior?.kind === 'Carry' ||
                    driver.item.abilities?.enabled.includes('Float') === true);
        }
        return driver.routine?.place.movement === 'Swim' || driver.material === 'Wood' || enabled?.includes('Float');
    }
    return !enabled || enabled.includes('Drive') || !enabled.some((name) => name === 'Fly' || name === 'Float');
}

export function computeWalkingSpeed(player: Participant, motion: Participant.Motion | undefined) {
    const walking = 4;
    if (!motion?.soloFreePlay || player.altitude || player.held) {
        return walking;
    }
    const { space } = motion;
    const terrain = space.terrain;
    if (
        terrain?.season !== 'Winter' || !terrain.iceWalking || space.diving || onRainbowBridge(player.pedestrian, space)
    ) {
        return walking;
    }
    const { x, z } = player.pedestrian;
    const underfoot = terrainCell(terrain, { x: Math.floor(x), z: Math.floor(z), y: player.floor - 1 });
    return underfoot === 'Water' ? 6 : walking;
}

export function onRainbowBridge(body: Footprint, space: PlaySpace) {
    const bridge = space.rainbowBridge;
    if (!bridge || space.diving || (space.floor ?? 0) !== bridge.floor) {
        return false;
    }
    const { start, end, width } = bridge;
    const along = start.x === end.x ? 'z' : 'x';
    const across = along === 'z' ? 'x' : 'z';
    return body[along] >= Math.min(start[along], end[along]) &&
        body[along] <= Math.max(start[along], end[along]) &&
        Math.abs(body[across] - start[across]) <= width / 2;
}
