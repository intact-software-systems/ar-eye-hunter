import { useContext, useLayoutEffect } from 'react';

import { canEditDrawing, DrawingModeContext } from '../controls/profiles/spatial-drawing.tsx';
import { TrayVisible } from '../controls/settings/advanced-tools.tsx';
import type { RuleFocus } from '../rules/rule-editor.tsx';
import type { WorldObject } from '../world/fjord-world.ts';
import { previewBlockRepair, previewRevision } from '../world/studio/revision-preview.ts';
import type { Sketch } from './extrusion.ts';
import { shapePresets } from './forms/shape-presets.ts';
import { remapPresetMounts } from './revision/reconcile-creation.ts';

export function useDepthResize({ studio, item }: RuleFocus, preset: string | undefined) {
    const { draftSource, mode } = studio.snapshot();
    const drawing = useContext(DrawingModeContext);
    const visible = useContext(TrayVisible);
    const local = mode === 'Create' && !studio.room;
    const showSlider = !local || (visible && !drawing?.active);
    const previewThickness = local && showSlider ? drawing?.previewThickness : undefined;
    useLayoutEffect(() => () => previewThickness?.(undefined), [previewThickness, item, draftSource]);

    function change(sketch: Sketch) {
        const changed = { ...item, sketch };
        if (studio.snapshot().pending) {
            studio.preview(changed);
        }
        else {
            studio.update(changed);
        }
    }
    function resize(depth: number) {
        if (local && !canEditDrawing({ studio, item }, draftSource)) {
            return;
        }
        const sketch = computePresetDepth(item.sketch, depth, preset);
        if (sketch) {
            change(sketch);
        }
        else {
            studio.depth(depth);
        }
    }
    function preview(depth: number | undefined) {
        if (!previewThickness) {
            return;
        }
        const after =
            depth !== undefined && depth !== item.sketch.depth && canEditDrawing({ studio, item }, draftSource)
                ? computePreview({ studio, item }, depth, preset)
                : undefined;
        previewThickness(after && { before: item, after });
    }
    return { change, resize, preview, showSlider };
}

function computePreview(
    { studio, item }: RuleFocus,
    depth: number,
    preset: string | undefined
): WorldObject | undefined {
    const view = studio.snapshot();
    const sketch = computePresetDepth(item.sketch, depth, preset);
    if (sketch) {
        const after = remapPresetMounts(item, { ...item, sketch });
        return previewBlockRepair(view, item, after) ? undefined : after;
    }
    const revision = previewRevision(view, item, depth);
    return revision.blocked || revision.destructive ? undefined : revision.after;
}

function computePresetDepth(sketch: Sketch, depth: number, preset: string | undefined) {
    if (sketch.faceInks || sketch.faceFinishes || !preset || preset === 'Block') {
        return;
    }
    const resized = shapePresets({ ...sketch, depth, overrides: {} });
    const match = resized.find((choice) => choice.name === preset);
    // On a shallow model the two trims coincide or would erase the silhouette.
    const fallback = preset === 'Hollow' ? undefined : resized.find((choice) => choice.name === 'Round');
    return (match ?? fallback ?? resized[0]).sketch;
}
