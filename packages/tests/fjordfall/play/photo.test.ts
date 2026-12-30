import { expect, it } from 'vitest';
import { photoCrop } from '../../../../apps/fjordfall/src/controls/album/photo-crop.ts';

const original = { width: 1280, height: 720 };
const frame = { shape: 'Original', zoom: 1, x: .5, y: .5 } as const;
it('preserves original dimensions by default and centres square and portrait crops', () => {
    expect(photoCrop(original, frame)).toEqual({ ...original, x: 0, y: 0 });
    expect(photoCrop(original, { ...frame, shape: 'Square' })).toEqual({ x: 280, y: 0, width: 720, height: 720 });
    expect(photoCrop(original, { ...frame, shape: 'Portrait' })).toEqual({ x: 370, y: 0, width: 540, height: 720 });
});
it('clamps panning to the source and does not invent extra pixels when zooming on a phone', () => {
    expect(photoCrop({ width: 390, height: 844 }, { ...frame, shape: 'Landscape', zoom: 1.5, x: -2, y: 2 })).toEqual({ x: 0, y: 649, width: 260, height: 195 });
});
