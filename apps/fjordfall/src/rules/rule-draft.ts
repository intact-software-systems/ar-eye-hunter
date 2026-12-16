import { abilityConflict } from '../abilities/ability.ts';
import type { WorldObject } from '../world/fjord-world.ts';
import { validateLinkedRules } from './linked-rules.ts';
import {
    animationIssue,
    isAnimationAction,
    SELF,
    teleportIssue,
    type ObjectRule,
    type RuleAction,
    type RuleCondition,
    type RuleTrigger
} from './object-rule.ts';

export interface RuleDraft {
    readonly id: string;
    readonly when: RuleTrigger | undefined;
    readonly condition: RuleCondition | undefined;
    readonly actions: readonly (RuleAction | undefined)[];
}

export const triggerLabels: Record<ObjectRule['trigger'], string> = {
    'Honk input': 'I honk',
    'Lights input': 'I use the lights',
    'Touch begins': 'I touch this creation',
    'Creation arrives': 'another creation arrives',
    'Cargo arrives': 'cargo arrives',
    Interact: 'I interact',
    Timer: 'A timer rings',
    Proximity: 'I get near'
};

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

export function targetLabel(target: string, item: WorldObject, objects: readonly WorldObject[]) {
    const index = objects.findIndex((object) => object.id === (target === SELF ? item.id : target));
    const object = target === SELF ? item : objects[index];
    if (!object) {
        return 'Missing';
    }
    return index >= 0 && objects.some((other) => other.id !== object.id && other.name === object.name)
        ? object.name + ' · ' + (index + 1)
        : object.name;
}

export function toRuleSentence(rule: ObjectRule, item: WorldObject, objects: readonly WorldObject[]) {
    const when = rule.trigger === 'Timer'
        ? 'Every ' + rule.seconds + ' s'
        : rule.trigger === 'Proximity'
        ? 'When I get within ' + rule.radius + ' m of ' + item.name
        : 'When ' + triggerLabels[rule.trigger];
    const condition = rule.condition ? ', if ' + conditionPhrase(rule.condition, item.name) : '';
    const phrases = rule.actions.map((action) => actionPhrase(action, item, objects));
    return when + condition + ', ' + phrases.join(', then ') + '.';
}

function conditionPhrase(condition: RuleCondition, name: string) {
    switch (condition.kind) {
        case 'Has item':
            return 'I have ' + condition.name;
        case 'On team':
            return 'I am on ' + condition.name;
        case 'Driving':
            return 'I am driving';
        case 'Count at least':
            return name + ' has a count of at least ' + condition.amount;
        case 'State is':
            return name + ' is ' + condition.name;
        case 'Variable equals':
            return condition.name + ' on ' + name + ' equals ' + condition.amount;
        case 'Variable below':
            return condition.name + ' on ' + name + ' is below ' + condition.amount;
        case 'Variable at least':
            return condition.name + ' on ' + name + ' is at least ' + condition.amount;
        default:
            return name + ' is ' + condition.kind.toLowerCase();
    }
}

function actionPhrase(action: RuleAction, item: WorldObject, objects: readonly WorldObject[]) {
    const name = targetLabel(action.target, item, objects);
    switch (action.kind) {
        case 'Wait':
            return 'wait ' + action.seconds + ' s';
        case 'Play sound':
            return 'play ' + action.sound + ' on ' + name;
        case 'Set state':
            return 'set ' + name + ' to ' + action.name;
        case 'Set variable':
            return 'set ' + action.name + ' on ' + name + ' to ' + action.amount;
        case 'Add to variable':
            return 'add ' + action.amount + ' to ' + action.name + ' on ' + name;
        case 'Add count':
            return 'add ' + action.amount + ' to the count on ' + name;
        case 'Give item':
            return 'give me ' + action.name;
        case 'Join team':
            return 'join ' + action.name;
        case 'Switch on':
        case 'Start animation':
        case 'Toggle animation':
        case 'Stop animation': {
            const target = action.target === SELF ? item : objects.find((object) => object.id === action.target);
            const part = target?.parts?.find((part) => part.id === action.name);
            const verb = action.kind === 'Switch on' ? 'switch on' : action.kind === 'Start animation'
                ? 'start'
                : action.kind === 'Stop animation'
                ? 'stop'
                : 'toggle';
            return verb + ' ' + (part?.name ?? 'missing part') + ' on ' + name;
        }
        case 'Flash lights':
            return 'flash the lights on ' + name;
        case 'Toggle open':
            return 'open or close ' + name;
        default:
            return action.kind.toLowerCase() + ' ' + name;
    }
}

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

export function variableNames(target: WorldObject, objects: readonly WorldObject[]) {
    const names = new Set<string>();
    for (const source of objects) {
        for (const rule of source.rules) {
            const check = rule.condition;
            if (source.id === target.id && check && 'amount' in check && 'name' in check) {
                names.add(check.name);
            }
            for (const action of rule.actions) {
                if (action.kind !== 'Set variable' && action.kind !== 'Add to variable') {
                    continue;
                }
                if ((action.target === SELF ? source.id : action.target) === target.id) {
                    names.add(action.name);
                }
            }
        }
    }
    return [...names].sort();
}
