import { jsonEquals } from '@shared/repository/state-utils.ts';

import { palette } from '../drawing/palette.ts';
import { protectedPartIssue } from '../drawing/reconcile-creation.ts';
import { withFaceFinishes } from '../materials/face-paint.ts';
import { mergeFaceFinishes } from '../materials/merge-face-finishes.ts';
import type { FjordWorld, WorldObject } from '../world/fjord-world.ts';
import { validateWorld } from '../world/world-file.ts';
import { versionHistory, type LibraryVersion } from './library-version.ts';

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
    const { parts: removed, surfaceEffects, paintProperties, ...rest } = placed;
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

function designConflict(placed: WorldObject, source: WorldObject, target: WorldObject) {
    const names = { swimDesign: 'swim design', travelDesign: 'wings, wheels or legs', faceDesign: 'face' };
    for (const key of ['swimDesign', 'travelDesign', 'faceDesign'] as const) {
        if (!jsonEquals(placed[key], source[key]) && !jsonEquals(placed[key], target[key])) {
            return 'Local edits to the ' + names[key] + ' conflict. Keep this copy or detach it.';
        }
    }
    if (placed.faceDesign && !target.faceDesign) {
        return 'This update removes your face. Keep this copy or detach it.';
    }
    if ((placed.swimDesign && !target.swimDesign) || (placed.swimDesign?.fin && !target.swimDesign?.fin)) {
        return 'This update removes your swim design or fin. Keep this copy or detach it.';
    }
    for (const pair of ['wings', 'wheels', 'gait'] as const) {
        if (placed.travelDesign?.[pair] && !target.travelDesign?.[pair]) {
            return 'This update removes your ' + pair + '. Keep this copy or detach it.';
        }
    }
}

// Part IDs are scoped to a placement. Preserve those referenced by rules here and elsewhere in the world.
function mergeParts(placed: WorldObject, source: WorldObject, target: WorldObject) {
    const local = placed.parts ?? [];
    const previous = source.parts ?? [];
    if (
        local.length !== previous.length ||
        previous.some((part, i) => !jsonEquals({ ...part, id: local[i].id }, local[i]))
    ) {
        return 'The parts were edited here. Keep this copy or detach it.';
    }
    const matched = new Set<number>();
    const parts = target.parts?.map((part) => {
        const sameId = previous.findIndex((other) => other.id === part.id);
        const matches = previous.filter((other) => other.name === part.name);
        const index = sameId >= 0 ? sameId : matches.length === 1 ? previous.indexOf(matches[0]) : -1;
        if (index < 0) {
            return part;
        }
        matched.add(index);
        return { ...part, id: local[index].id };
    });
    if (matched.size !== local.length) {
        return 'The new version removes or renames an existing part. Check its links before replacing it.';
    }
    return parts;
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
