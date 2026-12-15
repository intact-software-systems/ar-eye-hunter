import type { FjordWorld } from './fjord-world.ts';

export const soloDesignNotice = 'Wings, wheels and swim designs are solo only. Export a file to share this copy.';

export function hasSoloDesign(world: FjordWorld) {
    return world.objects.some((item) => item.swimDesign !== undefined || item.travelDesign !== undefined);
}
