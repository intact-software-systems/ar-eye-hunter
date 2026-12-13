export const landscapes = [
    'Fjordfall',
    'Archipelago',
    'Highlands',
    'Snowlands',
    'Grasslands',
    'Sky Islands',
    'Blank world'
] as const;
export const sizes = [256, 512, 1000, 2000] as const;
export const terrainMaterials = ['Grass', 'Rock', 'Sand', 'Snow', 'Road', 'Water', 'Wood', 'Leaves', 'Air'] as const;
export type TerrainMaterial = typeof terrainMaterials[number];
export interface Terrain {
    readonly landscape: typeof landscapes[number];
    readonly size: typeof sizes[number];
    readonly seed: number;
    readonly edits: Readonly<Record<string, TerrainMaterial>>;
    readonly night: boolean;
    readonly weather: 'Clear' | 'Rain' | 'Snow';
    readonly fog: number;
}
export function createTerrain(landscape: Terrain['landscape'], size: Terrain['size'], seed: number): Terrain {
    return { landscape, size, seed, edits: {}, night: false, weather: 'Clear', fog: 20 };
}
export function starterTerrain(name: Terrain['landscape']) {
    return createTerrain(name, 256, name === 'Fjordfall' ? 7 : 715);
}

export function baseLevel(world: Terrain, x: number, z: number) {
    const flat = Math.max(Math.abs(x), Math.abs(z - 5));
    if (flat <= 12) {
        return 0;
    }
    const blend = Math.min(1, (flat - 12) / 14);
    const field = Math.sin((x + world.seed) / 14) + Math.cos((z - world.seed) / 17) + Math.sin((x + z) / 8) * 0.3;
    switch (world.landscape) {
        case 'Blank world':
            return 0;
        case 'Fjordfall':
            return Math.floor(blend * (Math.min(27, Math.abs(x) * 0.68) - 6 + field * 3));
        case 'Archipelago':
            return Math.floor(blend * (field * 5 - 2));
        case 'Highlands':
            return Math.floor(blend * (12 + field * 6));
        case 'Snowlands':
            return Math.floor(blend * (7 + field * 5));
        case 'Grasslands':
            return Math.round(blend * field);
        case 'Sky Islands':
            return field > 0.4 || flat < 18 ? Math.round(blend * field * 5) : -256;
    }
}
