import * as THREE from 'three';

import { computeSize, computeVolume } from '../drawing/extrusion.ts';
import type {
    CompanionHouse,
    GrowthStage,
    HomeDecoration
} from '../world/companion-choice.ts';
import type { WorldObject } from '../world/fjord-world.ts';
import { LandscapeBlocks } from './landscape/landscape-blocks.ts';

export const cabinScale = .62;
const timber = 0x673947;
const birch = 0xffe3ad;
const paint = { Berry: 0xd63a56, Lagoon: 0x15989b, Honey: 0xf59d25 };

export function createHouseLights() {
    return Array.from({ length: 2 }, () => new THREE.PointLight(0xffb467, 0, 2, 1));
}

function hasLantern(design: CompanionHouse, side: number) {
    return (side < 0 ? design.left : design.right) === 'Lantern';
}

export function fitHouseLights(design: CompanionHouse, lights: THREE.PointLight[]) {
    lights.forEach((light, index) => {
        const side = index === 0 ? -1 : 1;
        const lantern = hasLantern(design, side);
        light.intensity = lantern ? 1.35 : .92;
        light.distance = lantern ? 2.4 : 2;
        light.position.set(side * 1.11, lantern ? .79 : 1.19, lantern ? .84 : -.38);
    });
}

export function createCompanionHouse(design: CompanionHouse, lighting: 'preview' | 'shared' = 'preview'): THREE.Group {
    const blocks = new LandscapeBlocks();
    const colour = paint[design.paint];
    addCabin(blocks, colour);
    addRoof(blocks, design.roof, colour);
    addDecoration(blocks, design.left, -1.22);
    addDecoration(blocks, design.right, 1.22);

    const house = new THREE.Group();
    house.add(blocks.createMesh(null));
    const glass = new LandscapeBlocks();
    for (const side of [-1, 1]) {
        glass.add([side * 1.11, 1.19, -.89], [.68, .83, .04], 0xffc45b);
        if (hasLantern(design, side)) {
            glass.add([side * 1.22, .61, .68], [.39, .46, .39], 0xffb42f);
            glass.add([side * 1.22, .61, .68], [.23, .32, .41], 0xfff5ad);
        }
    }
    if (lighting === 'preview') {
        const lights = createHouseLights();
        fitHouseLights(design, lights);
        house.add(...lights);
    }
    const panes = glass.createMesh(null);
    if (panes.material instanceof THREE.MeshLambertMaterial) {
        panes.material.emissive.setHex(0xffae44);
    }
    house.add(panes);
    return house;
}

function addCabin(blocks: LandscapeBlocks, colour: number) {
    blocks.add([0, -.085, 0], [3.8, .07, 2.4], timber);
    for (let i = 0; i < 10; i++) {
        blocks.add([0, -.03, i * .24 - 1.08], [3.8, .06, .228], i % 2 ? 0xc98655 : 0xde9c63);
    }
    for (let i = 0; i < 9; i++) {
        blocks.add([0, .112 + i * .224, -1.06], [3.5, .224, .16], i % 2 ? 0x945254 : 0xa56154);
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

function addRoof(blocks: LandscapeBlocks, roof: CompanionHouse['roof'], colour: number) {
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

function addDecoration(blocks: LandscapeBlocks, decoration: HomeDecoration, x: number) {
    switch (decoration) {
        case 'Empty':
            return;
        case 'Cushion':
            blocks.add([x, .11, .68], [.65, .22, .65], 0xcc3e69);
            blocks.add([x, .14, .68], [.68, .04, .68], 0xffae73);
            blocks.add([x, .24, .68], [.51, .08, .51], 0xff7192);
            blocks.add([x, .28, .68], [.09, .04, .09], birch);
            return;
        case 'Tree':
            blocks.add([x, .28, .68], [.14, .56, .14], timber);
            blocks.add([x, .46, .68], [.68, .27, .6], 0x136452);
            blocks.add([x, .71, .68], [.51, .25, .48], 0x239463);
            blocks.add([x, .92, .68], [.34, .21, .32], 0x54bd74);
            blocks.add([x, 1.1, .68], [.17, .19, .17], 0xa4d765);
            return;
        case 'Lantern':
            blocks.add([x, .15, .68], [.18, .3, .18], timber);
            blocks.add([x, .33, .68], [.54, .11, .54], 0x254560);
            blocks.add([x, .88, .68], [.6, .12, .6], 0x254560);
            blocks.add([x, 1, .68], [.36, .12, .36], 0x3d7090);
            blocks.add([x, 1.11, .68], [.11, .11, .11], 0xffb42f);
            return;
        case 'Flowers':
            addFlowers(blocks, x);
    }
}

function addFlowers(blocks: LandscapeBlocks, x: number) {
    blocks.add([x, .16, .68], [.45, .32, .45], 0xc9563e);
    blocks.add([x, .32, .68], [.53, .1, .53], 0xf48658);
    for (const offset of [-.2, 0, .2]) {
        const tip = offset ? .61 : .85;
        const petals = offset ? 0xff5595 : 0xfff7dc;
        blocks.add([x + offset, tip / 2 + .14, .68], [.055, tip - .28, .055], 0x4bb24c);
        blocks.add([x + offset, tip, .68], [.12, .32, .12], petals);
        blocks.add([x + offset, tip, .68], [.32, .12, .1], petals);
        blocks.add([x + offset, tip, .75], [.1, .1, .05], 0xffbe21);
    }
}

// Keep simulation and saved scale intact. Only the resting mesh needs doorway clearance.
export function fitInsideHouse(item: WorldObject, growth?: GrowthStage): WorldObject {
    const { width, height, depth } = computeSize(computeVolume(item.sketch));
    // Reserve space for petals above the body and leaves at the outer edge.
    const limit = (growth ? 1.3 : 1.6) * cabinScale / Math.max(width, height, depth);
    return (item.scale ?? 1) <= limit ? item : { ...item, scale: limit };
}
