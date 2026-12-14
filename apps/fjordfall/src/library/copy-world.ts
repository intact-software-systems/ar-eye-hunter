import { jsonEquals } from '@shared/repository/state-utils.ts';
import { Either } from '@shared/resilience/Either.ts';

import { orderedRules, withRules } from '../rules/linked-rules.ts';
import {
    resolvedActions,
    SELF,
    type RuleAction
} from '../rules/object-rule.ts';
import type { FjordWorld, WorldObject } from '../world/fjord-world.ts';

interface CopyIds {
    readonly anchors: ReadonlySet<string>;
    readonly objects: ReadonlyMap<string, string>;
    readonly parts: ReadonlyMap<string, string>;
    readonly ruleId: (index: number) => string;
}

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
            if (action.kind === 'Start animation' || action.kind === 'Stop animation') {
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

export function copyWorld(
    world: FjordWorld,
    links: ReadonlyMap<string, string>,
    nextId: () => string
): Either<string, FjordWorld> {
    if (requiresLinks(world, links)) {
        return Either.ofLeft('Choose a new target for each link.');
    }
    const allocated = new Set([SELF, ...links.values(), ...world.objects.map((item) => item.id)]);
    const objects = new Map(links);
    const parts = new Map(links);
    for (const item of world.objects) {
        const id = nextId();
        if (allocated.has(id)) {
            return Either.ofLeft('Could not allocate unique creation IDs.');
        }
        allocated.add(id);
        objects.set(item.id, id);
        for (const part of item.parts ?? []) {
            parts.set(item.id + '/' + part.id, nextId());
        }
    }
    // Reconnecting an external link never grants membership in its destination's group.
    const anchors = new Set<string>();
    for (const item of world.objects) {
        if (item.group === item.id && world.objects.some((other) => other.id !== item.id && other.group === item.id)) {
            anchors.add(item.id);
        }
    }
    const game = world.game;
    return Either.ofRight({
        ...world,
        id: nextId(),
        objects: world.objects.map((item) => copyObject(item, { objects, parts, ruleId: nextId, anchors })),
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

export function matchesDraftCopy(original: FjordWorld, draft: FjordWorld, identity: 'pinned' | 'exact') {
    const { libraryVersion, ...source } = original.objects[0];
    const [copy] = draft.objects;
    if (identity === 'exact') {
        return jsonEquals(source, copy) && jsonEquals(original.sketch, draft.sketch);
    }
    const rules = orderedRules(copy);
    if (
        !jsonEquals(original.sketch, draft.sketch) || source.parts?.length !== copy.parts?.length ||
        orderedRules(source).length !== rules.length
    ) {
        return false;
    }
    // Preserve external targets for comparison. Disabling or reconnecting a link changes the design.
    const objects = new Map([[source.id, copy.id]]);
    const parts = new Map<string, string>();
    for (const link of externalReferences(original)) {
        const [target, name] = link.split('/');
        objects.set(target, target);
        if (name) {
            parts.set(link, name);
        }
    }
    source.parts?.forEach((part, index) => parts.set(source.id + '/' + part.id, copy.parts![index].id));
    const remapped = copyObject(source, {
        anchors: new Set(),
        objects,
        parts,
        ruleId: (index) => rules[index].rule.id
    });
    return jsonEquals(remapped, copy);
}

function copyObject(item: WorldObject, ids: CopyIds): WorldObject {
    const { abilities, behavior, parts, group, ...rest } = item;
    const entries = orderedRules(item).map(({ rule, missing: unresolved }, position) => {
        const missing: number[] = [];
        const actions = rule.actions.map((action, index) => {
            const copied = toCopiedAction(action, item.id, ids);
            if (copied && !unresolved.includes(index)) {
                return copied;
            }
            missing.push(index);
            return { ...action, target: SELF };
        });
        return { rule: { ...rule, id: ids.ruleId(position), actions }, missing };
    });
    return withRules({
        ...rest,
        ...(group && ids.anchors.has(group) ? { group: ids.objects.get(group)! } : {}),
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
        ...(parts ? { parts: parts.map((part) => ({ ...part, id: ids.parts.get(item.id + '/' + part.id)! })) } : {})
    }, entries);
}

function toCopiedAction(action: RuleAction, source: string, ids: CopyIds): RuleAction | undefined {
    const target = action.target === SELF ? SELF : ids.objects.get(action.target);
    if (!target) {
        return;
    }
    if (action.kind === 'Start animation' || action.kind === 'Stop animation') {
        const owner = action.target === SELF ? source : action.target;
        const name = ids.parts.get(owner + '/' + action.name);
        if (name) {
            return { ...action, target, name };
        }
        return;
    }
    return { ...action, target };
}
