import { abilityConflict } from '../../abilities/ability.ts';
import { computeLooseMounts } from '../../drawing/block-mount.ts';
import { validateParts } from '../../parts/part-selection.ts';
import { swimMotionIssue } from '../../play/swimming/swim-issue.ts';
import {
    animationIssue,
    resolvedActions,
    teleportIssue
} from '../../rules/object-rule.ts';
import { validateLinkedRules } from '../../rules/validate-linked-rules.ts';
import type { FjordWorld, WorldObject } from '../fjord-world.ts';

export function objectIssues(item: WorldObject, cells: Uint8Array, world: FjordWorld) {
    const ids = new Set(world.objects.map((o) => o.id));
    const issues: string[] = [];
    const { needsFace, needsFin } = computeLooseMounts(item, cells);
    if (needsFace) {
        issues.push('Choose an exposed block for the face or remove it.');
    }
    if (needsFin) {
        issues.push('Choose an exposed block face for the fin or remove it.');
    }
    if (item.camera && !cells[item.camera.block]) {
        issues.push('Choose a solid block for the camera.');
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
    const problem = swimMotionIssue(item);
    if (problem) {
        issues.push(problem);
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
    for (const action of resolvedActions(item)) {
        const problem = animationIssue(action, item, world.objects);
        if (problem) {
            issues.push(problem);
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
    issues.push(...validateLinkedRules(item, ids));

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
