import type { Animation } from '@babylonjs/core/Animations/animation.js';
import type { AnimationGroup } from '@babylonjs/core/Animations/animationGroup.js';
import { Quaternion } from '@babylonjs/core/Maths/math.vector.js';
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode.js';

import { isGait, type MotionBlend, type StrideDirection } from './model-blend.ts';

interface Leg {
    readonly thigh: Quaternion;
    readonly calf: Quaternion;
    readonly foot: Quaternion;
    readonly upper: number;
    readonly lower: number;
    readonly side: number;
}

interface SolveLegInput {
    readonly leg: Leg;
    readonly x: number;
    readonly down: number;
    readonly z: number;
}

/** The explorer uses downward thigh rotations, positive Y segments and pitch-only flexion. */
export class DirectionalStride {
    private readonly legs: readonly Leg[];
    private readonly rotation = Quaternion.Identity();

    constructor(chest: TransformNode | undefined, groups: readonly AnimationGroup[]) {
        const rotations = resolveRotations(groups);
        const left = resolveLeg(rotations, 'L');
        const right = resolveLeg(rotations, 'R');
        this.legs = left && right && chest?.parent?.name === 'Pelvis' &&
                rotations.get('Thigh.L')?.parent === chest.parent && rotations.get('Thigh.R')?.parent === chest.parent
            ? [left, right]
            : [];
    }

    apply(direction: StrideDirection, body: MotionBlend): void {
        if (!this.legs.length || direction.forward === 1 && Math.abs(direction.right) < 1e-6) {
            return;
        }
        let weight = 0;
        for (const sample of body.samples) {
            if (isGait(sample.clip)) {
                weight += sample.weight;
            }
        }
        if (weight > 0) {
            for (const leg of this.legs) {
                this.redirect(leg, direction, weight);
            }
        }
    }

    private redirect(leg: Leg, direction: StrideDirection, weight: number): void {
        const { thigh, calf, upper, lower, side } = leg;
        const hip = 2 * Math.atan2(thigh.x, thigh.w);
        const shin = hip + 2 * Math.atan2(calf.x, calf.w);
        const down = -upper * Math.cos(hip) - lower * Math.cos(shin);
        const reach = upper * Math.sin(hip) + lower * Math.sin(shin);
        // glTF imports with X reflected. Side steps open the stance then close to hip width.
        const x = side * Math.max(0, -side * reach * direction.right) * weight;
        const z = reach * (1 + weight * (direction.forward - 1));
        this.solveLeg({ leg, x, down, z });
    }

    private solveLeg({ leg, x, down, z }: SolveLegInput): void {
        const { thigh, calf, foot, upper, lower } = leg;
        const vertical = Math.hypot(x, down);
        const cosine = (vertical * vertical + z * z - upper * upper - lower * lower) / (2 * upper * lower);
        const knee = Math.acos(Math.min(1, Math.max(-1, cosine)));
        const bend = Math.atan2(lower * Math.sin(knee), upper + lower * Math.cos(knee));
        const pitch = Math.PI - Math.atan2(z, vertical) - bend;
        const roll = Math.atan2(x, down);

        // Preserve the authored sole orientation while solving the knee in the forward plane.
        thigh.multiplyToRef(calf, this.rotation);
        this.rotation.multiplyToRef(foot, foot);
        thigh.set(Math.sin(pitch / 2), 0, 0, Math.cos(pitch / 2));
        this.rotation.set(0, 0, Math.sin(roll / 2), Math.cos(roll / 2));
        this.rotation.multiplyToRef(thigh, thigh);
        calf.set(Math.sin(knee / 2), 0, 0, Math.cos(knee / 2));
        thigh.multiplyToRef(calf, this.rotation);
        this.rotation.conjugateInPlace().multiplyToRef(foot, foot);
    }
}

function resolveLeg(rotations: ReadonlyMap<string, TransformNode>, suffix: string): Leg | undefined {
    const hip = rotations.get('Thigh.' + suffix);
    const knee = rotations.get('Calf.' + suffix);
    const ankle = rotations.get('Foot.' + suffix);
    if (!hip || !knee || !ankle || knee.parent !== hip || ankle.parent !== knee) {
        return undefined;
    }
    const thigh = hip.rotationQuaternion;
    const calf = knee.rotationQuaternion;
    const foot = ankle.rotationQuaternion;
    if (!thigh || !calf || !foot || Math.abs(thigh.x) < 0.999 || Math.abs(calf.w) < 0.999 || Math.abs(foot.w) < 0.999) {
        return undefined;
    }
    for (const { x, y, z } of [knee.position, ankle.position]) {
        if (y <= 0 || Math.hypot(x, z) > 1e-5) {
            return undefined;
        }
    }
    return { thigh, calf, foot, upper: knee.position.y, lower: ankle.position.y, side: Math.sign(hip.position.x) };
}

// Every body clip can contribute during a fade. Only bind when the pitch plane and
// both segment lengths remain fixed throughout all authored tracks.
function resolveRotations(groups: readonly AnimationGroup[]): ReadonlyMap<string, TransformNode> {
    const rotations = new Map<string, TransformNode>();
    for (const group of groups) {
        for (const { target, animation } of group.targetedAnimations) {
            if (!supportsLegTrack(target, animation)) {
                return new Map();
            }
            if (animation.targetProperty === 'rotationQuaternion') {
                rotations.set(target.name, target);
            }
        }
    }
    return rotations;
}

function supportsLegTrack(target: TransformNode, animation: Animation): boolean {
    const property = animation.targetProperty;
    const segment = property === 'position' ? /^(Calf|Foot)\.[LR]$/ : /^(Thigh|Calf)\.[LR]$/;
    if (!segment.test(target.name)) {
        return true;
    }
    return animation.getKeys().every(({ value, inTangent, outTangent }) => {
        if (inTangent || outTangent) {
            return false;
        }
        if (property === 'rotationQuaternion') {
            return Math.hypot(value.y, value.z) <= 1e-5;
        }
        if (property === 'position') {
            return Math.hypot(value.x, value.y - target.position.y, value.z) <= 1e-5;
        }
        return Math.hypot(value.x - 1, value.y - 1, value.z - 1) <= 1e-5;
    });
}
