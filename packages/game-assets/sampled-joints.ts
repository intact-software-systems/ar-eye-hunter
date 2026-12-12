import type { Animation } from '@babylonjs/core/Animations/animation.js';
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode.js';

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
        const leg = property === 'position' ? /^(Calf|Foot)\.[LR]$/ : /^(Thigh|Calf)\.[LR]$/;
        const arm = property === 'position' ? /^(Forearm|Hand|Grip)\.R$/ : /^(Arm|Forearm|Hand)\.R$/;
        if (leg.test(target.name)) {
            this.supportsStride &&= supportsLimbTrack(target, animation);
        }
        else if (arm.test(target.name)) {
            this.supportsReach &&= supportsLimbTrack(target, animation);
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
        return Math.hypot(value.x - 1, value.y - 1, value.z - 1) <= 1e-5;
    });
}
