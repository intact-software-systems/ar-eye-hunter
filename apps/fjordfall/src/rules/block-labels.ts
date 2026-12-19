import type { WorldObject } from '../world/fjord-world.ts';
import type { RuleCondition } from './object-rule.ts';
import type { RuleAction } from './rule-actions.ts';
import type { RuleDraft } from './rule-draft.ts';
import { actionPhrase, conditionPhrase, triggerLabels } from './rule-sentence.ts';

function triggerBlock(when: RuleDraft['when']) {
    if (!when) {
        return 'Choose a trigger';
    }
    if (when.trigger === 'Proximity') {
        return Number.isFinite(when.radius) ? 'Within ' + when.radius + ' m' : 'Choose a distance';
    }
    if (when.trigger === 'Timer') {
        return Number.isFinite(when.seconds) ? 'Every ' + when.seconds + ' s' : 'Choose a time';
    }
    return triggerLabels[when.trigger];
}

function incomplete(field: RuleCondition | RuleAction) {
    return ('name' in field && !field.name.trim()) || ('amount' in field && !Number.isFinite(field.amount)) ||
        ('seconds' in field && !Number.isFinite(field.seconds));
}

export function blockLabels(draft: RuleDraft, item: WorldObject, objects: readonly WorldObject[]) {
    const { condition } = draft;
    const check = !condition
        ? 'Always'
        : incomplete(condition)
        ? condition.kind
        : conditionPhrase(condition, item.name);
    const labels = ['When · ' + triggerBlock(draft.when), 'If · ' + check];
    for (const [index, action] of draft.actions.entries()) {
        const label = !action ? 'Choose an action' : !action.target
            ? action.kind + ' · Choose target'
            : incomplete(action)
            ? action.kind
            : actionPhrase(action, item, objects);
        labels.push('Then ' + (index + 1) + ' · ' + label);
    }
    return labels;
}
