import type { WorldObject } from '../world/fjord-world.ts';
import type { ObjectRule } from './object-rule.ts';
import { isAnimationAction } from './rule-actions.ts';

export interface LinkedRule {
    readonly rule: ObjectRule;
    readonly missing: readonly number[];
    readonly position?: number;
}

export function orderedRules(item: WorldObject): LinkedRule[] {
    const entries: LinkedRule[] = item.rules.map((rule) => ({ rule, missing: [] }));
    // Earlier saves have no ordering data for disabled rules. Keep those at the end.
    for (const entry of item.disabledRules ?? []) {
        entries.splice(entry.position ?? entries.length, 0, entry);
    }
    return entries;
}

export function withRules(item: WorldObject, entries: readonly LinkedRule[]): WorldObject {
    const { disabledRules: previous, ...rest } = item;
    const disabledRules: LinkedRule[] = [];
    const rules: ObjectRule[] = [];
    for (const [position, { rule, missing }] of entries.entries()) {
        if (missing.length) {
            disabledRules.push({ rule, missing, position });
        }
        else {
            rules.push(rule);
        }
    }
    return { ...rest, rules, ...(disabledRules.length ? { disabledRules } : {}) };
}

export function ruleCount(item: WorldObject) {
    return item.rules.length + (item.disabledRules?.length ?? 0);
}

export function removeRule(item: WorldObject, ruleId: string) {
    return withRules(item, orderedRules(item).filter((entry) => entry.rule.id !== ruleId));
}

export function reconnectRule(
    item: WorldObject,
    ruleId: string,
    { index, target, name }: { index: number; target: string; name?: string; }
) {
    const entries = orderedRules(item).map((entry) => {
        const { rule, missing } = entry;
        if (rule.id !== ruleId || !missing.includes(index)) {
            return entry;
        }
        const actions = rule.actions.map((action, i) => {
            if (i !== index) {
                return action;
            }
            if (isAnimationAction(action)) {
                return { ...action, target, name: name ?? action.name };
            }
            return { ...action, target };
        });
        return { rule: { ...rule, actions }, missing: missing.filter((i) => i !== index) };
    });
    return withRules(item, entries);
}
