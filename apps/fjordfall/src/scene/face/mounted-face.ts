import * as THREE from 'three';

import type { ThreeRigidModels } from '../../../../../packages/game-assets/three/three-rigid-models.ts';

import { BLOCK_SIZE, computeSize, type Volume } from '../../drawing/extrusion.ts';
import type { Point } from '../../play/visibility.ts';
import type { FaceDesign } from '../../world/fjord-world.ts';
import { SurfaceFrame } from '../surface-frame.ts';
import type { VoxelMesh } from '../voxel-mesh.ts';
import { PebbleEye } from './pebble-eye.ts';

export namespace MountedFace {
    export interface Mount {
        readonly owner: VoxelMesh['mesh'];
        readonly corner: number;
        readonly design: FaceDesign;
        readonly forward: number;
        readonly volume: Volume;
    }
}

export class MountedFace {
    readonly root = new THREE.Group();
    private readonly frame = new SurfaceFrame();
    private readonly basis = new THREE.Matrix4();
    private readonly direction = new THREE.Vector3();
    private readonly mount: MountedFace.Mount;
    private readonly eyes: PebbleEye[] = [];
    private readonly lid?: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;

    constructor(mount: MountedFace.Mount) {
        this.mount = mount;
        mount.owner.add(this.root);
        const { design, volume } = mount;
        if (design.style === 'Lid') {
            this.lid = new THREE.Mesh(
                new THREE.PlaneGeometry(BLOCK_SIZE * .94, BLOCK_SIZE),
                new THREE.MeshBasicMaterial({ color: design.tint })
            );
            this.root.add(this.lid);
        }
        else {
            const span = computeEyeSpan(design, volume);
            const pair = design.style === 'Pair';
            const scale = span * (pair ? .44 : 1) / .93;
            for (const shift of pair ? [-.28, .28] : [0]) {
                const socket = new THREE.Group();
                socket.position.set(shift * span, 0, scale * .11);
                socket.scale.set(design.flip ? -scale : scale, scale, scale);
                const eye = new PebbleEye(design.tint);
                socket.add(eye.root);
                this.root.add(socket);
                this.eyes.push(eye);
            }
        }
        this.pose();
    }

    async load(models: ThreeRigidModels, redraw: () => void) {
        await Promise.all(this.eyes.map((eye) => eye.load(models, redraw)));
    }

    pose() {
        const { owner, corner, design, forward } = this.mount;
        this.frame.sample(owner, corner);
        const { center, right, up, normal } = this.frame;
        this.root.position.copy(center);
        this.root.quaternion.setFromRotationMatrix(this.basis.makeBasis(right, up, normal));
        const side = design.face % 6;
        if (side === 2 || side === 3) {
            this.root.rotateZ((side === 2 ? 1 : -1) * (forward + 2) * Math.PI / 2);
        }
    }

    look(visitor: Point | undefined, tick: number, reduced: boolean) {
        const { design } = this.mount;
        const direction = this.direction;
        let attention = 0;
        if (visitor) {
            this.root.getWorldPosition(direction);
            const distance = Math.hypot(direction.x - visitor.x, direction.y - visitor.y, direction.z - visitor.z);
            // Work in the animated surface's axes, but use metres for the approach.
            this.root.worldToLocal(direction.set(visitor.x, visitor.y, visitor.z)).normalize();
            attention = THREE.MathUtils.clamp((7 - distance) / 3, 0, 1) * THREE.MathUtils.clamp(direction.z * 4, 0, 1);
        }
        const shy = design.personality === 'Shy';
        const x = THREE.MathUtils.clamp(direction.x * 1.8, -1, 1) * attention * (shy ? -1 : 1);
        const y = THREE.MathUtils.clamp(shy ? -.72 - direction.y : direction.y * 1.5 + .14, -1, 1) * attention;
        const blink = reduced ? 1 : Math.min(1, .065 + Math.abs(tick % 209 - 152) / 6);
        const open = blink * (.88 + attention * (shy ? -.27 : .12));
        if (this.lid) {
            const height = 1 - open * .88;
            this.lid.scale.y = height;
            this.lid.position.set(0, (design.flip ? -1 : 1) * (1 - height) * BLOCK_SIZE * .5, .001);
            this.lid.rotation.z = x * .23 * blink;
        }
        for (const eye of this.eyes) {
            eye.pose(x * (design.flip ? -.12 : .12), y * .12, open);
        }
    }

    dispose() {
        this.root.removeFromParent();
        for (const eye of this.eyes) {
            eye.dispose();
        }
        this.lid?.geometry.dispose();
        this.lid?.material.dispose();
    }
}

function computeEyeSpan(design: FaceDesign, volume: Volume) {
    const { width, height, depth } = computeSize(volume);
    const side = design.face % 6;
    const span = Math.max(side < 2 ? depth : width, side === 2 || side === 3 ? depth : height);
    return Math.max(.9 * BLOCK_SIZE, span * (design.style === 'Pair' ? .32 : .2));
}
