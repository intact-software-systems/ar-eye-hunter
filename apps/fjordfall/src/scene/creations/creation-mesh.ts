import * as THREE from 'three';

import {
    BLOCK_SIZE,
    blockCenter,
    computeSize,
    computeVolume
} from '../../drawing/extrusion.ts';
import { wakePartPose, WakePoseBlend } from '../../drawing/wake/wake-pose.ts';
import { restPose, type PartPose } from '../../parts/animation/animation.ts';
import type { ObjectPart, PartTool } from '../../parts/part-selection.ts';
import type { SoloFrame } from '../../play/solo-play.ts';
import type { Terrain } from '../../terrain/landscapes.ts';
import { cameraDepth } from '../../terrain/swimming-water.ts';
import type { GrowthStage } from '../../world/companion-choice.ts';
import type { WorldObject } from '../../world/fjord-world.ts';
import { MountedFace } from '../face/mounted-face.ts';
import { CreationAttachments } from '../inventions/creation-attachments.ts';
import { CompanionGrowth } from './companion-growth.ts';
import {
    createPieces,
    mountSurfaceArt,
    type Piece
} from './creation-pieces.ts';
import { MountedFin } from './mounted-fin.ts';
import { MountedTravelParts } from './mounted-travel-parts.ts';
import { pieceMotion, transform } from './piece-motion.ts';
import { RideBalance } from './ride-balance.ts';
import { SwimWave } from './swim-wave.ts';

export namespace CreationMesh {
    export interface Appearance {
        readonly material: THREE.MeshLambertMaterial;
        readonly fineCurves: boolean;
    }
    export interface PlayInput {
        readonly pose: SoloFrame['poses'][number];
        readonly tick: number;
        readonly reduced: boolean;
        readonly terrain?: Terrain;
    }
}

export class CreationMesh {
    readonly face?: MountedFace;
    readonly fin?: MountedFin;
    readonly bodyHeight: number;
    readonly travel?: MountedTravelParts;
    private readonly balance?: RideBalance;
    readonly deckHeight?: number;
    readonly root = new THREE.Group();
    private readonly growth?: CompanionGrowth;
    private readonly wave?: SwimWave;
    private readonly orientation?: THREE.Group;
    private readonly motion = new THREE.Group();
    private readonly pivot = new THREE.Vector3();
    private readonly whole?: ObjectPart;
    private readonly arrival = new WakePoseBlend();
    private readonly attachments: CreationAttachments;
    readonly pieces: Piece[];
    readonly item: WorldObject;
    readonly tool?: PartTool;
    readonly fineCurves: boolean;
    constructor(
        item: WorldObject & { readonly growth?: GrowthStage; },
        appearance: THREE.MeshLambertMaterial | CreationMesh.Appearance,
        tool?: PartTool
    ) {
        this.item = item;
        this.attachments = new CreationAttachments(this.root, item);
        if (item.rideFeel && item.abilities?.enabled.some((ability) => ability === 'Drive' || ability === 'Fly')) {
            this.balance = new RideBalance(item.rideFeel);
        }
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
        this.fineCurves = 'fineCurves' in appearance && appearance.fineCurves;
        const material = 'material' in appearance ? appearance.material : appearance;
        this.pieces = createPieces({
            item,
            tool,
            model,
            volume,
            material,
            fineCurves: this.fineCurves,
            wave: this.wave
        });
        const mounts = mountSurfaceArt(item, volume, this.pieces);
        this.fin = mounts.fin;
        this.bodyHeight = computeSize(volume).height * this.root.scale.y;
        if (item.growth) {
            this.growth = CompanionGrowth.attach(item.growth, volume, this.pieces);
        }
        this.face = mounts.face;
        this.travel = this.mountTravel(model, volume);
        if (item.abilities?.rideable) {
            this.deckHeight = this.bodyHeight + (this.travel?.clearance ?? 0) * this.root.scale.y;
        }
    }
    private mountTravel(model: THREE.Group, volume: ReturnType<typeof computeVolume>) {
        const { item, tool } = this;
        if (item.travelDesign && this.pieces.length && !tool?.isolate) {
            const travel = new MountedTravelParts(
                {
                    forward: item.forward,
                    scale: this.root.scale.x,
                    travelDesign: item.travelDesign
                },
                volume,
                this.pieces
            );
            model.position.y += travel.clearance;
            model.add(travel.root);
            return travel;
        }
    }
    get facesRight() {
        return this.wave?.facesRight;
    }
    previewSwim(tick: number, reduced: boolean) {
        if (!this.wave) {
            return;
        }
        this.wave.preview(tick);
        for (const { surface } of this.pieces) {
            this.wave.apply(surface, reduced);
        }
        this.fin?.pose(tick, 0, reduced ? 0 : this.item.swim?.homeDepth ?? .12);
    }
    arrive(wake: PartPose) {
        this.arrival.reset(wake);
    }
    build(tool?: PartTool) {
        this.balance?.reset();
        this.arrival.reset();
        this.attachments.build(tool?.gesture?.kind === 'Path' && tool.gesture.nearby);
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
            const pose = piece.selected ? tool?.pose ?? restPose : wakePartPose(piece.part, tool?.wakeTime);
            transform(piece.surface.mesh, piece.pivot, pose);
            piece.surface.mesh.material.emissive.set(piece.selected ? 0x199d78 : 0);
        }
        this.face?.pose();
        this.growth?.pose();
        this.face?.look(undefined, 0, true);
        this.fin?.pose(0);
        this.travel?.pose({ tick: 0 });
        this.root.updateMatrixWorld(true);
    }
    play({ pose, tick, reduced, terrain }: CreationMesh.PlayInput) {
        this.attachments.play(pose, tick, reduced);
        if (this.orientation) {
            this.orientation.rotation.y = Math.PI;
        }
        this.wave?.advance(pose, tick);
        const motion = pieceMotion({
            pose,
            tick,
            reduced,
            wave: this.wave,
            light: this.item.light,
            balance: this.balance,
            clearance: this.travel?.clearance ?? 0,
            wheels: !!this.item.travelDesign?.wheels
        });
        const live = motion.whole(this.whole);
        transform(this.motion, this.pivot, this.arrival.sample(live, tick, reduced));
        for (const piece of this.pieces) {
            motion.apply(piece);
        }
        this.face?.pose();
        this.growth?.pose();
        const turn = reduced ? 0 : pose.turnDegrees ?? 0;
        if (this.fin) {
            const depth = reduced || pose.swimTicks === undefined
                ? 0
                : Math.max(0, cameraDepth(terrain, pose) - this.bodyHeight);
            this.fin.pose(reduced ? 0 : pose.swimTicks ?? 0, turn, depth);
        }
        this.travel?.pose({ travel: pose.travel, pose, tick, reduced, turn, terrain });
        this.attachments.showTrailer(pose.travel?.cart, reduced);
        this.attachments.showParcel(pose.parcel);
    }
    computeContactPoint(target: THREE.Vector3) {
        if (!this.whole) {
            return target.copy(this.root.position);
        }
        // Whole clips rotate and translate around a block pivot above the drawing's base.
        return this.motion.localToWorld(target.copy(this.pivot).negate());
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
        this.attachments.dispose();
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
