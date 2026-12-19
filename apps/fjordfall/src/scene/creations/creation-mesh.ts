import * as THREE from 'three';
import { CartTrailer } from './cart-trailer.ts';
import { CraneMount } from './crane-mount.ts';
import { creationFit } from './creation-fit.ts';
import { createPieces, mountSurfaceArt, pieceMotion, transform, type Piece } from './creation-pieces.ts';
import { MountedPulley } from './mounted-pulley.ts';

import { nearbyRadius } from '../../abilities/ability.ts';
import { BLOCK_SIZE, blockCenter, computeSize, computeVolume } from '../../drawing/extrusion.ts';
import { wakePartPose, WakePoseBlend } from '../../drawing/wake-pose.ts';
import { restPose, type PartPose } from '../../parts/animation.ts';
import type { ObjectPart, PartTool } from '../../parts/part-selection.ts';
import type { SoloFrame } from '../../play/solo-play.ts';
import type { Terrain } from '../../terrain/landscapes.ts';
import type { GrowthStage } from '../../world/companion-choice.ts';
import type { WorldObject } from '../../world/fjord-world.ts';
import { disposeTree } from '../dispose-tree.ts';
import { MountedFace } from '../face/mounted-face.ts';
import { CompanionGrowth } from './companion-growth.ts';
import { MountedFin } from './mounted-fin.ts';
import { MountedTravelParts } from './mounted-travel-parts.ts';
import { createPostParcel } from './post-parcel.ts';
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
    private readonly crane = new CraneMount();
    private pulley?: MountedPulley;
    private belt?: THREE.Mesh<THREE.ShapeGeometry, THREE.MeshBasicMaterial>;
    private range?: THREE.Mesh;
    private parcel?: THREE.InstancedMesh;
    private trailer?: CartTrailer;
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
    private showRange(visible: boolean) {
        if (!visible) {
            this.range?.removeFromParent();
            return;
        }
        if (!this.range) {
            this.range = new THREE.Mesh(
                new THREE.RingGeometry(nearbyRadius - .08, nearbyRadius, 64),
                new THREE.MeshBasicMaterial({ color: 0x6af8d5, depthWrite: false })
            );
            this.range.rotation.x = -Math.PI / 2;
            this.range.scale.setScalar(1 / this.root.scale.x);
            this.range.position.y = (.04 - (this.item.height ?? 0)) / this.root.scale.x;
        }
        if (!this.range.parent) {
            this.root.add(this.range);
        }
    }
    arrive(wake: PartPose) {
        this.arrival.reset(wake);
    }
    build(tool?: PartTool) {
        this.balance?.reset();
        this.arrival.reset();
        this.showRange(tool?.gesture?.kind === 'Path' && tool.gesture.nearby);
        this.pulley?.detach();
        this.belt?.removeFromParent();
        this.trailer?.root.removeFromParent();
        this.crane.update(this.root);
        this.parcel?.removeFromParent();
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
        this.showRange(!!this.item.abilities?.moveNearby);
        this.crane.update(this.root, pose.hoist);
        this.driveMechanisms(pose, tick, reduced);
        if (this.orientation) {
            this.orientation.rotation.y = Math.PI;
        }
        this.wave?.advance(pose, tick);
        const motion = pieceMotion({ pose, tick, reduced, wave: this.wave, light: this.item.light });
        const live = motion.whole(this.whole);
        transform(this.motion, this.pivot, this.arrival.sample(live, tick, reduced));
        if (reduced) {
            this.balance?.reset();
        }
        const lean = reduced ? undefined : this.balance?.sample(pose, tick);
        // Wheels sit directly on the floor. Compress the sprung body towards the
        // axle while a load is hanging, never lower the vehicle through the road.
        const loaded = pose.hoist && this.item.travelDesign?.wheels && !pose.travel?.flying;
        const suspension = Math.max(-.2 * (this.travel?.clearance ?? 0), this.balance?.rise ?? 0);
        for (const piece of this.pieces) {
            motion.apply(piece);
            if (piece.wheelRadius && pose.travel) {
                piece.surface.mesh.rotation.z = reduced
                    ? 0
                    : pose.travel.metres / piece.wheelRadius * (piece.part?.clip?.reverse ? -1 : 1);
            }
            else {
                if (lean) {
                    piece.surface.mesh.position.applyQuaternion(lean);
                    piece.surface.mesh.quaternion.premultiply(lean);
                }
                if (loaded) {
                    piece.surface.mesh.position.y *= .94;
                    piece.surface.mesh.scale.y *= .94;
                }
                piece.surface.mesh.position.y += suspension;
            }
        }
        this.face?.pose();
        this.growth?.pose();
        const turn = reduced ? 0 : pose.turnDegrees ?? 0;
        const depth = reduced || pose.swimTicks === undefined ? 0 : Math.max(0, -pose.y - this.bodyHeight);
        this.fin?.pose(reduced ? 0 : pose.swimTicks ?? 0, turn, depth);
        this.travel?.pose({ travel: pose.travel, pose, tick, reduced, turn, terrain });
        this.showTrailer(pose.travel?.cart, reduced);
        this.showParcel(pose.parcel);
    }
    private showTrailer(cart: NonNullable<SoloFrame['poses'][number]['travel']>['cart'], reduced: boolean) {
        if (cart) {
            const trailer = this.trailer ??= new CartTrailer(this.item);
            if (!trailer.root.parent) {
                this.root.add(trailer.root);
            }
            trailer.pose(cart, reduced);
        }
        else {
            this.trailer?.root.removeFromParent();
        }
    }
    private showParcel(state: SoloFrame['poses'][number]['parcel']) {
        if (state) {
            const { bounds, base } = creationFit(this.root);
            const parcel = this.parcel ??= createPostParcel();
            if (!parcel.parent) {
                this.root.add(parcel);
            }
            const unit = 1 / (this.item.scale ?? 1);
            parcel.scale.setScalar(unit);
            if (state === 'Carrying') {
                parcel.position.set(base.x, bounds.max.y + .04 * unit, base.z);
            }
            else {
                parcel.position.set(bounds.max.x + .29 * unit, 0, base.z);
            }
        }
        else {
            this.parcel?.removeFromParent();
        }
    }
    private driveMechanisms(pose: SoloFrame['poses'][number], tick: number, reduced: boolean) {
        if (pose.beltDirection) {
            this.belt ??= beltArrow(this.item);
            const arrow = this.belt;
            if (!arrow.parent) {
                this.root.add(arrow);
            }
            const displacement = reduced ? 0 : (tick % 90) / 90 - .5;
            arrow.position.x = pose.beltDirection * displacement;
            arrow.rotation.set(-Math.PI / 2, 0, pose.beltDirection > 0 ? 0 : Math.PI);
        }
        else {
            this.belt?.removeFromParent();
        }
        if (pose.pulley) {
            this.pulley ??= new MountedPulley(this.root.scale.x);
            if (!this.pulley.root.parent) {
                this.root.add(this.pulley.root);
            }
            this.pulley.update(pose.pulley, reduced, tick);
        }
        else {
            this.pulley?.detach();
        }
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
        if (this.range) {
            disposeTree(this.range);
        }
        if (this.belt) {
            disposeTree(this.belt);
        }
        if (this.pulley) {
            disposeTree(this.pulley.root);
        }
        if (this.trailer) {
            disposeTree(this.trailer.root);
        }
        this.crane.update(this.root);
        if (this.parcel) {
            disposeTree(this.parcel);
        }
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

function beltArrow(item: WorldObject) {
    const shape = new THREE.Shape();
    shape.moveTo(-.23, -.23);
    shape.lineTo(.04, -.23);
    shape.lineTo(.27, 0);
    shape.lineTo(.04, .23);
    shape.lineTo(-.23, .23);
    shape.lineTo(0, 0);
    shape.closePath();
    const arrow = new THREE.Mesh(new THREE.ShapeGeometry(shape), new THREE.MeshBasicMaterial({ color: 0xffdc53 }));
    arrow.name = 'Belt direction';
    arrow.position.y = computeSize(computeVolume(item.sketch)).height + .012;
    return arrow;
}
