import { archipelagoShore } from './archipelago-shore.ts';
import { createTerrain, type Terrain, type TerrainMaterial } from './landscapes.ts';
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
