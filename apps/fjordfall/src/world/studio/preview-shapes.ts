import { jsonEquals } from '@shared/repository/state-utils.ts';

import type { Sketch } from '../../drawing/extrusion.ts';
import { computeToyForms } from '../../drawing/forms/compute-toy-forms.ts';
import { depthVariants } from '../../drawing/forms/depth-variants.ts';
import { firstShape } from '../../drawing/forms/first-shape.ts';
import { fullBody } from '../../drawing/forms/full-body.ts';
import { geometricForms } from '../../drawing/forms/geometric-forms.ts';
import { computeOutlineOptions, toOutlineSketch } from '../../drawing/forms/outline-options.ts';
import { resolveFillInk, type OutlineChoice } from '../../drawing/forms/outline-volume.ts';
import { computeOutlineRegions, type OutlineRegion } from '../../drawing/outline-regions.ts';
import { bakedSketch, type Drawing } from '../../layers/drawing-layers.ts';
import { repairOutline } from '../../layers/repair-outline.ts';
import type { WorldObject } from '../fjord-world.ts';
import { changeOutlineChoice } from './outline-choice.ts';
import type {
    OutlinePreview,
    ToyOption,
    ToyShape
} from './outline-preview.ts';

export interface ToyChoice {
    readonly flatPaint: boolean;
    readonly previous: OutlinePreview | undefined;
    readonly front: boolean;
    readonly shape: ToyShape;
}

function toToy(draft: WorldObject, sketch: Sketch, style: 'Plush' | 'Clay'): WorldObject {
    const paintProperties = Object.fromEntries(
        [...new Set(sketch.grid)].filter(Boolean).map((ink) => [ink, { style }])
    );
    return { ...draft, sketch, surface: 'Smooth', paintProperties };
}

export function polishPreview(draft: WorldObject, source: Drawing, choice: ToyChoice): OutlinePreview {
    const { previous, front } = choice;
    const base = previous?.model.sketch ?? bakedSketch(source);
    const { surface, ...block } = draft;
    const { sculpt, plush, canProject } = computeToyForms(base, front, choice.flatPaint);

    const original = choice.flatPaint ? previous?.model ?? draft : { ...block, sketch: { ...base, overrides: {} } };
    const originalOption: ToyOption = { name: 'Blocky', model: original };
    const choices: ToyOption[] = [originalOption];
    function offer(name: ToyShape, model: WorldObject, fittedFrom?: number) {
        if (
            !choice.flatPaint ||
            !choices.some((other) =>
                model.surface === other.model.surface && jsonEquals(model.sketch, other.model.sketch)
            )
        ) {
            choices.push({ name, model, fittedFrom });
        }
    }
    const geometry = choice.flatPaint ? geometricForms(base) : undefined;
    for (const { name, sketch, fittedFrom } of geometry?.forms ?? []) {
        offer(name, name === 'Cube' ? { ...block, sketch } : { ...draft, sketch, surface: 'Smooth' }, fittedFrom);
    }
    offer('Sculpt', toToy(draft, sculpt, 'Clay'));
    offer('Plush', toToy(draft, plush, 'Plush'));
    if (choice.flatPaint) {
        const full = fullBody({ ...draft, sketch: base });
        if (full) {
            offer('Full body', { ...draft, sketch: full, surface: 'Smooth' });
        }
        const { fan, band } = depthVariants(plush);
        if (fan) {
            offer('Fan out', toToy(draft, fan, 'Plush'));
        }
        if (band) {
            offer('Deep band', toToy(draft, band, 'Plush'));
        }
    }
    const { name: shape, model: after } = choices.find((option) => option.name === choice.shape) ?? originalOption;
    return {
        model: after,
        polish: {
            choices: [...choices.slice(1), originalOption],
            flatPaint: choice.flatPaint,
            after,
            previous,
            front,
            shape,
            canProject,
            fitWarning: geometry?.fitWarning
        },
        choice: previous?.choice ?? { profile: 'Soft', open: [], ink: 1 },
        options: [],
        regions: choice.flatPaint && !previous ? computeOutlineRegions(source) : [],
        previous: [],
        repair: undefined,
        joined: false,
        blocked: ''
    };
}

interface OutlineStart {
    readonly regions: readonly OutlineRegion[];
    readonly round: boolean;
}

export function createOutlinePreview(
    item: WorldObject,
    drawing: Drawing,
    { regions, round }: OutlineStart
): OutlinePreview {
    const choice: OutlineChoice = {
        profile: 'Soft',
        ink: resolveFillInk(drawing),
        open: regions.filter((region) => round || region.keepOpen).map((region) => region.id)
    };
    const blocked = protectionReason(item, drawing);
    const options = computeOutlineOptions(drawing, regions, choice);
    const sketch = toOutlineSketch(options[0]);
    // A temporary drawing-only copy has no mounts or animation referencing the old blocks.
    const model = blocked
        ? {
            id: item.id,
            name: item.name,
            x: item.x,
            z: item.z,
            turns: item.turns,
            forward: item.forward,
            speed: item.speed,
            solid: item.solid,
            light: item.light,
            rules: [],
            scale: item.scale,
            sketch
        }
        : { ...item, sketch };
    const preview = {
        model,
        options,
        choice,
        regions,
        previous: [],
        repair: findRepair(drawing),
        joined: false,
        blocked
    };
    return round ? changeOutlineChoice(preview, drawing, 'round') : preview;
}

export function protectionReason(item: WorldObject, drawing: Drawing) {
    if (item.parts || item.camera || item.faceDesign || item.swimDesign || item.swim || item.travelDesign) {
        return 'This shape could move parts, mounts or motion. Compare the drawing here. Cancel to keep editing.';
    }
    if (item.sketch.faceInks || item.sketch.faceFinishes || item.paintProperties || item.surfaceEffects) {
        return 'Paint could move to another face. Compare the drawing here. Cancel to keep your paint.';
    }
    const block = bakedSketch(drawing);
    if (
        (!drawing.layers && Object.keys(drawing.overrides).length) ||
        (!jsonEquals(item.sketch, block) && !jsonEquals(item.sketch, firstShape(drawing, block)))
    ) {
        return 'Rebuilding could replace block edits. Cancel to keep them or undo those edits first.';
    }
    return '';
}

function findRepair(drawing: Drawing) {
    for (const id of drawing.layers?.map((layer) => layer.id) ?? ['']) {
        const repair = repairOutline(drawing, id);
        if (repair.gaps.length && repair.gaps.every((pixel) => !drawing.grid[pixel])) {
            return repair;
        }
    }
}
