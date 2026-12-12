import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import { Either } from '@shared/resilience/Either.ts';
import { abilityConflict } from '../abilities/ability.ts';
import { gameIssues } from '../games/game-definition.ts';
import { validateParts } from '../parts/part-selection.ts';
import { groundLevel, validateTerrain } from '../terrain/voxel-world.ts';

import { AREA, computeVolume, exposedFaces, MAX_DEPTH } from '../drawing/extrusion.ts';
import { teleportIssue, validateRules } from '../rules/object-rule.ts';
import type { FjordWorld } from './fjord-world.ts';
import { computeFootprint, onGround, overlaps, spawnPad, type Footprint } from './footprint.ts';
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

function placementIssue(box: Footprint, bounds: readonly Footprint[], terrain?: FjordWorld['terrain']) {
    if (box.width <= 0) {
        return 'Draw some blocks first.';
    }
    if (terrain ? groundLevel(terrain, box) <= -256 : !onGround(box)) {
        return 'Place entirely on the banks or bridge.';
    }
    if (overlaps(box, spawnPad)) {
        return 'Keep the spawn pad clear.';
    }
    if (bounds.some((other) => overlaps(other, box))) {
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
    const issues: string[] = [];
    if (world.terrain) {
        const problem = validateTerrain(world.terrain);
        if (problem) {
            return { world: undefined, issues: [problem] };
        }
    }
    if (world.game) {
        issues.push(...gameIssues(world.game, world.objects));
    }
    const ids = new Set(world.objects.map((item) => item.id));
    if (ids.size !== world.objects.length) {
        issues.push('Object IDs must be unique.');
    }
    const bounds: Footprint[] = [];
    let blocks = 0, faces = 0;
    for (const item of [...world.objects, undefined]) {
        const sketch = item?.sketch ?? world.sketch;
        if (Object.keys(sketch.overrides).some((key) => Number(key) >= AREA * MAX_DEPTH)) {
            return { world: undefined, issues: ['Block outside the grid.'] };
        }
        const volume = computeVolume(sketch);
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
            if (item.camera && !volume.cells[item.camera.block]) {
                issues.push('Choose a solid block for the camera.');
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
            for (const rule of item.rules) {
                for (const action of rule.actions) {
                    if (action.kind === 'Start animation' || action.kind === 'Stop animation') {
                        const target = action.target === 'self'
                            ? item
                            : world.objects.find((other) => other.id === action.target);
                        if (!target?.parts?.some((part) => part.id === action.name && part.clip)) {
                            issues.push('Choose an animated part.');
                        }
                    }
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
            issues.push(...validateRules(item.rules, ids));
            bounds.push(computeFootprint(item, volume));
        }
    }
    if (issues.length) {
        return { world: undefined, issues };
    }
    const placed: Footprint[] = [];
    for (const box of bounds) {
        const issue = placementIssue(box, placed, world.terrain);
        if (issue) {
            issues.push(issue);
        }
        placed.push(box);
    }
    return { world, issues };
}
