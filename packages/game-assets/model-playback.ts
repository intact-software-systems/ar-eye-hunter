import type { Animation } from '@babylonjs/core/Animations/animation.js';
import type { AnimationGroup } from '@babylonjs/core/Animations/animationGroup.js';
import { Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector.js';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode.js';

import { DirectionalStride } from './directional-stride.ts';
import type { Clip, MotionSample } from './model-blend.ts';
import {
    computeModelMotion,
    type InteractionMarker,
    type ModelMotion,
    type ModelMotionState
} from './model-motion.ts';
import { SampledJoints } from './sampled-joints.ts';
import type { SceneModel } from './scene-models.ts';
import { UpperBodyTargets } from './upper-body-targets.ts';

interface PoseChannel {
    readonly value: Quaternion | Vector3;
    readonly rest: Quaternion | Vector3;
    readonly tracks: Map<string, Animation>;
}

export class ModelPlayback {
    private readonly groups = new Map<string, AnimationGroup>();
    private readonly durations: Record<string, number> = Object.create(null);
    private readonly channels = new Map<string, PoseChannel>();
    private readonly upperBody: PoseChannel[] = [];
    private readonly stride: DirectionalStride;
    private readonly targets: UpperBodyTargets | undefined;
    private state: ModelMotionState | undefined;
    private deferredSeconds = 0;
    private poseSamples = 0;

    constructor(actor: SceneModel) {
        const chest = actor.joint('Chest');
        const joints = new SampledJoints(actor);
        this.bindChannels(actor.nodes.animationGroups, chest, joints);
        const bodyClips = actor.nodes.animationGroups.filter(({ name }) => !this.isUpperBodyClip(name));
        // Only full-body clips sample rest values for missing channels.
        for (const target of joints.links.values()) {
            const scales = this.channels.get(target.name + '/scaling')?.tracks;
            if (bodyClips.some(({ name }) => !scales?.has(name))) {
                joints.bindRestScale(target);
            }
        }
        const wrist = joints.links.get('Hand.R');
        const wristRotations = this.channels.get('Hand.R/rotationQuaternion')?.tracks;
        if (wrist && bodyClips.some(({ name }) => !wristRotations?.has(name))) {
            joints.bindRestWrist(wrist);
        }

        // The direct child of the actor is the glTF coordinate conversion, outside the authored rig.
        for (let node = chest?.parent; node instanceof TransformNode && node.parent !== actor; node = node.parent) {
            const scales = this.channels.get(node.name + '/scaling')?.tracks;
            const rotations = this.channels.get(node.name + '/rotationQuaternion')?.tracks;
            for (const { name } of bodyClips) {
                joints.bindStrideFrame(node, scales?.get(name), rotations?.get(name));
            }
        }
        const pelvis = this.channels.get('Pelvis/position')?.value;
        this.stride = new DirectionalStride(chest, joints, pelvis instanceof Vector3 ? pelvis : undefined);
        if (chest) {
            this.targets = new UpperBodyTargets(actor, chest, joints);
        }
    }

    private bindChannels(
        groups: readonly AnimationGroup[],
        chest: TransformNode | undefined,
        joints: SampledJoints
    ): void {
        for (const group of groups) {
            const fps = group.targetedAnimations[0].animation.framePerSecond;
            this.groups.set(group.name, group);
            this.durations[group.name] = (group.to - group.from) / fps;
            for (const { target, animation } of group.targetedAnimations) {
                joints.bind(target, animation);
                const key = target.name + '/' + animation.targetProperty;
                const channel = this.channels.get(key) ?? createChannel(target, animation);
                channel.tracks.set(group.name, animation);
                this.channels.set(key, channel);
                if (chest && group.name === 'Interact' && (target === chest || target.isDescendantOf(chest))) {
                    this.upperBody.push(channel);
                }
            }
        }
    }

    get layered(): boolean {
        return this.upperBody.length > 0;
    }

    get baseClip(): Clip | undefined {
        return this.state?.clip;
    }

    get clip(): Clip | undefined {
        return this.state?.interaction?.phase !== undefined ? 'Interact' : this.baseClip;
    }

    get samples(): number {
        return this.poseSamples;
    }

    get interactionMarker(): InteractionMarker | undefined {
        return this.state?.marker;
    }

    update(motion: ModelMotion | undefined, interval: number): void {
        const previous = this.state;
        const next = motion
            ? computeModelMotion(previous, motion, { durations: this.durations, layered: this.layered })
            : previous;
        if (!next) {
            return;
        }
        this.state = next;
        const elapsedSeconds = motion?.elapsedSeconds ?? 0;
        this.deferredSeconds += elapsedSeconds;
        if (
            interval !== Infinity &&
            (elapsedSeconds === 0 || this.deferredSeconds >= interval || next.clip !== previous?.clip ||
                motion?.action ||
                (previous?.interaction && !next.interaction))
        ) {
            this.samplePose(next);
        }
    }

    resumeFrom(previous: ModelPlayback): boolean {
        const state = previous.state;
        if (!state) {
            return true;
        }
        return this.layered === previous.layered && this.restore(state, previous);
    }

    restore(state: ModelMotionState, previous?: ModelPlayback): boolean {
        const compatible = ({ clip }: Pick<ModelMotionState, 'clip'>) =>
            this.groups.has(clip) && (!previous || this.durations[clip] === previous.durations[clip]);
        if (
            !compatible(state) || !state.samples.every(compatible) ||
            (state.interaction && !compatible({ clip: 'Interact' }))
        ) {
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
        this.sampleBlend(state.samples, 0);
        this.stride.apply(state);
        if (state.interaction) {
            const samples = state.interaction.samples;
            const coverage = samples.reduce((sum, sample) => sum + sample.weight, 0);
            this.sampleBlend(samples, Math.max(0, 1 - coverage));
        }
        this.targets?.apply(state);
    }

    private sampleBlend(samples: readonly MotionSample[], total: number): void {
        for (const { clip, phase, weight } of samples) {
            total += weight;
            this.sampleClip(clip, phase, weight / total);
        }
    }

    private isUpperBodyClip(clip: string): boolean {
        return clip === 'Interact' && this.layered;
    }

    private sampleClip(clip: string, phase: number, blend: number): void {
        const group = this.groups.get(clip)!;
        const frame = group.from + (group.to - group.from) * phase;
        const channels = this.isUpperBodyClip(clip) ? this.upperBody : this.channels.values();
        for (const { tracks, value, rest } of channels) {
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

function createChannel(target: TransformNode, animation: Animation): PoseChannel {
    const value = animation.targetProperty === 'position'
        ? target.position
        : animation.targetProperty === 'scaling'
        ? target.scaling
        : target.rotationQuaternion ??= Quaternion.Identity();
    return { value, rest: value.clone(), tracks: new Map() };
}
