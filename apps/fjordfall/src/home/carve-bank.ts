import { pine } from '../terrain/archipelago-shore.ts';
import { type TerrainMaterial } from '../terrain/landscapes.ts';

export function carveBank(edits: Record<string, TerrainMaterial>) {
    // The dry path straddles x = 0, turning right beneath the overhang.
    for (let z = -11; z <= -7; z++) {
        for (let x = -8; x <= 10; x++) {
            const ridge = x >= 1 && x <= 3 ? 4 : 5 - Math.floor(Math.abs(x - 1) / 2) + Math.round(Math.sin(x - z));
            for (let y = -1; y <= ridge; y++) {
                if (z > -11 && x >= -1 && x <= 3 && y >= 0 && y < 3) {
                    edits[[x, y, z].join(',')] = 'Air';
                    continue;
                }
                edits[[x, y, z].join(',')] = y === ridge ? 'Grass' : 'Rock';
            }
        }
    }
    for (let z = -6; z <= 17; z++) {
        const bank = 1 + Math.round(.55 - .55 * Math.cos((z + 2) / 2));
        for (let x = bank; x < bank + 3; x++) {
            edits[[x, -1, z].join(',')] = 'Water';
        }
        if (z < 9) {
            edits[[z % 4 === 0 || z % 4 === 1 ? -1 : 0, -1, z].join(',')] = 'Road';
        }
        if (z % 3 === 0) {
            edits[[bank + 3, 0, z].join(',')] = 'Grass';
        }
    }
    for (let x = 1; x <= 3; x++) {
        for (let y = 0; y <= 5; y++) {
            edits[[x, y, -6].join(',')] = 'Water';
        }
        for (let z = -11; z <= -7; z++) {
            edits[[x, 5, z].join(',')] = 'Water';
        }
    }
    for (
        const [x, z, base] of [[-4, -5, 2], [-10, 9, 0], [5, -4, 0], [9, -6, 1], [7, 11, 1], [-6, 10, 0], [-10, 1, 3]]
    ) {
        for (let y = 0; y < base; y++) {
            edits[[x, y, z].join(',')] = 'Wood';
        }
        pine(edits, { x, z, base });
    }
}
