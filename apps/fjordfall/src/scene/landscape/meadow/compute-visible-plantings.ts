import type { GroundPoint } from '../../../world/fjord-world.ts';
import type { Plant, Planting } from './compute-meadow.ts';

interface PlantView {
    readonly kind: Plant;
    readonly center: GroundPoint;
    readonly level: number;
    readonly range: number;
    readonly patches: Iterable<Record<Plant, Planting[]>>;
}

export function computeVisiblePlantings({ kind, center, level, range, patches }: PlantView) {
    const roots: Planting[] = [];
    const minimumScale = !level && kind !== 'Pine' ? .91 : 0;
    for (const beds of patches) {
        for (const root of beds[kind]) {
            if (root.scale >= minimumScale && (root.x - center.x) ** 2 + (root.z - center.z) ** 2 < range ** 2) {
                roots.push(root);
            }
        }
    }
    return roots;
}
