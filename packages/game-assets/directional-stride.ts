import type { Animation } from '@babylonjs/core/Animations/animation.js';
import type { AnimationGroup } from '@babylonjs/core/Animations/animationGroup.js';
import { Quaternion, type Vector3 } from '@babylonjs/core/Maths/math.vector.js';
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode.js';

import { isGait, type StrideDirection } from './model-blend.ts';
import type { ModelMotionState } from './model-motion.ts';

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
    private readonly left: Leg | undefined;
    private readonly right: Leg | undefined;
    private readonly pelvis: Vector3 | undefined;
    private readonly rotation = Quaternion.Identity();

    constructor(chest: TransformNode | undefined, groups: readonly AnimationGroup[], pelvis: Vector3 | undefined) {
        const rotations = resolveRotations(groups);
        if (
            chest?.parent?.name === 'Pelvis' && rotations.get('Thigh.L')?.parent === chest.parent &&
            rotations.get('Thigh.R')?.parent === chest.parent
        ) {
            this.left = resolveLeg(rotations, 'L');
            this.right = resolveLeg(rotations, 'R');
            // Only a sampled translation resets before each solve.
            this.pelvis = pelvis;
        }
    }

    apply({ stride, samples, clip, ground }: ModelMotionState): void {
        if (!this.left || !this.right) {
            return;
        }
        let weight = 0;
        if (stride.forward !== 1 || Math.abs(stride.right) >= 1e-6) {
            for (const sample of samples) {
                if (isGait(sample.clip)) {
                    weight += sample.weight;
                }
            }
        }
        let left = 0;
        let right = 0;
        if (
            this.pelvis && ground && clip !== 'Jump' && clip !== 'Land' &&
            Number.isFinite(ground.left) && Number.isFinite(ground.right)
        ) {
            left = clampHeight(ground.left);
            right = clampHeight(ground.right);
            // Lower both hips by the deepest drop so even the fully extended leg keeps its lift.
            const drop = Math.min(0, left, right);
            this.pelvis.y += drop;
            left -= drop;
            right -= drop;
        }
        this.redirect(this.left, stride, { weight, lift: left });
        this.redirect(this.right, stride, { weight, lift: right });
    }

    private redirect(
        leg: Leg,
        direction: StrideDirection,
        { weight, lift }: { readonly weight: number; readonly lift: number; }
    ): void {
        if (!weight && !lift) {
            return;
        }
        const { thigh, calf, upper, lower, side } = leg;
        const hip = 2 * Math.atan2(thigh.x, thigh.w);
        const shin = hip + 2 * Math.atan2(calf.x, calf.w);
        const down = -upper * Math.cos(hip) - lower * Math.cos(shin) - lift;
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

function clampHeight(height: number): number {
    return Math.max(-0.15, Math.min(0.15, height));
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
