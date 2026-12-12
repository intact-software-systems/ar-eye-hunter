import type { GroundPoint } from '../world/fjord-world.ts';
import {
    computeDistance,
    type PlayObject,
    type PlaySpace
} from './play-space.ts';
import { frustum, visible, type ViewAngles } from './visibility.ts';

export function computePrompt(target: PlayObject | undefined) {
    if (!target) {
        return '';
    }
    const drives = target.item.rules.some((rule) => rule.actions.some((action) => action.kind === 'Drive'));
    return (drives ? 'Drive ' : 'Interact with ') + target.item.name;
}

export function nearestInteraction(
    player: GroundPoint,
    view: ViewAngles,
    { objects, occupied }: PlaySpace
): PlayObject | undefined {
    const sight = { player, planes: frustum(view), objects };
    let nearest: PlayObject | undefined;
    let range = 3;
    for (const object of objects) {
        if (occupied.has(object) || !object.item.rules.some((rule) => rule.trigger === 'Interact')) {
            continue;
        }
        const distance = computeDistance(player, object.box);
        if (distance > range || (nearest && distance === range)) {
            continue;
        }
        if (!visible(object, sight)) {
            continue;
        }
        range = distance;
        nearest = object;
    }
    return nearest;
}
