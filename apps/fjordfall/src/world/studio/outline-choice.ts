import { jsonEquals } from '@shared/repository/state-utils.ts';

import { computeOutlineOptions, toOutlineSketch } from '../../drawing/forms/outline-options.ts';
import {
    canAdjustOutlineDepth,
    computeRoundDepth,
    isOutlineDepth,
    type OutlineChoice
} from '../../drawing/forms/outline-volume.ts';
import { strokeEffects } from '../../drawing/forms/round-sections.ts';
import { computeOutlineRegions } from '../../drawing/outline-regions.ts';
import { computeThickness, type ThicknessAction } from '../../drawing/thickness-selection.ts';
import type { Drawing } from '../../layers/drawing-layers.ts';
import type { OutlinePreview } from './outline-preview.ts';

type DepthChoice = 'round' | { readonly depth: number; };

export type OutlineEdit =
    | 'undo'
    | 'join'
    | DepthChoice
    | ThicknessAction
    | { readonly profile: OutlineChoice['profile']; }
    | { readonly ink: number; }
    | { readonly region: number; readonly fill: boolean; };

export function changeOutlineChoice(
    preview: OutlinePreview,
    source: Drawing,
    action: OutlineEdit
): OutlinePreview {
    const { repair, previous, choice } = preview;
    if (action === 'join') {
        return toggleJoin(preview, source);
    }
    const next = action === 'undo' ? previous.at(-1) : resolveChoice(preview, source, action);
    if (!next || jsonEquals(next, choice)) {
        return preview;
    }
    const drawing = preview.joined && repair ? repair.drawing : source;
    const options = typeof action === 'object' && 'profile' in action
        ? preview.options
        : computeOutlineOptions(drawing, preview.regions, next);
    if (!options[0].volume.count) {
        return preview;
    }
    // Opening a region can remove the only cavity and retire the Hollow choice.
    const selected = options.find((option) => option.profile === next.profile) ?? options[0];
    return {
        ...preview,
        options,
        choice: { ...next, profile: selected.profile },
        previous: action === 'undo' ? previous.slice(0, -1) : [...previous.slice(-31), choice],
        model: { ...preview.model, sketch: toOutlineSketch(selected) }
    };
}

function toggleJoin(preview: OutlinePreview, source: Drawing): OutlinePreview {
    const { repair, choice } = preview;
    if (!repair) {
        return preview;
    }
    const joined = !preview.joined;
    const drawing = joined ? repair.drawing : source;
    const regions = computeOutlineRegions(drawing);
    const open = regions.filter((region) =>
        preview.regions.some((r) => r.id === region.id)
            ? choice.open.includes(region.id)
            : region.keepOpen
    ).map((region) => region.id);
    const next: OutlineChoice = { ...choice, profile: 'Soft', open };
    const options = computeOutlineOptions(drawing, regions, next);
    if (!options[0].volume.count) {
        return preview;
    }
    const sketch = toOutlineSketch(options[0]);
    return { ...preview, options, regions, joined, choice: next, previous: [], model: { ...preview.model, sketch } };
}

function resolveChoice(
    preview: OutlinePreview,
    source: Drawing,
    action: Exclude<OutlineEdit, string> | 'round'
): OutlineChoice | undefined {
    const { choice, regions } = preview;
    if (action === 'round' || 'depth' in action) {
        return resolveDepthChoice(preview, source, action);
    }
    if ('thickness' in action) {
        if (
            choice.profile !== 'Soft' ||
            (strokeEffects.some((effect) => effect === action.thickness) &&
                (preview.blocked || !canAdjustOutlineDepth(source)))
        ) {
            return;
        }
        return {
            ...choice,
            thickness: computeThickness(preview.model.sketch.grid, choice.thickness, action)
        };
    }
    if ('profile' in action) {
        return preview.options.some((option) => option.profile === action.profile)
            ? { ...choice, profile: action.profile }
            : undefined;
    }
    if ('ink' in action) {
        return preview.model.sketch.palette[action.ink - 1] ? { ...choice, ink: action.ink } : undefined;
    }
    if (!regions.some((region) => region.id === action.region) || choice.open.includes(action.region) !== action.fill) {
        return;
    }
    const open = action.fill ? choice.open.filter((id) => id !== action.region) : [...choice.open, action.region];
    return { ...choice, open };
}

function resolveDepthChoice(preview: OutlinePreview, source: Drawing, action: DepthChoice): OutlineChoice | undefined {
    if (!canAdjustOutlineDepth(source) || (action !== 'round' && preview.choice.profile !== 'Soft')) {
        return;
    }
    const soft = preview.options[0];
    const depth = action === 'round' ? computeRoundDepth(soft.base.grid) : action.depth;
    if (!isOutlineDepth(depth) || (preview.choice.profile === 'Soft' && depth === soft.base.depth)) {
        return;
    }
    return { ...preview.choice, profile: 'Soft', depth };
}
