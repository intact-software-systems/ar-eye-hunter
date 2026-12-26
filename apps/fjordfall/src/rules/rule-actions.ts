import { tunes } from './tunes.ts';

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
