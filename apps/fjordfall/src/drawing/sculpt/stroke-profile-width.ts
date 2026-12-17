import { AREA } from '../extrusion.ts';
import type { ProfileGuide, ProfileStencil } from './profile.ts';

// A width stroke describes a single edge. Interpolate one depth per cross section,
// replacing earlier samples when the finger doubles back.
export function strokeProfileWidth(
    guide: ProfileGuide,
    { mask, untrimmed }: ProfileStencil,
    points: readonly number[]
) {
    const { width, height } = guide;
    const top = guide.side === 'Top';
    const section = (i: number) => top ? i % width : Math.floor(i / width);
    const depth = (i: number) => top ? Math.floor(i / width) : i % width;
    const last = (top ? height : width) - 1;
    const inset = (i: number) => Math.min(depth(i), last - depth(i));
    const trims = new Map<number, number>();
    let from = points[0];
    for (const to of points) {
        const first = section(from);
        const delta = section(to) - first;
        const length = Math.abs(delta);
        for (let step = 1; step < length; step++) {
            const z = ((length - step) * depth(from) + step * depth(to)) / length;
            trims.set(first + step * Math.sign(delta), Math.round(Math.min(z, last - z)));
        }
        trims.set(section(to), inset(to));
        from = to;
    }
    // Limit both edges together so a thin detail stays connected to its section.
    const nearest = new Int32Array(AREA).fill(-1);
    guide.visible.cells.forEach((ink, block) => {
        if (!ink) {
            return;
        }
        const i = guide.at(block);
        if (!untrimmed[i] || !trims.has(section(i))) {
            return;
        }
        const previous = nearest[block % AREA];
        if (previous < 0 || inset(i) > inset(previous)) {
            nearest[block % AREA] = i;
        }
    });
    for (const i of nearest) {
        if (i >= 0) {
            trims.set(section(i), Math.min(trims.get(section(i))!, inset(i)));
        }
    }
    return mask.map((value, i) => {
        const trim = trims.get(section(i));
        if (trim === undefined) {
            return value;
        }
        if (inset(i) < trim || !guide.mask[i]) {
            return 0;
        }
        return untrimmed[i];
    });
}
