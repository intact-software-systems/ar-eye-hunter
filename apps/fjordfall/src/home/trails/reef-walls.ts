import type { TerrainMaterial } from '../../terrain/landscapes.ts';

export function reefWalls(edits: Record<string, TerrainMaterial>) {
    // Leave the central swim lanes clear at all depths, including the
    // turning circle of a 64-block drawing.
    for (const x of [-5, 4]) {
        for (const z of [-5, -3, 0, 2, 4]) {
            const tip = z % 2 === 0 ? -3 : -2;
            for (let y = -6; y <= tip; y++) {
                edits[[x, y, z].join(',')] = y === tip ? 'Sand' : y < -4 ? 'Rock' : 'Leaves';
            }
            edits[[x, tip - 1, z + 1].join(',')] = 'Leaves';
            edits[[x, tip, z + 1].join(',')] = 'Snow';
        }
    }
}
