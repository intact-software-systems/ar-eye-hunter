import { type TerrainMaterial } from '../landscapes.ts';
import { type Cell } from '../voxel-world.ts';
import { type Room } from './room-plan.ts';

interface Stair {
    readonly room: Room;
    readonly site: Cell;
    readonly edits: Record<string, TerrainMaterial>;
}

export function approachLength(room: Room) {
    return room.approach === 'Ramp' ? 6 : 3;
}

export function stairs({ room, site, edits }: Stair) {
    const raised = room.style === 'Treehouse';
    const length = approachLength(room);
    for (let i = -room.width / 2; i < room.width / 2; i++) {
        const x = site.x + i;
        if (raised && (i === -room.width / 2 || i === room.width / 2 - 1)) {
            for (let y = 1; y <= 3; y++) {
                edits[[x, site.y - y, site.z - 3].join(',')] = 'Wood';
            }
            edits[[x, site.y + 3, site.z - 3].join(',')] = 'Leaves';
        }
        for (let run = 0; run < length; run++) {
            const step = Math.floor(run * 3 / length);
            const z = site.z + 1 + run;
            const level = site.y + (raised ? -step : step);
            for (let y = level; y < site.y + 3 && !raised; y++) {
                edits[[x, y, z].join(',')] = 'Air';
            }
            edits[[x, level - 1, z].join(',')] = room.style === 'Treehouse' ? 'Wood' : 'Rock';
        }
    }
}
