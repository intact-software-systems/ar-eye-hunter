import * as THREE from 'three';

import { nearbyRadius } from '../../abilities/ability.ts';
import { computeSize, computeVolume } from '../../drawing/extrusion.ts';
import type { SoloFrame } from '../../play/solo-play.ts';
import type { WorldObject } from '../../world/fjord-world.ts';
import { creationFit } from '../creations/creation-fit.ts';
import { disposeTree } from '../dispose-tree.ts';
import { CartTrailer } from './cart-trailer.ts';
import { CraneMount } from './crane-mount.ts';
import { createPostParcel } from './create-post-parcel.ts';
import { MountedPulley } from './mounted-pulley.ts';

export class CreationAttachments {
    private readonly crane = new CraneMount();
    private pulley?: MountedPulley;
    private belt?: THREE.Mesh<THREE.ShapeGeometry, THREE.MeshBasicMaterial>;
    private range?: THREE.Mesh;
    private parcel?: THREE.InstancedMesh;
    private trailer?: CartTrailer;

    private readonly root: THREE.Group;
    private readonly item: WorldObject;

    constructor(root: THREE.Group, item: WorldObject) {
        this.root = root;
        this.item = item;
    }

    build(nearby: boolean) {
        this.showRange(nearby);
        this.pulley?.detach();
        this.belt?.removeFromParent();
        this.trailer?.root.removeFromParent();
        this.crane.update(this.root);
        this.parcel?.removeFromParent();
    }

    play(pose: SoloFrame['poses'][number], tick: number, reduced: boolean) {
        this.showRange(!!this.item.abilities?.moveNearby);
        this.crane.update(this.root, pose.hoist);
        this.driveMechanisms(pose, tick, reduced);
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
    showTrailer(cart: NonNullable<SoloFrame['poses'][number]['travel']>['cart'], reduced: boolean) {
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
    showParcel(state: SoloFrame['poses'][number]['parcel']) {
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
