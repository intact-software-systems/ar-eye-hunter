import { computeVolume } from '../drawing/extrusion.ts';
import { computeFinishOwners, resolveLockedLayer } from '../materials/finishes/finish-area.ts';
import type { WorldObject } from '../world/fjord-world.ts';
import type { Drawing } from './drawing-layers.ts';

export const lockedDrawingNotice = 'Unlock the drawing layer in Draw first.';

export function lockedDrawingBlocks(source: Drawing | undefined, item: WorldObject, cells?: Uint8Array) {
    if (!resolveLockedLayer(source)) {
        return () => false;
    }
    // Prior sculpting may have shifted a locked layer out of its original coordinates.
    const owners = computeFinishOwners(source, item, cells ?? computeVolume(item.sketch).cells);
    return (block: number) => !owners || !!owners[block]?.locked;
}
