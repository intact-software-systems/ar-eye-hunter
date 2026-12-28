import { adjacentCell, AREA, computeVolume, type SceneHit, type Sketch } from '../../drawing/extrusion.ts';
import { remapPresetMounts } from '../../drawing/revision/reconcile-creation.ts';
import { protectedPartIssue } from '../../drawing/revision/reconcile-parts.ts';
import { moveFacePaint } from '../../materials/face-paint.ts';
import { computeSketchEdit } from '../../parts/part-selection.ts';
import { deleteObject, placeObject, replaceObject, type WorldObject } from '../fjord-world.ts';
import { fitsDraftWorkspace } from '../storage/workspace-size.ts';
import { inspectWorld } from '../world-file.ts';
import { commit } from './editor-history.ts';
import { previewBlockRepair } from './revision-preview.ts';
import type { StudioSession } from './studio-session.ts';

export function update(session: StudioSession, item: WorldObject) {
    const original = session.view.mode === 'Create'
        ? session.view.draft
        : session.view.world.objects.find((other) => other.id === item.id);
    if (original?.id !== item.id) {
        return false;
    }
    if (original?.parts && original.sketch !== item.sketch) {
        const changed = computeSketchEdit(original, item.sketch);
        if (!changed) {
            session.message('Unlock or show the part to edit these blocks.');
            return false;
        }
        item = { ...item, parts: changed.parts };
    }
    return writeItem(session, original, remapPresetMounts(original, item));
}
export function reshape(session: StudioSession, item: WorldObject) {
    const original = session.selection;
    if (!original || original.id !== item.id || session.view.pending) {
        return false;
    }
    const issue = protectedPartIssue(original, item);
    if (issue) {
        session.message(issue);
        return false;
    }
    return writeItem(session, original, item);
}
export function stageRepair(session: StudioSession, original: WorldObject, item: WorldObject) {
    const revision = previewBlockRepair(session.view, original, item);
    if (revision) {
        session.publish({ revision, notice: '' });
    }
    return !!revision;
}
export function fitsDraft(session: StudioSession, draft: WorldObject, source = session.view.draftSource) {
    if (session.room) {
        return true;
    }
    const workspace = { ...session.tabs.snapshot(session.view), draftSource: source ?? null };
    if (fitsDraftWorkspace(workspace, session.view.world.id, draft)) {
        return true;
    }
    session.message('Saving or placing this draft would exceed 4 MiB.');
    return false;
}
function writeItem(session: StudioSession, original: WorldObject, item: WorldObject) {
    if (stageRepair(session, original, item)) {
        return false;
    }
    if (session.view.mode === 'Create') {
        const preview = inspectWorld(placeObject(session.view.world, item, session.view.editing ? 'move' : 'new'));
        if (!preview.world || !computeVolume(item.sketch).count) {
            session.message(preview.issues[0] ?? 'Keep at least one block.');
            return false;
        }
        if (!fitsDraft(session, item)) {
            return false;
        }
        session.tabs.recordCreation(session.view);
        session.publish({ draft: item, notice: '' });
        return true;
    }
    return commit(session, replaceObject(session.view.world, item));
}
export function paint(session: StudioSession, sketch: Sketch) {
    const item = session.selection;
    return item ? update(session, { ...item, sketch }) : commit(session, { ...session.view.world, sketch });
}
export function sculpt(session: StudioSession, hit: SceneHit) {
    const { tool, ink } = session.view;
    if (tool === 'Camera' && session.selection) {
        update(session, { ...session.selection, camera: { block: hit.block, yaw: 0, pitch: 0 } });
        session.tool('Orbit');
        return;
    }
    if (tool !== 'Add' && tool !== 'Remove' && tool !== 'Paint') {
        return;
    }
    const sketch = session.sketch;
    const index = tool === 'Add' ? adjacentCell(hit.block, hit.face) : hit.block;
    if (index < 0 || index >= AREA * sketch.depth) {
        session.message('Outside the grid. Increase depth or choose a different face.');
        return;
    }
    const next = { ...sketch, overrides: { ...sketch.overrides, [index]: tool === 'Remove' ? 0 : ink } };
    paint(
        session,
        tool === 'Remove' && (next.faceInks || next.faceFinishes)
            ? moveFacePaint(next, computeVolume(next).cells, (block) => block)
            : next
    );
}
export function remove(session: StudioSession) {
    commit(session, deleteObject(session.view.world, session.view.selected));
}
