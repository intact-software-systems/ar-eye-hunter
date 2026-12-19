import { jsonEquals } from '@shared/repository/state-utils.ts';

import { depthVariants } from '../../drawing/depth-variants.ts';
import type { Sketch } from '../../drawing/extrusion.ts';
import { firstShape } from '../../drawing/first-shape.ts';
import { fullBody } from '../../drawing/full-body.ts';
import {
    computeOutlineOptions,
    toOutlineSketch,
    type OutlineOption
} from '../../drawing/outline-options.ts';
import { computeOutlineRegions, type OutlineRegion } from '../../drawing/outline-regions.ts';
import {
    canAdjustOutlineDepth,
    resolveFillInk,
    type OutlineChoice
} from '../../drawing/outline-volume.ts';
import { computeToyForms } from '../../drawing/polish-sketch.ts';
import { bakedSketch, type Drawing } from '../../layers/drawing-layers.ts';
import { repairOutline } from '../../layers/repair-outline.ts';
import { type WorldObject } from '../fjord-world.ts';
import { update } from './edit-blocks.ts';
import { changeOutlineChoice, type OutlineEdit } from './outline-choice.ts';
import type { StudioSession } from './studio-session.ts';

export type ToyShape = 'Sculpt' | 'Plush' | 'Blocky' | 'Fan out' | 'Deep band' | 'Full body';
interface ToyChoice {
    readonly flatPaint: boolean;
    readonly previous: OutlinePreview | undefined;
    readonly front: boolean;
    readonly shape: ToyShape;
}
export interface OutlinePreview {
    readonly returnToShapes?: OutlinePreview;
    readonly model: WorldObject;
    readonly polish?: ToyChoice & {
        readonly after: WorldObject;
        readonly canProject: boolean;
        readonly choices: readonly { readonly name: ToyShape; readonly model: WorldObject; }[];
    };
    readonly options: readonly OutlineOption[];
    readonly choice: OutlineChoice;
    readonly regions: readonly OutlineRegion[];
    readonly previous: readonly OutlineChoice[];
    readonly repair: ReturnType<typeof repairOutline> | undefined;
    readonly joined: boolean;
    readonly blocked: string;
}

export function suggestOutline(item: WorldObject, drawing: Drawing) {
    const regions = computeOutlineRegions(drawing);
    // Separate windows don't form a single body.
    const painted = drawing.grid.filter(Boolean).length;
    const hasBody = regions.some((region) => !region.keepOpen && region.pixels.length * 10 >= painted);
    if (!hasBody || protectionReason(item, drawing)) {
        return;
    }
    return createOutlinePreview(item, drawing, { regions, round: false });
}

export function canTryRoundBody(item: WorldObject, drawing: Drawing) {
    return canAdjustOutlineDepth(drawing) && !protectionReason(item, drawing);
}

export function previewRoundBody(item: WorldObject, drawing: Drawing) {
    if (canTryRoundBody(item, drawing)) {
        return createOutlinePreview(item, drawing, { regions: computeOutlineRegions(drawing), round: true });
    }
}

type PreviewAction =
    | ToyShape
    | OutlineEdit
    | 'open'
    | 'try-round'
    | 'cancel'
    | 'accept'
    | 'try shapes'
    | 'polish'
    | 'compare'
    | 'front';

export function canPolishPreview(preview: OutlinePreview) {
    return !preview.polish && !preview.blocked && !preview.choice.thickness && preview.choice.profile === 'Soft';
}

function toToy(draft: WorldObject, sketch: Sketch, style: 'Plush' | 'Clay'): WorldObject {
    const paintProperties = Object.fromEntries(
        [...new Set(sketch.grid)].filter(Boolean).map((ink) => [ink, { style }])
    );
    return { ...draft, sketch, surface: 'Smooth', paintProperties };
}

function polishPreview(draft: WorldObject, source: Drawing, choice: ToyChoice): OutlinePreview {
    const { previous, front } = choice;
    const base = previous?.model.sketch ?? bakedSketch(source);
    const { surface, ...block } = draft;
    const { sculpt, plush, canProject } = computeToyForms(base, front, choice.flatPaint);

    const original = choice.flatPaint ? previous?.model ?? draft : { ...block, sketch: { ...base, overrides: {} } };
    const choices: { name: ToyShape; model: WorldObject; }[] = [];
    function offer(name: ToyShape, model: WorldObject) {
        if (!choice.flatPaint || !choices.some((other) => jsonEquals(model.sketch, other.model.sketch))) {
            choices.push({ name, model });
        }
    }
    offer('Blocky', original);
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
    const { name: shape, model: after } = choices.find((c) => c.name === choice.shape) ?? choices[0];
    choices.push(choices.shift()!);
    return {
        model: after,
        polish: { choices, flatPaint: choice.flatPaint, after, previous, front, shape, canProject },
        choice: previous?.choice ?? { profile: 'Soft', open: [], ink: 1 },
        options: [],
        regions: choice.flatPaint && !previous ? computeOutlineRegions(source) : [],
        previous: [],
        repair: undefined,
        joined: false,
        blocked: ''
    };
}

function originalPreview(preview: OutlinePreview | undefined) {
    const original = preview?.polish?.previous;
    if (original && preview) {
        const { name, forward } = preview.model;
        return { ...original, model: { ...original.model, name, forward } };
    }
}

export function outline(session: StudioSession, action: PreviewAction) {
    const { outline: preview, draft, draftSource, mode, busy, revision } = session.view;
    if (action === 'cancel') {
        session.publish({ outline: preview?.returnToShapes ?? originalPreview(preview), notice: '' });
        return;
    }
    if (session.room || !draft || !draftSource || mode !== 'Create' || busy || revision || session.archiving) {
        return;
    }
    if (action === 'polish' || action === 'try shapes') {
        if ((!preview || canPolishPreview(preview)) && canTryRoundBody(draft, draftSource)) {
            session.publish({
                outline: polishPreview(draft, draftSource, {
                    flatPaint: action === 'try shapes',
                    previous: preview,
                    front: false,
                    shape: 'Sculpt'
                }),
                notice: '',
                tool: 'Orbit',
                partTool: undefined
            });
        }
        return;
    }
    if (action === 'open' || action === 'try-round') {
        const outline = action === 'try-round'
            ? previewRoundBody(draft, draftSource)
            : createOutlinePreview(draft, draftSource, { regions: computeOutlineRegions(draftSource), round: false });
        if (outline) {
            const next = preview?.polish ? { ...outline, returnToShapes: preview } : outline;
            session.publish({ outline: next, notice: '', tool: 'Orbit', partTool: undefined });
        }
        return;
    }
    if (!preview) {
        return;
    }
    if (
        action === 'front' || action === 'Sculpt' || action === 'Plush' || action === 'Blocky' ||
        action === 'Fan out' || action === 'Deep band' || action === 'Full body' || action === 'compare'
    ) {
        selectToy(session, preview, action);
        return;
    }
    if (preview.polish && (action !== 'accept' || preview.model.sketch !== preview.polish.after.sketch)) {
        return;
    }
    if (action !== 'accept') {
        const next = changeOutlineChoice(preview, draftSource, action);
        session.publish({ outline: next, notice: '' });
        return;
    }
    if (preview.blocked) {
        session.message(preview.blocked);
        return;
    }
    if (jsonEquals(preview.model, draft)) {
        session.publish({ outline: undefined, notice: '' });
        return;
    }
    update(session, preview.model);
}

function selectToy(session: StudioSession, preview: OutlinePreview, action: ToyShape | 'front' | 'compare') {
    const { draft, draftSource } = session.view;
    const { polish } = preview;
    if (!polish || !draft || !draftSource) {
        return;
    }
    if (action === 'front' && (!polish.canProject || polish.shape === 'Blocky')) {
        return;
    }
    if (action === 'front') {
        session.publish({ outline: polishPreview(draft, draftSource, { ...polish, front: !polish.front }) });
        return;
    }
    const shape = action === 'compare' ? polish.shape : action;
    const after = polish.choices.find((option) => option.name === shape)?.model;
    if (!after) {
        return;
    }
    const original = action === 'compare' && preview.model.sketch === after.sketch;
    const model = original
        ? originalPreview(preview)?.model ?? draft
        : { ...after, name: draft.name, forward: draft.forward };
    session.publish({ outline: { ...preview, model, polish: { ...polish, shape, after } } });
}

interface OutlineStart {
    readonly regions: readonly OutlineRegion[];
    readonly round: boolean;
}

function createOutlinePreview(item: WorldObject, drawing: Drawing, { regions, round }: OutlineStart): OutlinePreview {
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

function protectionReason(item: WorldObject, drawing: Drawing) {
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
