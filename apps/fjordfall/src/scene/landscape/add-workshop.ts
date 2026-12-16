import { WORKSHOP_ISLAND } from '../../world/cove.ts';
import type { LandscapeBlocks } from './landscape-blocks.ts';

const timber = 0x623a2d;

export function addWorkshop(blocks: LandscapeBlocks): void {
    const { x, width } = WORKSHOP_ISLAND;
    for (let i = 0; i < width; i++) {
        const height = 3.1 + Math.sin(i * 19) * 0.4;
        blocks.add([x - width / 2 + 0.5 + i, -0.8, -13], [1, height + 2, 10 + (i % 4) * 0.5], 0x736c65);
    }
    blocks.add([x, 2, -13], [width - 0.2, 1, 10], 0x858160);
    blocks.add([x, 2.58, -12], [width - 0.2, 0.16, 8], 0xad754b);
    blocks.add([-13, 4.65, -13], [9, 4, 6], timber);
    for (let x = -17; x <= -9; x++) {
        blocks.add([x, 4.65, -10], [0.92, 4, 0.24], 0xac6237);
    }
    for (const x of [-17.5, -14.5, -11.5, -8.5]) {
        blocks.add([x, 4.65, -9.65], [0.31, 4, 0.31], timber);
        for (const sign of [-1, 1]) {
            blocks.addBeam([x, 5.6, -9.65], [x + sign, 6.5, -9.65], timber);
        }
    }
    for (const x of [-16, -10]) {
        blocks.add([x, 4.6, -9.84], [2.21, 2, 0.23], timber);
        for (const dx of [-0.64, 0, 0.64]) {
            for (const y of [4.23, 4.97]) {
                blocks.add([x + dx, y, -9.7], [0.55, 0.65, 0.14], 0xffd471);
            }
        }
    }
    blocks.add([-13, 4, -9.7], [2.1, 2.8, 0.17], 0x392727);
    for (const y of [3, 4.9]) {
        blocks.add([-13, y, -9.55], [2, 0.15, 0.14], 0x885637);
    }
    addRoof(blocks);
    addPorch(blocks);
}

function addRoof(blocks: LandscapeBlocks): void {
    for (let step = 0; step < 10; step++) {
        const y = 6.55 + step * 0.35;
        const width = 10 - step;
        blocks.add([-13, y, -13], [width, 0.36, 6.5], 0x9d5033);
        blocks.add([-13, y, -9.3], [width, 0.36, 0.9], timber);
        for (const side of [-1, 1]) {
            const x = -13 + side * (width / 2 - 0.25);
            for (let i = 0; i < 8; i++) {
                const patina = (step + i * 7) % 5 === 0;
                blocks.add([x, y + 0.2, -16.4 + i], [0.57, 0.25, 1], patina ? 0x60877a : 0x327265);
            }
        }
    }
    blocks.add([-13, 7.71, -8.84], [1.22, 1.35, 0.17], 0x352a26);
    for (const x of [-13.23, -12.77]) {
        blocks.add([x, 7.71, -8.74], [0.38, 0.91, 0.08], 0xffd083);
    }
    for (const side of [-1, 1]) {
        blocks.addBeam([-13, 9.97, -8.74], [-13 + side * 4.85, 6.58, -8.74], 0x936043);
    }
    blocks.add([-13, 6.72, -8.78], [9.8, 0.21, 0.2], 0x936043);
    blocks.add([-15, 9, -14], [0.93, 3.8, 0.94], 0x903e25);
    blocks.add([-15, 10.9, -14], [1.22, 0.3, 1.21], timber);
    for (let i = 0; i < 5; i++) {
        const size = 0.5 + i * 0.24;
        blocks.add([-15 - i * 0.68, 11.7 + i * 0.84, -14], [size, size, size], 0xd4c6b7);
    }
}

function addPorch(blocks: LandscapeBlocks): void {
    for (let i = 0; i < 11; i++) {
        blocks.add([-18 + i, 3.18, -8.17], [0.16, 1.06, 0.16], timber);
    }
    for (const y of [3, 3.68]) {
        blocks.add([-13, y, -8.17], [10.4, 0.14, 0.17], 0xc08651);
    }
    for (let i = 0; i < 4; i++) {
        blocks.add([-8.15, 4.7, -15.25 + i * 1.5], [0.72, 4.08, 0.3], timber);
        blocks.add([-8.42, 4.71, -14.5 + i * 1.5], [0.18, 1.42, 0.95], 0xffc457);
    }
}
