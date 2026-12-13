import { abilityConflict } from '../abilities/ability.ts';
import { validateParts } from '../parts/part-selection.ts';
import { teleportIssue, validateRules } from '../rules/object-rule.ts';
import type { FjordWorld, WorldObject } from './fjord-world.ts';

export function objectIssues(item: WorldObject, cells: Uint8Array, world: FjordWorld) {
    const ids = new Set(world.objects.map((o) => o.id));
    const issues: string[] = [];
    if (item.camera && !cells[item.camera.block]) {
        issues.push('Choose a solid block for the camera.');
    }
    for (const { rule, missing } of item.disabledRules ?? []) {
        if (missing.some((index) => !rule.actions[index])) {
            issues.push('Choose an existing rule action.');
        }
    }
    const behavior = item.behavior;
    if (behavior) {
        if ([behavior.target, behavior.destination].some((id) => id && !ids.has(id))) {
            issues.push('Choose an existing behavior target and destination.');
        }
        if (behavior.kind === 'Carry' && behavior.target && behavior.target === behavior.destination) {
            issues.push('Choose different objects for cargo and destination.');
        }
        if (hasMovementCycle(item, world)) {
            issues.push('Choose a movement target that does not lead back to this creation.');
        }
    }
    const options = item.abilities;
    if (
        options?.enabled.includes('Teleport') &&
        (!ids.has(options.destination) || options.destination === item.id)
    ) {
        issues.push('Choose another destination for Teleport.');
    }
    if (options?.enabled.includes('Move') && !options.route.length) {
        issues.push('Add a point to the path.');
    }
    issues.push(...validateParts(item));
    for (const rule of item.rules) {
        for (const action of rule.actions) {
            if (action.kind === 'Start animation' || action.kind === 'Stop animation') {
                const target = action.target === 'self'
                    ? item
                    : world.objects.find((other) => other.id === action.target);
                if (!target?.parts?.some((part) => part.id === action.name && part.clip)) {
                    issues.push('Choose an animated part.');
                }
            }
        }
    }
    const issue = teleportIssue(item, world.objects);
    if (issue) {
        issues.push(issue);
    }
    const conflict = abilityConflict(item);
    if (conflict) {
        issues.push(conflict);
    }
    issues.push(...validateRules(item.rules, ids));

    return issues;
}

function hasMovementCycle(source: WorldObject, world: FjordWorld) {
    const pending = [source];
    const visited = new Set<string>();
    while (pending.length) {
        const item = pending.pop()!;
        if (visited.has(item.id)) {
            continue;
        }
        visited.add(item.id);
        const behavior = item.behavior;
        if (behavior?.kind !== 'Seek' && behavior?.kind !== 'Carry') {
            continue;
        }
        const targets = behavior.kind === 'Seek' ? [behavior.target] : [behavior.target, behavior.destination];
        if (targets.includes(source.id)) {
            return true;
        }
        pending.push(...world.objects.filter((other) => targets.includes(other.id)));
    }
    return false;
}
