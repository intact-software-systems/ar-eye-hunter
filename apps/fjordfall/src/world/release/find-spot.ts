import type { Placement } from '../collection.ts';
import type {
    FjordWorld,
    GroundPoint,
    WorldObject
} from '../fjord-world.ts';
import type { Footprint } from '../geometry/footprint.ts';
import { coveWaterIssue } from '../geometry/placement-issue.ts';
import { createClearanceCheck, createSiteCheck } from './site-clearance.ts';

export const surfaces = ['Land', 'Road', 'Water', 'Air'] as const;

export type Surface = typeof surfaces[number];

interface SpotSearch extends Placement {
    readonly gridSnap?: boolean;
    readonly refineWaterHome?: boolean;
    readonly exact?: boolean;
    readonly radius?: number;
    readonly clearAhead?: number;
    readonly clearBehind?: number;
    readonly preferredSpacing?: number;
    readonly skip?: readonly GroundPoint[];
}

export const spotSearchRadius = 24;

const nearby = computeOffsets(spotSearchRadius);

const snapped = nearby.filter(({ x, z }) => Number.isInteger(x) && Number.isInteger(z));

// The tenths between a half-metre suggestion and its grid neighbours.
const tenths = [-4, -3, -2, -1, 0, 1, 2, 3, 4];
const adjustments = tenths.flatMap((x) => tenths.map((z) => ({ x, z })));

export function spotSearchOrigin(point: GroundPoint, gridSnap = false) {
    const unit = gridSnap ? 1 : 2;
    return { x: Math.round(point.x * unit) / unit, z: Math.round(point.z * unit) / unit };
}

export function findSpot(
    world: FjordWorld,
    search: SpotSearch,
    surface: Surface
): WorldObject | string {
    const { pending, companions, gridSnap, exact, radius = spotSearchRadius } = search;
    const members = [pending, ...companions ?? []];
    const coveIssue = !world.terrain && surface === 'Water' ? members.map(coveWaterIssue).find(Boolean) : undefined;
    if (coveIssue) {
        return coveIssue;
    }
    if (surface !== 'Water' && members.some((item) => item.swim)) {
        return 'Choose Water for a swimming creation.';
    }
    const heights = members.map((item) => item.height ?? 0);
    const depth = surface === 'Water' && members.length === 1 ? Math.max(0, -heights[0]) : 0;
    const lift = (surface === 'Air' ? 4 : -depth) - Math.min(...heights);
    if (Math.max(...heights) + lift > 64) {
        return 'Lower the group before lifting it into the air.';
    }

    const { clear, waterHint } = createClearanceCheck(world, surface, {
        members,
        clearAhead: search.clearAhead ?? 0,
        clearBehind: search.clearBehind,
        depth
    });
    const height = heights[0] + lift;
    if (exact) {
        return clear(pending)
            ? { ...pending, height }
            : surface === 'Water'
            ? 'No clear water here. ' + waterHint()
            : 'Choose a clear ' + surface.toLowerCase() + ' spot away from other creations and spawn.';
    }

    const origin = spotSearchOrigin(pending, gridSnap);
    let nearest: WorldObject | undefined;
    const spacing = search.preferredSpacing ?? 0;
    function available(point: GroundPoint) {
        return !search.skip?.some((spot) => (spot.x - point.x) ** 2 + (spot.z - point.z) ** 2 < 4) && clear(point);
    }
    for (const delta of gridSnap ? snapped : nearby) {
        if (delta.x ** 2 + delta.z ** 2 > radius ** 2) {
            break;
        }
        const x = origin.x + delta.x;
        const z = origin.z + delta.z;
        if (!available({ x, z })) {
            continue;
        }
        const candidate = { ...pending, x, z, height };
        if (search.refineWaterHome && surface === 'Water' && !gridSnap && !spacing) {
            return refineWaterHome(origin, candidate, available);
        }
        if (spacing === 0 || world.objects.every((home) => Math.hypot(home.x - x, home.z - z) >= spacing)) {
            return candidate;
        }
        nearest ??= candidate;
    }
    if (nearest) {
        return nearest;
    }
    const hint = surface === 'Water' ? waterHint() : 'Try another area.';
    return 'No clear ' + surface.toLowerCase() + ' within ' + radius + ' m. ' + hint;
}

function refineWaterHome(origin: GroundPoint, home: WorldObject, available: (point: GroundPoint) => boolean) {
    let best = home;
    let distance = Math.hypot(home.x - origin.x, home.z - origin.z);
    for (const delta of adjustments) {
        const x = (home.x * 10 + delta.x) / 10;
        const z = (home.z * 10 + delta.z) / 10;
        const next = Math.hypot(x - origin.x, z - origin.z);
        if (next < distance && available({ x, z })) {
            best = { ...home, x, z };
            distance = next;
        }
    }
    return best;
}

// A building needs one level foundation, even where individual pieces would fit on different terraces.
export function findBuildingSite(
    world: FjordWorld,
    foundation: Footprint,
    surface: 'Land' | 'Road' = 'Land'
): GroundPoint | undefined {
    const clear = createSiteCheck(world, surface, []);
    for (const delta of nearby) {
        const box = { ...foundation, x: foundation.x + delta.x, z: foundation.z + delta.z };
        if (clear(box)) {
            return box;
        }
    }
}

function computeOffsets(reach: number) {
    const points: GroundPoint[] = [];
    for (let z = -reach; z <= reach; z += .5) {
        for (let x = -reach; x <= reach; x += .5) {
            if (x * x + z * z <= reach * reach) {
                points.push({ x, z });
            }
        }
    }
    return points.sort((a, b) => a.x * a.x + a.z * a.z - b.x * b.x - b.z * b.z);
}
