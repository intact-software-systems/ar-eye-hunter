import type { WorldObject } from '../world/fjord-world.ts';
import { SELF, type ObjectRule, type RuleCondition } from './object-rule.ts';
import type { RuleAction } from './rule-actions.ts';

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

export function conditionPhrase(condition: RuleCondition, name: string) {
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

export function actionPhrase(action: RuleAction, item: WorldObject, objects: readonly WorldObject[]) {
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
