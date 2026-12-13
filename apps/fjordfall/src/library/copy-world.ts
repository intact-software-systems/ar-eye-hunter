import { Either } from '@shared/resilience/Either.ts';

import { SELF, type ObjectRule, type RuleAction } from '../rules/object-rule.ts';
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
    readonly anchors: ReadonlySet<string>;
    readonly objects: ReadonlyMap<string, string>;
    readonly parts: ReadonlyMap<string, string>;
    readonly nextId: () => string;
}
export function requiresLinks(world: FjordWorld, links: ReadonlyMap<string, string>) {
    const local = new Set(world.objects.map((item) => item.id));
    return world.objects.some((item) =>
        [item.abilities?.destination, item.behavior?.destination, item.behavior?.target].some((id) =>
            id && !local.has(id) && !links.get(id)
        )
    );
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
        objects: world.objects.map((item) => copyObject(item, { objects, parts, nextId, anchors })),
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
    const { abilities, behavior, parts, group, disabledRules = [], ...rest } = item;
    const rules: ObjectRule[] = [];
    const paused: Array<{ rule: ObjectRule; missing: number[]; }> = [];
    function copyRule(rule: ObjectRule, unresolved: readonly number[] = []) {
        const missing: number[] = [];
        const actions = rule.actions.map((action, index) => {
            const copied = toCopiedAction(action, item.id, ids);
            if (copied && !unresolved.includes(index)) {
                return copied;
            }
            missing.push(index);
            return { ...action, target: SELF };
        });
        const copy = { ...rule, id: ids.nextId(), actions };
        if (missing.length) {
            paused.push({ rule: copy, missing });
        }
        else {
            rules.push(copy);
        }
    }
    for (const rule of item.rules) {
        copyRule(rule);
    }
    for (const entry of disabledRules) {
        copyRule(entry.rule, entry.missing);
    }
    return {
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
        ...(parts ? { parts: parts.map((part) => ({ ...part, id: ids.parts.get(item.id + '/' + part.id)! })) } : {}),
        rules,
        ...(paused.length ? { disabledRules: paused } : {})
    };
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
