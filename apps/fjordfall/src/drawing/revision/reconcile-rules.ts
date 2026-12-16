import type { ObjectPart } from '../../parts/part-selection.ts';
import { orderedRules } from '../../rules/linked-rules.ts';
import { SELF } from '../../rules/object-rule.ts';
import { isAnimationAction } from '../../rules/rule-actions.ts';
import type { WorldObject } from '../../world/fjord-world.ts';

export function reconcileRules(before: WorldObject, parts: readonly ObjectPart[], details: string[]) {
    let removedActions = 0;
    const entries = orderedRules(before);
    const rules = entries.flatMap(({ rule, missing }) => {
        const unresolved: number[] = [];
        const actions = [];
        for (const [index, action] of rule.actions.entries()) {
            if (missing.includes(index)) {
                unresolved.push(actions.length);
            }
            else if (
                isAnimationAction(action) &&
                (action.target === SELF || action.target === before.id) &&
                !parts.some((part) => part.id === action.name && part.clip)
            ) {
                continue;
            }
            actions.push(action);
        }
        while (actions.at(-1)?.kind === 'Wait') {
            actions.pop();
        }
        if (!actions.length) {
            return [];
        }
        removedActions += rule.actions.length - actions.length;
        return [{ rule: { ...rule, actions }, missing: unresolved }];
    });
    if (removedActions) {
        details.push(
            removedActions + (removedActions === 1 ? ' rule action will be removed.' : ' rule actions will be removed.')
        );
    }
    const removedRules = entries.length - rules.length;
    if (removedRules) {
        details.push(
            removedRules +
                (removedRules === 1 ? ' animation rule will be removed.' : ' animation rules will be removed.')
        );
    }
    return rules;
}
