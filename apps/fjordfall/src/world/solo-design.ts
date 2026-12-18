import type { FjordWorld } from './fjord-world.ts';

export const soloDesignNotice =
    'Turn joints, faces, wings, wheels, legs and swim designs are solo only. Export a file to share this copy.';

export function hasSoloDesign(world: FjordWorld) {
    return world.objects.some((item) =>
        item.faceDesign !== undefined || item.swimDesign !== undefined || item.travelDesign !== undefined ||
        item.parts?.some((part) => part.ability === 'Follow turns')
    );
}
