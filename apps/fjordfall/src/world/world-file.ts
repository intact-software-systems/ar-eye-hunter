import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import { Either } from '@shared/resilience/Either.ts';

import { exposedFaces } from '../drawing/exposed-faces.ts';
import {
    AREA,
    computeVolume,
    MAX_DEPTH
} from '../drawing/extrusion.ts';
import { gameIssues } from '../games/game-definition.ts';
import { validDrawing } from '../layers/drawing-layers.ts';
import { validFacePaint } from '../materials/face-paint.ts';
import { swimSiteIssue } from '../play/swimming/swim-issue.ts';
import { validateTerrain } from '../terrain/validate-terrain.ts';
import { groupIssue, type Placement } from './collection.ts';
import type { FjordWorld } from './fjord-world.ts';
import { isWorldShape } from './geometry/is-world-shape.ts';
import { objectIssues } from './geometry/object-issues.ts';
import {
    placementBounds,
    supported,
    type PlacementBounds
} from './geometry/placement-bounds.ts';
import { placementIssue } from './geometry/placement-issue.ts';

export const FILE_LIMIT = 4 * 1024 * 1024;
const encoder = new TextEncoder();

export async function readWorldFile(file: File, slotId?: string): Promise<Either<string, FjordWorld>> {
    if (file.size > FILE_LIMIT) {
        return Either.ofLeft('File exceeds 4 MiB.');
    }
    try {
        const value: ApiJsonValue = JSON.parse(await file.text());
        const result = inspectWorld(value, slotId);
        return result.world && !result.issues.length
            ? Either.ofRight(result.world)
            : Either.ofLeft(result.issues.join(' '));
    }
    catch {
        return Either.ofLeft('Cannot read this world file.');
    }
}
export function validateWorld(value: ApiJsonValue | FjordWorld) {
    return inspectWorld(value).issues;
}

// Only placement conflicts have a safe, useful preview.
export function inspectWorld(value: ApiJsonValue | FjordWorld, slotId?: string, placing?: Placement) {
    if (!isWorldShape(value)) {
        return {
            world: undefined,
            issues: ['Invalid world, unsupported version or limit exceeded (64 objects, 8 rules, 4 actions).']
        };
    }
    const world = slotId ? { ...value, id: slotId } : value;
    if (encoder.encode(JSON.stringify(world)).length > FILE_LIMIT) {
        return { world: undefined, issues: ['World exceeds 4 MiB. Remove a creation.'] };
    }
    if (!validDrawing(world.sketch)) {
        return { world: undefined, issues: ['Invalid drawing layers.'] };
    }
    const issues: string[] = [];
    if (world.terrain) {
        const problem = validateTerrain(world.terrain);
        if (problem) {
            return { world: undefined, issues: [problem] };
        }
    }
    if (world.game) {
        if (!supported(world.terrain, { ...world.game.spawn, width: 0.64, depth: 0.64, yaw: 0 })) {
            issues.push('Choose a spawn point on the map.');
        }
        issues.push(...gameIssues(world.game, world.objects));
    }
    const ids = new Set(world.objects.map((item) => item.id));
    if (ids.size !== world.objects.length) {
        issues.push('Object IDs must be unique.');
    }
    const groupError = groupIssue(world);
    if (groupError) {
        issues.push(groupError);
    }
    return inspectPlacements(world, issues, placing);
}
function inspectPlacements(world: FjordWorld, issues: string[], placing?: Placement) {
    const bounds: PlacementBounds[] = [];
    let blocks = 0, faces = 0;
    for (const item of [...world.objects, undefined]) {
        const sketch = item?.sketch ?? world.sketch;
        if (Object.keys(sketch.overrides).some((key) => Number(key) >= AREA * MAX_DEPTH)) {
            return { world: undefined, issues: ['Block outside the grid.'] };
        }
        const volume = computeVolume(sketch);
        if (!validFacePaint(sketch, volume.cells)) {
            return { world: undefined, issues: ['Paint faces on solid blocks only.'] };
        }
        blocks += volume.count;
        if (blocks > 250000) {
            return { world: undefined, issues: ['Too many blocks. Reduce depth or remove an object.'] };
        }
        for (const _face of exposedFaces(volume.cells)) {
            if (++faces > 160000) {
                return { world: undefined, issues: ['Too many exposed faces. Fill gaps or reduce depth.'] };
            }
        }
        if (item) {
            issues.push(...objectIssues(item, volume.cells, world));
            bounds.push(placementBounds(item, world.terrain, volume));
        }
    }
    if (issues.length) {
        return { world: undefined, issues };
    }
    const placed: PlacementBounds[] = [];
    for (const [index, box] of bounds.entries()) {
        const item = world.objects[index];
        const water = swimSiteIssue(item, world);
        if (water) {
            issues.push(water);
        }
        const existing = item.id !== placing?.pending.id &&
            !placing?.companions?.some((member) => member.id === item.id);
        const issue = placementIssue(box, placed, { item, terrain: world.terrain, existing });
        if (issue) {
            issues.push(issue);
        }
        placed.push(box);
    }
    return { world, issues };
}
