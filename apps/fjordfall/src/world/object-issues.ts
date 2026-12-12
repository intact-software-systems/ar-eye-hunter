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
