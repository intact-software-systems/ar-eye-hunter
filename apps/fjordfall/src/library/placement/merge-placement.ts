import { jsonEquals } from '@shared/repository/state-utils.ts';

import type { WorldObject } from '../../world/fjord-world.ts';

export function designConflict(placed: WorldObject, source: WorldObject, target: WorldObject) {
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
export function mergeParts(placed: WorldObject, source: WorldObject, target: WorldObject) {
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
