import * as THREE from 'three';

import { computeLooseMounts } from '../drawing/block-mount.ts';
import {
    BLOCK_SIZE,
    blockCenter,
    computeSize,
    computeVolume,
    type Volume
} from '../drawing/extrusion.ts';
import {
    restPose,
    sampleAnimation,
    type PartPose
} from '../parts/animation.ts';
import type { ObjectPart, PartTool } from '../parts/part-selection.ts';
import type { SoloFrame } from '../play/solo-play.ts';
import { computeFinLength } from '../play/swimmer-view.ts';
import type { GrowthStage } from '../world/companion-choice.ts';
import type { WorldObject } from '../world/fjord-world.ts';
import { CompanionGrowth } from './companion-growth.ts';
import { MountedFace } from './face/mounted-face.ts';
import { CraneArm } from './inventions/crane-arm.ts';
import { MountedFin } from './mounted-fin.ts';
import { MountedTravelParts } from './mounted-travel-parts.ts';
import { SwimWave } from './swim-wave.ts';
import { createVoxelMesh, type VoxelMesh } from './voxel-mesh.ts';

interface SurfaceArt {
    readonly fin: MountedFin | undefined;
    readonly face: MountedFace | undefined;
}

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
export class CreationMesh {
    readonly face?: MountedFace;
    readonly fin?: MountedFin;
    readonly travel?: MountedTravelParts;
    readonly deckHeight?: number;
    readonly root = new THREE.Group();
    private readonly growth?: CompanionGrowth;
    private readonly wave?: SwimWave;
    private readonly orientation?: THREE.Group;
    private readonly motion = new THREE.Group();
    private readonly pivot = new THREE.Vector3();
    private readonly whole?: ObjectPart;
    private crane?: CraneArm;
    private hoist?: SoloFrame['poses'][number]['hoist'];
    private mountCrane(hoist?: SoloFrame['poses'][number]['hoist']) {
        if (this.hoist === hoist) {
            return;
        }
        this.hoist = hoist;
        this.crane?.dispose();
        this.crane = hoist ? new CraneArm(hoist, this.item.scale ?? 1) : undefined;
        if (this.crane) {
            this.root.add(this.crane.root);
        }
    }
    readonly pieces: Piece[] = [];
    readonly item: WorldObject;
    readonly tool?: PartTool;
    constructor(
        item: WorldObject & { readonly growth?: GrowthStage; },
        material: THREE.MeshLambertMaterial,
        tool?: PartTool
    ) {
        this.item = item;
        this.root.scale.setScalar(item.scale ?? 1);
        this.tool = tool;
        const volume = computeVolume(item.sketch);
        if (item.swim) {
            this.wave = new SwimWave(item, volume);
        }
        this.whole = item.parts?.find((part) => part.whole);
        const model = new THREE.Group();
        if (this.whole) {
            this.pivot.fromArray(blockCenter(volume, this.whole.pivot)).multiplyScalar(BLOCK_SIZE);
            model.position.copy(this.pivot).multiplyScalar(-1);
            this.motion.position.copy(this.pivot);
        }
        // The play pose uses -X for the nose. Turn the drawing below that pose so pitch stays nose-up.
        if (this.wave?.facesRight) {
            this.orientation = new THREE.Group();
            this.root.add(this.orientation);
        }
        (this.orientation ?? this.root).add(this.motion);
        this.motion.add(model);
        this.addPieces(model, volume, material);
        const mounts = mountSurfaceArt(item, volume, this.pieces);
        this.fin = mounts.fin;
        if (item.growth) {
            this.growth = CompanionGrowth.attach(item.growth, volume, this.pieces);
        }
        this.face = mounts.face;
        if (item.travelDesign && this.pieces.length && !tool?.isolate) {
            this.travel = new MountedTravelParts(
                {
                    forward: item.forward,
                    scale: this.root.scale.x,
                    travelDesign: item.travelDesign
                },
                volume,
                this.pieces
            );
            model.position.y += this.travel.clearance;
            model.add(this.travel.root);
        }
        if (item.abilities?.rideable) {
            this.deckHeight = (computeSize(volume).height + (this.travel?.clearance ?? 0)) * this.root.scale.y;
        }
    }
    private addPieces(model: THREE.Group, volume: Volume, material: THREE.MeshLambertMaterial) {
        const { item, tool } = this;
        const remaining = volume.cells.slice();
        const add = (cells: Uint8Array, part?: ObjectPart, selected = false) => {
            if (!cells.some(Boolean)) {
                return;
            }
            const surface = createVoxelMesh({ ...volume, cells }, material.clone(), item);
            this.wave?.attach(surface);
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
        this.mountCrane();
        if (this.orientation) {
            this.orientation.rotation.y = 0;
        }
        this.wave?.reset();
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
        this.face?.pose();
        this.growth?.pose();
        this.face?.look(undefined, 0, true);
        this.fin?.pose(0);
        this.travel?.pose(undefined, 0);
        this.root.updateMatrixWorld(true);
    }
    play(pose: SoloFrame['poses'][number], tick: number, reduced: boolean) {
        this.mountCrane(pose.hoist);
        if (this.orientation) {
            this.orientation.rotation.y = Math.PI;
        }
        this.wave?.advance(pose, tick);
        const quiet = reduced && !!this.wave;
        function activeTrack(part?: ObjectPart) {
            if (!part || (quiet && part.ability === 'Automatic')) {
                return;
            }
            return pose.animations.find((track) => track.id === part.id);
        }
        const parent = activeTrack(this.whole);
        transform(
            this.motion,
            this.pivot,
            parent && this.whole?.clip ? sampleAnimation(this.whole.clip, (tick - parent.start) / 60) : restPose
        );
        for (const piece of this.pieces) {
            this.wave?.apply(piece.surface, reduced);
            const part = piece.part;
            const active = activeTrack(part);
            const motion = active && part?.clip ? sampleAnimation(part.clip, (tick - active.start) / 60) : restPose;
            transform(piece.surface.mesh, piece.pivot, motion);
            const glow = active && part?.ability === 'Light up'
                ? part.light
                : pose.lit && !reduced
                ? this.item.light
                : 0;
            piece.surface.mesh.material.emissive.set(glow);
        }
        this.face?.pose();
        this.growth?.pose();
        this.fin?.pose(reduced ? 0 : pose.swimTicks ?? 0);
        this.travel?.pose(pose.travel, tick, reduced);
    }
    drawingBounds() {
        const bounds = new THREE.Box3();
        const piece = new THREE.Box3();
        this.root.updateMatrixWorld(true);
        for (const { surface } of this.pieces) {
            const { geometry, matrixWorld } = surface.mesh;
            if (!geometry.boundingBox) {
                geometry.computeBoundingBox();
            }
            bounds.union(piece.copy(geometry.boundingBox!).applyMatrix4(matrixWorld));
        }
        return bounds;
    }
    dispose() {
        this.mountCrane();
        this.face?.dispose();
        this.growth?.dispose();
        this.fin?.dispose();
        this.travel?.dispose();
        for (const piece of this.pieces) {
            piece.surface.mesh.geometry.dispose();
            piece.surface.mesh.material.dispose();
        }
        this.root.removeFromParent();
    }
}

function mountSurfaceArt(item: WorldObject, volume: Volume, pieces: readonly Piece[]): SurfaceArt {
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
