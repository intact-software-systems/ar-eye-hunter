import { jsonEquals } from '@shared/repository/state-utils.ts';
import { mergeWorld } from '../../multiplayer/publication/merge-world.ts';
import { placeObject, type FjordWorld } from '../fjord-world.ts';
import { type StudioView } from '../studio-view.ts';
import { inspectWorld } from '../world-file.ts';
import type { WorkspaceTabs } from './workspace-tabs.ts';
import { worldIssue } from './world-issue.ts';

interface EditTarget {
    readonly expected: FjordWorld;
    readonly current: FjordWorld;
    readonly target: FjordWorld;
}
export function undoHistory(tabs: WorkspaceTabs, view: StudioView, redo: boolean): Partial<StudioView> | undefined {
    const { world } = view;
    if (view.mode === 'Create' && view.draft && view.draftSource) {
        const edit = tabs.creation.peek(redo);
        if (!edit) {
            return;
        }
        const preview = inspectWorld(placeObject(world, edit.draft, view.editing ? 'move' : 'new'));
        if (!preview.world) {
            return {
                notice: 'Restore the missing target in Build before restoring this draft. ' + preview.issues[0]
            };
        }
        tabs.creation.step(redo, { draft: view.draft, draftSource: view.draftSource });
        return { ...edit, partTool: undefined, notice: '' };
    }
    if (view.mode === 'Draw') {
        const edit = tabs.drawing.peek(redo);
        if (!edit) {
            return;
        }
        const previous = !edit.superseded &&
            restoreEdit(tabs.shared, {
                expected: { ...world, sketch: edit.expected },
                current: world,
                target: {
                    ...world,
                    sketch: edit.sketch
                }
            });
        if (!previous) {
            (redo ? tabs.drawing.future : tabs.drawing.past).pop();
            return { notice: 'Another player changed this drawing. Skipped this edit.' };
        }
        const notice = worldIssue(tabs, view, previous);
        if (notice) {
            return { notice };
        }
        tabs.drawing.step(redo, { sketch: world.sketch, expected: previous.sketch });
        return { world: previous };
    }
    return stepBuild(tabs, view, redo);
}

function stepBuild(tabs: WorkspaceTabs, view: StudioView, redo: boolean): Partial<StudioView> | undefined {
    const { world } = view;
    const entry = tabs.building.peek(redo);
    if (!entry) {
        return;
    }
    // Undoing placement may restore its consumed drawing, never overwrite a later one.
    const replace = entry.replacedSketch && jsonEquals(entry.replacedSketch, world.sketch);
    const target = replace ? entry.world : { ...entry.world, sketch: world.sketch };
    const expected = replace ? entry.expected : { ...entry.expected, sketch: world.sketch };
    const previous = !entry.superseded && restoreEdit(tabs.shared, { expected, current: world, target });
    if (!previous) {
        (redo ? tabs.building.future : tabs.building.past).pop();
        return { notice: 'Another player changed this build. Skipped this edit.' };
    }
    const notice = worldIssue(tabs, view, previous);
    if (notice) {
        return { notice };
    }
    tabs.building.step(redo, {
        world,
        expected: previous,
        blocks: entry.blocks,
        replacedSketch: replace ? entry.world.sketch : undefined
    });
    return { world: previous };
}

function restoreEdit(shared: boolean, { expected, current, target }: EditTarget) {
    if (!shared) {
        return target;
    }
    const result = mergeWorld(expected, current, target);
    return result.right && !jsonEquals(result.right, current) ? result.right : undefined;
}
