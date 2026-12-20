import { type TerrainMaterial } from '../landscapes.ts';
import { type Cell } from '../voxel-world.ts';
import { type Room } from './room-plan.ts';
import { stairs } from './stairs.ts';

export function walls(room: Room, front: TerrainMaterial[][], site: Cell) {
    const edits: Record<string, TerrainMaterial> = {};
    const height = front.length;
    for (let i = 0; i < room.width; i++) {
        const x = site.x + i - room.width / 2;
        for (let depth = 0; depth <= 6; depth++) {
            const z = site.z - depth;
            edits[[x, site.y - 1, z].join(',')] = 'Wood';
            for (let y = 0; y < height; y++) {
                const side = i === 0 || i === room.width - 1;
                const window = room.windows && depth >= 2 && depth <= 4 && (y === 1 || y === 2);
                const panel = window ? room.panes[(2 - y) * 3 + depth - 2] : 'Wood';
                const eaves = y === height - 1 && (depth === 1 || depth === 5);
                const material = depth === 0 ? front[y][i] : side ? panel : depth === 6 || eaves ? 'Wood' : 'Air';
                if (material !== 'Air' || room.style === 'Cellar') {
                    edits[[x, site.y + y, z].join(',')] = material;
                }
            }
        }
    }
    if (room.style === 'Castle') {
        for (const x of [site.x - room.width / 2, site.x + room.width / 2 - 1]) {
            for (const z of [site.z, site.z - 6]) {
                for (let y = 0; y < height + 2; y++) {
                    edits[[x, site.y + y, z].join(',')] = 'Rock';
                }
            }
        }
    }
    if (room.style === 'Treehouse' || room.style === 'Cellar') {
        stairs({ room, site, edits });
    }
    return edits;
}
