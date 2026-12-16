import { mappedLevel, type WorldMap } from './map/world-map.ts';

export const seasons = ['Spring', 'Summer', 'Autumn', 'Winter'] as const;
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
export const weatherChoices = ['Clear', 'Rain', 'Snow', 'Showers', 'Falling stars'] as const;
export const climates = ['Mild', 'Polar', 'Dry'] as const;
export interface Generation {
    readonly map?: WorldMap;
    readonly mountains: number;
    readonly water: number;
    readonly islands: number;
    readonly vegetation: number;
    readonly climate: typeof climates[number];
}
export const dayLengths = [2, 10, 30] as const;
export interface Terrain {
    readonly season?: typeof seasons[number];
    readonly iceWalking?: boolean;
    readonly dayCycleMinutes?: typeof dayLengths[number];
    readonly generation?: Generation;
    readonly landscape: typeof landscapes[number];
    readonly size: typeof sizes[number];
    readonly seed: number;
    readonly edits: Readonly<Record<string, TerrainMaterial>>;
    readonly night: boolean;
    readonly weather: typeof weatherChoices[number];
    readonly fog: number;
}
export function createTerrain(landscape: Terrain['landscape'], size: Terrain['size'], seed: number): Terrain {
    return { landscape, size, seed, edits: {}, night: false, weather: 'Clear', fog: 20 };
}
export function baseLevel(world: Terrain, x: number, z: number) {
    const flat = world.generation ? Math.sqrt(x * x + (z - 10) * (z - 10)) : Math.max(Math.abs(x), Math.abs(z - 5));
    const clearing = world.generation ? 6 : 12;
    if (flat <= clearing) {
        return 0;
    }
    const blend = Math.min(1, (flat - clearing) / 14);
    const original = landscapeHeight({ world, x, z, flat, blend });
    return world.generation?.map ? mappedLevel({ world, x, z, original }) : original;
}
interface LandscapeHeightInput {
    readonly world: Terrain;
    readonly x: number;
    readonly z: number;
    readonly flat: number;
    readonly blend: number;
}
function landscapeHeight({ world, x, z, flat, blend }: LandscapeHeightInput) {
    const settings = world.generation;
    if (settings) {
        const frequency = .5 + settings.islands / 100;
        x *= frequency;
        z *= frequency;
    }
    const field = Math.sin((x + world.seed) / 14) + Math.cos((z - world.seed) / 17) + Math.sin((x + z) / 8) * 0.3;
    const relief = settings ? settings.mountains / 50 : 1;
    const sea = settings ? (settings.water - 50) / 5 : 0;
    switch (world.landscape) {
        case 'Blank world':
            return 0;
        case 'Fjordfall':
            return Math.floor(blend * ((Math.min(27, Math.abs(x) * 0.68) - 6 + field * 3) * relief - sea));
        case 'Archipelago':
            return Math.floor(blend * (field * 5 * relief - 2 - sea));
        case 'Highlands':
            return Math.floor(blend * ((12 + field * 6) * relief - sea));
        case 'Snowlands':
            return Math.floor(blend * ((7 + field * 5) * relief - sea));
        case 'Grasslands':
            return Math.round(blend * (field * relief - sea));
        case 'Sky Islands':
            return field > 0.4 + sea / 8 || flat < 18 ? Math.round(blend * field * 5 * relief) : -256;
    }
}
