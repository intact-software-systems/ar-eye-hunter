import * as THREE from 'three';

import {
    AREA,
    BLOCK_SIZE,
    GRID_SIZE
} from '../../drawing/extrusion.ts';
import type { CreationMesh } from '../creations/creation-mesh.ts';
import type { Piece } from '../creations/creation-pieces.ts';

interface Roof {
    readonly piece: Piece;
    readonly corner: number;
    readonly row: number;
}

// Work in the drawing's rest space. Wings, wheels and the current travel pose
// must not move the seat between pieces or change the pilot's size.
export function pilotSeat(mesh: CreationMesh) {
    const { bounds, roof, stride } = roofFaces(mesh);
    const center = bounds.getCenter(new THREE.Vector3());
    const size = bounds.getSize(new THREE.Vector3());
    const span = Math.max(size.x, size.y, size.z);
    const scale = Math.min(1 / mesh.root.scale.x, .4 * span / 1.45);
    const side = mesh.item.pilotFit?.side ?? 'Auto';
    if (side === 'Left' || side === 'Right') {
        center.x += size.x * (side === 'Left' ? -.32 : .32);
    }
    const position = new THREE.Vector3();
    const point = new THREE.Vector3();
    const opposite = new THREE.Vector3();
    let parent: THREE.Object3D | undefined;
    let best = Infinity;
    // Prefer a high, central patch with neighbours at the same level over a lip.
    const fixed = Array.from(roof.values()).some(({ piece }) => !piece.part?.clip);
    const radius = size.x >= size.y ? Math.max(1, Math.round(.38 * scale / BLOCK_SIZE)) : 1;
    const seat = { roof, stride, radius, span };
    for (const [column, { piece, corner, row }] of roof) {
        if (fixed && piece.part?.clip) {
            continue;
        }
        const owner = piece.surface.mesh;
        // The shared diagonal belongs to both triangles even on a rounded face.
        owner.getVertexPosition(corner, point);
        owner.getVertexPosition(corner + 2, opposite);
        point.lerp(opposite, .5).add(piece.pivot);
        // On wide drawings use the broad seat under the rider, even if a
        // backrest or an isolated speck reaches higher than the seat.
        const high = side === 'Auto' && size.x < 2 ? 2 : .22;
        let score = Math.hypot(point.x - center.x, point.z - center.z) + high * (bounds.max.y - point.y);
        if (side === 'Auto' && size.x >= 2) {
            score += seatPenalty(seat, column, row);
        }
        for (const step of [-1, 1, -stride, stride]) {
            if (roof.get(column + step)?.row !== row) {
                score += 1.5 * BLOCK_SIZE;
            }
        }
        if (score < best) {
            best = score;
            parent = owner;
            position.copy(point).sub(piece.pivot);
        }
    }
    return parent ? { parent, position, scale } : undefined;
}

interface Seat {
    readonly roof: ReadonlyMap<number, Roof>;
    readonly stride: number;
    readonly radius: number;
    readonly span: number;
}

// Check under both sides of the pilot. A central spout can be several
// voxels wide but still too narrow for the rider.
function seatPenalty({ roof, stride, radius, span }: Seat, column: number, row: number) {
    let penalty = 0;
    for (const dx of [-radius, radius]) {
        const x = column % stride + dx;
        const neighbour = x >= 0 && x < GRID_SIZE ? roof.get(column + dx) : undefined;
        if (!neighbour || Math.abs(neighbour.row - row) > 2) {
            penalty += span * .35;
        }
    }
    return penalty;
}

function roofFaces(mesh: CreationMesh) {
    const bounds = new THREE.Box3();
    // Leave a gap between rows so adjacent checks never wrap around the grid.
    const stride = GRID_SIZE + 1;
    const roof = new Map<number, Roof>();
    for (const piece of mesh.pieces) {
        const { surface, pivot } = piece;
        const geometry = surface.mesh.geometry;
        if (!geometry.boundingBox) {
            geometry.computeBoundingBox();
        }
        bounds.union(geometry.boundingBox!.clone().translate(pivot));
        for (let i = 0; i < surface.faces.length; i++) {
            const face = surface.faces[i];
            if (face % 6 !== 2) {
                continue;
            }
            const block = Math.floor(face / 6);
            const row = Math.floor(block % AREA / GRID_SIZE);
            const column = block % GRID_SIZE + Math.floor(block / AREA) * stride;
            if (row < (roof.get(column)?.row ?? Infinity)) {
                roof.set(column, { piece, corner: i * 4, row });
            }
        }
    }
    return { bounds, roof, stride };
}
