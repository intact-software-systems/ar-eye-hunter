import type { Explorer } from '../../controls/explorer/explorer.ts';
import { LandscapeBlocks } from '../landscape/landscape-blocks.ts';
import {
    gold,
    ice,
    ink,
    leather,
    wool
} from './explorer-palette.ts';

const sides = [-1, 1];

export function scarfTail() {
    const tail = new LandscapeBlocks();
    tail.add([0, -6, 0], [3, 12, 1.2], 0xe84a33);
    tail.add([0, -10, 0], [3.1, 1.2, 1.3], wool);
    return tail.createMesh(null);
}

export function parka(gear: Explorer['gear'], coat: number, hip: number) {
    const jacket = new LandscapeBlocks();
    jacket.add([0, (hip + 30) / 2, 0], [12, 34 - hip, 9], coat);
    jacket.add([0, (hip + 30) / 2, -4.6], [.6, 30 - hip, .5], ink);
    jacket.add([0, hip + 1, 0], [12.5, 2, 9.5], leather);
    jacket.add([0, hip + 1, -5], [3, 2.3, .8], gold);
    jacket.add([0, 32, 0], [13, 4, 11], wool);
    jacket.add([0, 30, 0], [13.4, 1.6, 11.5], 0xe84a33);
    jacket.add([-3, 27, -5.3], [3, 6, 1.4], 0xe84a33);
    jacket.add([-3, 25, -6], [3, 1, .5], wool);
    if (gear === 'Pack') {
        jacket.add([0, 24, 6.8], [11, 13, 5], leather);
        jacket.add([0, 28, 7], [11.5, 4, 6], 0xc77942);
        jacket.add([0, 26, 10], [2, 3, 1], gold);
    }
    for (const side of sides) {
        jacket.add([side * 5.8, 25, -4.5], [.5, 10, .6], ink);
        if (gear === 'Tank') {
            jacket.add([side * 2.9, 24, 7], [5, 13, 5], 0x3886ae);
            jacket.add([side * 2.9, 31, 7], [2, 2, 2], gold);
            jacket.add([side * 2.9, 22, 7], [5.3, 2, 5.3], ice);
        }
        if (gear === 'Tank' || gear === 'Pack') {
            jacket.add([side * 4.6, 26, -4.7], [1.4, 9, 1], gear === 'Pack' ? leather : ink);
            jacket.add([side * 4.6, 25, -5.3], [1.6, 1.4, .6], gear === 'Pack' ? gold : ice);
        }
    }
    return jacket.createMesh(null);
}

export function sleeve(coat: number, length: number) {
    const arm = new LandscapeBlocks();
    arm.add([0, 2 - length / 2, 0], [4, length, 6], coat);
    arm.add([0, -1.5, 0], [4.2, 1.4, 6.2], wool);
    arm.add([0, -2.65, 0], [4.2, .7, 6.2], gold);
    arm.add([0, 3 - length, 0], [4.4, 2, 6.4], wool);
    arm.add([0, .2 - length, -.5], [4.3, 4, 6.2], ink);
    return arm.createMesh(null);
}

export function trousers(hip: number, coat: number) {
    const length = (hip - 5) / 2;
    const segment = new LandscapeBlocks();
    segment.add([0, -length / 2, 0], [5, length + 1, 6], ink);
    const thigh = segment.createMesh(null);
    const shin = segment.createMesh(null);
    shin.position.y = -length;
    thigh.add(shin);
    const shoe = new LandscapeBlocks();
    shoe.add([0, 0, 0], [5.5, 2, 6.5], coat);
    shoe.add([0, -2.2, -.5], [5.6, 4, 8.5], leather);
    shoe.add([0, -4.4, -.5], [5.8, 1.2, 9], ink);
    const boot = shoe.createMesh(null);
    boot.position.y = -length;
    shin.add(boot);
    return { thigh, shin, boot };
}
