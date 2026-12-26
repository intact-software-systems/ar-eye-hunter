import type { WorldObject } from '../../world/fjord-world.ts';
import {
    ruleGifts,
    type GameDefinition,
    type Objective
} from '../game-definition.ts';

export function questWarnings(objects: readonly WorldObject[], steps: readonly Objective[]) {
    const warnings = new Map<string, string>();
    // Rule gifts can be supplied independently of objective order.
    const gifts = ruleGifts(objects);
    const inventory = new Set<string>();
    for (const step of steps) {
        if (step.kind === 'Deliver' && !step.item.trim()) {
            warnings.set(step.object, 'Choose an item to deliver.');
            continue;
        }
        const needed = step.kind === 'Craft' ? step.ingredients : step.kind === 'Deliver' ? [step.item] : [];
        const missing = needed.filter((item) => !inventory.has(item) && !gifts.has(item));
        if (missing.length) {
            warnings.set(step.object, 'Supply ' + missing.join(' and ') + ' before this step.');
            continue;
        }
        if (step.kind === 'Collect' || step.kind === 'Craft') {
            const output = step.item || objects.find((item) => item.id === step.object)?.name;
            if (output) {
                if (step.kind === 'Craft' && inventory.has(output)) {
                    warnings.set(step.object, 'Use ' + output + ' before making another.');
                    continue;
                }
                inventory.add(output);
            }
        }
        for (const item of needed) {
            inventory.delete(item);
        }
    }
    return warnings;
}

export function questSteps(game: GameDefinition, objects: readonly WorldObject[]) {
    const steps = game.objectives.filter((goal) => goal.kind !== 'Hazard');
    return steps.map((goal, index) => {
        const name = objects.find((item) => item.id === goal.object)?.name ?? goal.object;
        const verb = goal.kind === 'Collect' ? 'Collect' : 'Reach';
        return {
            goal,
            instruction: goal.dialogue?.trim() ? name + ' says “' + goal.dialogue + '”' : game.instructions,
            progress: 'Quest ' + index + ' / ' + steps.length + ' · ' + verb + ' ' + name
        };
    });
}
