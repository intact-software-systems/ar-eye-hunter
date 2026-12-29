import * as THREE from 'three';

import { rainBloom } from '../../games/rain-garden.ts';
import { LandscapeBlocks } from './landscape-blocks.ts';

// Flowers line the route but never take over a tap, move a drawing or bar the way back.
export class RainPath extends THREE.Group {
    readonly crown: THREE.InstancedMesh;
    private readonly buds: THREE.InstancedMesh;
    constructor() {
        super();
        this.position.set(rainBloom.x, 0, rainBloom.z);
        const buds = new LandscapeBlocks();
        const open = new LandscapeBlocks();
        for (let x = 1; x <= 8; x++) {
            for (const side of [-1, 1]) {
                const z = side * .92;
                const y = .32 + (8 - x) * .05;
                const colour = x % 2 ? 0xff6583 : 0xb99bff;
                buds.add([x, y, z], [.13, .23, .13], colour);
                open.add([x + .07, y, z], [.13, .15, .15], 0xffdf68);
                open.add([x, y, z], [.14, .44, .17], colour);
                open.add([x, y, z], [.14, .17, .44], colour);
                for (const blocks of [buds, open]) {
                    blocks.add([x, y / 2, z], [.08, y, .08], 0x50ac63);
                    blocks.add([x, y / 3, z + side * .08], [.12, .1, .25], 0x98d469);
                }
            }
        }
        // A five-point crown facing east, set with a turquoise and two rubies.
        open.add([0, .98, 0], [.45, .27, 1.72], 0xffac28);
        for (let i = -2; i <= 2; i++) {
            const height = .82 - Math.abs(i) * .12;
            const z = i * .35;
            open.add([0, 1 + height / 2, z], [.35, height, .19], 0xffd541);
            open.add([0, 1 + height, z], [.26, .19, .23], 0xfff3a6);
            if (Math.abs(i) < 2) {
                open.add([.24, 1, z], [.1, .2, .2], i === 0 ? 0x51e6f8 : 0xe4426b);
            }
        }
        this.buds = buds.createMesh(null);
        this.crown = open.createMesh(null);
        this.buds.raycast = this.crown.raycast = () => {};
        this.add(this.buds, this.crown);
    }

    show(rain: boolean) {
        this.crown.visible = rain;
        this.buds.visible = !rain;
    }
}
