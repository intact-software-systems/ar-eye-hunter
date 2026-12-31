import type { Drawing } from '../../layers/drawing-layers.ts';
import { moveFacePaint } from '../../materials/face-paint.ts';
import { withRules } from '../../rules/linked-rules.ts';
import type { WorldObject } from '../../world/fjord-world.ts';
import { remapMounts } from '../block-mount.ts';
import { computeVolume } from '../extrusion.ts';
import { protectedPartIssue, reconcileParts } from './reconcile-parts.ts';
import { reconcileRules } from './reconcile-rules.ts';
import { reshapeSketch } from './reshape-sketch.ts';
import { resolveRedrawFit } from './resolve-redraw-fit.ts';

export interface CreationRevision {
    readonly kind: 'Redraw' | 'Depth' | 'Blocks';
    readonly before: WorldObject;
    readonly after: WorldObject;
    readonly details: readonly string[];
    readonly blocked: string;
    readonly destructive: boolean;
}

export function remapPresetMounts(before: WorldObject, after: WorldObject) {
    if ((!before.swimDesign?.fin && !before.faceDesign) || before.sketch.depth === after.sketch.depth) {
        return after;
    }
    const { move } = reshapeSketch(before.sketch, after.sketch.depth);
    return { ...after, ...remapMounts(before, after, computeFaceMove(before.sketch.depth, move)) };
}

function computeFaceMove(depth: number, move: (block: number) => number) {
    return (block: number, face: number) => depth === 1 && face === 4 ? block : move(block);
}

export function reconcileCreation(before: WorldObject, change: number | Drawing, source?: Drawing): CreationRevision {
    const fit = typeof change !== 'number' && source ? resolveRedrawFit(before.sketch, source, change) : undefined;
    const { sketch: reshaped, move, lost } = reshapeSketch(before.sketch, fit?.sketch ?? change, source);
    const volume = computeVolume(reshaped);
    const moveFace = computeFaceMove(before.sketch.depth, move);
    const sketch = before.sketch.faceInks || before.sketch.faceFinishes
        ? moveFacePaint(
            { ...before.sketch, ...reshaped },
            volume.cells,
            moveFace
        )
        : reshaped;
    const { parts, blocked: pivotIssue, details } = reconcileParts(before, volume.cells, move);
    if (fit && !fit.sketch) {
        details.push('Keeping these marks will replace the fitted ' + fit.name + ' with the full drawing.');
    }
    details.push(...describeLostEdits(before.sketch, sketch, lost));
    const { camera, parts: originalParts, ...rest } = before;
    const mount = camera && { ...camera, block: move(camera.block) };
    const keepCamera = mount && volume.cells[mount.block];
    if (mount && !keepCamera) {
        details.push('The camera mount will be removed.');
    }
    const after = withRules({
        ...rest,
        sketch,
        ...remapMounts(before, before, moveFace),
        ...(parts.length ? { parts } : {}),
        ...(keepCamera ? { camera: mount } : {})
    }, reconcileRules(before, parts, details));
    const blocked = pivotIssue || protectedPartIssue(before, after) || (volume.count ? '' : 'Keep at least one block.');
    return describeRevision({ before, after, blocked, details, source: source ?? before.sketch, change });
}

function describeLostEdits(original: Drawing, sketch: Drawing, lost: number) {
    const details: string[] = [];
    const lostFaces = Object.keys(original.faceInks ?? {}).length - Object.keys(sketch.faceInks ?? {}).length;
    const lostFinishes = Object.keys(original.faceFinishes ?? {}).length -
        Object.keys(sketch.faceFinishes ?? {}).length;
    if (lostFinishes > 0) {
        details.push(
            lostFinishes + (lostFinishes === 1 ? ' face finish will be lost.' : ' face finishes will be lost.')
        );
    }
    if (lostFaces > 0) {
        details.push(lostFaces + (lostFaces === 1 ? ' painted face will be lost.' : ' painted faces will be lost.'));
    }
    if (lost) {
        details.push(lost + (lost === 1 ? ' block edit will be lost.' : ' block edits will be lost.'));
    }
    return details;
}

interface RevisionDescription {
    readonly before: WorldObject;
    readonly after: WorldObject;
    readonly blocked: string;
    readonly details: string[];
    readonly source: Drawing;
    readonly change: number | Drawing;
}

function describeRevision({ before, after, blocked, details, source, change }: RevisionDescription): CreationRevision {
    const { sketch } = after;
    const kind = typeof change === 'number' ? 'Depth' : 'Redraw';
    const layered = typeof change !== 'number' && (change.layers || source.layers);
    if (layered && before.sketch.depth !== sketch.depth) {
        details.push('Depth changes from ' + before.sketch.depth + ' to ' + sketch.depth + ' blocks.');
    }
    const destructive = details.length > 0;
    if (typeof change === 'number') {
        details.unshift('Depth changes from ' + before.sketch.depth + ' to ' + sketch.depth + ' blocks.');
    }
    else if (layered) {
        details.unshift('Rebuild the drawing at ' + sketch.depth + ' blocks deep.');
    }
    else {
        const changed = change.grid.filter((ink, index) => ink !== source.grid[index]).length;
        const pixels = changed === 1 ? ' drawing pixel' : ' drawing pixels';
        details.unshift(changed + pixels + ' changed. The depth stays at ' + sketch.depth + '.');
    }
    return { kind, before, after, details, blocked, destructive };
}
