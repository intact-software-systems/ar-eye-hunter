import { MAX_DEPTH } from '../../drawing/extrusion.ts';
import { replaceObject } from '../fjord-world.ts';
import { preview } from '../placement/preview.ts';
import { fitsDraft } from './edit-blocks.ts';
import { commit } from './editor-history.ts';
import {
    prepareCopy,
    previewRevision,
    resolveMountRepairs,
    type MountRepairs,
    type RevisionPreview
} from './revision-preview.ts';
import type { StudioSession } from './studio-session.ts';

export function depth(session: StudioSession, depth: number) {
    const item = session.view.pending ?? session.selection;
    if (!item || item.sketch.depth === depth || !Number.isInteger(depth) || depth < 1 || depth > MAX_DEPTH) {
        return;
    }
    const revision = previewRevision(session.view, item, depth);
    if (revision.destructive || revision.blocked) {
        session.publish({ revision, notice: '' });
        return;
    }
    applyRevision(session, revision);
}
export async function resolveRevision(
    session: StudioSession,
    choice: 'update' | 'copy' | 'cancel',
    repairs: MountRepairs = {}
) {
    const staged = session.view.revision;
    if (!staged || staged.saving) {
        return;
    }
    if (choice === 'cancel') {
        session.publish({ revision: undefined, notice: '' });
        return;
    }
    const source = session.view.pending ?? (staged.kind === 'Redraw' ? session.view.draft : session.selection);
    if (source !== staged.before || session.view.busy || session.archiving) {
        session.message('Check the current drawing before changing it.');
        return;
    }
    const revision = resolveMountRepairs(session.view, staged, repairs);
    if (!revision) {
        session.message('Pick a free side for each loose part or remove it.');
        return;
    }
    if (choice === 'update' && !revision.blocked) {
        applyRevision(session, revision);
    }
    if (choice === 'copy' && revision.canCopy && session.view.draft) {
        await copyRevision(session, staged, revision);
    }
}
async function copyRevision(session: StudioSession, staged: RevisionPreview, resolved: RevisionPreview) {
    const copy = prepareCopy(session.view, resolved, session.dependencies.nextId);
    if (!copy.draft) {
        session.message(copy.error ?? 'Could not copy this creation.');
        return;
    }
    const draftSource = staged.kind === 'Redraw' ? session.view.world.sketch : session.view.draftSource;
    if (!fitsDraft(session, copy.draft, draftSource)) {
        return;
    }
    const saving = { ...staged, saving: true };
    session.publish({ revision: saving, notice: '' });
    const result = await session.files.saveVersion(copy.version);
    if (session.view.revision !== saving || session.disposed) {
        return;
    }
    if (!result.right) {
        session.publish({ revision: staged, notice: result.left! });
        return;
    }
    session.tabs.resetCreation();
    session.publish({
        ...session.tabs.open('Create', session.view),
        draft: copy.draft,
        draftCopyOf: staged.before.id,
        selected: copy.draft.id,
        draftSource,
        notice: 'Original saved in My library under ' + copy.version.folder + '.',
        noticeKind: 'success'
    });
}
function applyRevision(session: StudioSession, { after, kind }: RevisionPreview) {
    const { draft, world, pending } = session.view;
    if (pending) {
        preview(session, after);
        return;
    }
    if (draft && draft.id === after.id && (kind === 'Redraw' || session.view.mode === 'Create')) {
        const draftSource = kind === 'Redraw' ? world.sketch : session.view.draftSource;
        if (!fitsDraft(session, after, draftSource)) {
            return;
        }
        session.tabs.recordCreation(session.view);
        session.publish({
            ...session.tabs.open('Create', session.view),
            draft: after,
            draftSource,
            partTool: undefined
        });
        return;
    }
    if (commit(session, replaceObject(world, after))) {
        session.partTool();
    }
}
