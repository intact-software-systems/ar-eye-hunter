import type { FaceDesign } from '../world/fjord-world.ts';

export const faceDetails = {
    brows: ['Soft', 'Bold', 'Wild'],
    nose: ['Button', 'Snout', 'Beak'],
    mouth: ['Smile', 'Fangs', 'Surprise']
} as const;

export const faceStepLimit = 10;

export interface FeaturePosition {
    readonly x: number;
    readonly y: number;
}

export function positionFeature(design: FaceDesign, name: keyof typeof faceDetails, point: FeaturePosition) {
    const { positions, ...face } = design;
    const { [name]: previous, ...others } = positions ?? {};
    if (point.x || point.y) {
        return { ...face, positions: { ...others, [name]: point } };
    }
    return Object.keys(others).length ? { ...face, positions: others } : face;
}
