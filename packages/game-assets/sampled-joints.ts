import type { Animation } from '@babylonjs/core/Animations/animation.js';
import type { Vector3 } from '@babylonjs/core/Maths/math.vector.js';
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode.js';

import type { SceneModel } from './scene-models.ts';

const legLinks = /^(Thigh|Calf)\.[LR]$/;
const armLinks = /^(Arm|Forearm|Hand)\.R$/;

export class SampledJoints {
    readonly links = new Map<string, TransformNode>();
    supportsStride = true;
    supportsReach = true;

    constructor(actor: SceneModel) {
        // Reach reads the wrist and socket without writing their rotations. Both may be static.
        for (const name of ['Hand.R', 'Grip.R']) {
            const joint = actor.joint(name);
            if (joint) {
                this.links.set(name, joint);
            }
        }
    }

    // Every clip can contribute during a fade. Bind only chains whose geometry stays valid throughout.
    bind(target: TransformNode, animation: Animation): void {
        const property = animation.targetProperty;
        if (property === 'rotationQuaternion') {
            this.links.set(target.name, target);
        }
        const leg = property === 'position' ? /^(Calf|Foot)\.[LR]$/ : legLinks;
        const arm = property === 'position' ? /^(Forearm|Hand|Grip)\.R$/ : armLinks;
        if (leg.test(target.name)) {
            this.supportsStride &&= supportsJointTrack(target, animation, 'leg');
        }
        else if (arm.test(target.name)) {
            this.supportsReach &&= supportsJointTrack(target, animation, 'arm');
        }
    }

    bindRestWrist(target: TransformNode): void {
        this.supportsReach &&= isStraightWrist(target.rotationQuaternion ?? target.rotation);
    }

    bindRestScale(target: TransformNode): void {
        if (legLinks.test(target.name)) {
            this.supportsStride &&= isUnitScale(target.scaling);
        }
        else if (armLinks.test(target.name)) {
            this.supportsReach &&= isUnitScale(target.scaling);
        }
    }

    // Ground offsets and travel directions are model-local. The leg solver works in pelvis space.
    bindStrideFrame(target: TransformNode, scale: Animation | undefined, rotation: Animation | undefined): void {
        this.supportsStride &&= scale ? supportsJointTrack(target, scale, 'stride-frame') : isUnitScale(target.scaling);
        this.supportsStride &&= rotation
            ? supportsJointTrack(target, rotation, 'stride-frame')
            : isNeutralRotation(target.rotationQuaternion ?? target.rotation);
    }
}

export function isLimbSegment({ position: { x, y, z } }: TransformNode): boolean {
    return y > 0 && Math.hypot(x, z) <= 1e-5;
}

function supportsJointTrack(
    target: TransformNode,
    animation: Animation,
    role: 'leg' | 'arm' | 'stride-frame'
): boolean {
    const property = animation.targetProperty;
    return animation.getKeys().every(({ value, inTangent, outTangent }) => {
        if (inTangent || outTangent) {
            return false;
        }
        if (property === 'rotationQuaternion') {
            if (role === 'stride-frame') {
                return isNeutralRotation(value);
            }
            // Leg rotations supply pitch. Reach overwrites both arm rotations, leaving a straight wrist.
            if (role === 'arm') {
                return target.name !== 'Hand.R' || isStraightWrist(value);
            }
            return Math.hypot(value.y, value.z) <= 1e-5;
        }
        if (property === 'position') {
            return Math.hypot(value.x, value.y - target.position.y, value.z) <= 1e-5;
        }
        return isUnitScale(value);
    });
}

function isUnitScale({ x, y, z }: Vector3): boolean {
    return Math.hypot(x - 1, y - 1, z - 1) <= 1e-5;
}

function isStraightWrist({ x, z }: Pick<Vector3, 'x' | 'z'>): boolean {
    return Math.hypot(x, z) <= 1e-5;
}

function isNeutralRotation({ x, y, z }: Pick<Vector3, 'x' | 'y' | 'z'>): boolean {
    return Math.hypot(x, y, z) <= 1e-5;
}
