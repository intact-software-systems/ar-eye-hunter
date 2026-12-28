import { expect, it } from 'vitest';

import { drawBadge } from '../../../../../apps/fjordfall/src/controls/album/draw-badge.ts';
import type { Wearable } from '../../../../../apps/fjordfall/src/controls/explorer/wearable.ts';
import { colours } from '../../../../../apps/fjordfall/src/drawing/palette.ts';

const badge = { width: 3, height: 2, inks: [4, 0, 9, 2, 6, 16] };

function stamp(width: number, height: number, art: Wearable = badge) {
    const pixels = new Map<number, string>();
    const context = {
        canvas: { width, height },
        fillStyle: 'original',
        fillRect(x: number, y: number, w: number, h: number) {
            expect([x, y, w, h].every(Number.isInteger)).toBe(true);
            expect(x >= 0 && y >= 0 && x + w <= width && y + h <= height).toBe(true);
            for (let row = y; row < y + h; row++) {
                for (let col = x; col < x + w; col++) {
                    pixels.set(row * width + col, this.fillStyle);
                }
            }
        }
    };
    drawBadge(context as CanvasRenderingContext2D, art);
    expect(context.fillStyle).toBe('original');
    return pixels;
}

it.each([[1000, 600], [600, 1000], [391, 391]])('insets a cream edged badge on the final %i by %i crop', (width, height) => {
    const pixels = stamp(width, height);
    const x = Array.from(pixels.keys(), (i) => i % width);
    const y = Array.from(pixels.keys(), (i) => Math.floor(i / width));
    const size = Math.round(.14 * Math.min(width, height));
    const inset = width - Math.max(...x) - 1;
    expect(inset).toBeGreaterThan(0);
    expect(height - Math.max(...y) - 1).toBe(inset);
    expect(Math.max(...x) - Math.min(...x) + 1).toBe(size);
    expect(Math.max(...y) - Math.min(...y) + 1).toBe(size);
    const centerX = width - inset - Math.ceil(size / 2);
    const centerY = height - inset - Math.ceil(size / 2);
    const sample = (dx: number, dy: number) => pixels.get((centerY + dy) * width + centerX + dx);
    expect(sample(0, Math.min(...y) - centerY)).toBe(colours[0]);
    const offset = Math.round(size / 4);
    const row = Math.round(offset / 2);
    expect([-offset, 0, offset].map((x) => sample(x, -row))).toEqual([colours[3], colours[13], colours[8]]);
    expect([-offset, 0, offset].map((x) => sample(x, row))).toEqual([colours[1], colours[5], colours[15]]);
});

it('leaves a one-pixel crop alone and keeps a single dot on a small stamp', () => {
    expect(stamp(1, 8).size).toBe(0);
    const inks = Array(256).fill(0);
    inks[255] = 4;
    expect([...stamp(60, 44, { width: 16, height: 16, inks }).values()]).toContain(colours[3]);
});

it('keeps navy marks distinct from the panel and transparent spaces', () => {
    const solid = stamp(400, 400, { width: 1, height: 1, inks: [14] });
    const center = 362 * 400 + 362;
    expect(solid.get(center)).toBe(colours[13]);
    const panel = solid.get(center - 25);
    expect(panel).toBeDefined();
    expect(colours).not.toContain(panel);
    const gap = stamp(400, 400, { width: 3, height: 1, inks: [14, 0, 1] });
    expect([gap.get(center - 16), gap.get(center), gap.get(center + 16)]).toEqual([colours[13], panel, colours[0]]);
});
