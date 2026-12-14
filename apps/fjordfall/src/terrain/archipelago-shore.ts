import { baseLevel, type Terrain, type TerrainMaterial } from './landscapes.ts';

export function pine(edits: Record<string, TerrainMaterial>, spot: { x: number; z: number; base: number; }) {
    const { x, z, base } = spot;
    edits[[x, base, z].join(',')] = 'Wood';
    edits[[x, base + 1, z].join(',')] = 'Wood';
    for (const [layer, radius] of [2, 1, 2, 1, 0].entries()) {
        const y = 2 + layer;
        for (let dx = -radius; dx <= radius; dx++) {
            for (let dz = -radius; dz <= radius; dz++) {
                if (Math.abs(dx) + Math.abs(dz) <= radius + 1) {
                    edits[[x + dx, base + y, z + dz].join(',')] = 'Leaves';
                }
            }
        }
    }
}

function cabin(edits: Record<string, TerrainMaterial>) {
    for (let z = 12; z <= 16; z++) {
        for (let x = 6; x <= 12; x++) {
            edits[[x, -1, z].join(',')] = 'Road';
        }
        for (let y = 0; y < 3; y++) {
            edits[[6, y, z].join(',')] = 'Wood';
            edits[[12, y, z].join(',')] = 'Wood';
        }
    }
    // Front door, windows and gable, drawn from the floor up.
    const front = ['### ###', '# # # #', '#######', ' ##### ', '  ###  ', '   #   '];
    for (const [y, row] of front.entries()) {
        for (let i = 0; i < row.length; i++) {
            if (row[i] === '#') {
                edits[[6 + i, y, 16].join(',')] = 'Wood';
            }
            if (y < 3 || row[i] === '#') {
                edits[[6 + i, y, 12].join(',')] = 'Wood';
            }
        }
    }
    for (let x = 5; x <= 13; x++) {
        const roof = 6 - Math.abs(x - 9);
        for (let z = 11; z <= 17; z++) {
            edits[[x, roof, z].join(',')] = 'Rock';
        }
    }
    for (let y = 4; y <= 7; y++) {
        edits[[7, y, 13].join(',')] = 'Rock';
    }
}

export function archipelagoShore(terrain: Terrain) {
    const edits: Record<string, TerrainMaterial> = {};
    for (let x = 13; x <= 21; x++) {
        for (let z = 37; z <= 38; z++) {
            edits[[x, -1, z].join(',')] = 'Wood';
        }
    }
    cabin(edits);
    pine(edits, { x: 3, z: 14, base: 0 });
    pine(edits, { x: 5, z: 8, base: 0 });
    pine(edits, { x: 12, z: 7, base: 0 });
    rockyIslet(terrain, edits);
    return edits;
}

function rockyIslet(terrain: Terrain, edits: Record<string, TerrainMaterial>) {
    for (let x = 16; x <= 26; x++) {
        for (let z = 7; z <= 17; z++) {
            const distance = Math.hypot(x - 21, z - 12);
            if (distance > 5) {
                continue;
            }
            const top = Math.floor((5 - distance) * .75);
            for (let y = baseLevel(terrain, x, z); y <= top; y++) {
                edits[[x, y, z].join(',')] = y === top ? 'Grass' : 'Rock';
            }
        }
    }
    pine(edits, { x: 20, z: 13, base: 3 });
    pine(edits, { x: 24, z: 12, base: 2 });
}
