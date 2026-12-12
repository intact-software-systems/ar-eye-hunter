export const triggers = ['Interact', 'Touch begins', 'Honk input', 'Lights input'] as const;
export const actions = ['Toggle open', 'Play sound', 'Flash lights', 'Drive'] as const;
export const sounds = ['Horn', 'Bell', 'Chime'] as const;
export const SELF = 'self';
export type RuleAction =
    | { readonly kind: 'Play sound'; readonly target: string; readonly sound: typeof sounds[number]; }
    | { readonly kind: Exclude<typeof actions[number], 'Play sound'>; readonly target: string; };
export interface ObjectRule {
    readonly id: string;
    readonly trigger: typeof triggers[number];
    readonly actions: readonly RuleAction[];
}
export function validateRules(rules: readonly ObjectRule[], ids: ReadonlySet<string>): string[] {
    const issues: string[] = [];
    if (new Set(rules.map((rule) => rule.id)).size !== rules.length) {
        issues.push('Rule IDs must be unique on each object.');
    }
    for (const rule of rules) {
        for (const [index, action] of rule.actions.entries()) {
            if (action.target !== SELF && !ids.has(action.target)) {
                issues.push('Choose an existing target.');
            }
            if (
                action.kind === 'Drive' &&
                (action.target !== SELF || rule.trigger !== 'Interact' || index !== rule.actions.length - 1)
            ) {
                issues.push('Drive must finish an Interact rule on Self.');
            }
        }
    }
    return issues;
}
export function drivingPreset(nextId: () => string): ObjectRule[] {
    return [
        { id: nextId(), trigger: 'Interact', actions: [{ kind: 'Drive', target: SELF }] },
        { id: nextId(), trigger: 'Honk input', actions: [{ kind: 'Play sound', sound: 'Horn', target: SELF }] },
        { id: nextId(), trigger: 'Lights input', actions: [{ kind: 'Flash lights', target: SELF }] }
    ];
}
