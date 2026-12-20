import {
    AREA,
    computeVolume,
    GRID_SIZE
} from '../../drawing/extrusion.ts';
import { wholeCreation } from '../../parts/animation/animation-track.ts';
import { createClip, type AnimationKey } from '../../parts/animation/animation.ts';
import type { WorldObject } from '../../world/fjord-world.ts';
import type { MotionRecipe } from './motion-recipe.ts';

export function animateRecipe(
    item: WorldObject,
    id: string,
    recipe: Extract<MotionRecipe, { kind: 'Walk' | 'Moving platform' | 'Living plant'; }>
): WorldObject | string {
    const parts = item.parts ?? [];
    if (parts.some((part) => part.whole)) {
        return 'Remove the existing whole creation clip in Animate first.';
    }
    if (parts.length >= 32) {
        return 'Free a part slot in Parts first.';
    }
    const track = wholeCreation(item);
    const volume = computeVolume(item.sketch);
    const pivot = track.pivot - Math.floor((track.pivot % AREA) / GRID_SIZE) * GRID_SIZE + volume.minRow * GRID_SIZE;
    const plant = recipe.kind === 'Living plant';
    const clip = createClip('Swing', 'z', 1);
    const duration = plant ? recipe.duration : Math.max(.3, 1.6 / recipe.speed);
    const keys = clip.keys.map((key, index): AnimationKey => ({
        ...key,
        time: key.time * duration,
        rotation: [0, 0, key.rotation[2] * (plant ? recipe.sway : 7) / 60],
        translation: [0, !plant && index % 2 ? 1 : 0, 0]
    }));
    const motion = {
        ...track,
        id,
        pivot,
        axis: 'z' as const,
        ability: 'Automatic' as const,
        clip: { ...clip, keys, name: recipe.kind, duration }
    };
    return { ...item, parts: [...parts, motion] };
}
