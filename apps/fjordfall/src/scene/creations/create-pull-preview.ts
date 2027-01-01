import * as THREE from 'three';

import {
    AREA,
    BLOCK_SIZE,
    blockCenter,
    computeVolume,
    MAX_DEPTH,
    type Volume
} from '../../drawing/extrusion.ts';
import { createVoxelMesh } from '../voxel-mesh.ts';
import { layer, row } from './surface-corners.ts';
import { SurfaceNets } from './surface-nets.ts';

interface PullPreview {
    readonly blocks: ReadonlySet<number>;
    readonly backRoom: number;
    readonly contacts: Uint8Array;
    readonly fineCurves: boolean;
    readonly volume: Volume;
}

export function createPullPreview(pull: PullPreview, material: THREE.MeshLambertMaterial) {
    const cells = new Uint8Array(AREA * MAX_DEPTH);
    for (const block of pull.blocks) {
        if (!pull.volume.cells[block - pull.backRoom * AREA]) {
            cells[block] = 1;
        }
    }
    const added = computeVolume({ cells, hidden: 0 });
    const corners = new SurfaceNets(added, pull.fineCurves);
    const { mesh } = createVoxelMesh({ ...added, corners }, material);
    mesh.scale.setScalar(1 / BLOCK_SIZE);
    mesh.position.fromArray(blockCenter(added, 0)).negate();
    mesh.position.z -= pull.backRoom;
    joinContacts(mesh, pull.contacts);
    return mesh;
}

// Round only new cells. Sink their contacting corners by a quarter cell,
// just past the furthest inward displacement of the existing smooth shell.
function joinContacts(mesh: THREE.Mesh, contacts: Uint8Array) {
    const positions = mesh.geometry.getAttribute('position');
    const point = new THREE.Vector3();
    for (let i = 0; i < positions.count; i++) {
        point.fromBufferAttribute(positions, i).multiplyScalar(1 / BLOCK_SIZE).add(mesh.position);
        const x = Math.round(point.x + .5);
        const y = Math.round(.5 - point.y);
        const z = Math.round(point.z + .5);
        const mask = contacts[x + y * row + z * layer];
        if (!mask) {
            continue;
        }
        // Positive column, row and depth bits in the eight-cell corner mask.
        point.set(x - .5 + inset(mask, 170), .5 - y - inset(mask, 204), z - .5 + inset(mask, 240));
        point.sub(mesh.position).multiplyScalar(BLOCK_SIZE);
        positions.setXYZ(i, point.x, point.y, point.z);
    }
}

function inset(mask: number, positive: number) {
    return !(mask & positive) ? -.25 : !(mask & ~positive) ? .25 : 0;
}
