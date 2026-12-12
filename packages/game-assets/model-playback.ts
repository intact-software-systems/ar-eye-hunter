import type { Animation } from '@babylonjs/core/Animations/animation.js';
import type { AnimationGroup } from '@babylonjs/core/Animations/animationGroup.js';
import { Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector.js';
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode.js';

import type { SceneModel } from './scene-models.ts';

export interface ModelMotion {
    readonly elapsedSeconds: number;
    /** Accepted horizontal movement in metres per second. */
    readonly speed: number;
    /** Supply only on the frame that starts the action. */
    readonly action?: 'Jump' | 'Land' | 'Interact';
}

interface Clip {
    readonly name: string;
    readonly duration: number;
    readonly group: AnimationGroup;
}

interface PoseChannel {
    readonly value: Quaternion | Vector3;
    readonly rest: Quaternion | Vector3;
    readonly tracks: Map<string, Animation>;
    previous: Quaternion | Vector3;
}

const fadeSeconds = 0.16;

/** Bound the history while a model downloads, retaining the action clock and the latest loop transition. */
export class PendingModelMotion {
    private readonly history: ModelMotion[] = [];

    record(motion: ModelMotion): void {
        const history = this.history;
        const previous = history.at(-1);
        if (
            previous && !motion.action && !previous.action &&
            resolveLocomotion(previous.speed) === resolveLocomotion(motion.speed)
        ) {
            const elapsedSeconds = previous.elapsedSeconds + motion.elapsedSeconds;
            const distance = previous.elapsedSeconds * previous.speed + motion.elapsedSeconds * motion.speed;
            history[history.length - 1] = elapsedSeconds
                ? { elapsedSeconds, speed: distance / elapsedSeconds }
                : motion;
            return;
        }

        history.push(motion);
        if (history.length <= 3) {
            return;
        }
        const oldest = history.shift()!;
        const next = history[0];
        if (oldest.action && !next.action) {
            history[0] = {
                ...next,
                action: oldest.action,
                elapsedSeconds: oldest.elapsedSeconds + next.elapsedSeconds
            };
        }
    }

    applyTo(model: SceneModel): void {
        const latest = this.history.pop();
        for (const motion of this.history) {
            model.update(motion, Infinity);
        }
        this.history.length = 0;
        model.update(latest ?? { elapsedSeconds: 0, speed: 0 });
    }
}

export class ModelPlayback {
    private readonly clips = new Map<string, Clip>();
    private readonly channels = new Map<string, PoseChannel>();
    private current: Clip | undefined;
    private seconds = 0;
    private fade = 0;
    private playingAction = false;
    private deferredSeconds = 0;
    private poseSamples = 0;

    constructor(groups: readonly AnimationGroup[]) {
        for (const group of groups) {
            const fps = group.targetedAnimations[0].animation.framePerSecond;
            this.clips.set(group.name, { name: group.name, duration: (group.to - group.from) / fps, group });
            for (const { target, animation } of group.targetedAnimations) {
                const key = target.name + '/' + animation.targetProperty;
                const channel = this.channels.get(key) ?? createChannel(target, animation);
                channel.tracks.set(group.name, animation);
                this.channels.set(key, channel);
            }
        }
    }

    get clip(): string | undefined {
        return this.current?.name;
    }

    get samples(): number {
        return this.poseSamples;
    }

    update({ elapsedSeconds, speed, action }: ModelMotion, interval: number): void {
        const loop = this.clips.get('Orbit') ?? this.clips.get(resolveLocomotion(speed));
        if (!loop) {
            return;
        }
        const oneShot = action && this.clips.get(action);
        const visible = interval !== Infinity;
        this.deferredSeconds += elapsedSeconds;
        const due = visible && (this.deferredSeconds >= interval || !!oneShot);
        if (oneShot) {
            this.playingAction = true;
            this.startClip(oneShot);
        }

        if (this.playingAction && this.current) {
            const remaining = this.current.duration - this.seconds;
            if (elapsedSeconds < remaining) {
                this.advance(this.current, this.seconds + elapsedSeconds, elapsedSeconds, due);
                return;
            }
            this.advance(this.current, this.current.duration, remaining, false);
            elapsedSeconds -= remaining;
            this.playingAction = false;
        }

        const changed = loop !== this.current;
        if (changed) {
            this.startClip(loop);
        }
        const rate = loop.name === 'Walk' ? speed / 1.5 : loop.name === 'Run' ? speed / 4 : 1;
        this.advance(
            loop,
            (this.seconds + elapsedSeconds * rate) % loop.duration,
            elapsedSeconds,
            due || (changed && visible)
        );
    }

    resumeFrom(previous: ModelPlayback): boolean {
        if (!previous.current) {
            return true;
        }
        const clip = this.clips.get(previous.current.name);
        if (!clip || clip.duration !== previous.current.duration) {
            return false;
        }
        for (const [key, channel] of this.channels) {
            channel.previous = previous.channels.get(key)?.previous.clone() ?? channel.rest.clone();
        }
        this.current = clip;
        this.playingAction = previous.playingAction;
        this.fade = previous.fade;
        this.poseSamples = previous.poseSamples;
        this.advance(clip, previous.seconds, 0, true);
        return true;
    }

    private startClip(clip: Clip): void {
        // A culled or throttled actor's last rendered pose can predate the transition.
        if (this.current) {
            this.samplePose(this.current, 'previous');
        }
        this.fade = this.current ? 0 : 1;
        this.current = clip;
        this.seconds = 0;
    }

    private advance(clip: Clip, seconds: number, elapsedSeconds: number, sample: boolean): void {
        this.seconds = seconds;
        this.fade = Math.min(1, this.fade + elapsedSeconds / fadeSeconds);
        if (!sample) {
            return;
        }
        this.deferredSeconds = 0;
        this.poseSamples++;
        this.samplePose(clip, 'value');
    }

    private samplePose(clip: Clip, destination: 'previous' | 'value'): void {
        const frame = clip.group.from + (clip.group.to - clip.group.from) * this.seconds / clip.duration;
        for (const channel of this.channels.values()) {
            const { previous, tracks, rest } = channel;
            const value = channel[destination];
            const next = tracks.get(clip.name)?.evaluate(frame) ?? rest;
            if (value instanceof Quaternion && previous instanceof Quaternion) {
                Quaternion.SlerpToRef(previous, next, this.fade, value);
            }
            else if (value instanceof Vector3 && previous instanceof Vector3) {
                Vector3.LerpToRef(previous, next, this.fade, value);
            }
        }
    }
}

function resolveLocomotion(speed: number): string {
    if (speed < 0.05) {
        return 'Idle';
    }
    return speed < 2.75 ? 'Walk' : 'Run';
}

function createChannel(target: TransformNode, animation: Animation): PoseChannel {
    const value = animation.targetProperty === 'position'
        ? target.position
        : animation.targetProperty === 'scaling'
        ? target.scaling
        : target.rotationQuaternion ??= Quaternion.Identity();
    return { value, rest: value.clone(), previous: value.clone(), tracks: new Map() };
}
