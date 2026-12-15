import { adjacentCell } from '../drawing/extrusion.ts';
import type { FjordWorld, SwimDesign } from '../world/fjord-world.ts';

export const soloSwimNotice = 'Swim designs are solo only. Export a file to share this copy.';

export function hasSwimDesign(world: FjordWorld) {
    return world.objects.some((item) => item.swimDesign !== undefined);
}

export function validFinMount(design: SwimDesign | undefined, cells: Uint8Array) {
    if (!design?.fin) {
        return true;
    }
    const { face } = design.fin;
    const block = Math.floor(face / 6);
    return !!cells[block] && !cells[adjacentCell(block, face % 6)];
}
