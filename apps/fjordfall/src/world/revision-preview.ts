import { computeVolume, type Sketch } from '../drawing/extrusion.ts';
import { reconcileCreation, type CreationRevision } from '../drawing/reconcile-creation.ts';
import { copyWorld, externalReferences } from '../library/copy-world.ts';
import type { LibraryVersion } from '../library/library-version.ts';
import {
    createWorld,
    placeObject,
    replaceObject,
    type WorldObject
} from './fjord-world.ts';
import type { StudioView } from './studio-view.ts';
import { inspectWorld } from './world-file.ts';

export interface RevisionPreview extends CreationRevision {
    readonly canCopy: boolean;
    readonly saving: boolean;
}

export function previewRevision(view: StudioView, before: WorldObject, change: number | Sketch): RevisionPreview {
    const edit = reconcileCreation(before, change);
    const privateDraft = view.draft?.id === before.id;
    const candidate = privateDraft || view.pending
        ? placeObject(view.world, edit.after, view.pending ? view.placement : 'new')
        : replaceObject(view.world, edit.after);
    const result = inspectWorld(candidate);
    const issue = (!result.world || (!privateDraft && !view.pending)) ? result.issues[0] : '';
    return {
        ...edit,
        blocked: edit.blocked || issue || '',
        canCopy: privateDraft && !issue && computeVolume(edit.after.sketch).count > 0,
        saving: false
    };
}

export function prepareCopy(view: StudioView, revision: RevisionPreview, nextId: () => string) {
    const original = view.draft!;
    const version: Omit<LibraryVersion, 'id'> = {
        format: 1,
        parent: '',
        folder: 'Workshop originals',
        kind: 'Creation',
        world: { ...createWorld(view.world.id), name: original.name, objects: [original] }
    };
    // A duplicate in the same landscape keeps external object and animation targets.
    const source = { ...version.world, objects: [revision.after] };
    const links = new Map(externalReferences(source).map((ref) => [ref, ref.split('/').at(-1)!]));
    const copy = copyWorld(source, links, nextId);
    const draft = copy.right?.objects[0];
    if (!draft) {
        return { error: copy.left };
    }
    const result = inspectWorld(placeObject(view.world, draft, 'new'));
    return result.world ? { version, draft } : { error: result.issues[0] };
}
