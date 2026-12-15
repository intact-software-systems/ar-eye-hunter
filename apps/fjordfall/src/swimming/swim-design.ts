import { adjacentCell } from '../drawing/extrusion.ts';
import type { SwimDesign } from '../world/fjord-world.ts';

export function validFinMount(design: SwimDesign | undefined, cells: Uint8Array) {
    if (!design?.fin) {
        return true;
    }
    const { face } = design.fin;
    const block = Math.floor(face / 6);
    return !!cells[block] && !cells[adjacentCell(block, face % 6)];
}
