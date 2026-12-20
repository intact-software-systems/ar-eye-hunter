import * as THREE from 'three';

import { shellBank } from '../../../terrain/shell-bank.ts';
import type { GroundPoint } from '../../../world/fjord-world.ts';
import { LandscapeBlocks } from '../landscape-blocks.ts';

interface CoveView {
    readonly tick: number;
    readonly residents: boolean;
    readonly reduced: boolean;
    readonly wake?: GroundPoint & { readonly tick: number; };
}

export function splitRock() {
    const rock = new LandscapeBlocks();
    // Leave a sight line through the gap from both the meadow and the sea.
    for (const side of [-1, 1]) {
        const height = side < 0 ? 1.95 : 1.35;
        rock.add([side * 1.36, .24, .1], [1.18, .5, 1.22], 0x556576);
        rock.add([side * 1.27, height / 2, 0], [.86, height, .95], 0x738198);
        rock.add([side * 1.2, height, 0], [.72, .14, .88], 0xa3b296);
    }
    rock.add([0, .12, 0], [1.8, .24, .7], 0x97a3a5);
    rock.add([0, .31, 0], [.58, .2, .32], 0xd67b24);
    for (let rib = -3; rib <= 3; rib++) {
        const x = rib * .2;
        const top = 1.3 - Math.abs(rib) ** 2 * .055;
        const z = x * .08;
        rock.addBeam([x * .28, .41, z], [x, top, z], rib % 2 ? 0xffac26 : 0xffdf71);
        rock.add([x, top, z], [.2, .13, .29], 0xffefad);
    }
    const mesh = rock.createMesh(null);
    mesh.name = 'Split rock';
    mesh.position.set(shellBank.x, 0, shellBank.z);
    return mesh;
}

function foamTrail() {
    const flecks = new LandscapeBlocks();
    for (const side of [-1, 1]) {
        for (let i = 0; i < 4; i++) {
            flecks.add([side * (.18 + .24 * i), 0, .68 - .32 * i], [.39, .085, .23], 0xe1fff8);
            flecks.add([side * (.34 + .23 * i), -.1, .34 - .33 * i], [.21, .17, .18], 0x7ce5dd);
        }
    }
    const mesh = flecks.createMesh(null);
    mesh.name = 'Shell foam';
    mesh.position.set(shellBank.x, 0, shellBank.z + 1.5);
    return mesh;
}

function curiousSeal() {
    const seal = new LandscapeBlocks();
    seal.add([0, -.09, -.29], [.67, .54, 1.18], 0x636884);
    seal.add([0, .19, .31], [.66, .62, .64], 0xb7bccb);
    seal.add([0, .13, .67], [.45, .25, .2], 0xffead0);
    seal.add([0, .22, .79], [.16, .1, .08], 0x24233b);
    for (const side of [-1, 1]) {
        seal.add([side * .22, .31, .64], [.095, .12, .055], 0x1c273e);
        seal.add([side * .4, -.08, .05], [.32, .12, .39], 0x44455f);
        seal.add([side * .19, .03, -.92], [.28, .2, .38], 0x505770);
    }
    const mesh = seal.createMesh(null);
    mesh.name = 'Curious seal';
    return mesh;
}

export class ShellCove extends THREE.Group {
    readonly rock = splitRock();
    private readonly foam = foamTrail();
    private readonly seal = curiousSeal();
    private origin?: CoveView['wake'];

    constructor() {
        super();
        this.add(this.rock, this.foam, this.seal);
    }

    draw({ tick, residents, reduced, wake }: CoveView) {
        // Follow the first ripple. Newer ripples must not keep pulling the seal back.
        if (!wake || !this.origin || tick < this.origin.tick) {
            this.origin = wake;
        }
        const targetZ = shellBank.z + 1.5;
        const origin = this.origin;
        const moving = origin && !reduced;
        this.seal.visible = residents && !!origin;
        const dx = shellBank.x - (origin?.x ?? shellBank.x);
        const dz = targetZ - (origin?.z ?? targetZ);
        const duration = Math.max(90, Math.min(480, Math.hypot(dx, dz) * 30));
        const age = moving ? tick - origin.tick : duration;
        const remaining = 1 - Math.min(1, age / duration);
        this.foam.position.set(shellBank.x - remaining * dx, 0, targetZ - remaining * dz);
        const heading = moving ? Math.atan2(dx, dz) : Math.PI;
        this.foam.rotation.y = heading;
        const lead = Math.min(1.3, Math.hypot(dx, dz)) * remaining;
        this.seal.position.copy(this.foam.position);
        this.seal.position.x += Math.sin(heading) * lead;
        this.seal.position.z += Math.cos(heading) * lead;
        // Surface to peek at the swimmer, then lead it towards the shell.
        const peek = Math.max(0, 1 - age / 60);
        this.seal.rotation.y = heading + Math.PI * peek;
        this.seal.position.y = .1 * peek;
        this.seal.rotation.x = 0;
        if (remaining > 0) {
            this.seal.position.y += .09 * Math.sin(age / 11);
            this.seal.rotation.x = .13 * Math.cos(age / 11);
        }
    }
}
