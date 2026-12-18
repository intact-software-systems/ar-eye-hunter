import { AREA, resolveFaceInk } from '../extrusion.ts';
import { applyShape } from './apply-shape.ts';
import type { ProfileComputed, ProfileCut, ProfileGuide } from './profile.ts';

export function intersectProfile(guide: ProfileGuide, mask: readonly number[], other?: ProfileCut): ProfileComputed {
    const { visible, volume, at, item } = guide;
    const next = volume.cells.slice();
    const before = new Int32Array(AREA).fill(-1);
    const after = new Int32Array(AREA).fill(-1);
    const narrowed = new Set<number>();
    const blocked = new Set<number>();
    // Increasing Z leaves the nearest block in each drawing pixel.
    visible.cells.forEach((ink, block) => {
        if (!ink) {
            return;
        }
        before[block % AREA] = block;
        const pixel = at(block);
        if (mask[pixel] && (!other || other.mask[other.guide.at(block)])) {
            after[block % AREA] = block;
        }
        else {
            next[block] = 0;
            narrowed.add(block % AREA);
        }
    });
    const lost: number[] = [];
    const changed = new Set<number>();
    before.forEach((block, pixel) => {
        const kept = after[pixel];
        if (block === kept) {
            return;
        }
        if (kept < 0) {
            lost.push(pixel);
            blocked.add(at(block));
        }
        else if (resolveFaceInk(visible, block, 5) !== resolveFaceInk(visible, kept, 5)) {
            changed.add(at(block));
        }
    });
    if (lost.length) {
        return { item, error: 'Restore the red marks to keep the original side.', conflicts: [...blocked], lost };
    }
    const result = applyShape(guide, next, 'Restore the red marks to keep a locked layer.');
    if (result.error) {
        return { item, error: result.error, conflicts: [...new Set([...result.blocked].map(at))], lost };
    }
    if (changed.size) {
        return {
            item,
            error: 'Restore the red marks to keep the original side colours.',
            conflicts: [...changed],
            lost
        };
    }
    return { item: result.item, error: '', conflicts: [], lost, narrowed };
}
