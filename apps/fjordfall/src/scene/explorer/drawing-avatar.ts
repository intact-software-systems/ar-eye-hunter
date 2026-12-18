import * as THREE from 'three';

import { walkingDistance } from '../../play/travel/participant-camera.ts';
import { verticalFovDegrees } from '../../play/visibility.ts';
import type { WorldObject } from '../../world/fjord-world.ts';
import { CreationMesh } from '../creations/creation-mesh.ts';
import { sampleGesture, type ExplorerPose } from './explorer-model.ts';

export class DrawingAvatar extends THREE.Group {
    readonly item: WorldObject;
    readonly creation: CreationMesh;
    private readonly motion = new THREE.Group();
    private readonly height: number;
    private readonly span: number;
    private readonly depth: number;
    private sweepRange = 1;

    constructor(item: WorldObject, material: THREE.MeshLambertMaterial) {
        super();
        this.item = item;
        this.creation = new CreationMesh({ ...item, scale: 1 }, material);
        for (const { surface } of this.creation.pieces) {
            surface.mesh.material.transparent = surface.translucent;
        }
        this.creation.build();
        const { root } = this.creation;
        // Align the drawing's selected nose to local -Z, independent of its placement.
        root.rotation.y = -item.forward * Math.PI / 2;
        const bounds = new THREE.Box3().setFromObject(root, true);
        const size = bounds.getSize(new THREE.Vector3());
        const scale = 1.65 / Math.max(size.x, size.y, size.z, .001);
        this.span = size.x * scale;
        this.depth = size.z * scale;
        this.height = size.y * scale;
        root.scale.setScalar(scale);
        bounds.getCenter(root.position).setY(bounds.min.y).multiplyScalar(-scale);
        this.motion.add(root);
        this.add(this.motion);
    }

    fit(aspect: number) {
        // Allow for the edge nearest the walking camera
        // and reserve room for a gentle roll even on a narrow phone.
        const room = (walkingDistance - this.depth / 2) * Math.tan(verticalFovDegrees * Math.PI / 360) * aspect;
        const radius = this.span / 2 + .065 * this.height;
        const scale = Math.min(1, room / radius);
        this.scale.setScalar(scale);
        // Keep gestures close to the centre when a full sweep would leave the frame.
        const excursion = .3 * (1 + this.height + this.depth / 2);
        this.sweepRange = Math.min(1, Math.max(0, room - radius) / excursion);
    }

    pose(seconds: number, { walking, reduced, context, gesture, metres = 0 }: ExplorerPose) {
        const time = reduced ? 0 : seconds;
        const grounded = this.item.travelDesign?.gait || this.item.travelDesign?.wheels;
        const moving = walking && !reduced && !context?.airborne && !context?.swimming && !grounded;
        const { wave, crouch, hop, progress, weight } = sampleGesture(gesture, reduced);
        const swing = moving ? Math.sin(time * (context?.running ? 13 : 8)) * (1 - weight) : 0;
        const sweep = wave * (.18 + .12 * Math.sin(progress * Math.PI * 8));
        const roll = sweep * THREE.MathUtils.lerp(.3, 1, this.sweepRange) + swing * .06;
        const swimming = context?.swimming && !context.diving;
        const water = swimming ? -.48 * this.height + Math.min(.04, this.height * .12) * Math.sin(4 * time) : 0;
        const lift = Math.abs(Math.sin(roll)) * this.span / 2 + .08 * swing ** 2 + .35 * hop;
        const shift = THREE.MathUtils.lerp(this.height * .5 * Math.sin(roll), -sweep, this.sweepRange);
        this.motion.position.set(shift, water + lift, 0);
        this.motion.rotation.set(0, ((context?.look ?? 0) * .5 - sweep) * this.sweepRange, roll, 'YXZ');
        this.motion.scale.y = 1 - .32 * crouch + .012 * Math.sin(3 * time);
        const { face, fin, travel } = this.creation;
        const tick = Math.round(time * 60);
        face?.look(undefined, tick, reduced);
        fin?.pose(tick);
        travel?.pose({
            travel: { metres: metres / (this.scale.x * this.creation.root.scale.x), flying: !!context?.airborne },
            tick,
            reduced
        });
    }

    dispose() {
        this.creation.dispose();
        this.removeFromParent();
    }
}
