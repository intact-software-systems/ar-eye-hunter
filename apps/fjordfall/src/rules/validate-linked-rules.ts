import type { WorldObject } from '../world/fjord-world.ts';
import { orderedRules, ruleCount } from './linked-rules.ts';
import { SELF, validateRules } from './object-rule.ts';
import { isAnimationAction } from './rule-actions.ts';

export function validateLinkedRules(item: WorldObject, ids: ReadonlySet<string>) {
    const count = ruleCount(item);
    if (count > 8) {
        return ['Keep at most 8 rules, including disabled rules.'];
    }
    const controls = new Map<string, boolean>();
    for (const rule of item.rules) {
        if (rule.trigger !== 'Interact') {
            continue;
        }
        for (const action of rule.actions) {
            if (!isAnimationAction(action)) {
                continue;
            }
            const own = action.target === SELF || action.target === item.id;
            const key = (own ? SELF : action.target) + '/' + action.name;
            const toggle = action.kind === 'Toggle animation';
            if (controls.has(key) && (toggle || controls.get(key))) {
                return ['Choose one interaction for each switched part.'];
            }
            controls.set(key, toggle);
            if (!toggle) {
                continue;
            }
            if (
                own &&
                item.parts?.some((part) =>
                    part.id === action.name && (part.ability === 'Interact' || part.ability === 'Light up')
                )
            ) {
                return ['This part already switches on interaction.'];
            }
        }
    }
    let previous = -1;
    for (const { rule, missing, position } of item.disabledRules ?? []) {
        if (position !== undefined && (position <= previous || position >= count)) {
            return ['Invalid rule order.'];
        }
        previous = position ?? previous;
        if (new Set(missing).size !== missing.length || missing.some((index) => !rule.actions[index])) {
            return ['Choose an existing rule action.'];
        }
    }
    return validateRules(orderedRules(item).map((entry) => entry.rule), ids);
}
