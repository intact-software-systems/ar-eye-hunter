import { enableTravel } from '../../abilities/travel/travel-design.ts';
import type { FjordWorld, WorldObject } from '../../world/fjord-world.ts';
import { createClip, type AnimationKey } from '../animation/animation.ts';
import type { PairDraft } from './part-pairs.ts';
import type { WingPair } from './suggest-wings.ts';

interface WingJoints {
    readonly ids: PairDraft['ids'];
    readonly roots: WingPair['roots'];
}

export function flapWings(world: FjordWorld, paired: WorldObject, joints: WingJoints): WorldObject | string {
    if (paired.travelDesign?.wings) {
        return 'Remove the extra wings in Fly to try your own.';
    }
    const flying = enableTravel(world, paired, 'Fly');
    if (typeof flying === 'string') {
        return flying;
    }
    const clip = createClip('Flap', 'z', 0);
    const mirror = clip.keys.map(({ rotation, ...rest }): AnimationKey => ({
        ...rest,
        rotation: [0, 0, -rotation[2]]
    }));
    const parts = flying.parts!.map((part) => {
        const index = joints.ids.indexOf(part.id);
        if (index < 0) {
            return part;
        }
        return {
            ...part,
            axis: 'z' as const,
            ability: 'Automatic' as const,
            pivot: joints.roots[index],
            clip: index === 0 ? { ...clip, keys: mirror } : clip
        };
    });
    return { ...flying, parts };
}
