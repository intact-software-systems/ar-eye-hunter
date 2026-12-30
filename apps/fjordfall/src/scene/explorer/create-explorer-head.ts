import type { InstancedMesh } from 'three';

import type { Explorer } from '../../controls/explorer/explorer.ts';
import { LandscapeBlocks } from '../landscape/landscape-blocks.ts';
import {
    gold,
    ice,
    ink,
    leather,
    skins,
    wool
} from './explorer-palette.ts';

const sides = [-1, 1];

interface ExplorerHead {
    readonly head: InstancedMesh;
    readonly gaze: InstancedMesh;
}

export function createExplorerHead(design: Explorer, coat: number): ExplorerHead {
    const skull = new LandscapeBlocks();
    const eyes = new LandscapeBlocks();
    face(skull, eyes, design);
    hair(skull, design.hair, coat);
    ornaments(skull, design.magic, coat);
    const head = skull.createMesh(null);
    const gaze = eyes.createMesh(null);
    gaze.name = 'Eyes';
    head.add(gaze);
    return { head, gaze };
}

function face(head: LandscapeBlocks, eyes: LandscapeBlocks, design: Explorer) {
    const skin = skins[design.skin];
    const robot = design.face === 'Robot';
    const fox = design.face === 'Fox';
    const goggles = design.gear === 'Goggles';
    head.add([0, 0, 0], [16, 12, 13], skin);
    head.add([0, -.5, 0], [13, 13, 12], skin);
    if (robot || goggles) {
        head.add([0, 0, 0], [16.6, 2, 13.3], ink);
        head.add([0, 0, -6.9], [14, 5, 1], robot ? ink : leather);
    }
    if (fox) {
        head.add([0, -3.6, -7], [10, 3.6, 2], wool);
        head.add([0, -2.6, -8], [3, 1.7, 1.2], ink);
    }
    if (robot) {
        head.add([0, -4.2, -6.7], [6.2, 2.6, .6], ink);
    }
    const smile = { Fox: -8, Robot: -7, Smile: -6.6, Freckles: -6.6 }[design.face];
    const detail = robot ? ice : ink;
    head.add([0, -4.6, smile], [3, .7, .5], detail);
    const lens = goggles ? -7.95 : robot ? -7.4 : -6.5;
    for (const side of sides) {
        const x = side * 3.6;
        head.add([side * 8, -.5, 0], [1.7, 3, 3.5], robot ? gold : skin);
        if (goggles) {
            head.add([x, 0, -7.4], [6.4, 5.5, .6], gold);
            head.add([x, 0, -7.75], [5.3, 4.5, .4], 0x317399);
        }
        if (!robot) {
            eyes.add([x, 0, lens - .1], [3.3, 3.5, .4], 0xfffcf4);
        }
        eyes.add([x, 0, lens - .25], [2.25, 3.2, .6], detail);
        eyes.add([x + .45, .75, lens - .6], [.95, 1, .3], 0xffffff);
        head.add([side * 1.8, -4, smile], [.75, 1, .5], detail);
        if (design.face === 'Freckles') {
            head.add([side * 3.8, -2.9, -6.6], [.85, .85, .4], gold);
            head.add([side * 5, -3.7, -6.6], [.85, .85, .4], gold);
            head.add([side * 6.2, -2.9, -6.6], [.85, .85, .4], gold);
        }
        if (fox) {
            head.add([side * 6, -3.3, -6.7], [4.5, 2, .6], wool);
            head.add([side * 5, 3.4, -6.7], [5, 1.3, .6], 0xde5526);
        }
    }
}

function hair(head: LandscapeBlocks, style: Explorer['hair'], coat: number) {
    const cocoa = 0x452532;
    switch (style) {
        case 'Beanie':
            head.add([0, 5, 0], [18, 3, 15], coat);
            head.add([0, 7.8, 0], [16, 2.8, 13.5], 0xf76838);
            head.add([0, 9.6, 0], [12, 1, 11], 0xff9252);
            head.add([0, 11.5, 0], [4, 3.5, 4], wool);
            head.add([4, 5, -7.6], [3, 2, .6], wool);
            break;
        case 'Curls':
            for (let i = -2; i <= 2; i++) {
                const lift = Math.abs(i % 2);
                head.add([i * 3.5, 6 + lift, 0], [4.5, 5, 14 + lift], cocoa);
                head.add([i * 3.5, 5 + lift, -7], [4, 3.7, 2 + lift], [0x673438, cocoa][lift]);
            }
            break;
        case 'Braid':
            head.add([0, 5.8, 0], [16.5, 3.5, 14], leather);
            head.add([0, 1, 6], [16.5, 9, 3], leather);
            for (let i = 0; i < 5; i++) {
                head.add([8.2 + i % 2, 4 - i * 2.8, -3], [3.4, 3.2, 4], i % 2 ? leather : 0xae5c35);
            }
            head.add([8.2, -8, -3], [3.6, 1.5, 4.5], gold);
            break;
        case 'Spikes':
            head.add([0, 5, 0], [16.4, 3, 14], ink);
            for (let i = -2; i <= 2; i++) {
                head.add([i * 3, 7, 0], [2.9, 8 - 2 * Math.abs(i), 11], i % 2 ? 0x2c637f : 0x3798ad);
            }
            break;
    }
}

function ornaments(head: LandscapeBlocks, magic: Explorer['magic'], coat: number) {
    for (const side of sides) {
        switch (magic) {
            case 'Horns':
                head.add([side * 8, 6, -1], [4, 4, 4], gold);
                head.add([side * 10, 9, -1], [3, 4, 3], wool);
                head.add([side * 10.5, 12, -1], [2, 2, 2], wool);
                break;
            case 'Ears':
                head.add([side * 8, 8, 0], [6, 6, 6], 0xd75426);
                head.add([side * 9, 11.5, 0], [4, 3.5, 5], ink);
                head.add([side * 9.8, 8, -3], [2, 4, 1], wool);
                head.add([side * 8.7, 9.4, -3], [3.5, 1.5, 1], wool);
                break;
            case 'Fins':
                for (let i = 0; i < 4; i++) {
                    head.add([side * (9 + i), i, 0], [2, 8 - i * 1.4, 3], i % 2 ? ice : coat);
                }
                break;
        }
    }
}
