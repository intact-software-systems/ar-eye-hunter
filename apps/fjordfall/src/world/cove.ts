import type { GroundPoint } from './fjord-world.ts';

export const COVE_GROUND = [
    { minX: -18, maxX: 18, minZ: -6, maxZ: 18 },
    { minX: -3, maxX: 3, minZ: -22, maxZ: -6 },
    { minX: -18, maxX: 18, minZ: -42, maxZ: -22 }
] as const;

export const SPAWN = { x: 0, z: 10 } as const;

export const WORKSHOP_ISLAND = { x: -13, width: 12 } as const;
export const BRIDGE_PIER = { offset: 0.32, width: 0.95 } as const;

export const coveWaterLevel = -3.41;

// The channel lies between the two banks. Reserve the flower ledges, bridge piers and workshop cliff.
export function coveWaterDepth(point: GroundPoint, halfWidth: number, halfDepth: number) {
    const [near, bridge, far] = COVE_GROUND;
    const left = point.x - halfWidth;
    const right = point.x + halfWidth;
    const byWorkshop = left >= WORKSHOP_ISLAND.x + WORKSHOP_ISLAND.width / 2 &&
        right <= bridge.minX - BRIDGE_PIER.width;
    const openChannel = left >= bridge.maxX + BRIDGE_PIER.width && right <= near.maxX;
    const betweenBanks = point.z - halfDepth >= far.maxZ + 2 && point.z + halfDepth <= near.minZ - 2;
    return (byWorkshop || openChannel) && betweenBanks ? 8 : 0;
}
