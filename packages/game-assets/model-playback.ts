import type { Animation } from '@babylonjs/core/Animations/animation.js';
import type { AnimationGroup } from '@babylonjs/core/Animations/animationGroup.js';
import { Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector.js';
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode.js';

import {
    computeModelMotion,
    type ModelMotion,
    type ModelMotionState
} from './model-motion.ts';

interface PoseChannel {
    readonly value: Quaternion | Vector3;
    readonly rest: Quaternion | Vector3;
    readonly tracks: Map<string, Animation>;
}

export class ModelPlayback {
    private readonly groups = new Map<string, AnimationGroup>();
    private readonly durations: Record<string, number> = Object.create(null);
    private readonly channels = new Map<string, PoseChannel>();
    private state: ModelMotionState | undefined;
    private deferredSeconds = 0;
    private poseSamples = 0;

    constructor(groups: readonly AnimationGroup[]) {
        for (const group of groups) {
            const fps = group.targetedAnimations[0].animation.framePerSecond;
            this.groups.set(group.name, group);
            this.durations[group.name] = (group.to - group.from) / fps;
            for (const { target, animation } of group.targetedAnimations) {
                const key = target.name + '/' + animation.targetProperty;
                const channel = this.channels.get(key) ?? createChannel(target, animation);
                channel.tracks.set(group.name, animation);
                this.channels.set(key, channel);
            }
        }
    }

    get clip(): string | undefined {
        return this.state?.clip;
    }

    get samples(): number {
        return this.poseSamples;
    }

    update(motion: ModelMotion, interval: number): void {
        const previous = this.state;
        const next = computeModelMotion(previous, motion, this.durations);
        if (!next) {
            return;
        }
        this.state = next;
        this.deferredSeconds += motion.elapsedSeconds;
        if (
            interval !== Infinity && (this.deferredSeconds >= interval || next.clip !== previous?.clip || motion.action)
        ) {
            this.samplePose(next);
        }
    }

    resumeFrom(previous: ModelPlayback): boolean {
        const state = previous.state;
        if (!state) {
            return true;
        }
        return this.restore(state, previous);
    }

    restore(state: ModelMotionState, previous?: ModelPlayback): boolean {
        const compatible = ({ clip }: Pick<ModelMotionState, 'clip'>) =>
            this.groups.has(clip) && (!previous || this.durations[clip] === previous.durations[clip]);
        if (!compatible(state) || !state.samples.every(compatible)) {
            return false;
        }
        this.poseSamples = previous?.poseSamples ?? 0;
        this.state = state;
        this.samplePose(state);
        return true;
    }

    private samplePose(state: ModelMotionState): void {
        this.deferredSeconds = 0;
        this.poseSamples++;
        let total = 0;
        for (const { clip, phase, weight } of state.samples) {
            const group = this.groups.get(clip)!;
            const frame = group.from + (group.to - group.from) * phase;
            total += weight;
            const blend = weight / total;
            for (const { tracks, value, rest } of this.channels.values()) {
                const next = tracks.get(clip)?.evaluate(frame) ?? rest;
                if (blend === 1) {
                    value.copyFrom(next);
                }
                else if (value instanceof Quaternion) {
                    Quaternion.SlerpToRef(value, next, blend, value);
                }
                else {
                    Vector3.LerpToRef(value, next, blend, value);
                }
            }
        }
    }
}

function createChannel(target: TransformNode, animation: Animation): PoseChannel {
    const value = animation.targetProperty === 'position'
        ? target.position
        : animation.targetProperty === 'scaling'
        ? target.scaling
        : target.rotationQuaternion ??= Quaternion.Identity();
    return { value, rest: value.clone(), tracks: new Map() };
}
