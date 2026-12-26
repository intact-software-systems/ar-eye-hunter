import type { CompanionHouse } from '../../../world/companion-choice.ts';
import { LandscapeBlocks } from '../../landscape/landscape-blocks.ts';

export const timber = 0x673947;
export const birch = 0xffe3ad;
const deckPlanks = [0xde9c63, 0xc98655];
const backPlanks = [0xa56154, 0x945254];

export function gateLeaf(side: number, colour: number) {
    const blocks = new LandscapeBlocks();
    for (const y of [.15, .34]) {
        blocks.add([-side * .42, y, 0], [.82, .08, .04], timber);
    }
    for (let i = 0; i < 5; i++) {
        const x = -side * (.09 + i * .16);
        blocks.add([x, .255, .025], [.12, .39, .04], colour);
        blocks.add([x, .46, .025], [.13, .04, .05], birch);
    }
    blocks.add([-side * .73, .34, .06], [.065, .065, .04], 0xffce49);
    const leaf = blocks.createMesh(null);
    leaf.name = 'Cabin gate';
    leaf.position.set(side * .85, 0, 1.1);
    return leaf;
}

export function addCabin(blocks: LandscapeBlocks, colour: number) {
    blocks.add([0, -.085, 0], [3.8, .07, 2.4], timber);
    for (let i = 0; i < 10; i++) {
        blocks.add([0, -.03, i * .24 - 1.08], [3.8, .06, .228], deckPlanks[i % 2]);
    }
    for (let i = 0; i < 9; i++) {
        blocks.add([0, .112 + i * .224, -1.06], [3.5, .224, .16], backPlanks[i % 2]);
    }
    for (const side of [-1, 1]) {
        for (const z of [-1, .93]) {
            const x = side * 1.72;
            blocks.add([x, 1, z], [.16, 2, .16], colour);
            blocks.add([x, .13, z], [.21, .26, .21], birch);
            blocks.add([x, 1.84, z], [.22, .18, .22], birch);
        }
        blocks.add([side * 1.72, 1.95, 0], [.17, .15, 2.1], timber);
        const x = side * 1.11;
        blocks.add([x, 1.19, -.95], [.85, 1, .1], timber);
        blocks.add([x, 1.19, -.85], [.05, .86, .04], birch);
        blocks.add([x, 1.19, -.85], [.72, .05, .04], birch);
        blocks.add([x, .7, -.89], [.96, .09, .15], birch);
    }
    blocks.add([0, 1.96, .94], [3.66, .14, .18], timber);
}

export function addRoof(blocks: LandscapeBlocks, roof: CompanionHouse['roof'], colour: number) {
    for (let i = -10; i <= 10; i++) {
        const distance = Math.abs(i) / 10;
        const rise = roof === 'Flat' ? 0 : roof === 'Round' ? .64 * (1 - distance ** 2) : .63 * (1 - distance);
        const x = i * 4 / 21;
        blocks.add([x, 2 + rise / 2, 0], [4 / 21, .13 + rise, 2.08], timber);
        blocks.add([x, 2.15 + rise, 0], [4 / 21, .18, 2.4], colour);
        blocks.add([x, 2.04 + rise, 1.11], [4 / 21, .085, .16], birch);
    }
    for (const x of [-.09, .09]) {
        blocks.add([x, 2.015, 1.105], [.115, .105, .188], 0xffce49);
    }
    blocks.add([0, 1.92, 1.1], [.3, .12, .18], 0xffce49);
    blocks.add([0, 1.82, 1.09], [.12, .1, .16], 0xffce49);
}
