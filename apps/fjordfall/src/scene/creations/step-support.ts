import * as THREE from 'three';

import type { Terrain } from '../../terrain/landscapes.ts';
import { supportAt } from '../../terrain/voxel-world.ts';

export namespace StepSupport {
    export interface PrepareInput {
        readonly mesh: THREE.Object3D;
        readonly floor?: Terrain;
        readonly ticks: number;
        readonly reduced: boolean;
    }
}

// Each rigid pair of links can slide on its mounting strut while retaining the authored stride.
export class StepSupport {
    readonly shift = new THREE.Vector3();
    readonly stance: THREE.Vector3[];
    readonly sole;
    private readonly offsets: THREE.Vector3[];
    private readonly point = new THREE.Vector3();
    private readonly placement = new THREE.Matrix4();
    private ground?: Terrain;
    private settling = false;
    private blend = 1;
    private readonly hips: THREE.Vector3[];
    private readonly height: number;

    constructor(hips: THREE.Vector3[], height: number, crawling: boolean) {
        this.hips = hips;
        this.height = height;
        this.stance = hips.map((hip) => hip.clone());
        this.offsets = hips.map(() => new THREE.Vector3());
        this.sole = crawling
            ? { length: .38, width: .38, toe: 0, reach: 1.07 }
            : { length: .47, width: .33, toe: .065, reach: 0 };
    }

    prepare({ mesh, floor, ticks, reduced }: StepSupport.PrepareInput) {
        if (floor) {
            mesh.updateWorldMatrix(true, false);
        }
        const adjust = this.settling || floor !== this.ground || (floor && !this.placement.equals(mesh.matrixWorld));
        this.blend = !this.ground || reduced || ticks < 0 ? 1 : 1 - .65 ** ticks;
        this.ground = floor;
        this.settling = false;
        if (floor) {
            this.placement.copy(mesh.matrixWorld);
        }
        return adjust;
    }

    place(index: number, stride: number) {
        const base = this.stance[index];
        const offset = this.offsets[index];
        if (!this.ground) {
            offset.setScalar(0);
        }
        else {
            const x = base.x / this.height + stride - this.sole.toe;
            const z = base.z / this.height + Math.sign(base.z) * this.sole.reach;
            this.findSupport(this.ground, x, z);
            offset.lerp(this.shift, this.blend);
            this.settling ||= offset.distanceToSquared(this.shift) > .000001;
        }
        this.shift.copy(offset);
        this.hips[index].copy(base).addScaledVector(offset, this.height);
    }

    // One voxel can exceed the leg height. Tuck inward, crossing the midline only when a sole cannot fit.
    private findSupport(terrain: Terrain, x: number, z: number) {
        this.shift.setScalar(0);
        if (this.supported(terrain, x, z)) {
            return;
        }
        for (let i = 1; i <= 12; i++) {
            const ratio = i / 8;
            for (const [dx, dz] of [[0, -z], [-x, 0], [-x, -z]]) {
                if (this.supported(terrain, x + dx * ratio, z + dz * ratio)) {
                    this.shift.set(dx * ratio, 0, dz * ratio);
                    return;
                }
            }
        }
    }

    private supported(world: Terrain, x: number, z: number) {
        const halfLength = this.sole.length / 2;
        const halfWidth = this.sole.width / 2;
        for (const dx of [-halfLength, halfLength]) {
            for (const dz of [-halfWidth, halfWidth]) {
                const point = this.point.set(x + dx, 0, z + dz).applyMatrix4(this.placement);
                if (supportAt({ world, point, feet: point.y }) !== Math.round(point.y)) {
                    return false;
                }
            }
        }
        return true;
    }
}
