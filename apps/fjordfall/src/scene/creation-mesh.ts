import * as THREE from 'three';
import { BLOCK_SIZE, blockCenter, computeSize, computeVolume } from '../drawing/extrusion.ts';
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
function transform(mesh: THREE.Object3D, pivot: THREE.Vector3, pose: PartPose) {
    mesh.position.copy(pivot).addScaledVector(new THREE.Vector3(...pose.translation), BLOCK_SIZE);
    const [x, y, z] = pose.rotation;
    const radians = Math.PI / 180;
    mesh.rotation.set(x * radians, y * radians, z * radians);
    mesh.scale.setScalar(pose.scale);
}
// Two relative shapes encode sin(phase - lag). Only their weights change per frame.
// Use whole-model coordinates before translating each part around its own pivot.
function addSwimWave(surface: VoxelMesh, width: number) {
    const mesh = surface.mesh;
    const geometry = mesh.geometry;
    const vertices = geometry.getAttribute('position');
    const sine = new THREE.BufferAttribute(new Float32Array(vertices.count * 3), 3);
    const cosine = new THREE.BufferAttribute(new Float32Array(vertices.count * 3), 3);
    for (let i = 0; i < vertices.count; i++) {
        const along = vertices.getX(i) / width + .5;
        const lag = along * Math.PI * 1.6;
        const amplitude = width * (.006 + .08 * along * along);
        sine.setZ(i, amplitude * Math.cos(lag));
        cosine.setZ(i, -amplitude * Math.sin(lag));
    }
    geometry.morphTargetsRelative = true;
    geometry.morphAttributes.position = [sine, cosine];
    mesh.updateMorphTargets();
}

export class CreationMesh {
    readonly root = new THREE.Group();
    private readonly motion = new THREE.Group();
    private readonly pivot = new THREE.Vector3();
    private readonly whole?: ObjectPart;
    readonly pieces: Piece[] = [];
    readonly item: WorldObject;
    readonly tool?: PartTool;
    constructor(item: WorldObject, material: THREE.MeshLambertMaterial, tool?: PartTool) {
        this.item = item;
        this.tool = tool;
        const volume = computeVolume(item.sketch);
        this.whole = item.parts?.find((part) => part.whole);
        const model = new THREE.Group();
        if (this.whole) {
            this.pivot.fromArray(blockCenter(volume, this.whole.pivot)).multiplyScalar(BLOCK_SIZE);
            model.position.copy(this.pivot).multiplyScalar(-1);
            this.motion.position.copy(this.pivot);
        }
        this.root.add(this.motion);
        this.motion.add(model);
        const remaining = volume.cells.slice();
        const add = (cells: Uint8Array, part?: ObjectPart, selected = false) => {
            if (!cells.some(Boolean)) {
                return;
            }
            const surface = createVoxelMesh({ ...volume, cells }, material.clone());
            if (item.swim) {
                addSwimWave(surface, computeSize(volume).width);
            }
            const pivot = new THREE.Vector3();
            if (part) {
                pivot.fromArray(blockCenter(volume, part.pivot)).multiplyScalar(BLOCK_SIZE);
            }
            surface.mesh.geometry.translate(-pivot.x, -pivot.y, -pivot.z);
            this.pieces.push({ surface, part, pivot, selected });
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
    }
    build(tool?: PartTool) {
        transform(
            this.motion,
            this.pivot,
            (this.whole && tool?.part === this.whole.id) || (tool?.gesture?.kind === 'Record' && !tool.part)
                ? tool.pose ?? restPose
                : restPose
        );
        for (const piece of this.pieces) {
            piece.surface.mesh.morphTargetInfluences?.fill(0);
            transform(piece.surface.mesh, piece.pivot, piece.selected ? tool?.pose ?? restPose : restPose);
            piece.surface.mesh.material.emissive.set(piece.selected ? 0x199d78 : 0);
        }
        this.root.updateMatrixWorld(true);
    }
    play(pose: PlayFrame['poses'][number], tick: number, reduced: boolean) {
        const parent = this.whole && pose.animations.find((track) => track.id === this.whole?.id);
        transform(
            this.motion,
            this.pivot,
            parent && this.whole?.clip ? sampleAnimation(this.whole.clip, (tick - parent.start) / 60) : restPose
        );
        for (const piece of this.pieces) {
            const weights = piece.surface.mesh.morphTargetInfluences;
            if (weights) {
                const phase = tick / 60 * (4 + this.item.speed);
                weights[0] = reduced ? 0 : Math.sin(phase);
                weights[1] = reduced ? 0 : Math.cos(phase);
            }
            const part = piece.part;
            const active = part && pose.animations.find((a) => a.id === part.id);
            const motion = active && part.clip ? sampleAnimation(part.clip, (tick - active.start) / 60) : restPose;
            transform(piece.surface.mesh, piece.pivot, motion);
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
