import * as THREE from 'three';

import { fitDrawing } from '../controls/explorer/wearable.ts';
import { colourNames, colours } from '../drawing/palette.ts';
import type { GrowthStage } from '../world/companion-choice.ts';
import type { WorldObject } from '../world/fjord-world.ts';
import type { Daylight } from './landscape/daylight.ts';
import { LandscapeBlocks } from './landscape/landscape-blocks.ts';
import { stampDrawing } from './stamp-drawing.ts';

const sizes = {
    Sprout: { stem: .34, span: .33, petals: 0 },
    Bud: { stem: .59, span: .44, petals: 4 },
    Bloom: { stem: .88, span: .62, petals: 8 }
};

function petalInks(pixels: readonly number[]) {
    const inks = [...new Set(pixels.filter(Boolean))];
    const bright = inks.filter((ink) => !['Slate', 'Navy', 'Charcoal'].includes(colourNames[ink - 1]));
    return bright.length ? bright : inks;
}

export class GardenPlant {
    readonly root = new THREE.Group();
    readonly art: THREE.InstancedMesh;
    private readonly stem: number;
    private readonly drops: THREE.InstancedMesh;
    private readonly snow: THREE.InstancedMesh;

    constructor(item: WorldObject, stage: GrowthStage) {
        const { stem, span, petals } = sizes[stage];
        this.stem = stem;
        const flower = new LandscapeBlocks();
        const drawing = fitDrawing(item);
        if (drawing) {
            const step = span / Math.max(drawing.width, drawing.height);
            stampDrawing(flower, drawing, { step, depth: .08, facing: 1, z: .095 });
        }
        const inks = drawing ? petalInks(drawing.inks) : [2];
        for (let i = 0; i < petals; i++) {
            const angle = i * Math.PI * 2 / petals;
            const colour = colours[inks[i % inks.length] - 1];
            const size = stage === 'Bud' ? .14 : .24;
            flower.add(
                [Math.cos(angle) * span * .53, Math.sin(angle) * span * .53, 0],
                [size, size, .1],
                Number.parseInt(colour.slice(1), 16)
            );
        }
        this.art = flower.createMesh(null);
        const pot = new LandscapeBlocks();
        pot.add([0, .085, 0], [.39, .17, .39], 0xbf603c);
        pot.add([0, .18, 0], [.47, .07, .47], 0xf09c67);
        pot.add([0, .22, 0], [.38, .03, .38], 0x58363a);
        pot.add([0, stem / 2 + .2, 0], [.07, stem, .07], 0x3c8645);
        for (const side of [-1, 1]) {
            pot.add([.103 * side, .28 + stem * .22, 0], [.21, .072, .12], 0x65bf68);
            pot.add([.195 * side, .34 + stem * .22, 0], [.1, .068, .11], 0x99d968);
        }
        const rain = new LandscapeBlocks();
        const frost = new LandscapeBlocks();
        for (const side of [-1, 1]) {
            rain.add([.2 * side, .4 + stem * .22, .02], [.055, .065, .06], 0x8ceaff);
            frost.add([.2 * side, .39 + stem * .22, 0], [.13, .045, .13], 0xe4f8ff);
        }
        this.drops = rain.createMesh(null);
        this.snow = frost.createMesh(null);
        this.root.add(pot.createMesh(null), this.art, this.drops, this.snow);
        this.draw('Clear', 0, true);
    }

    draw(weather: Daylight['precipitation'], seconds: number, reduced: boolean) {
        this.drops.visible = weather === 'Rain';
        this.snow.visible = weather === 'Snow';
        this.art.position.y = .2 + this.stem + (this.drops.visible ? .04 : this.snow.visible ? -.08 : 0);
        this.art.rotation.z = reduced ? 0 : Math.sin(seconds * 1.6) * .1;
    }
}
