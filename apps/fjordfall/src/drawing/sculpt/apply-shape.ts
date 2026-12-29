import { lockedDrawingNotice } from '../../layers/locked-drawing-blocks.ts';
import type { WorldObject } from '../../world/fjord-world.ts';
import { computeLooseMounts, isExposedFace } from '../block-mount.ts';
import { AREA, type Volume } from '../extrusion.ts';
import { applySculpt } from './apply-sculpt.ts';
import { checkPartContacts } from './check-part-contacts.ts';

interface ShapeBase {
    readonly item: WorldObject;
    readonly volume: Volume;
    readonly locked?: (block: number) => boolean;
}

export function applyShape({ item, volume, locked }: ShapeBase, next: Uint8Array, lockNotice = lockedDrawingNotice) {
    const edits = new Map<number, number>();
    const blocked = new Set<number>();
    for (let i = 0; i < next.length; i++) {
        if (next[i] !== (volume.cells[i] ?? 0)) {
            edits.set(i, next[i]);
            if (volume.cells[i] && locked?.(i)) {
                blocked.add(i);
            }
        }
    }
    if (blocked.size) {
        return { item, blocked, error: lockNotice };
    }
    if (!edits.size) {
        return { item, blocked, error: '' };
    }
    const error = checkShapeProtection({ item, cells: volume.cells, next, blocked });
    if (error) {
        return { item, blocked, error };
    }
    const after = (next.length - volume.cells.length) / AREA;
    const sketch = applySculpt({ sketch: item.sketch, volume, edits, before: 0, after, symmetric: false });
    return typeof sketch === 'string'
        ? { item, blocked, error: sketch }
        : { item: { ...item, sketch }, blocked, error: '' };
}

interface ShapeCheck {
    readonly item: WorldObject;
    readonly cells: Uint8Array;
    readonly next: Uint8Array;
    readonly blocked: Set<number>;
}

export function checkShapeProtection({ item, cells, next, blocked }: ShapeCheck) {
    if (item.camera && cells[item.camera.block] !== next[item.camera.block]) {
        blocked.add(item.camera.block);
        return 'Choose a different spot to keep the camera.';
    }
    const issue = item.parts && checkPartContacts({ parts: item.parts, cells, next, blocked });
    if (issue) {
        return issue;
    }
    const { needsFace, needsFin } = computeLooseMounts(item, next);
    if (needsFace || needsFin) {
        if (needsFace) {
            blocked.add(Math.floor(item.faceDesign!.face / 6));
        }
        if (needsFin) {
            blocked.add(Math.floor(item.swimDesign!.fin!.face / 6));
        }
        return 'Choose a different spot to keep the face and fins attached.';
    }
    for (const marks of [item.sketch.faceInks, item.sketch.faceFinishes]) {
        for (const key of Object.keys(marks ?? {})) {
            const address = Number(key);
            const block = Math.floor(address / 6);
            if (next[block] !== cells[block] || (isExposedFace(address, cells) && !isExposedFace(address, next))) {
                blocked.add(block);
            }
        }
    }
    return blocked.size ? 'Choose a different spot to keep your face paint and finishes.' : '';
}
