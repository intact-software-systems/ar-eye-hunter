import { expect, it } from 'vitest';

import {
    AREA,
    computeVolume,
    createSketch
} from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import {
    computeProfile,
    mirrorStencil,
    profileGuide,
    profileStencil,
    profileStroke
} from '../../../../apps/fjordfall/src/drawing/sculpt/profile.ts';
import { projectBlocks, resolveDrawingSide } from '../../../../apps/fjordfall/src/layers/projection/block-projections.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const sketch = createSketch();
const grid = sketch.grid.map((_, i) => {
    const x = i % 64, y = Math.floor(i / 64);
    if (x < 12 || x > 51 || y < 26 || y > 39) {
        return 0;
    }
    return y === 31 ? 3 : 4;
});
const boat = { ...createObject(createWorld('cove'), 'Boat', { x: 0, z: 0 }), sketch: { ...sketch, grid } };
it('tapers only the bow like two freehand cuts, with the same stripe and side pixels', () => {
    const top = profileGuide(boat, 'Top');
    expect([top.width, top.height]).toEqual([42, 8]);
    const tapered = profileStroke(top, profileStencil(top.mask), { tool: 'Width', points: [38 + 42, 40 + 3 * 42] });
    const first = profileStroke(top, profileStencil(top.mask), { tool: 'Erase', points: [39 + 42, 40 + 42, 40 + 2 * 42] });
    const freehand = profileStroke(top, first, { tool: 'Erase', points: [39 + 6 * 42, 40 + 6 * 42, 40 + 5 * 42] });
    expect(tapered.mask).toEqual(freehand.mask);
    const result = computeProfile(top, tapered.mask);
    expect(result.error).toBe('');
    expect(computeVolume(result.item.sketch).count).toBe((40 * 6 - 6) * 14);
    const side = resolveDrawingSide(boat.forward);
    expect(projectBlocks(result.item)[side].inks).toEqual(projectBlocks(boat)[side].inks);
    expect(profileStroke(top, tapered, { tool: 'Width', points: [39 + 42, 40 + 42] }).mask).toEqual(top.mask);
});
it('reads the highest face with +Z at the bottom regardless of chosen forward', () => {
    const block = 26 * 64 + 12 + AREA * 5;
    const marked = { ...boat, forward: 1, sketch: { ...boat.sketch, faceInks: { [block * 6 + 2]: 7 } } };
    const top = profileGuide(marked, 'Top');
    expect(top.blocks[6 * 42 + 1]).toBe(block);
    expect(top.inks[6 * 42 + 1]).toBe(7);
    const result = computeProfile(top, profileStroke(top, profileStencil(top.mask), { tool: 'Width', points: [1 + 3 * 42] }).mask);
    expect(result.error).toMatch(/paint/);
    expect(result.conflicts).toEqual([6 * 42 + 1]);
    expect(result.item).toBe(marked);
});
it('uses the last touched width across a front row and keeps unrelated freehand edits', () => {
    const guide = profileGuide(boat);
    const stencil = profileStroke(guide, profileStencil(guide.mask), { tool: 'Erase', points: [9] });
    const next = profileStroke(guide, stencil, { tool: 'Width', points: [17, 19] });
    expect(next.mask.slice(8, 24)).toEqual([0, 0, 1, 1, 1, 1, 1, 0, 0, 0, 0, 1, 1, 0, 0, 0]);
    expect(computeProfile(guide, next.mask).error).toBe('');
});
it.each(['Top', 'Left', 'Right'] as const)('keeps an erased interior hole while trimming and widening the %s view', (side) => {
    const guide = profileGuide(boat, side);
    const point = (z: number) => side === 'Top' ? z * guide.width + 1 : guide.width + z;
    const cut = profileStroke(guide, profileStencil(guide.mask), { tool: 'Erase', points: [point(3)] });
    const trimmed = profileStroke(guide, cut, { tool: 'Width', points: [point(2)] });
    expect([1, 2, 3, 4, 5, 6].map((z) => trimmed.mask[point(z)])).toEqual([0, 1, 0, 1, 1, 0]);
    expect(computeProfile(guide, trimmed.mask).error).toBe('');
    const narrow = profileStroke(guide, trimmed, { tool: 'Width', points: [point(3)] });
    expect([1, 2, 3, 4, 5, 6].map((z) => narrow.mask[point(z)])).toEqual([0, 0, 0, 1, 0, 0]);
    expect(profileStroke(guide, narrow, { tool: 'Width', points: [point(1)] })).toEqual(cut);
});

it.each(['Top', 'Left', 'Right'] as const)('remembers an off-centre cut beyond a temporary %s trim', (side) => {
    const guide = profileGuide(boat, side);
    const point = (z: number) => side === 'Top' ? z * guide.width + 1 : guide.width + z;
    const cut = profileStroke(guide, profileStencil(guide.mask), { tool: 'Erase', points: [point(2)] });
    const narrow = profileStroke(guide, cut, { tool: 'Width', points: [point(3)] });
    expect([1, 2, 3, 4, 5, 6].map((z) => narrow.mask[point(z)])).toEqual([0, 0, 1, 1, 0, 0]);
    const wide = profileStroke(guide, narrow, { tool: 'Width', points: [point(1)] });
    expect(wide).toEqual(cut);
});

it('stops the edges before an erased centre would collapse the entire column', () => {
    const top = profileGuide(boat, 'Top');
    const cut = profileStroke(top, profileStencil(top.mask), { tool: 'Erase', points: [3 * top.width + 1, 4 * top.width + 1] });
    const trimmed = profileStroke(top, cut, { tool: 'Width', points: [3 * top.width + 1] });
    expect([1, 2, 3, 4, 5, 6].map((z) => trimmed.mask[z * top.width + 1])).toEqual([0, 1, 0, 0, 1, 0]);
    expect(computeProfile(top, trimmed.mask).error).toBe('');
});
it('retains a detached thin detail off centre and never fills a hole', () => {
    const thin = 21 * 64 + 12;
    const overrides: Record<number, number> = { [thin]: 9 };
    for (let y = 26; y <= 39; y++) {
        overrides[y * 64 + 13 + AREA * 2] = 0;
    }
    const item = { ...boat, sketch: { ...boat.sketch, overrides } };
    const guide = profileGuide(item, 'Top');
    const next = profileStroke(guide, profileStencil(guide.mask), { tool: 'Width', points: [1 + 3 * 42, 2 + 3 * 42] });
    const result = computeProfile(guide, next.mask);
    expect(result.error).toBe('');
    expect(computeVolume(result.item.sketch).cells[thin]).toBe(9);
    expect(next.mask[2 + 3 * 42]).toBe(0);
    expect(next.mask[2 + 4 * 42]).toBe(1);
});
it('supports a full 64-wide drawing at minimum and maximum depth without wrapping', () => {
    for (const depth of [1, 16]) {
        const item = { ...boat, sketch: { ...sketch, depth, grid: grid.map((_, i) => Number(i < 64)) } };
        const top = profileGuide(item, 'Top');
        expect([top.width, top.height]).toEqual([64, depth + 2]);
        const next = profileStroke(top, profileStencil(top.mask), { tool: 'Width', points: [63 + 64 * Math.ceil(depth / 2)] });
        const kept = computeProfile(top, next.mask);
        expect(kept.error).toBe('');
        expect(computeVolume(kept.item.sketch).count).toBe(63 * depth + Math.min(depth, 2));
        expect(next.mask[64]).toBe(1);
    }
});
it('makes the same taper from either edge including half-cell samples', () => {
    const top = profileGuide(boat, 'Top');
    const far = profileStroke(top, profileStencil(top.mask), { tool: 'Width', points: [1 + 42, 5 + 3 * 42] });
    const near = profileStroke(top, profileStencil(top.mask), { tool: 'Width', points: [1 + 6 * 42, 5 + 4 * 42] });
    expect(far).toEqual(near);
});
it('keeps the section intact where a thin edge needs full width', () => {
    const item = { ...boat, sketch: { ...boat.sketch, overrides: { [25 * 64 + 12]: 9 } } };
    const top = profileGuide(item, 'Top');
    const next = profileStroke(top, profileStencil(top.mask), { tool: 'Width', points: [1 + 3 * 42] });
    expect(next.mask).toEqual(top.mask);
});

it('mirrors the untrimmed cuts and keeps independent edits through history', () => {
    const right = profileGuide(boat, 'Right');
    const left = profileGuide(boat, 'Left');
    const cut = profileStroke(right, profileStencil(right.mask), { tool: 'Erase', points: [18] });
    const narrow = profileStroke(right, cut, { tool: 'Width', points: [19] });
    const flipped = mirrorStencil(narrow, right.width);
    const edited = profileStroke(left, flipped, { tool: 'Erase', points: [19] });
    const widen = { tool: 'Width', points: [17] } as const;
    const wide = profileStroke(left, edited, widen);
    expect(wide.mask.slice(17, 23)).toEqual([1, 1, 0, 1, 0, 1]);
    const filled = profileStroke(left, wide, { tool: 'Fill', points: [19] });
    expect(filled.mask.slice(17, 23)).toEqual([1, 1, 1, 1, 0, 1]);
    const drawn = profileStroke(left, filled, { tool: 'Draw', points: [21] });
    expect(drawn).toEqual(profileStencil(left.mask));
    expect(profileStroke(right, mirrorStencil(flipped, right.width), widen)).toEqual(cut);
});

it('intersects two trims at once and restores only the top trim', () => {
    const side = profileGuide(boat, 'Right');
    const top = profileGuide(boat, 'Top');
    const row = side.mask.map((value, i) => i === side.width + 1 ? 0 : value);
    const bow = top.mask.map((value, i) => i === top.width + 1 ? 0 : value);
    const result = computeProfile(side, row, { guide: top, mask: bow });
    expect(result.error).toBe('');
    expect(computeVolume(result.item.sketch).count).toBe(40 * 14 * 6 - 40 - 14);
    const restored = computeProfile(top, top.mask, { guide: side, mask: row });
    expect(restored).toEqual(computeProfile(side, row));
    const clash = computeProfile(top, top.mask.map((v, i) => i % top.width === 1 && i < 6 * top.width ? 0 : v), { guide: side, mask: row });
    expect(clash.item).toBe(boat);
    expect(clash.lost).toEqual([26 * 64 + 12]);
    const outside = computeProfile(top, top.mask, { guide: side, mask: [1, ...row.slice(1)] });
    expect(outside.error).toMatch(/front/i);
    expect(outside.item).toBe(boat);
});
