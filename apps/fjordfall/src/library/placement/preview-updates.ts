import { jsonEquals } from '@shared/repository/state-utils.ts';

import { palette } from '../../drawing/palette.ts';
import { protectedPartIssue } from '../../drawing/revision/reconcile-parts.ts';
import { withFaceFinishes } from '../../materials/face-paint.ts';
import { mergeFaceFinishes } from '../../materials/merge-face-finishes.ts';
import type { FjordWorld, WorldObject } from '../../world/fjord-world.ts';
import { validateWorld } from '../../world/world-file.ts';
import { type LibraryVersion } from '../library-version.ts';
import { versionHistory } from '../version-history.ts';
import { designConflict, mergeParts } from './merge-placement.ts';

interface UpdateRequest {
    readonly world: FjordWorld;
    readonly versions: LibraryVersion[];
    readonly target: LibraryVersion;
    readonly ids: readonly string[];
}
interface Preview {
    readonly world?: FjordWorld;
    readonly issues: readonly string[];
}

function mergePaint<T>(
    local: Readonly<Partial<Record<number, T>>> = {},
    source: Readonly<Partial<Record<number, T>>> = {},
    target: Readonly<Partial<Record<number, T>>> = {}
) {
    const merged = { ...local };
    for (let ink = 1; ink <= palette.length; ink++) {
        const prior = source[ink], incoming = target[ink];
        if (jsonEquals(prior, incoming) || jsonEquals(local[ink], incoming)) {
            continue;
        }
        if (!jsonEquals(local[ink], prior)) {
            return;
        }
        if (incoming === undefined) {
            delete merged[ink];
        }
        else {
            merged[ink] = incoming;
        }
    }
    return merged;
}

function updateModel(placed: WorldObject, source: WorldObject, target: WorldObject): WorldObject | string {
    const { faceFinishes: localFaces, ...localBlocks } = placed.sketch;
    const { faceFinishes: priorFaces, ...priorBlocks } = source.sketch;
    const { faceFinishes: nextFaces, ...nextBlocks } = target.sketch;
    if (!jsonEquals(localBlocks, priorBlocks) && !jsonEquals(localBlocks, nextBlocks)) {
        return 'The blocks were edited here. Keep this copy or detach it.';
    }
    const faces = mergeFaceFinishes(source.sketch, placed.sketch, target.sketch);
    if (!faces) {
        return 'Face finishes conflict with the new design. Keep this copy or detach it.';
    }
    const conflict = designConflict(placed, source, target);
    if (conflict) {
        return conflict;
    }
    const parts = mergeParts(placed, source, target);
    if (typeof parts === 'string') {
        return parts;
    }
    const { parts: removed, surface: localSurface, surfaceEffects, paintProperties, ...rest } = placed;
    const surface = localSurface === source.surface ? target.surface : localSurface;
    const effects = mergePaint(surfaceEffects, source.surfaceEffects, target.surfaceEffects);
    if (!effects) {
        return 'The same surface effect changed here and in My library. Keep this copy or detach it.';
    }
    const finishes = mergePaint(paintProperties, source.paintProperties, target.paintProperties);
    if (!finishes) {
        return 'The same finish changed here and in My library. Keep this copy or detach it.';
    }
    const updated = {
        ...rest,
        ...(surface ? { surface } : {}),
        sketch: withFaceFinishes(target.sketch, faces),
        ...(target.faceDesign ? { faceDesign: target.faceDesign } : {}),
        ...(target.travelDesign ? { travelDesign: target.travelDesign } : {}),
        ...(target.swimDesign ? { swimDesign: target.swimDesign } : {}),
        ...(Object.keys(finishes).length ? { paintProperties: finishes } : {}),
        ...(Object.keys(effects).length ? { surfaceEffects: effects } : {}),
        name: placed.name === source.name ? target.name : placed.name,
        ...(parts ? { parts } : {})
    };
    return protectedPartIssue(placed, updated) || updated;
}

export function previewUpdates({ world, versions, target, ids }: UpdateRequest): Preview {
    const issues: string[] = [];
    if (!ids.length || !versions.includes(target) || (target.kind !== 'Draft' && target.kind !== 'Creation')) {
        return { issues: ['Choose a saved version and at least one placement.'] };
    }
    const history = versionHistory(target, versions);
    const objects = world.objects.map((item) => {
        if (!ids.includes(item.id)) {
            return item;
        }
        const source = history.find((v) => v.id === item.libraryVersion);
        if (source === target) {
            return item;
        }
        if (!source) {
            issues.push(item.name + ' is no longer linked to an earlier version.');
            return item;
        }
        const updated = updateModel(item, source.world.objects[0], target.world.objects[0]);
        if (typeof updated === 'string') {
            issues.push(item.name + ' · ' + updated);
            return item;
        }
        return { ...updated, libraryVersion: target.id };
    });
    if (objects.filter((item) => ids.includes(item.id)).length !== ids.length) {
        issues.push('The selection changed. Choose the placements again.');
    }
    if (issues.length) {
        return { issues };
    }
    if (objects.every((item, i) => item === world.objects[i])) {
        return { issues: ['Already on this version.'] };
    }
    const candidate = { ...world, objects };
    const invalid = validateWorld(candidate);
    return invalid.length ? { issues: invalid } : { world: candidate, issues: [] };
}
