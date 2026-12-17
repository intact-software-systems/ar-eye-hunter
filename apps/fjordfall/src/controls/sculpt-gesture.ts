import { jsonEquals } from '@shared/repository/state-utils.ts';

import type { SceneHit, Sketch } from '../drawing/extrusion.ts';
import {
    remapPull,
    sculptStroke,
    type BlockStroke
} from '../drawing/sculpt/block-stroke.ts';
import { lockedDrawingBlocks } from '../layers/locked-drawing-blocks.ts';
import { blocksOverlap, computeChangedBlocks } from '../materials/changed-blocks.ts';
import { mergeWorld } from '../multiplayer/publication/merge-world.ts';
import {
    replaceObject,
    type FjordWorld,
    type WorldObject
} from '../world/fjord-world.ts';
import type { StudioView } from '../world/studio-view.ts';
import type { Studio } from '../world/studio.ts';

export interface SculptGesture {
    readonly item: WorldObject;
    readonly room: Studio['room'];
    readonly revision: number;
    readonly base: StudioView;
    readonly stroke: BlockStroke;
    readonly hits: SceneHit[];
}

type SculptStudio = Pick<Studio, 'snapshot' | 'selection' | 'message' | 'paint' | 'reshape' | 'room'>;

interface StrokeRevision {
    readonly current: FjordWorld;
    readonly selected: WorldObject;
    readonly next: Sketch;
}

const conflict = 'The creation or tools changed. Try the stroke again.';

export function startSculpting(studio: SculptStudio, hit: SceneHit): SculptGesture | undefined {
    const base = studio.snapshot();
    const { mode, ink, tool, partTool } = base;
    const brush = mode === 'Create' ? base.brush : mode === 'Build' ? base.dragBrush : undefined;
    const item = studio.selection;
    if (!brush || !item || hit.id !== item.id || partTool) {
        return;
    }
    if (tool !== 'Add' && tool !== 'Paint' && tool !== 'Remove') {
        return;
    }
    const hits = [hit];
    const lockedLayer = brush.shape === 'Wrap' ? lockedDrawingBlocks(base.draftSource, item) : undefined;
    return {
        base,
        item,
        hits,
        room: studio.room,
        revision: studio.room?.head.revision ?? 0,
        stroke: { ...brush, tool, ink, hits, lockedLayer }
    };
}

export function finishSculpting(studio: SculptStudio, edit: SculptGesture, hit?: SceneHit) {
    const { item, stroke, hits, base } = edit;
    const view = studio.snapshot();
    const selected = studio.selection;
    if (
        !selected || selected.id !== item.id || view.mode !== base.mode || view.tool !== base.tool ||
        view.brush !== base.brush || view.dragBrush !== base.dragBrush || view.ink !== base.ink || view.busy ||
        view.pending || view.partTool || view.target || view.testing || view.revision || view.multi ||
        (base.mode !== 'Build' && selected !== item)
    ) {
        studio.message(conflict);
        return;
    }
    if (stroke.shape === 'Wrap' && view.draftSource !== base.draftSource) {
        studio.message(conflict);
        return;
    }
    if (stroke.shape === 'Wrap' && (base.mode !== 'Create' || studio.room || edit.room)) {
        studio.message('Use Wrap in your own workshop.');
        return;
    }
    if (base.mode === 'Build' && !canFinishBuildStroke(studio, edit)) {
        studio.message('The room changed or the workshop is busy. Check the creation and try again.');
        return;
    }
    if (hit?.id === item.id) {
        hits.push(hit);
    }
    const next = sculptStroke(item.sketch, stroke, item.parts);
    if (typeof next === 'string') {
        studio.message(next);
        return;
    }
    const result = selected === item ? next : rebaseStroke(edit, { current: view.world, selected, next });
    if (typeof result === 'string') {
        studio.message(result);
    }
    else if (result.depth !== selected.sketch.depth) {
        studio.reshape(remapPull(selected, result, stroke));
    }
    else if (result !== selected.sketch) {
        studio.paint(result);
    }
}

function canFinishBuildStroke(studio: SculptStudio, edit: SculptGesture) {
    const { room } = studio;
    if (room !== edit.room) {
        return false;
    }
    if (!room) {
        return true;
    }
    // Two revisions can hide an edit and a deliberate return to the starting colour.
    return !room.offline && !room.edits.saving && room.head.revision - edit.revision <= 1 &&
        !room.leases.list.some((lease) => lease.object === edit.item.id);
}

function rebaseStroke(edit: SculptGesture, { current, selected, next }: StrokeRevision) {
    const { item, base } = edit;
    const { sketch: before, ...original } = item;
    const { sketch: accepted, ...latest } = selected;
    if (!jsonEquals(original, latest) || !jsonEquals(before.palette, accepted.palette)) {
        return conflict;
    }
    const proposal = replaceObject(base.world, { ...item, sketch: next });
    const changes = computeChangedBlocks(base.world, current);
    if (blocksOverlap(computeChangedBlocks(base.world, proposal), changes)) {
        return conflict;
    }
    const merged = mergeWorld(base.world, current, proposal);
    const result = merged.right?.objects.find((object) => object.id === item.id)?.sketch;
    if (!result) {
        return merged.left ?? conflict;
    }
    // The write set omits Add supports and already-matching colours along the stroke.
    const replay = sculptStroke(accepted, edit.stroke, selected.parts);
    return jsonEquals(result, replay) ? replay : conflict;
}
