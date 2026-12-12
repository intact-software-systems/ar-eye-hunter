import * as THREE from 'three';
import { BLOCK_SIZE, blockCenter, computeVolume } from '../drawing/extrusion.ts';
import { restPose, sampleAnimation, type PartPose } from '../parts/animation.ts';
import type { ObjectPart, PartTool } from '../parts/part-selection.ts';
import type { PlayFrame } from '../play/solo-play.ts';
import type { WorldObject } from '../world/fjord-world.ts';
import { createVoxelMesh, type VoxelMesh } from './voxel-mesh.ts';

interface Piece {
    readonly surface: VoxelMesh;
    readonly part?: ObjectPart;
    readonly pivot: THREE.Vector3;
    readonly selected: boolean;
}
function transform(piece: Piece, pose: PartPose) {
    const mesh = piece.surface.mesh;
    mesh.position.copy(piece.pivot).addScaledVector(new THREE.Vector3(...pose.translation), BLOCK_SIZE);
    const [x, y, z] = pose.rotation;
    const radians = Math.PI / 180;
    mesh.rotation.set(x * radians, y * radians, z * radians);
    mesh.scale.setScalar(pose.scale);
}
export class CreationMesh {
    readonly root = new THREE.Group();
    readonly pieces: Piece[] = [];
    readonly item: WorldObject;
    readonly tool?: PartTool;
    constructor(item: WorldObject, material: THREE.MeshLambertMaterial, tool?: PartTool) {
        this.item = item;
        this.tool = tool;
        const volume = computeVolume(item.sketch);
        const remaining = volume.cells.slice();
        const add = (cells: Uint8Array, part?: ObjectPart, selected = false) => {
            if (!cells.some(Boolean)) {
                return;
            }
            const surface = createVoxelMesh({ ...volume, cells }, material.clone());
            const pivot = new THREE.Vector3();
            if (part) {
                pivot.fromArray(blockCenter(volume, part.pivot)).multiplyScalar(BLOCK_SIZE);
            }
            surface.mesh.geometry.translate(-pivot.x, -pivot.y, -pivot.z);
            this.pieces.push({ surface, part, pivot, selected });
            this.root.add(surface.mesh);
        };
        const selected = new Uint8Array(remaining.length);
        for (const block of tool?.blocks ?? []) {
            selected[block] = remaining[block];
            remaining[block] = 0;
        }
        for (const part of item.parts ?? []) {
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
    }
    build(tool?: PartTool) {
        for (const piece of this.pieces) {
            transform(piece, piece.selected ? tool?.pose ?? restPose : restPose);
            piece.surface.mesh.material.emissive.set(piece.selected ? 0x199d78 : 0);
        }
        this.root.updateMatrixWorld(true);
    }
    play(pose: PlayFrame['poses'][number], tick: number, reduced: boolean) {
        for (const piece of this.pieces) {
            const part = piece.part;
            const active = part && pose.animations.find((a) => a.id === part.id);
            const motion = active && part.clip ? sampleAnimation(part.clip, (tick - active.start) / 60) : restPose;
            transform(piece, motion);
            const glow = active && part.ability === 'Light up'
                ? part.light
                : pose.lit && !reduced
                ? this.item.light
                : 0;
            piece.surface.mesh.material.emissive.set(glow);
        }
    }
    dispose() {
        for (const piece of this.pieces) {
            piece.surface.mesh.geometry.dispose();
            piece.surface.mesh.material.dispose();
        }
        this.root.removeFromParent();
    }
}
