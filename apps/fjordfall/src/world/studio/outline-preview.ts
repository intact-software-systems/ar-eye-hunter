import { jsonEquals } from '@shared/repository/state-utils.ts';

import { computeOutlineRegions, type OutlineRegion } from '../../drawing/outline-regions.ts';
import {
    computeOutlineVolume,
    computeRoundDepth,
    isOutlineDepth,
    resolveFillInk,
    type OutlineChoice
} from '../../drawing/outline-volume.ts';
import { computeThickness, type ThicknessAction } from '../../drawing/thickness-selection.ts';
import { bakedSketch, type Drawing } from '../../layers/drawing-layers.ts';
import { repairOutline } from '../../layers/repair-outline.ts';
import { type WorldObject } from '../fjord-world.ts';
import { update } from './edit-blocks.ts';
import type { StudioSession } from './studio-session.ts';

export interface OutlinePreview {
    readonly model: WorldObject;
    readonly choice: OutlineChoice;
    readonly regions: readonly OutlineRegion[];
    readonly previous: readonly OutlineChoice[];
    readonly repair: ReturnType<typeof repairOutline> | undefined;
    readonly joined: boolean;
    readonly blocked: string;
}

type DepthChoice = 'round' | { readonly depth: number; };

type OutlineAction =
    | 'open'
    | 'cancel'
    | 'accept'
    | 'undo'
    | 'join'
    | DepthChoice
    | ThicknessAction
    | { readonly profile: OutlineChoice['profile']; }
    | { readonly ink: number; }
    | { readonly region: number; readonly fill: boolean; };

export function suggestOutline(item: WorldObject, drawing: Drawing) {
    const regions = computeOutlineRegions(drawing);
    // Small windows on mostly painted drawings stay optional under Shape.
    const inside = regions.reduce((sum, region) => sum + region.pixels.length, 0);
    if (inside * 10 < drawing.grid.filter(Boolean).length || protectionReason(item, drawing)) {
        return;
    }
    return createOutlinePreview(item, drawing, regions);
}

export function outline(session: StudioSession, action: OutlineAction) {
    const { outline: preview, draft, draftSource, mode, busy, revision } = session.view;
    if (action === 'cancel') {
        session.publish({ outline: undefined, notice: '' });
        return;
    }
    if (session.room || !draft || !draftSource || mode !== 'Create' || busy || revision || session.archiving) {
        return;
    }
    if (action === 'open') {
        const regions = computeOutlineRegions(draftSource);
        const outline = createOutlinePreview(draft, draftSource, regions);
        session.publish({ outline, notice: '', tool: 'Orbit', partTool: undefined });
        return;
    }
    if (!preview) {
        return;
    }
    if (action !== 'accept') {
        const next = changePreview(preview, draftSource, action);
        session.publish({ outline: next, notice: '' });
        return;
    }
    if (preview.blocked) {
        session.message(preview.blocked);
        return;
    }
    if (jsonEquals(preview.model.sketch, draft.sketch)) {
        session.publish({ outline: undefined, notice: '' });
        return;
    }
    update(session, preview.model);
}

function createOutlinePreview(item: WorldObject, drawing: Drawing, regions: readonly OutlineRegion[]): OutlinePreview {
    const choice: OutlineChoice = {
        profile: 'Soft',
        ink: resolveFillInk(drawing),
        open: regions.filter((region) => region.nested).map((region) => region.id)
    };
    const blocked = protectionReason(item, drawing);
    const sketch = computeOutlineVolume(drawing, regions, choice);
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
    return { model, choice, regions, previous: [], repair: findRepair(drawing), joined: false, blocked };
}

function protectionReason(item: WorldObject, drawing: Drawing) {
    if (item.parts || item.camera || item.faceDesign || item.swimDesign || item.swim || item.travelDesign) {
        return 'This shape could move parts, mounts or motion. Compare the drawing here. Cancel to keep editing.';
    }
    if (item.sketch.faceInks || item.sketch.faceFinishes || item.paintProperties || item.surfaceEffects) {
        return 'Paint could move to another face. Compare the drawing here. Cancel to keep your paint.';
    }
    if ((!drawing.layers && Object.keys(drawing.overrides).length) || !jsonEquals(item.sketch, bakedSketch(drawing))) {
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

function changePreview(
    preview: OutlinePreview,
    source: Drawing,
    action: Exclude<OutlineAction, 'open' | 'cancel' | 'accept'>
) {
    const { repair, previous, choice } = preview;
    if (action === 'join') {
        return toggleJoin(preview, source);
    }
    const next = action === 'undo' ? previous.at(-1) : resolveChoice(preview, source, action);
    if (!next || jsonEquals(next, choice)) {
        return preview;
    }
    const drawing = preview.joined && repair ? repair.drawing : source;
    const sketch = computeOutlineVolume(drawing, preview.regions, next);
    return {
        ...preview,
        choice: next,
        previous: action === 'undo' ? previous.slice(0, -1) : [...previous.slice(-31), choice],
        model: { ...preview.model, sketch }
    };
}

function toggleJoin(preview: OutlinePreview, source: Drawing) {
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
            : region.nested
    ).map((region) => region.id);
    const next: OutlineChoice = { ...choice, profile: 'Soft', open };
    const sketch = computeOutlineVolume(drawing, regions, next);
    return { ...preview, regions, joined, choice: next, previous: [], model: { ...preview.model, sketch } };
}

function resolveChoice(
    preview: OutlinePreview,
    source: Drawing,
    action: Exclude<OutlineAction, string> | 'round'
) {
    const { choice, regions } = preview;
    if (action === 'round' || 'depth' in action) {
        return resolveDepthChoice(preview, source, action);
    }
    if ('thickness' in action) {
        return choice.profile === 'Soft' && {
            ...choice,
            thickness: computeThickness(preview.model.sketch.grid, choice.thickness, action)
        };
    }
    if ('profile' in action) {
        return { ...choice, profile: action.profile };
    }
    if ('ink' in action) {
        return preview.model.sketch.palette[action.ink - 1] && { ...choice, ink: action.ink };
    }
    if (!regions.some((region) => region.id === action.region) || choice.open.includes(action.region) !== action.fill) {
        return;
    }
    const open = action.fill ? choice.open.filter((id) => id !== action.region) : [...choice.open, action.region];
    return { ...choice, open };
}

function resolveDepthChoice(preview: OutlinePreview, source: Drawing, action: DepthChoice) {
    if (source.layers || preview.choice.profile !== 'Soft') {
        return;
    }
    const sketch = preview.model.sketch;
    const depth = action === 'round' ? computeRoundDepth(sketch.grid) : action.depth;
    if (!isOutlineDepth(depth) || depth === sketch.depth) {
        return;
    }
    return { ...preview.choice, depth };
}
