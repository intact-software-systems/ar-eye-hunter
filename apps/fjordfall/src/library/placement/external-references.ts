import { resolvedActions, SELF } from '../../rules/object-rule.ts';
import { isAnimationAction } from '../../rules/rule-actions.ts';
import type { FjordWorld, WorldObject } from '../../world/fjord-world.ts';

function requiredTargets(item: WorldObject) {
    return [item.behavior?.target, item.behavior?.destination, item.abilities?.destination].filter(
        (id): id is string => !!id
    );
}

export function externalReferences(world: FjordWorld) {
    const local = new Set(['', SELF, ...world.objects.map((item) => item.id)]);
    const missing = new Set<string>();
    for (const item of world.objects) {
        for (const id of requiredTargets(item)) {
            missing.add(id);
        }
        for (const action of resolvedActions(item)) {
            if (local.has(action.target)) {
                continue;
            }
            missing.add(action.target);
            if (isAnimationAction(action)) {
                missing.add(action.target + '/' + action.name);
            }
        }
    }
    return [...missing].filter((id) => !local.has(id));
}

export function requiresLinks(world: FjordWorld, links: ReadonlyMap<string, string>) {
    const local = new Set(world.objects.map((item) => item.id));
    return world.objects.some((item) => requiredTargets(item).some((id) => !local.has(id) && !links.get(id)));
}

export function linkedObjects(world: FjordWorld, source: WorldObject) {
    const objects = [source];
    const byId = new Map(world.objects.map((item) => [item.id, item]));
    for (const item of objects) {
        for (const id of externalReferences({ ...world, objects: [item] })) {
            const linked = byId.get(id);
            if (linked && !objects.some((object) => object.id === id)) {
                objects.push(linked);
            }
        }
    }
    return objects;
}
