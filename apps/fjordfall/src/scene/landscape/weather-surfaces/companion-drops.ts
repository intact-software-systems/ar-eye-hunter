import * as THREE from 'three';

import { BLOCK_SIZE } from '../../../drawing/extrusion.ts';
import type { CreationMesh } from '../../creations/creation-mesh.ts';
import { SurfaceFrame } from '../../surface-frame.ts';
import type { VoxelMesh } from '../../voxel-mesh.ts';
import type { WeatherShelter } from '../weather-shelter.ts';
import type { SurfaceView } from './weather-surfaces.ts';

interface CrownFace {
    readonly mesh: VoxelMesh['mesh'];
    readonly corner: number;
}

function computeCrown(companion: CreationMesh) {
    const crown: CrownFace[] = [];
    let highest = -Infinity;
    for (const { surface, pivot } of companion.pieces) {
        const { mesh } = surface;
        const positions = mesh.geometry.getAttribute('position');
        for (const [index, face] of surface.faces.entries()) {
            if (face % 6 !== 2 || face === companion.item.faceDesign?.face) {
                continue;
            }
            const corner = index * 4;
            const height = positions.getY(corner) + pivot.y;
            if (height > highest + BLOCK_SIZE * .5) {
                highest = height;
                crown.length = 0;
            }
            if (height >= highest - BLOCK_SIZE * .5) {
                crown.push({ mesh, corner });
            }
        }
    }
    // Spread the Low tier across the same crown as the higher tiers.
    const anchors: CrownFace[] = [];
    const samples = Math.min(24, crown.length);
    for (let pass = 0; pass < 3; pass++) {
        for (let i = pass; i < samples; i += 3) {
            anchors.push(crown[Math.floor((i + .5) * crown.length / samples)]);
        }
    }
    return anchors;
}

function createBead() {
    const geometry = new THREE.SphereGeometry(1, 8, 5);
    const normals = geometry.getAttribute('normal');
    const colors = new THREE.BufferAttribute(new Float32Array(normals.count * 3), 3);
    for (let i = 0; i < normals.count; i++) {
        const light = Math.max(0, normals.getZ(i) * .8 - normals.getX(i) * .52 - normals.getY(i) * .3);
        const gloss = light ** 15;
        colors.setXYZ(i, .48 + .55 * light + 3 * gloss, .61 + .4 * light + .7 * gloss, .82 + .18 * light);
    }
    geometry.setAttribute('color', colors);
    return geometry;
}

export class CompanionDrops extends THREE.InstancedMesh<THREE.SphereGeometry, THREE.MeshBasicMaterial> {
    private readonly anchors = new WeakMap<CreationMesh, CrownFace[]>();
    private readonly face = new SurfaceFrame();
    private readonly transform = new THREE.Matrix4();
    private readonly size = new THREE.Vector3();

    constructor() {
        super(createBead(), new THREE.MeshBasicMaterial({ vertexColors: true }), 20);
        this.frustumCulled = false;
    }

    draw(companion: CreationMesh | undefined, view: SurfaceView, shelter: WeatherShelter) {
        this.count = 0;
        this.visible = false;
        if (!companion || view.weather === 'Clear') {
            return;
        }
        let anchors = this.anchors.get(companion);
        if (!anchors) {
            anchors = computeCrown(companion);
            this.anchors.set(companion, anchors);
        }
        companion.root.updateMatrixWorld(true);
        const snow = view.weather === 'Snow';
        this.material.color.setHex(snow ? 0xf5fdff : 0x73d4ff).multiplyScalar(Math.min(1, .43 + view.sky.b * 1.4));
        const limit = view.level ? 20 : 8;
        for (const { mesh, corner } of anchors) {
            this.face.sample(mesh, corner);
            const { normal, center, right, up } = this.face;
            if (normal.transformDirection(mesh.matrixWorld).y < .75) {
                continue;
            }
            center.applyMatrix4(mesh.matrixWorld);
            if (shelter.covers(center, companion)) {
                continue;
            }
            const size = snow ? .64 : .32 + .064 * Math.sin(corner);
            const radius = Math.min(.08, BLOCK_SIZE * mesh.matrixWorld.getMaxScaleOnAxis() * size);
            this.size.set(radius, radius, radius * (snow ? .49 : .93));
            this.transform.makeBasis(
                right.transformDirection(mesh.matrixWorld),
                up.transformDirection(mesh.matrixWorld),
                normal
            );
            this.transform.scale(this.size).setPosition(center.addScaledVector(normal, radius * .18));
            this.setMatrixAt(this.count++, this.transform);
            if (this.count === limit) {
                break;
            }
        }
        this.visible = this.count > 0;
        this.instanceMatrix.needsUpdate = true;
    }
}
