import * as THREE from 'three';

import { AREA, computeSize, computeVolume, GRID_SIZE, resolveFaceInk } from '../drawing/extrusion.ts';
import { visibleSurface } from '../drawing/sculpt/block-stroke.ts';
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
const porch = 1.24;
const bed = { y: .28, z: .3, span: .68 };
const chair = { y: .42, z: .4, span: .62 };
const windowGlow = { intensity: .92, distance: 2, y: 1.19, z: -.38 };
const lanternGlow = { intensity: 1.35, distance: 2.4, y: .79, z: .84 };
const deckPlanks = [0xde9c63, 0xc98655];
const backPlanks = [0xa56154, 0x945254];

export function cabinFurniture({ left, right }: CompanionHouse) {
    const beds = [];
    const chairs = [];
    for (const side of [-1, 1]) {
        const decoration = side < 0 ? left : right;
        const x = side * porch;
        if (decoration === 'Bed') {
            beds.push({ x, ...bed });
        }
        if (decoration === 'Chair') {
            chairs.push({ x, ...chair });
        }
    }
    return { owner: beds.shift() ?? chairs.shift(), guest: chairs.shift() };
}

function gateLeaf(side: number, colour: number) {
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

export function setCabinGate(house: THREE.Group, openness: number) {
    const angle = THREE.MathUtils.clamp(openness, 0, 1) * Math.PI / 2;
    for (const leaf of house.children) {
        if (leaf.name === 'Cabin gate') {
            leaf.rotation.y = -Math.sign(leaf.position.x) * angle;
        }
    }
}

export function createHouseLights() {
    return Array.from({ length: 2 }, () => new THREE.PointLight(0xffb467, 0, 2, 1));
}

function hasLantern(design: CompanionHouse, side: number) {
    return (side < 0 ? design.left : design.right) === 'Lantern';
}

export function fitHouseLights(design: CompanionHouse, lights: THREE.PointLight[]) {
    lights.forEach((light, index) => {
        const side = index === 0 ? -1 : 1;
        const glow = hasLantern(design, side) ? lanternGlow : windowGlow;
        light.intensity = glow.intensity;
        light.distance = glow.distance;
        light.position.set(side * 1.11, glow.y, glow.z);
    });
}

// A small local copy of the front paint keeps its colours when the source changes.
export function nestPicture({ sketch, parts }: WorldObject) {
    const visible = visibleSurface(computeVolume(sketch), parts ?? []);
    const { minX, maxX, minRow, maxRow } = visible;
    const span = Math.max(maxX - minX, maxRow - minRow) + 1;
    const left = (minX + maxX + 1 - span) / 2;
    const top = (minRow + maxRow + 1 - span) / 2;
    return Array.from({ length: 100 }, (_, i) => {
        const x = Math.floor(left + (i % 10 + .5) * span / 10);
        const y = Math.floor(top + (Math.floor(i / 10) + .5) * span / 10);
        if (x < minX || x > maxX || y < minRow || y > maxRow) {
            return birch;
        }
        for (let z = sketch.depth - 1; z >= 0; z--) {
            const block = z * AREA + y * GRID_SIZE + x;
            if (visible.cells[block]) {
                const ink = resolveFaceInk(visible, block, 5);
                return Number.parseInt(sketch.palette[ink - 1].colour.slice(1), 16);
            }
        }
        return birch;
    });
}

export function createCompanionHouse(design: CompanionHouse, lighting: 'preview' | 'shared' = 'preview'): THREE.Group {
    const blocks = new LandscapeBlocks();
    const colour = paint[design.paint];
    addCabin(blocks, colour);
    design.mural?.forEach((colour, i) => {
        blocks.add([(i % 10 - 4.5) * .12, 1.8 - Math.floor(i / 10) * .12, -.895], [.12, .12, .05], colour);
    });

    addDecoration(blocks, design.left, -1);
    addDecoration(blocks, design.right, 1);

    const house = new THREE.Group();
    house.add(blocks.createMesh(null));
    const tiles = new LandscapeBlocks();
    addRoof(tiles, design.roof, colour);
    const roof = tiles.createMesh(null);
    roof.name = 'Cabin roof';
    house.add(roof, windowLight());
    house.add(gateLeaf(-1, colour), gateLeaf(1, colour));
    setCabinGate(house, 1);
    house.updateMatrixWorld();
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

// Bake two pools of window light into the floor. No extra light slots on Low.
function windowLight() {
    const floor = new THREE.PlaneGeometry(3.6, 2, 18, 10).rotateX(-Math.PI / 2);
    const vertices = floor.getAttribute('position');
    const colours = [];
    for (let i = 0; i < vertices.count; i++) {
        const radius = Math.hypot((Math.abs(vertices.getX(i)) - 1.11) / .72, (vertices.getZ(i) + .48) / 1.23);
        const light = .4 * Math.max(0, 1 - radius) ** 2;
        colours.push(light, .55 * light, .16 * light);
    }
    floor.setAttribute('color', new THREE.Float32BufferAttribute(colours, 3));
    const glow = new THREE.Mesh(
        floor,
        new THREE.MeshBasicMaterial({
            vertexColors: true,
            transparent: true,
            depthWrite: false,
            blending: THREE.AdditiveBlending
        })
    );
    glow.name = 'Window light';
    glow.position.y = .007;
    return glow;
}

function addCabin(blocks: LandscapeBlocks, colour: number) {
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

function addDecoration(blocks: LandscapeBlocks, decoration: HomeDecoration, side: number) {
    const x = side * 1.22;
    switch (decoration) {
        case 'Empty':
            return;
        case 'Shell':
            addShell(blocks, x);
            return;
        case 'Bed':
            addBed(blocks, side * porch);
            return;
        case 'Chair':
            addChair(blocks, side * porch);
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

function addShell(blocks: LandscapeBlocks, x: number) {
    blocks.add([x, .12, .68], [.58, .24, .44], 0x556576);
    blocks.add([x, .27, .68], [.4, .08, .24], 0xd67b24);
    for (let rib = -3; rib <= 3; rib++) {
        const offset = rib * .088;
        const z = .68 + offset * .08;
        const top = .89 - rib ** 2 * .024;
        const bottom = .31 + Math.abs(rib) * .087;
        blocks.add([x + offset, (top + bottom) / 2, z], [.09, top - bottom, .16], rib % 2 ? 0xffac26 : 0xffdf71);
        blocks.add([x + offset, top, z], [.088, .06, .18], 0xffefad);
    }
}

function addBed(blocks: LandscapeBlocks, x: number) {
    blocks.add([x, .08, bed.z], [.72, .16, 1.25], timber);
    blocks.add([x, bed.y - .06, bed.z], [.72, .12, 1.2], 0x188c92);
    blocks.add([x, .25, bed.z - .62], [.74, .5, .08], birch);
    blocks.add([x, bed.y + .055, bed.z - .45], [.57, .11, .19], 0xfff5d8);
    for (const offset of [.37, .49]) {
        blocks.add([x, bed.y + .01, bed.z + offset], [.73, .02, .055], 0x8ef5e1);
    }
}

function addChair(blocks: LandscapeBlocks, x: number) {
    for (const side of [-1, 1]) {
        for (const end of [-1, 1]) {
            blocks.add([x + side * .26, .17, chair.z + end * .26], [.085, .34, .085], timber);
        }
        blocks.add([x + side * .26, .63, chair.z - .37], [.09, .64, .08], birch);
    }
    blocks.add([x, .35, chair.z], [.7, .08, .7], birch);
    blocks.add([x, chair.y - .02, chair.z], [.66, .04, .66], 0xdd4745);
    blocks.add([x, .83, chair.z - .37], [.68, .22, .09], 0xffb649);
    blocks.add([x, .83, chair.z - .31], [.12, .12, .04], 0xfff1cc);
}

function addFlowers(blocks: LandscapeBlocks, x: number) {
    blocks.add([x, .16, .68], [.45, .32, .45], 0xc9563e);
    blocks.add([x, .32, .68], [.53, .1, .53], 0xf48658);
    for (const [offset, tip, petals] of [[-.2, .61, 0xff5595], [0, .85, 0xfff7dc], [.2, .61, 0xff5595]]) {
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
