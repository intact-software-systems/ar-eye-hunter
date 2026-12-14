import { createSeededRandom } from '@shared/random/create-seeded-random.ts';
import { groundLevel } from '../terrain/voxel-world.ts';
import { collectionPlacement, duplicateCreations, moveSource, transformCollection } from './collection.ts';
import type { FjordWorld, GroundPoint, WorldObject } from './fjord-world.ts';
import { placementBounds, placementIssue, validateWorld } from './world-file.ts';

export const repeatModes = ['Paint', 'Line', 'Scatter'] as const;
export interface RepeatStroke {
    readonly source: string;
    readonly mode: typeof repeatModes[number];
    readonly points: readonly GroundPoint[];
    readonly spacing: number;
    readonly seed: number;
    readonly radius: number;
    readonly count: number;
}
function* samples({ mode, points, spacing, seed, radius }: RepeatStroke) {
    const first = points[0];
    if (mode === 'Scatter') {
        const random = createSeededRandom(seed);
        const center = points.at(-1)!;
        for (let i = 0; i < 256; i++) {
            const angle = 2 * Math.PI * random(), distance = radius * Math.sqrt(random());
            yield { x: center.x + Math.cos(angle) * distance, z: center.z + Math.sin(angle) * distance };
        }
        return;
    }
    yield first;
    const path = mode === 'Line' ? [first, points.at(-1)!] : points;
    let remaining = spacing;
    for (let i = 1; i < path.length; i++) {
        const a = path[i - 1], b = path[i];
        const dx = b.x - a.x, dz = b.z - a.z;
        const length = Math.hypot(dx, dz);
        if (!length) {
            continue;
        }
        while (remaining <= length + 1e-9) {
            yield { x: a.x + dx * remaining / length, z: a.z + dz * remaining / length };
            remaining += spacing;
        }
        remaining -= length;
    }
}
export function repeatCreations(world: FjordWorld, stroke: RepeatStroke, nextId: () => string) {
    const copies: WorldObject[] = [];
    const sites: GroundPoint[] = [];
    let skipped = 0;
    const result = (issue: string) => ({ copies, skipped, issue });
    const selected = world.objects.find((item) => item.id === stroke.source);
    if (!selected) {
        return result('Select a creation first.');
    }
    if (!Number.isFinite(stroke.spacing) || stroke.spacing < .5 || stroke.spacing > 32) {
        return result('Choose spacing between 0.5 and 32 m.');
    }
    if (stroke.points.some((p) => !Number.isFinite(p.x) || !Number.isFinite(p.z))) {
        return result('Choose a finite point.');
    }
    if (stroke.mode === 'Scatter') {
        if (!Number.isInteger(stroke.count) || stroke.count < 1 || stroke.count > 24) {
            return result('Choose a count between 1 and 24.');
        }
        if (!Number.isFinite(stroke.radius) || stroke.radius <= 0 || stroke.radius > 24) {
            return result('Choose a radius up to 24 m.');
        }
    }
    if (!stroke.points.length) {
        return result('');
    }
    const members = moveSource(world, selected);
    if (world.objects.length + members.length > 64) {
        return result('No room for a copy. A world can hold 64 creations.');
    }
    const occupied = world.objects.map((item) => placementBounds(item, world.terrain));
    const anchor = members.find((item) => item.id === item.group) ?? selected;
    const shapes = members.map((item) => placementBounds(item, world.terrain));
    let lastIssue = '';
    for (const site of samples(stroke)) {
        if (sites.length + skipped >= 256) {
            return result('Shorten the stroke or increase spacing.');
        }
        if (stroke.mode === 'Scatter') {
            if (sites.length >= stroke.count) {
                break;
            }
            if (sites.some((other) => Math.hypot(site.x - other.x, site.z - other.z) < stroke.spacing)) {
                continue;
            }
        }
        const stamp = shapes.map((box, index) => {
            const x = site.x + (box.x - anchor.x), z = site.z + (box.z - anchor.z);
            const bottom = (world.terrain ? groundLevel(world.terrain, { x, z }) : 0) + (members[index].height ?? 0);
            return { ...box, x, z, bottom, top: bottom + (box.top - box.bottom) };
        });
        const issue = stamp.map((box) => placementIssue(box, occupied, world.terrain)).find(Boolean);
        if (issue) {
            skipped++;
            lastIssue = issue;
            continue;
        }
        if (occupied.length + members.length > 64) {
            return result('Too many copies. A world can hold 64 creations.');
        }
        const copy = duplicateCreations(world.id, members, nextId);
        if (!copy.right) {
            return result(copy.left!);
        }
        const items = copy.right.objects;
        const group = items.length === 1 ? { pending: items[0] } : collectionPlacement(items);
        const placed = transformCollection(group, { ...group.pending, x: site.x, z: site.z });
        copies.push(placed.pending, ...placed.companions ?? []);
        occupied.push(...stamp);
        sites.push(site);
    }
    if (stroke.mode === 'Scatter') {
        skipped = stroke.count - sites.length;
    }
    if (!copies.length) {
        return result(lastIssue || 'Choose another spot.');
    }
    return result(validateWorld({ ...world, objects: [...world.objects, ...copies] })[0] ?? '');
}
