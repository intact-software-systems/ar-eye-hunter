import * as THREE from 'three';

import type { ThreeRigidModels } from '../../../../packages/game-assets/three/three-rigid-models.ts';

import {
    computeTravelFit,
    isTravelPart,
    type travelParts
} from '../abilities/travel-parts.ts';
import {
    BLOCK_SIZE,
    blockCenter,
    computeSize,
    type Volume
} from '../drawing/extrusion.ts';
import type { SoloFrame } from '../play/solo-play.ts';
import type { TravelDesign, TravelPart } from '../world/fjord-world.ts';
import { JointedLegs } from './jointed-legs.ts';
import type { VoxelMesh } from './voxel-mesh.ts';

const foldAngle = Math.PI * .48;

interface MountSurface {
    readonly surface: VoxelMesh;
    readonly pivot: THREE.Vector3;
}

interface Support {
    readonly base: THREE.Vector3;
    readonly owner: VoxelMesh['mesh'];
    readonly center: THREE.Vector3;
    readonly link: THREE.Mesh;
}

interface Mount {
    readonly frame: THREE.Group;
    readonly base: THREE.Vector3;
    readonly hinge: THREE.Group;
    readonly marker: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
}

export namespace MountedTravelParts {
    export interface Drawing {
        readonly forward: number;
        readonly scale: number;
        readonly travelDesign: TravelDesign;
    }
}

export class MountedTravelParts {
    readonly root = new THREE.Group();
    readonly clearance: number;
    private readonly foldedOffset = new THREE.Vector3();
    private readonly undercarriage = new THREE.Group();
    private readonly legs?: JointedLegs;
    private readonly scale: number;
    private readonly wings: Mount[] = [];
    private readonly wheels: Mount[] = [];
    private readonly design: TravelDesign;
    private readonly supports: Support[] = [];
    private readonly rotation: THREE.Quaternion;
    private readonly point = new THREE.Vector3();
    private readonly axis = new THREE.Vector3(0, 0, 1);
    private readonly lifetime = new AbortController();
    private readonly radius: number;
    private readonly strut = new THREE.BoxGeometry();
    private readonly metal = new THREE.MeshLambertMaterial({ color: 0x516577 });

    constructor(
        item: MountedTravelParts.Drawing,
        volume: Volume,
        pieces: readonly MountSurface[]
    ) {
        const fit = computeTravelFit(computeSize(volume), item);
        this.clearance = fit.clearance;
        this.scale = item.scale;
        if (item.travelDesign.gait) {
            this.legs = new JointedLegs(fit, item.travelDesign.gait);
            this.root.add(this.legs.mesh);
        }
        this.radius = fit.radius * item.scale;
        this.root.rotation.y = (item.forward - 1) * Math.PI / 2;
        this.rotation = this.root.quaternion.clone().invert();
        this.design = item.travelDesign;
        const { wings, wheels } = this.design;
        if (wheels) {
            this.root.add(this.undercarriage);
        }
        for (const side of [-1, 1]) {
            if (wings) {
                const base = new THREE.Vector3(0, fit.hinge, side * fit.side);
                const mount = this.mount('wings', wings, base);
                mount.scale.set(-fit.wing, fit.wing, fit.wing);
            }
            if (wheels) {
                for (const x of fit.axles) {
                    const base = new THREE.Vector3(x, fit.radius, side * (fit.side + .32 * fit.radius));
                    const mount = this.mount('wheels', wheels, base);
                    mount.scale.setScalar(fit.radius * 2);
                }
            }
        }
        if (wings && wheels) {
            this.fitFoldedWing(this.wings[0].marker);
        }
        this.connect(volume, pieces);
        this.pose(undefined, 0);
    }

    // Align the inner edge of either the marker or the finished feather with the side of the drawing.
    private fitFoldedWing(wing: THREE.Object3D) {
        const probe = new THREE.Group();
        probe.scale.copy(this.wings[0].hinge.scale);
        probe.rotation.set(Math.PI / 2 - .08, foldAngle, 0, 'YXZ');
        probe.add(wing.clone());
        const bounds = new THREE.Box3().setFromObject(probe, true);
        this.foldedOffset.set(-(bounds.max.x + bounds.min.x) / 2, 0, -bounds.min.z);
    }

    private mount(pair: keyof typeof travelParts, part: TravelPart, base: THREE.Vector3) {
        const side = new THREE.Group();
        side.position.copy(base);
        side.scale.z = Math.sign(base.z);
        const hinge = new THREE.Group();
        const geometry = pair === 'wings'
            ? new THREE.OctahedronGeometry(.5).scale(.72, 1, .12).translate(0, .5, 0)
            : new THREE.CylinderGeometry(.5, .5, .32, 12).rotateX(Math.PI / 2);
        const marker = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color: part.tint }));
        hinge.add(marker);
        side.add(hinge);
        const frame = pair === 'wheels' ? this.undercarriage : this.root;
        frame.add(side);
        this[pair].push({ frame, base: side.position, hinge, marker });
        return hinge;
    }

    // Bridge holes without moving the paired axles or drawing over hidden blocks.
    private connect(volume: Volume, pieces: readonly MountSurface[]) {
        const mounts = [...this.wings, ...this.wheels].map(({ base, hinge, frame }) => ({
            frame,
            base,
            width: Math.min(.085, hinge.scale.y * .1)
        }));
        for (const base of this.legs?.hips ?? []) {
            mounts.push({ frame: this.root, base, width: this.clearance * .16 });
        }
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
                center.fromArray(blockCenter(volume, block)).multiplyScalar(BLOCK_SIZE).applyQuaternion(this.rotation);
                for (const anchor of anchors) {
                    const distance = center.distanceToSquared(anchor.base);
                    if (distance < anchor.nearest) {
                        anchor.nearest = distance;
                        anchor.point.copy(center).applyQuaternion(this.root.quaternion).sub(pivot);
                        anchor.owner = surface.mesh;
                    }
                }
            }
        }
        for (const { base, point, width, owner, frame } of anchors) {
            const link = new THREE.Mesh(this.strut, this.metal);
            link.scale.set(width, width, 1);
            this.supports.push({ base, center: point, owner, link });
            frame.add(link);
        }
    }

    async load(models: ThreeRigidModels, redraw: () => void) {
        await Promise.all([this.loadPair('wings', models, redraw), this.loadPair('wheels', models, redraw)]);
    }

    private async loadPair(pair: keyof typeof travelParts, models: ThreeRigidModels, redraw: () => void) {
        const part = this.design[pair];
        if (!part || !isTravelPart(pair, part)) {
            return;
        }
        const { signal } = this.lifetime;
        const { right: model } = await models.read(part.asset, 0, signal);
        if (!model || signal.aborted) {
            return;
        }
        model.tint(part.tint);
        if (pair === 'wheels') {
            model.root.position.y = -.5;
        }
        else if (this.wheels.length) {
            this.fitFoldedWing(model.root);
        }
        // The entire pair shares one tint and one lifetime. Only the pivots move independently.
        for (const [index, { hinge, marker }] of this[pair].entries()) {
            marker.visible = false;
            if (pair === 'wings' && hinge.rotation.y) {
                hinge.position.copy(this.foldedOffset);
            }
            hinge.add(index === 0 ? model.root : model.root.clone());
        }
        redraw();
    }

    pose(travel: SoloFrame['poses'][number]['travel'], tick: number, reduced = false) {
        for (const { base, center, owner, link } of this.supports) {
            this.point.copy(center).multiply(owner.scale).applyQuaternion(owner.quaternion).add(owner.position)
                .applyQuaternion(this.rotation);
            link.position.lerpVectors(this.point, base, .5);
            link.scale.z = this.point.distanceTo(base) + link.scale.x;
            link.quaternion.setFromUnitVectors(this.axis, this.point.sub(base).normalize());
        }
        const motion = reduced ? undefined : travel;
        this.legs?.pose((motion?.metres ?? 0) / this.scale, tick, motion?.flying ?? false);
        const dual = !!this.wheels.length && !!this.wings.length;
        this.undercarriage.visible = !dual || !travel?.flying;
        const folded = dual && !travel?.flying;
        const lift = motion?.flying ? .42 + .34 * Math.sin(tick * Math.PI / 18) : .08;
        for (const { hinge } of this.wings) {
            hinge.rotation.set(Math.PI / 2 - lift, folded ? foldAngle : 0, 0, 'YXZ');
            if (folded) {
                hinge.position.copy(this.foldedOffset);
            }
            else {
                hinge.position.set(0, 0, 0);
            }
        }
        for (const { hinge } of this.wheels) {
            hinge.rotation.z = (motion?.metres ?? 0) / this.radius;
        }
    }

    dispose() {
        if (this.lifetime.signal.aborted) {
            return;
        }
        this.lifetime.abort();
        this.root.removeFromParent();
        this.legs?.dispose();
        this.strut.dispose();
        this.metal.dispose();
        for (const { marker } of [...this.wings, ...this.wheels]) {
            marker.geometry.dispose();
            marker.material.dispose();
        }
    }
}
