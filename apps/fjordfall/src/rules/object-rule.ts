import type { WorldObject } from '../world/fjord-world.ts';
import { tunes } from './tunes.ts';

export const inputTriggers = ['Interact', 'Touch begins', 'Honk input', 'Lights input'] as const;
export const arrivalTriggers = ['Creation arrives', 'Cargo arrives'] as const;
export const triggers = [...inputTriggers, ...arrivalTriggers, 'Timer', 'Proximity'] as const;
export const simpleActions = [
    'Open',
    'Close',
    'Toggle open',
    'Flash lights',
    'Drive',
    'Bounce',
    'Pick up',
    'Teleport',
    'Light up'
] as const;
export const nonAnimationActions = ['Give item', 'Join team', 'Set state'] as const;
export const animationActions = ['Start animation', 'Stop animation', 'Toggle animation', 'Switch on'] as const;
export const namedActions = [...nonAnimationActions, ...animationActions] as const;
export const variableActions = ['Set variable', 'Add to variable'] as const;
export const variableChecks = ['Variable equals', 'Variable at least', 'Variable below'] as const;
export const actions = [
    ...simpleActions,
    'Play sound',
    ...nonAnimationActions,
    'Add count',
    ...variableActions,
    'Wait'
] as const;
export const instruments = ['Horn', 'Bell', 'Chime'] as const;
export const sounds = [...instruments, ...tunes] as const;
export const SELF = 'self';

export interface VariableWrite {
    readonly kind: typeof variableActions[number];
    readonly target: string;
    readonly name: string;
    readonly amount: number;
}

export interface AnimationAction {
    readonly kind: typeof animationActions[number];
    readonly target: string;
    readonly name: string;
}
export function isAnimationAction(action: RuleAction): action is AnimationAction {
    return animationActions.some((kind) => kind === action.kind);
}
export type RuleAction =
    | AnimationAction
    | VariableWrite
    | { readonly kind: typeof simpleActions[number]; readonly target: string; }
    | { readonly kind: typeof nonAnimationActions[number]; readonly target: string; readonly name: string; }
    | { readonly kind: 'Wait'; readonly target: string; readonly seconds: number; }
    | { readonly kind: 'Add count'; readonly target: string; readonly amount: number; }
    | { readonly kind: 'Play sound'; readonly target: string; readonly sound: typeof sounds[number]; };

export type RuleCondition =
    | { readonly kind: typeof variableChecks[number]; readonly name: string; readonly amount: number; }
    | { readonly kind: 'Has item' | 'On team' | 'State is'; readonly name: string; }
    | { readonly kind: 'Count at least'; readonly amount: number; }
    | { readonly kind: 'Open' | 'Closed' | 'Driving'; };

export type RuleTrigger =
    | { readonly trigger: typeof inputTriggers[number] | typeof arrivalTriggers[number]; }
    | { readonly trigger: 'Timer'; readonly seconds: number; }
    | { readonly trigger: 'Proximity'; readonly radius: number; };

export type ObjectRule = RuleTrigger & {
    readonly id: string;
    readonly condition?: RuleCondition;
    readonly actions: readonly RuleAction[];
};

export function validateRules(rules: readonly ObjectRule[], ids: ReadonlySet<string>): string[] {
    const issues: string[] = [];
    if (new Set(rules.map((rule) => rule.id)).size !== rules.length) {
        issues.push('Rule IDs must be unique on each object.');
    }
    for (const rule of rules) {
        if (rule.actions.at(-1)?.kind === 'Wait') {
            issues.push('Add an action after the wait.');
        }
        for (const [index, action] of rule.actions.entries()) {
            if (action.target !== SELF && !ids.has(action.target)) {
                issues.push('Choose an existing target.');
            }
            if (
                action.kind === 'Drive' &&
                (action.target !== SELF || rule.trigger !== 'Interact' || index !== rule.actions.length - 1 ||
                    rule.actions.some((action) => action.kind === 'Wait'))
            ) {
                issues.push('Drive must finish an Interact rule on Self without waiting.');
            }
            if (
                (action.kind === 'Wait' || action.kind === 'Give item' || action.kind === 'Join team') &&
                action.target !== SELF
            ) {
                issues.push(action.kind + ' belongs on this creation.');
            }
        }
    }
    return issues;
}

// Connected actions must keep valid targets even while another action pauses their rule.
export function* resolvedActions(item: WorldObject) {
    for (const rule of item.rules) {
        yield* rule.actions;
    }
    for (const { rule, missing } of item.disabledRules ?? []) {
        for (const [index, action] of rule.actions.entries()) {
            if (!missing.includes(index)) {
                yield action;
            }
        }
    }
}

export function animationIssue(action: RuleAction, item: WorldObject, objects: readonly WorldObject[]) {
    if (!isAnimationAction(action)) {
        return '';
    }
    const target = action.target === SELF ? item : objects.find((other) => other.id === action.target);
    return target?.parts?.some((part) => part.id === action.name && part.clip) ? '' : 'Choose an animated part.';
}

export function teleportIssue(item: WorldObject, objects: readonly WorldObject[]): string {
    for (const action of resolvedActions(item)) {
        if (action.kind !== 'Teleport') {
            continue;
        }
        const portal = action.target === SELF ? item : objects.find((object) => object.id === action.target);
        const destination = portal?.abilities?.destination;
        if (!destination || destination === portal?.id || !objects.some((object) => object.id === destination)) {
            return 'Choose a Teleport destination for ' + (portal?.name ?? 'the target') + ' in Abilities.';
        }
    }
    return '';
}
