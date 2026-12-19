import type { WorldObject } from '../../world/fjord-world.ts';
import {
    abilityLabel,
    controlsMotion,
    isTravelControl
} from '../ability.ts';
import type { MotionRecipe } from './motion-recipe.ts';

export function motionConflict(item: WorldObject, recipe: MotionRecipe) {
    const enabled = item.abilities?.enabled ?? [];
    if (item.swim) {
        return 'This creation already swims. Edit its swim settings first.';
    }
    if (item.behavior) {
        return 'Open Autonomous behavior and choose None first.';
    }
    if ((recipe.kind === 'Moving platform' || recipe.kind === 'Walk') && item.abilities?.route.length) {
        return 'Remove the existing movement path first.';
    }
    const travel = recipe.kind === 'Fly' || recipe.kind === 'Vehicle';
    const owner = enabled.find((name) =>
        (controlsMotion(name) && !(travel && isTravelControl(name))) ||
        ['Follow', 'Move', 'Spin', 'Pick up', 'Open and close'].includes(name)
    );
    if (owner) {
        return 'Remove ' + abilityLabel(owner) + ' in Abilities first.';
    }
}
