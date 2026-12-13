import {
    Matrix,
    Quaternion,
    Vector3
} from '@babylonjs/core/Maths/math.vector.js';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode.js';

import { computeLimbBend } from './compute-limb-bend.ts';
import type { ModelMotionState, ModelTarget } from './model-motion.ts';
import { isLimbSegment, type SampledJoints } from './sampled-joints.ts';

interface Arm {
    readonly origin: Vector3;
    readonly shoulder: Quaternion;
    readonly elbow: Quaternion;
    readonly upper: number;
    readonly lower: number;
    readonly nearestSquared: number;
}

const forward = Vector3.Forward();
const neutral = Quaternion.Identity();

export class UpperBodyTargets {
    private readonly chain: TransformNode[] = [];
    private readonly arm: Arm | undefined;
    private readonly head: TransformNode | undefined;
    private readonly toChest = Matrix.Identity();
    private readonly local = Matrix.Identity();
    private readonly direction = Vector3.Zero();
    private readonly rotation = Quaternion.Identity();
    private readonly flex = Quaternion.Identity();

    constructor(actor: TransformNode, chest: TransformNode, { rotations, supportsReach }: SampledJoints) {
        for (let node: TransformNode = chest; node !== actor;) {
            this.chain.push(node);
            if (!(node.parent instanceof TransformNode)) {
                return;
            }
            node = node.parent;
        }
        if (supportsReach) {
            this.arm = resolveArm(chest, rotations);
        }
        const head = rotations.get('Head');
        if (head?.parent === chest && head.rotationQuaternion && Math.abs(head.rotationQuaternion.w) > 0.999) {
            this.head = head;
        }
    }

    apply({ reach, gaze }: ModelMotionState): void {
        if (!(this.arm && reach || this.head && gaze)) {
            return;
        }
        // Stay in actor space, independent of parent transforms and world-coordinate precision.
        Matrix.IdentityToRef(this.toChest);
        for (const node of this.chain) {
            if (!node.rotationQuaternion) {
                return;
            }
            Matrix.ComposeToRef(node.scaling, node.rotationQuaternion, node.position, this.local);
            this.toChest.multiplyToRef(this.local, this.toChest);
        }
        this.toChest.invert();

        if (this.arm && reach) {
            const distanceSquared = this.aim(reach, this.arm.origin);
            if (distanceSquared) {
                this.reach(this.arm, distanceSquared);
            }
        }
        if (this.head?.rotationQuaternion && gaze && this.aim(gaze, this.head.position)) {
            const { x, y, z } = this.direction;
            const yaw = Math.atan2(x, Math.max(z, 0.02));
            const pitch = -Math.atan2(y, Math.hypot(x, z));
            Quaternion.RotationYawPitchRollToRef(
                Math.max(-Math.PI / 3, Math.min(Math.PI / 3, yaw)),
                Math.max(-Math.PI / 5, Math.min(Math.PI / 5, pitch)),
                0,
                this.head.rotationQuaternion
            );
        }
    }

    private aim(target: ModelTarget, origin: Vector3): number {
        Vector3.TransformCoordinatesFromFloatsToRef(target.x, target.y, target.z, this.toChest, this.direction);
        this.direction.subtractInPlace(origin);
        const distanceSquared = this.direction.lengthSquared();
        return Number.isFinite(distanceSquared) && distanceSquared > 1e-10 ? distanceSquared : 0;
    }

    private reach({ upper, lower, shoulder, elbow, nearestSquared }: Arm, distanceSquared: number): void {
        // At the shoulder or directly backwards the elbow plane is undefined.
        // Fade to the authored pose within the flexion limit or the last 10° of swing.
        this.direction.normalize();
        const rearWeight = (1 + this.direction.z) / (1 - Math.cos(Math.PI / 18));
        const weight = Math.min(1, distanceSquared / nearestSquared, Math.max(0, rearWeight));
        const { bend, flexion } = computeLimbBend(upper, lower, Math.max(nearestSquared, distanceSquared));
        // Blend swing and bend separately. Their product can cross 180° from the
        // authored shoulder and flip the shortest interpolation path mid-fade.
        Quaternion.FromUnitVectorsToRef(forward, this.direction, this.rotation, 1e-10);
        Quaternion.SlerpToRef(neutral, this.rotation, weight, this.rotation);
        const pitch = Math.PI / 2 + bend;
        this.flex.set(Math.sin(pitch / 2), 0, 0, Math.cos(pitch / 2));
        Quaternion.SlerpToRef(shoulder, this.flex, weight, shoulder);
        this.rotation.multiplyToRef(shoulder, shoulder);
        this.flex.set(-Math.sin(flexion / 2), 0, 0, Math.cos(flexion / 2));
        Quaternion.SlerpToRef(elbow, this.flex, weight, elbow);
    }
}

function resolveArm(chest: TransformNode, rotations: ReadonlyMap<string, TransformNode>): Arm | undefined {
    const arm = rotations.get('Arm.R');
    const forearm = rotations.get('Forearm.R');
    const hand = rotations.get('Hand.R');
    const grip = rotations.get('Grip.R');
    if (
        !arm || !forearm || !hand || !grip || arm.parent !== chest || forearm.parent !== arm ||
        hand.parent !== forearm || grip.parent !== hand
    ) {
        return undefined;
    }
    const shoulder = arm.rotationQuaternion;
    const elbow = forearm.rotationQuaternion;
    if (
        !shoulder || !elbow || Math.abs(shoulder.x) < 0.999 || Math.abs(elbow.w) < 0.999 || !hand.rotationQuaternion ||
        Math.abs(hand.rotationQuaternion.w) < 0.999
    ) {
        return undefined;
    }
    if (![forearm, hand, grip].every(isLimbSegment)) {
        return undefined;
    }
    const upper = forearm.position.y;
    const lower = hand.position.y + grip.position.y;
    // Reserve 30 degrees between the links at full flexion.
    const nearestSquared = upper * upper + lower * lower - Math.sqrt(3) * upper * lower;
    return { origin: arm.position, shoulder, elbow, upper, lower, nearestSquared };
}
