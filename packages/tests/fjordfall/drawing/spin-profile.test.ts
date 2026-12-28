import { expect, it } from 'vitest';

import {
    AREA,
    computeVolume,
    createSketch
} from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { spinProfile } from '../../../../apps/fjordfall/src/drawing/forms/spin-profile.ts';

const paper = createSketch();
const half = { ...paper, grid: paper.grid.map((_, i) => i % 64 === 40 && i >= 640 && i < 1920 ? 2 : 0) };
const axis = 32;
const centre = 640 + axis + 8 * AREA;
it('turns a painted line around a chosen axis without modifying the paper', () => {
    const open = spinProfile(half, { axis, wall: 1, open: true });
    if (typeof open === 'string') {
        throw Error(open);
    }
    expect(open.grid).toEqual(half.grid);
    const { cells } = computeVolume(open);
    expect(cells[centre - 8]).toBe(2);
    expect(cells[centre + 8]).toBe(2);
    expect(cells[centre]).toBe(0);
    expect(cells[centre + 19 * 64]).toBe(2);
    expect(cells[centre + 6]).toBe(0);
    const thick = spinProfile(half, { axis, wall: 3, open: false });
    if (typeof thick === 'string') {
        throw Error(thick);
    }
    const sealed = computeVolume(thick).cells;
    expect(sealed[centre]).toBe(2);
    expect(sealed[centre + 6 + 8 * 64]).toBe(2);
    expect(sealed[centre + 8 * 64]).toBe(0);
});
it('rejects clipped, missing and disconnected profiles', () => {
    expect(typeof spinProfile(half, { axis: 2, wall: 2, open: true })).toBe('string');
    expect(typeof spinProfile(paper, { axis: 32, wall: 1, open: true })).toBe('string');
    expect(typeof spinProfile({ ...half, grid: half.grid.map((v, i) => i === 1000 ? 0 : v) }, { axis: 32, wall: 1, open: true })).toBe('string');
});
it('refuses a floating ring at an abrupt shoulder', () => {
    const step = { ...half, grid: half.grid.map((ink, i) => i >= 1024 && i < 1088 ? +(i === 1058) : ink) };
    expect(typeof spinProfile(step, { axis: 32, wall: 1, open: true })).toBe('string');
});
