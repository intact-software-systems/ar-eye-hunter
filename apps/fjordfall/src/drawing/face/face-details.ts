import type { FaceDesign } from '../../world/fjord-world.ts';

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

export function positionFeature(design: FaceDesign, name: FacialFeature, point: FeaturePosition) {
    const { positions, ...face } = design;
    const { [name]: previous, ...others } = positions ?? {};
    if (point.x || point.y) {
        return { ...face, positions: { ...others, [name]: point } };
    }
    return Object.keys(others).length ? { ...face, positions: others } : face;
}

export const eyeStyles = ['Eye', 'Pair', 'Lens', 'Lid'] as const;
export const eyeSettings = {
    gaze: ['Follow', 'Left', 'Right', 'Up', 'Down'],
    eyeDepth: ['Round', 'Flat', 'Raised'],
    highlight: ['Gleam', 'None', 'Twin']
} as const;
export type FacialFeature = keyof typeof faceDetails | 'leftEye' | 'rightEye';

export function changeEyeStyle(design: FaceDesign, style: FaceDesign['style']): FaceDesign {
    if (style === design.style) {
        return design;
    }
    const centered = positionFeature(positionFeature(design, 'leftEye', { x: 0, y: 0 }), 'rightEye', { x: 0, y: 0 });
    if (style === 'Lid') {
        const { gaze, eyeDepth, highlight, ...face } = centered;
        return { ...face, style };
    }
    return { ...centered, style };
}
