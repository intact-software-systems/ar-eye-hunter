import { protectedPartIssue } from '../../drawing/revision/reconcile-parts.ts';
import { transformCollection } from '../collection.ts';
import { type WorldObject } from '../fjord-world.ts';
import { withPlacement } from '../history/build-workspace.ts';
import type { Surface } from '../release/find-spot.ts';
import { fitsRevisionPreview } from '../storage/workspace-size.ts';
import { computePlacementPreview } from '../studio-view.ts';
import { stageRepair } from '../studio/edit-blocks.ts';
import type { StudioSession } from '../studio/studio-session.ts';

export function preview(
    session: StudioSession,
    pending: WorldObject,
    search?: { readonly missingSurface: Surface | undefined; }
) {
    const { world, placement, draft, pending: original } = session.view;
    if (search?.missingSurface) {
        if (original === pending && !session.archiving) {
            session.publish({ missingSurface: search.missingSurface });
        }
        return;
    }
    if (original?.id === pending.id && original.sketch !== pending.sketch) {
        const issue = protectedPartIssue(original, pending);
        if (issue) {
            session.message(issue);
            return;
        }
        if (stageRepair(session, original, pending)) {
            return;
        }
    }
    const proposal = original
        ? transformCollection({ pending: original, companions: session.view.companions }, pending)
        : { pending };
    const preview = computePlacementPreview(world, placement, proposal);
    const changed = preview.pending && draft?.id === pending.id && draft.sketch !== pending.sketch
        ? withPlacement(pending, draft)
        : undefined;
    if (preview.pending && !session.room && original?.sketch !== pending.sketch) {
        const state = session.tabs.snapshot(session.view);
        const workspace = { ...state, draft: changed ?? state.draft, companions: preview.companions };
        if (
            !fitsRevisionPreview(workspace, world.id, {
                placement,
                selected: session.view.selected,
                pending: preview.pending
            })
        ) {
            session.message('The placement preview would exceed 4 MiB.');
            return;
        }
    }
    if (changed) {
        session.tabs.recordCreation(session.view);
        session.publish({ ...preview, draft: changed });
        return;
    }
    session.publish(preview.pending ? { ...preview, ...search } : preview);
}
