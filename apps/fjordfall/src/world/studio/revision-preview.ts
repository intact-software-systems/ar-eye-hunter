import { computeLooseMounts, hiddenSupport } from '../../drawing/block-mount.ts';
import { computeVolume } from '../../drawing/extrusion.ts';
import { reconcileCreation, type CreationRevision } from '../../drawing/revision/reconcile-creation.ts';
import type { Drawing } from '../../layers/drawing-layers.ts';
import type { LibraryVersion } from '../../library/library-version.ts';
import { duplicateCreations, placementWorld } from '../collection.ts';
import {
    createWorld,
    placeObject,
    replaceObject,
    type WorldObject
} from '../fjord-world.ts';
import type { StudioView } from '../studio-view.ts';
import { inspectWorld } from '../world-file.ts';

export interface MountRepairs {
    readonly fin?: number | 'remove';
    readonly face?: number | 'remove';
}

export interface RevisionPreview extends CreationRevision {
    readonly needsFace: boolean;
    readonly needsFin: boolean;
    readonly canCopy: boolean;
    readonly saving: boolean;
}

export function previewRevision(view: StudioView, before: WorldObject, change: number | Drawing): RevisionPreview {
    return reviewRevision(view, reconcileCreation(before, change, view.draftSource));
}

export function previewBlockRepair(view: StudioView, before: WorldObject, after: WorldObject) {
    if (
        (!before.swimDesign?.fin && !before.faceDesign) ||
        (before.sketch === after.sketch && before.parts === after.parts)
    ) {
        return;
    }
    const { needsFin, needsFace } = computeLooseMounts(after, computeVolume(after.sketch).cells);
    if (!needsFin && !needsFace) {
        return;
    }
    return reviewRevision(view, { before, after, kind: 'Blocks', details: [], blocked: '', destructive: true });
}

function reviewRevision(view: StudioView, edit: CreationRevision): RevisionPreview {
    const volume = computeVolume(edit.after.sketch);
    const { needsFin, needsFace } = computeLooseMounts(edit.after, volume.cells);
    const after = repairMounts(edit.after, {
        fin: needsFin ? 'remove' : undefined,
        face: needsFace ? 'remove' : undefined
    });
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
        needsFace,
        blocked,
        destructive: edit.destructive || needsFin || needsFace,
        canCopy: privateDraft && !view.editing && !issue && volume.count > 0,
        saving: false
    };
}

function repairMounts(item: WorldObject, { face, fin }: MountRepairs): WorldObject {
    const { faceDesign, ...rest } = item;
    let after: WorldObject = item;
    if (faceDesign && face !== undefined) {
        after = face === 'remove' ? rest : { ...rest, faceDesign: { ...faceDesign, face } };
    }
    if (item.swimDesign?.fin && fin !== undefined) {
        const { fin: original, ...heading } = item.swimDesign;
        return { ...after, swimDesign: fin === 'remove' ? heading : { ...heading, fin: { ...original, face: fin } } };
    }
    return after;
}

export function resolveMountRepairs(view: StudioView, revision: RevisionPreview, repairs: MountRepairs) {
    const { needsFace, needsFin } = revision;
    if (!needsFin && !needsFace) {
        return revision;
    }
    const { face, fin } = repairs;
    if (
        needsFace !== (face !== undefined) || needsFin !== (fin !== undefined) ||
        (typeof fin === 'number' && hiddenSupport(revision.after, fin))
    ) {
        return;
    }
    const after = repairMounts(revision.after, repairs);
    const repaired = reviewRevision(view, { ...revision, after });
    return repaired.needsFin || repaired.needsFace ? undefined : repaired;
}

export function prepareCopy(view: StudioView, revision: RevisionPreview, nextId: () => string) {
    const original = view.draft;
    if (
        !original || original.id !== revision.before.id || (view.pending ?? original) !== revision.before ||
        !revision.canCopy || revision.needsFin || revision.needsFace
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
