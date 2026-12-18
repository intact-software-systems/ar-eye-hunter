import { jsonEquals } from '@shared/repository/state-utils.ts';

import type { Sketch } from '../../drawing/extrusion.ts';
import { firstShape } from '../../drawing/first-shape.ts';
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
import { polishSketch } from '../../drawing/polish-sketch.ts';
import { bakedSketch, type Drawing } from '../../layers/drawing-layers.ts';
import { repairOutline } from '../../layers/repair-outline.ts';
import { type WorldObject } from '../fjord-world.ts';
import { update } from './edit-blocks.ts';
import { changeOutlineChoice, type OutlineEdit } from './outline-choice.ts';
import type { StudioSession } from './studio-session.ts';

export interface OutlinePreview {
    readonly model: WorldObject;
    readonly polish?: {
        readonly after: Sketch;
        readonly previous: OutlinePreview | undefined;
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

type PreviewAction = OutlineEdit | 'open' | 'try-round' | 'cancel' | 'accept' | 'polish' | 'compare';

export function canPolishPreview(preview: OutlinePreview) {
    return !preview.polish && !preview.blocked && !preview.choice.thickness && preview.choice.profile === 'Soft';
}

function polishPreview(draft: WorldObject, source: Drawing, previous: OutlinePreview | undefined): OutlinePreview {
    const after = polishSketch(previous?.model.sketch ?? bakedSketch(source));
    return {
        model: { ...draft, sketch: after, surface: 'Smooth' },
        polish: { after, previous },
        choice: previous?.choice ?? { profile: 'Soft', open: [], ink: 1 },
        options: [],
        regions: [],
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
        session.publish({ outline: originalPreview(preview), notice: '' });
        return;
    }
    if (session.room || !draft || !draftSource || mode !== 'Create' || busy || revision || session.archiving) {
        return;
    }
    if (action === 'polish') {
        if ((!preview || canPolishPreview(preview)) && canTryRoundBody(draft, draftSource)) {
            session.publish({
                outline: polishPreview(draft, draftSource, preview),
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
            session.publish({ outline, notice: '', tool: 'Orbit', partTool: undefined });
        }
        return;
    }
    if (!preview) {
        return;
    }
    if (action === 'compare') {
        if (preview.polish) {
            const model: WorldObject = preview.model.sketch === preview.polish.after
                ? originalPreview(preview)?.model ?? draft
                : { ...draft, sketch: preview.polish.after, surface: 'Smooth' };
            session.publish({ outline: { ...preview, model } });
        }
        return;
    }
    if (preview.polish && (action !== 'accept' || preview.model.sketch !== preview.polish.after)) {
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
