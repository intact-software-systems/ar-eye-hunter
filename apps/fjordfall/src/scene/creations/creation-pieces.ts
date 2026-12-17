import * as THREE from 'three';

import { computeLooseMounts } from '../../drawing/block-mount.ts';
import { BLOCK_SIZE, blockCenter, computeSize, type Volume } from '../../drawing/extrusion.ts';
import { visibleSurface } from '../../drawing/sculpt/block-stroke.ts';
import type { ObjectPart, PartTool } from '../../parts/part-selection.ts';
import { computeFinLength } from '../../play/swimming/swimmer-view.ts';
import type { WorldObject } from '../../world/fjord-world.ts';
import { MountedFace } from '../face/mounted-face.ts';
import { createVoxelMesh, type VoxelMesh } from '../voxel-mesh.ts';
import { MountedFin } from './mounted-fin.ts';
import { SurfaceNets } from './surface-nets.ts';
import { SwimWave } from './swim-wave.ts';

interface SurfaceArt {
    readonly fin: MountedFin | undefined;
    readonly face: MountedFace | undefined;
}

export interface Piece {
    readonly surface: VoxelMesh;
    readonly part?: ObjectPart;
    readonly pivot: THREE.Vector3;
    readonly selected: boolean;
}

interface PieceAssembly {
    readonly item: WorldObject;
    readonly tool: PartTool | undefined;
    readonly model: THREE.Group;
    readonly volume: Volume;
    readonly material: THREE.MeshLambertMaterial;
    readonly wave: SwimWave | undefined;
}

export function createPieces({ item, tool, model, volume, material, wave }: PieceAssembly) {
    const pieces: Piece[] = [];
    const remaining = volume.cells.slice();
    const corners = item.surface === 'Smooth' && !tool?.isolate
        ? new SurfaceNets(visibleSurface(volume, item.parts ?? []))
        : undefined;
    const add = (cells: Uint8Array, part?: ObjectPart, selected = false) => {
        if (!cells.some(Boolean)) {
            return;
        }
        const surface = createVoxelMesh({ ...volume, cells, corners }, material.clone(), item);
        wave?.attach(surface);
        const pivot = new THREE.Vector3();
        if (part) {
            pivot.fromArray(blockCenter(volume, part.pivot)).multiplyScalar(BLOCK_SIZE);
        }
        surface.mesh.geometry.translate(-pivot.x, -pivot.y, -pivot.z);
        pieces.push({ surface, part, pivot, selected });
        model.add(surface.mesh);
    };
    const selected = new Uint8Array(remaining.length);
    for (const block of tool?.blocks ?? []) {
        selected[block] = remaining[block];
        remaining[block] = 0;
    }
    for (const part of item.parts ?? []) {
        if (part.whole) {
            continue;
        }
        const cells = new Uint8Array(remaining.length);
        for (const block of part.blocks) {
            cells[block] = remaining[block];
            remaining[block] = 0;
        }
        if (!part.hidden && !tool?.isolate) {
            add(cells, part);
        }
    }
    if (!tool?.isolate) {
        add(remaining);
    }
    if (tool) {
        add(selected, item.parts?.find((p) => p.id === tool.part), true);
    }
    return pieces;
}

export function mountSurfaceArt(item: WorldObject, volume: Volume, pieces: readonly Piece[]): SurfaceArt {
    const fin = item.swimDesign?.fin;
    const design = item.faceDesign;
    const finSurface = fin && findSurface(pieces, fin.face);
    const faceSurface = design && !computeLooseMounts(item, volume.cells).needsFace && findSurface(pieces, design.face);
    return {
        fin: fin && finSurface
            ? new MountedFin({ ...finSurface, fin, length: computeFinLength(computeSize(volume)) })
            : undefined,
        face: design && faceSurface
            ? new MountedFace({ ...faceSurface, design, volume, forward: item.forward })
            : undefined
    };
}
function findSurface(pieces: readonly Piece[], address: number) {
    for (const { surface } of pieces) {
        const index = surface.faces.indexOf(address);
        if (index >= 0) {
            return { owner: surface.mesh, corner: index * 4 };
        }
    }
}
