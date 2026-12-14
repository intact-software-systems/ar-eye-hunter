import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import { Either } from '@shared/resilience/Either.ts';
import { gameIssues } from '../games/game-definition.ts';
import { validDrawing } from '../layers/drawing-layers.ts';
import { validFacePaint } from '../materials/face-paint.ts';
import { materialFor } from '../play/material-physics.ts';
import { groundLevel, validateTerrain } from '../terrain/voxel-world.ts';
import { groupIssue } from './collection.ts';
import { objectIssues } from './object-issues.ts';

import { AREA, computeSize, computeVolume, exposedFaces, MAX_DEPTH } from '../drawing/extrusion.ts';
import type { FjordWorld, WorldObject } from './fjord-world.ts';
import { computeFootprint, onGround, overlaps, projectedRadius, spawnPad, type Footprint } from './footprint.ts';
import { isWorldShape } from './is-world-shape.ts';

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

function supported(terrain: FjordWorld['terrain'], box: Footprint) {
    if (!terrain) {
        return onGround(box);
    }
    const dx = projectedRadius(box, 0), dz = projectedRadius(box, Math.PI / 2);
    for (let x = Math.floor(box.x - dx); x < Math.ceil(box.x + dx); x++) {
        for (let z = Math.floor(box.z - dz); z < Math.ceil(box.z + dz); z++) {
            if (groundLevel(terrain, { x, z }) <= -256) {
                return false;
            }
        }
    }
    return true;
}
interface PlacementBounds extends Footprint {
    readonly bottom: number;
    readonly top: number;
    readonly floats: boolean;
}

export function placementBounds(
    item: WorldObject,
    terrain?: FjordWorld['terrain'],
    volume = computeVolume(item.sketch)
): PlacementBounds {
    const bottom = (terrain ? groundLevel(terrain, item) : 0) + (item.height ?? 0);
    return {
        ...computeFootprint(item, volume),
        bottom,
        top: bottom + computeSize(volume, item.scale).height,
        floats: materialFor(item) === 'Wood' || item.abilities?.enabled.includes('Float') === true
    };
}
export function placementIssue(
    box: PlacementBounds,
    bounds: readonly PlacementBounds[],
    terrain?: FjordWorld['terrain']
) {
    if (box.width <= 0) {
        return 'Draw some blocks first.';
    }
    const afloat = !terrain && box.floats && Math.abs(box.x) + projectedRadius(box, 0) <= 18 &&
        box.z - projectedRadius(box, Math.PI / 2) >= -42 && box.z + projectedRadius(box, Math.PI / 2) <= 18;
    if (!afloat && !supported(terrain, box)) {
        return 'Place entirely on the banks or bridge.';
    }
    if (overlaps(box, spawnPad)) {
        return 'Keep the spawn pad clear.';
    }
    if (
        bounds.some((other) => other.bottom < box.top - 1e-8 && box.bottom < other.top - 1e-8 && overlaps(other, box))
    ) {
        return 'Objects cannot overlap.';
    }
}

// Only placement conflicts have a safe, useful preview.
export function inspectWorld(value: ApiJsonValue | FjordWorld, slotId?: string) {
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
    for (const box of bounds) {
        const issue = placementIssue(box, placed, world.terrain);
        if (issue) {
            issues.push(issue);
        }
        placed.push(box);
    }
    return { world, issues };
}
