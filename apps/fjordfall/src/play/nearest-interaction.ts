import type { PlayObject, PlaySpace } from './play-space.ts';
import {
    frustum,
    type Point,
    type ViewAngles
} from './visibility.ts';
import { visibleDistance } from './visible-distance.ts';

export function computePrompt(target: PlayObject | undefined) {
    if (!target) {
        return '';
    }
    if (target.item.abilities?.rideable) {
        return 'Ride ' + target.item.name;
    }
    const drives = target.item.rules.some((rule) => rule.actions.some((action) => action.kind === 'Drive'));
    return (drives ? 'Drive ' : 'Interact with ') + target.item.name;
}

export function nearestInteraction(
    player: Point,
    view: ViewAngles,
    { objects, occupied }: PlaySpace
): PlayObject | undefined {
    const planes = frustum(view);
    let nearest: PlayObject | undefined;
    // Rotating and translating a face can round an exact three-metre hit upward.
    let range = 3 + 1e-9;
    for (const object of objects) {
        if (
            occupied.has(object) || object.heldBy || object.carrier || object.broken ||
            (!object.item.rules.some((rule) => rule.trigger === 'Interact') &&
                !object.item.parts?.some((p) => !p.hidden && (p.ability === 'Interact' || p.ability === 'Light up')))
        ) {
            continue;
        }
        const distance = visibleDistance(object, { player, planes, objects, range });
        if (distance > range || (nearest && distance === range)) {
            continue;
        }
        range = distance;
        nearest = object;
    }
    return nearest;
}
