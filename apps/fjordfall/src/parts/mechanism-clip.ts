import {
    restPose,
    type AnimationClip,
    type Axis,
    type Triple
} from './animation/animation.ts';

interface Rotation {
    readonly axis: Axis;
    readonly backwards: boolean;
}
type Mechanism =
    & Rotation
    & ({ readonly kind: 'Hinge'; readonly degrees: number; } | { readonly kind: 'Motor'; readonly rpm: number; });

export function mechanismClip(settings: Mechanism): AnimationClip {
    const duration = settings.kind === 'Motor' ? 60 / settings.rpm : 1;
    const angle = (settings.kind === 'Motor' ? 360 : settings.degrees) * (settings.backwards ? -1 : 1);
    const rotation: Triple = settings.axis === 'x'
        ? [angle, 0, 0]
        : settings.axis === 'y'
        ? [0, angle, 0]
        : [0, 0, angle];
    return {
        name: settings.kind,
        duration,
        speed: 1,
        loop: settings.kind === 'Motor',
        reverse: false,
        repeat: 1,
        keys: [{ ...restPose, time: 0 }, { ...restPose, time: duration, rotation }]
    };
}
