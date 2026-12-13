import type { Animation } from '@babylonjs/core/Animations/animation.js';
import type { Vector3 } from '@babylonjs/core/Maths/math.vector.js';
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode.js';

const legLinks = /^(Thigh|Calf)\.[LR]$/;
const armLinks = /^(Arm|Forearm|Hand)\.R$/;

export class SampledJoints {
    readonly rotations = new Map<string, TransformNode>();
    supportsStride = true;
    supportsReach = true;

    // Every clip can contribute during a fade. Bind only chains whose geometry stays valid throughout.
    bind(target: TransformNode, animation: Animation): void {
        const property = animation.targetProperty;
        if (property === 'rotationQuaternion') {
            this.rotations.set(target.name, target);
        }
        const leg = property === 'position' ? /^(Calf|Foot)\.[LR]$/ : legLinks;
        const arm = property === 'position' ? /^(Forearm|Hand|Grip)\.R$/ : armLinks;
        if (leg.test(target.name)) {
            this.supportsStride &&= supportsLimbTrack(target, animation);
        }
        else if (arm.test(target.name)) {
            this.supportsReach &&= supportsLimbTrack(target, animation);
        }
    }

    bindRestScale(target: TransformNode): void {
        if (legLinks.test(target.name)) {
            this.supportsStride &&= isUnitScale(target.scaling);
        }
        else if (armLinks.test(target.name)) {
            this.supportsReach &&= isUnitScale(target.scaling);
        }
    }
}

export function isLimbSegment({ position: { x, y, z } }: TransformNode): boolean {
    return y > 0 && Math.hypot(x, z) <= 1e-5;
}

function supportsLimbTrack(target: TransformNode, animation: Animation): boolean {
    const property = animation.targetProperty;
    return animation.getKeys().every(({ value, inTangent, outTangent }) => {
        if (inTangent || outTangent) {
            return false;
        }
        if (property === 'rotationQuaternion') {
            // Leg rotations supply pitch. Reach overwrites both arm rotations, leaving a straight wrist.
            if (target.name === 'Hand.R') {
                return Math.hypot(value.x, value.z) <= 1e-5;
            }
            return target.name === 'Arm.R' || target.name === 'Forearm.R' || Math.hypot(value.y, value.z) <= 1e-5;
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
