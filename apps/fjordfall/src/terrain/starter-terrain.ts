import { createSeededRandom } from '@shared/random/create-seeded-random.ts';
import { archipelagoShore, pine } from './archipelago-shore.ts';
import { baseLevel, createTerrain, type Generation, type Terrain, type TerrainMaterial } from './landscapes.ts';
export function starterTerrain(name: Terrain['landscape']) {
    const terrain = createTerrain(name, 256, name === 'Fjordfall' ? 7 : 715);
    return name === 'Archipelago' ? { ...terrain, edits: archipelagoShore(terrain) } : terrain;
}

export function swimStarter(name: Terrain['landscape']): Terrain {
    const terrain = starterTerrain(name);
    if (name !== 'Sky Islands') {
        return terrain;
    }
    // Leave two layers of rock below the pond and a dry bank before spawn at z=9.
    const edits: Record<string, TerrainMaterial> = {};
    for (let x = -10; x <= 10; x++) {
        for (let z = -7; z <= 7; z++) {
            if (Math.abs(x) + Math.abs(z) > 14) {
                continue;
            }
            for (let y = -4; y < 0; y++) {
                edits[[x, y, z].join(',')] = 'Water';
            }
        }
    }
    return { ...terrain, edits };
}

export function designTerrain(template: Terrain & { readonly generation: Generation; }): Terrain {
    const edits: Record<string, TerrainMaterial> = {};
    const random = createSeededRandom(template.seed);
    // Spend half the tree budget near the start and spread the rest across the map.
    const planted = new Set<string>();
    for (let i = 0; i < template.generation.vegetation * 3; i++) {
        const extent = i % 2 === 0 ? 48 : template.size / 2 - 3;
        const x = Math.floor((2 * random() - 1) * extent);
        const z = Math.floor((2 * random() - 1) * extent);
        const plot = [Math.floor(x / 6), Math.floor(z / 6)].join(',');
        if (Math.hypot(x, z - 8) < 9 || planted.has(plot)) {
            continue;
        }
        const base = baseLevel(template, x, z);
        if (base < 0) {
            continue;
        }
        planted.add(plot);
        pine(edits, { x, z, base });
    }
    return { ...template, edits };
}
