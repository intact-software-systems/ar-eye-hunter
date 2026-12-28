import * as THREE from 'three';

import { BLOCK_SIZE, blockCenter, type Volume } from '../../drawing/extrusion.ts';
import type { VoxelMesh } from '../voxel-mesh.ts';

export interface MountSurface {
    readonly surface: VoxelMesh;
    readonly pivot: THREE.Vector3;
}

interface AnchorSearch {
    readonly mounts: readonly { base: THREE.Vector3; frame: THREE.Group; width: number; }[];
    readonly pieces: readonly MountSurface[];
    readonly volume: Volume;
    readonly rotation: THREE.Quaternion;
    readonly orientation: THREE.Quaternion;
}

export function nearestAnchors({ mounts, volume, pieces, rotation, orientation }: AnchorSearch) {
    const anchors = mounts.map(({ base, width, frame }) => ({
        frame,
        base,
        width,
        point: new THREE.Vector3(),
        owner: pieces[0].surface.mesh,
        nearest: Infinity
    }));
    const center = new THREE.Vector3();
    for (const { surface, pivot } of pieces) {
        let last = -1;
        for (const face of surface.faces) {
            const block = Math.floor(face / 6);
            if (block === last) {
                continue;
            }
            last = block;
            center.fromArray(blockCenter(volume, block)).multiplyScalar(BLOCK_SIZE).applyQuaternion(rotation);
            for (const anchor of anchors) {
                const distance = center.distanceToSquared(anchor.base);
                if (distance < anchor.nearest) {
                    anchor.nearest = distance;
                    anchor.point.copy(center).applyQuaternion(orientation).sub(pivot);
                    anchor.owner = surface.mesh;
                }
            }
        }
    }
    return anchors;
}
