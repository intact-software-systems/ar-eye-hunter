import { idleInput } from '../play/solo-play.ts';
import type { WorldObject } from '../world/fjord-world.ts';
import type { Ability } from './ability.ts';
import type { MotionRecipe } from './recipes/motion-recipe.ts';

export type MotionDemo = MotionRecipe | { readonly kind: 'React'; };

export const recipeControls: Record<MotionDemo['kind'], Ability | undefined> = {
    React: undefined,
    Swim: undefined,
    Fly: 'Fly',
    Companion: 'Follow',
    Vehicle: 'Drive',
    Walk: 'Move',
    Wander: undefined,
    'Living plant': undefined,
    Door: 'Open and close',
    Portal: 'Teleport',
    'Moving platform': 'Move'
};

export function demoInput(name: Ability | undefined, tick: number, item: WorldObject) {
    const input = { ...idleInput };
    if (item.behavior?.kind === 'React') {
        input.move = tick < 114 ? -1 : 1;
        return input;
    }
    if (tick < 24) {
        return input;
    }
    switch (name) {
        case 'Drive':
        case 'Float':
            input.move = tick < 126 ? 1 : 0;
            break;
        case 'Fly':
            input.lift = tick < 68 ? 1 : tick > 130 ? -1 : 0;
            break;
        case 'Follow':
            input.move = tick < 106 ? -1 : 0;
            break;
        case 'Teleport':
        case 'Bounce':
            input.move = tick < 61 ? 1 : 0;
            break;
        case 'Pick up':
            input.move = tick > 36 && tick < 88 ? -1 : 0;
            input.interact = tick === 24 || tick === 110;
            break;
        case 'Light up':
        case 'Open and close':
            input.interact = tick === 24 || tick === 130;
            break;
        case 'Play sound':
            input.interact = tick === 48;
    }
    return input;
}
