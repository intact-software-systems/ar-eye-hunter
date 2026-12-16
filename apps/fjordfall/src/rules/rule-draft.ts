import { abilityConflict } from '../abilities/ability.ts';
import type { WorldObject } from '../world/fjord-world.ts';
import {
    animationIssue,
    SELF,
    teleportIssue,
    type ObjectRule,
    type RuleCondition,
    type RuleTrigger
} from './object-rule.ts';
import { isAnimationAction, type RuleAction } from './rule-actions.ts';
import { validateLinkedRules } from './validate-linked-rules.ts';

export interface RuleDraft {
    readonly id: string;
    readonly when: RuleTrigger | undefined;
    readonly condition: RuleCondition | undefined;
    readonly actions: readonly (RuleAction | undefined)[];
}

interface RuleCandidate {
    readonly item: WorldObject | undefined;
    readonly issue: string;
}

export function createRuleDraft(rule: ObjectRule | string): RuleDraft {
    if (typeof rule === 'string') {
        return { id: rule, when: undefined, condition: undefined, actions: [undefined] };
    }
    const { condition, actions, id, ...when } = rule;
    return { id, condition, actions, when };
}

interface CopyInput {
    readonly source: WorldObject;
    readonly rule: ObjectRule;
    readonly id: string;
}

export function copyRuleDraft({ source, rule, id }: CopyInput): RuleDraft {
    const actions = rule.actions.map((action) => {
        const target = action.target === SELF || action.target === source.id ? SELF : '';
        if (isAnimationAction(action)) {
            return { ...action, target, name: '' };
        }
        return { ...action, target };
    });
    return createRuleDraft({ ...rule, id, actions });
}

export function computeRuleCandidate(
    draft: RuleDraft,
    item: WorldObject,
    objects: readonly WorldObject[]
): RuleCandidate {
    const { when, condition, id } = draft;
    if (!when) {
        return { issue: 'Choose when this rule starts.', item: undefined };
    }
    const actions = draft.actions.filter((action) => action !== undefined);
    if (!actions.length || actions.length !== draft.actions.length) {
        return { issue: 'Choose what happens next.', item: undefined };
    }
    for (const [index, action] of actions.entries()) {
        if (!action.target) {
            return { issue: 'Choose a target for action ' + (index + 1) + '.', item: undefined };
        }
        const issue = animationIssue(action, item, objects);
        if (issue) {
            return { issue, item: undefined };
        }
    }
    const fields = [when, condition, ...actions];
    for (const field of fields) {
        if (field && 'name' in field && !field.name.trim()) {
            return { issue: 'Enter a name for ' + field.kind + '.', item: undefined };
        }
        if (field && 'seconds' in field && !inRange(field.seconds, 1, 3600)) {
            return { issue: 'Use 1 to 3600 whole seconds.', item: undefined };
        }
        if (field && 'amount' in field && !inRange(field.amount, -9999, 9999)) {
            return { issue: 'Use a whole count from −9999 to 9999.', item: undefined };
        }
    }
    if (when.trigger === 'Proximity' && !inRange(when.radius, 1, 100)) {
        return { issue: 'Choose a whole distance from 1 to 100 metres.', item: undefined };
    }
    const rule = { id, ...when, ...(condition ? { condition } : {}), actions };
    const rules = item.rules.some((old) => old.id === id)
        ? item.rules.map((old) => old.id === id ? rule : old)
        : [...item.rules, rule];
    const candidate = { ...item, rules };
    const [issue] = validateLinkedRules(candidate, new Set(objects.map((object) => object.id)));
    const problem = issue || teleportIssue(candidate, objects) || abilityConflict(candidate);
    return { item: problem ? undefined : candidate, issue: problem };
}

function inRange(value: number, min: number, max: number) {
    return Number.isInteger(value) && value >= min && value <= max;
}
