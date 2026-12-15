import { computeVolume } from '../drawing/extrusion.ts';
import { reconcileCreation, type CreationRevision } from '../drawing/reconcile-creation.ts';
import type { Drawing } from '../layers/drawing-layers.ts';
import type { LibraryVersion } from '../library/library-version.ts';
import { validFinMount } from '../swimming/swim-design.ts';
import { duplicateCreations, placementWorld } from './collection.ts';
import {
    createWorld,
    placeObject,
    replaceObject,
    type WorldObject
} from './fjord-world.ts';
import type { StudioView } from './studio-view.ts';
import { inspectWorld } from './world-file.ts';

export interface RevisionPreview extends CreationRevision {
    readonly needsFin: boolean;
    readonly canCopy: boolean;
    readonly saving: boolean;
}

export function previewRevision(view: StudioView, before: WorldObject, change: number | Drawing): RevisionPreview {
    return reviewRevision(view, reconcileCreation(before, change, view.draftSource));
}

export function previewBlockRepair(view: StudioView, before: WorldObject, after: WorldObject) {
    if (
        !before.swimDesign?.fin || before.sketch === after.sketch ||
        validFinMount(after.swimDesign, computeVolume(after.sketch).cells)
    ) {
        return;
    }
    return reviewRevision(view, { before, after, kind: 'Blocks', details: [], blocked: '', destructive: true });
}

function reviewRevision(view: StudioView, edit: CreationRevision): RevisionPreview {
    const volume = computeVolume(edit.after.sketch);
    const needsFin = !validFinMount(edit.after.swimDesign, volume.cells);
    const after = needsFin ? repairFin(edit.after, 'remove') : edit.after;
    const privateDraft = view.draft?.id === edit.before.id;
    const candidate = view.pending
        ? placementWorld(view.world, view.placement, { pending: after, companions: view.companions })
        : privateDraft && !view.editing
        ? placeObject(view.world, after, 'new')
        : replaceObject(view.world, after);
    const result = inspectWorld(candidate);
    const issue = (!result.world || (!privateDraft && !view.pending)) ? result.issues[0] : '';
    const blocked = edit.blocked || issue || (volume.count ? '' : 'Keep at least one block.');
    return {
        ...edit,
        needsFin,
        blocked,
        destructive: edit.destructive || needsFin,
        canCopy: privateDraft && !view.editing && !issue && volume.count > 0,
        saving: false
    };
}

function repairFin(item: WorldObject, choice: number | 'remove') {
    const design = item.swimDesign!;
    const { fin, ...heading } = design;
    return { ...item, swimDesign: choice === 'remove' ? heading : { ...heading, fin: { ...fin!, face: choice } } };
}

export function resolveFinRepair(view: StudioView, revision: RevisionPreview, choice?: number | 'remove') {
    if (!revision.needsFin) {
        return revision;
    }
    if (choice === undefined) {
        return;
    }
    const after = repairFin(revision.after, choice);
    if (
        typeof choice === 'number' &&
        (!Number.isInteger(choice) ||
            after.parts?.some((part) => part.hidden && part.blocks.includes(Math.floor(choice / 6))))
    ) {
        return;
    }
    const repaired = reviewRevision(view, { ...revision, after });
    return repaired.needsFin ? undefined : repaired;
}

export function prepareCopy(view: StudioView, revision: RevisionPreview, nextId: () => string) {
    const original = view.draft;
    if (
        !original || original.id !== revision.before.id || (view.pending ?? original) !== revision.before ||
        !revision.canCopy || revision.needsFin
    ) {
        return { error: 'Check your changes before copying.' };
    }
    const version: Omit<LibraryVersion, 'id'> = {
        format: 1,
        parent: '',
        folder: 'Workshop originals',
        kind: 'Creation',
        world: { ...createWorld(view.world.id), name: original.name, objects: [original] }
    };
    const copy = duplicateCreations(view.world.id, [revision.after], nextId);
    const draft = copy.right?.objects[0];
    if (!draft) {
        return { error: copy.left };
    }
    const result = inspectWorld(placeObject(view.world, draft, 'new'));
    return result.world ? { version, draft } : { error: result.issues[0] };
}
