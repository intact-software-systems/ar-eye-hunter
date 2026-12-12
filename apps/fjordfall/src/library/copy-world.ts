import { Either } from '@shared/resilience/Either.ts';

import { SELF, type RuleAction } from '../rules/object-rule.ts';
import type { FjordWorld, WorldObject } from '../world/fjord-world.ts';

export function externalReferences(world: FjordWorld) {
    const local = new Set(['', SELF, ...world.objects.map((item) => item.id)]);
    const missing = new Set<string>();
    for (const item of world.objects) {
        for (const id of [item.behavior?.target, item.behavior?.destination, item.abilities?.destination]) {
            if (id && !local.has(id)) {
                missing.add(id);
            }
        }
        for (const action of item.rules.flatMap((rule) => rule.actions)) {
            if (!local.has(action.target)) {
                missing.add(action.target);
                if (action.kind === 'Start animation' || action.kind === 'Stop animation') {
                    missing.add(action.target + '/' + action.name);
                }
            }
        }
    }
    return [...missing];
}

interface CopyIds {
    readonly objects: ReadonlyMap<string, string>;
    readonly parts: ReadonlyMap<string, string>;
    readonly nextId: () => string;
}
export function copyWorld(
    world: FjordWorld,
    links: ReadonlyMap<string, string>,
    nextId: () => string
): Either<string, FjordWorld> {
    if (externalReferences(world).some((ref) => !links.get(ref))) {
        return Either.ofLeft('Choose a new target for each link.');
    }
    const objects = new Map(links);
    const parts = new Map(links);
    for (const item of world.objects) {
        objects.set(item.id, nextId());
        for (const part of item.parts ?? []) {
            parts.set(item.id + '/' + part.id, nextId());
        }
    }
    const game = world.game;
    return Either.ofRight({
        ...world,
        id: nextId(),
        objects: world.objects.map((item) => copyObject(item, { objects, parts, nextId })),
        ...(game
            ? {
                game: {
                    ...game,
                    objectives: game.objectives.map((goal) => ({ ...goal, object: objects.get(goal.object)! }))
                }
            }
            : {})
    });
}

function copyObject(item: WorldObject, ids: CopyIds): WorldObject {
    const { abilities, behavior, parts } = item;
    return {
        ...item,
        id: ids.objects.get(item.id)!,
        ...(abilities
            ? { abilities: { ...abilities, destination: ids.objects.get(abilities.destination) ?? '' } }
            : {}),
        ...(behavior
            ? {
                behavior: {
                    ...behavior,
                    target: ids.objects.get(behavior.target) ?? '',
                    destination: ids.objects.get(behavior.destination) ?? ''
                }
            }
            : {}),
        ...(parts ? { parts: parts.map((part) => ({ ...part, id: ids.parts.get(item.id + '/' + part.id)! })) } : {}),
        rules: item.rules.map((rule) => ({
            ...rule,
            id: ids.nextId(),
            actions: rule.actions.map((action) => toCopiedAction(action, item.id, ids))
        }))
    };
}

function toCopiedAction(action: RuleAction, source: string, ids: CopyIds): RuleAction {
    const target = action.target === SELF ? SELF : ids.objects.get(action.target)!;
    if (action.kind === 'Start animation' || action.kind === 'Stop animation') {
        const owner = action.target === SELF ? source : action.target;
        return { ...action, target, name: ids.parts.get(owner + '/' + action.name)! };
    }
    return { ...action, target };
}
