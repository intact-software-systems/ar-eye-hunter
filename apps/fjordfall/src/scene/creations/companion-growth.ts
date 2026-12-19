import * as THREE from 'three';

import {
    blockCenter,
    computeSize,
    type Volume
} from '../../drawing/extrusion.ts';
import type { GrowthStage } from '../../world/companion-choice.ts';
import { SurfaceFrame } from '../surface-frame.ts';
import type { VoxelMesh } from '../voxel-mesh.ts';

interface Mount {
    readonly owner: VoxelMesh['mesh'];
    readonly corner: number;
}

function crownMount(volume: Volume, pieces: readonly { readonly surface: VoxelMesh; }[]) {
    let height = -Infinity;
    let distance = Infinity;
    let mount: Mount | undefined;
    for (const { surface } of pieces) {
        for (const [index, face] of surface.faces.entries()) {
            if (face % 6 !== 2) {
                continue;
            }
            const [x, y, z] = blockCenter(volume, Math.floor(face / 6));
            const radius = x * x + z * z;
            if (y > height || (y === height && radius < distance)) {
                height = y;
                distance = radius;
                mount = { owner: surface.mesh, corner: index * 4 };
            }
        }
    }
    return mount;
}

function plant(stage: GrowthStage) {
    const stem = stage === 'Sprout' ? 2 : 3;
    const boxes = [
        { at: [0, stem / 2, 0], size: [.55, stem, .55], colour: 0x408957 },
        { at: [-.8, 1.15, 0], size: [1.3, .7, .9], colour: 0x61c97a },
        { at: [-1.5, 1.65, 0], size: [.9, .72, .8], colour: 0xb6ea64 },
        { at: [.82, 1.65, 0], size: [1.35, .72, .9], colour: 0x77dc61 },
        { at: [1.5, 2.14, 0], size: [.9, .72, .8], colour: 0xd9f976 }
    ];
    if (stage === 'Bud') {
        boxes.push(
            { at: [0, 3.35, 0], size: [1.6, 1.35, 1.6], colour: 0xff5c86 },
            { at: [0, 4.1, 0], size: [.9, .55, .9], colour: 0xffc0c7 }
        );
    }
    if (stage === 'Bloom') {
        boxes.push({ at: [0, 4, 0], size: [1.6, 1.6, 1.6], colour: 0xffca32 });
        for (const axis of [0, 1]) {
            for (const sign of [-1, 1]) {
                const at = [0, 4, 0];
                at[axis] += sign * 1.33;
                boxes.push({ at, size: [1.3, 1.3, 1.3], colour: sign === 1 ? 0xff96c2 : 0xf95686 });
            }
        }
    }
    const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshLambertMaterial(), boxes.length);
    for (const [index, { at, size, colour }] of boxes.entries()) {
        const matrix = new THREE.Matrix4().makeScale(size[0], size[1], size[2]);
        mesh.setMatrixAt(index, matrix.setPosition(at[0], at[1], at[2]));
        mesh.setColorAt(index, new THREE.Color(colour));
    }
    return mesh;
}

export class CompanionGrowth {
    private readonly frame = new SurfaceFrame();
    private readonly mount: Mount;
    private readonly mesh: THREE.InstancedMesh<THREE.BoxGeometry, THREE.MeshLambertMaterial>;

    static attach(stage: GrowthStage, volume: Volume, pieces: readonly { readonly surface: VoxelMesh; }[]) {
        const mount = crownMount(volume, pieces);
        if (!mount) {
            return;
        }
        const { width, height, depth } = computeSize(volume);
        return new CompanionGrowth(stage, mount, Math.max(width, height, depth) * .052);
    }

    private constructor(stage: GrowthStage, mount: Mount, unit: number) {
        this.mount = mount;
        this.mesh = plant(stage);
        this.mesh.scale.setScalar(unit);
        this.mesh.rotation.y = .32;
        mount.owner.add(this.mesh);
        this.pose();
    }

    pose() {
        this.frame.sample(this.mount.owner, this.mount.corner);
        this.mesh.position.copy(this.frame.center);
    }

    dispose() {
        this.mesh.removeFromParent();
        this.mesh.geometry.dispose();
        this.mesh.material.dispose();
        this.mesh.dispose();
    }
}
