import { copyWorld } from '../library/placement/copy-world.ts';
import { externalReferences } from '../library/placement/external-references.ts';
import {
    createWorld,
    placeObject,
    type FjordWorld,
    type GroundPoint,
    type PlacementKind,
    type WorldObject
} from './fjord-world.ts';

export interface Placement {
    readonly pending: WorldObject;
    readonly companions?: readonly WorldObject[];
}

export function duplicateCreations(worldId: string, items: readonly WorldObject[], nextId: () => string) {
    // A duplicate in the same landscape keeps external object and animation targets.
    const source = { ...createWorld(worldId), objects: items };
    const links = new Map(externalReferences(source).map((ref) => [ref, ref.split('/').at(-1)!]));
    return copyWorld(source, links, nextId);
}

export function groupIssue(world: FjordWorld) {
    const groups = new Map<string, WorldObject[]>();
    for (const item of world.objects) {
        if (item.group) {
            const members = groups.get(item.group) ?? [];
            members.push(item);
            groups.set(item.group, members);
        }
    }
    for (const [group, members] of groups) {
        if (members.length < 2 || !members.some((member) => member.id === group)) {
            return 'Each group needs an anchor and at least one other member.';
        }
    }
}

export function placementWorld(world: FjordWorld, kind: PlacementKind, { pending, companions }: Placement): FjordWorld {
    if (!companions?.length) {
        return placeObject(world, pending, kind);
    }
    if (kind === 'copy') {
        return { ...world, objects: [...world.objects, pending, ...companions] };
    }
    const changes = new Map([pending, ...companions].map((item) => [item.id, item]));
    return { ...world, objects: world.objects.map((item) => changes.get(item.id) ?? item) };
}

export function moveSource(world: FjordWorld, pending: WorldObject) {
    return world.objects.filter((item) => pending.group ? item.group === pending.group : item.id === pending.id);
}

export function collectionPlacement(items: readonly WorldObject[]): Placement {
    const first = items.find((item) => item.id === item.group) ?? items[0];
    const group = first.id;
    const companions = items.filter((item) => item !== first).map((item) => ({ ...item, group }));
    return { pending: { ...first, group }, companions };
}

export function transformCollection(previous: Placement, next: WorldObject): Placement {
    const { pending, companions } = previous;
    if (!companions?.length && !next.abilities?.route.length && !next.swim?.route.length && !next.behavior) {
        return { pending: next };
    }
    const turns = (next.turns - pending.turns + 4) % 4;
    const offset = (next.headingOffset ?? 0) - (pending.headingOffset ?? 0);
    const angle = turns * Math.PI / 2 + offset;
    const cos = offset ? Math.cos(angle) : [1, 0, -1, 0][turns];
    const sin = offset ? Math.sin(angle) : [0, 1, 0, -1][turns];
    const ratio = (next.scale ?? 1) / (pending.scale ?? 1);
    const heights = [pending, ...companions ?? []].map((item) => (item.height ?? 0) * ratio);
    const lift = Math.max(-Math.min(...heights), Math.min(64 - Math.max(...heights), (next.height ?? 0) - heights[0]));
    function transform(point: GroundPoint) {
        const dx = (point.x - pending.x) * ratio;
        const dz = (point.z - pending.z) * ratio;
        return { x: next.x + dx * cos + dz * sin, z: next.z - dx * sin + dz * cos };
    }
    function member(source: WorldObject): WorldObject {
        const item = source === pending ? next : source;
        const { abilities, behavior, swim } = item;
        const remainder = (source.headingOffset ?? 0) + offset;
        const quarters = offset ? Math.round(remainder / (Math.PI / 2)) : 0;
        return {
            ...item,
            ...transform(source),
            turns: (source.turns + turns + quarters + 4) % 4,
            ...(offset ? { headingOffset: remainder - quarters * Math.PI / 2 } : {}),
            ...(ratio !== 1 && source !== pending ? { scale: (source.scale ?? 1) * ratio } : {}),
            ...(lift || item.height !== undefined ? { height: (source.height ?? 0) * ratio + lift } : {}),
            ...(abilities ? { abilities: { ...abilities, route: abilities.route.map(transform) } } : {}),
            ...(swim
                ? { swim: { ...swim, route: swim.route.map((point) => ({ ...point, ...transform(point) })) } }
                : {}),
            ...(behavior
                ? { behavior: { ...behavior, home: transform(behavior.home), route: behavior.route.map(transform) } }
                : {})
        };
    }
    return { pending: member(pending), companions: companions?.map(member) };
}

export function moveHome(world: FjordWorld, before: WorldObject, kept: WorldObject): FjordWorld | string {
    if (!before.group) {
        return placeObject(world, kept, 'move');
    }
    const companions = moveSource(world, before).filter((item) => item !== before);
    const moved = transformCollection({ pending: before, companions }, kept);
    if (moved.pending.height !== kept.height) {
        return 'No room to lift this group. Choose a different height.';
    }
    return placementWorld(world, 'move', moved);
}
