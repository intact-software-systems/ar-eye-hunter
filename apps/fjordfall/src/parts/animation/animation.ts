import type { ObjectPart } from '../part-selection.ts';
import { matchesTransport, type Transport } from '../transport/transport-clip.ts';

export const presets = ['Flap', 'Swing', 'Pulse', 'Bob', 'Bounce', 'Shake', 'Spin'] as const;
export type Axis = 'x' | 'y' | 'z';
export type Triple = readonly [number, number, number];
export interface PartPose {
    readonly translation: Triple;
    readonly rotation: Triple;
    readonly scale: number;
}
export interface AnimationKey extends PartPose {
    readonly time: number;
}
export interface AnimationClip {
    readonly transport?: Transport;
    readonly name: string;
    readonly duration: number;
    readonly speed: number;
    readonly loop: boolean;
    readonly reverse: boolean;
    readonly repeat: number;
    readonly keys: readonly AnimationKey[];
}
export const restPose: PartPose = { translation: [0, 0, 0], rotation: [0, 0, 0], scale: 1 };

export function createClip(name: typeof presets[number], axis: Axis, travel: number): AnimationClip {
    const motion = {
        Flap: [0, 45, -35, 0],
        Swing: [0, 60, 0, -60, 0],
        Pulse: [1, 1.35, 1],
        Bob: Array.from({ length: 17 }, (_, i) => travel * (1 - Math.cos(i * Math.PI / 8)) / 2),
        Bounce: [0, travel, 0],
        Shake: [0, travel, -travel, travel, -travel, 0],
        Spin: [0, 360]
    }[name];
    const keys = motion.map((value, index): AnimationKey => {
        const key = { ...restPose, time: index / (motion.length - 1) };
        if (name === 'Pulse') {
            return { ...key, scale: value };
        }
        const vector: Triple = axis === 'x' ? [value, 0, 0] : axis === 'y' ? [0, value, 0] : [0, 0, value];
        return name === 'Bob' || name === 'Bounce' || name === 'Shake'
            ? { ...key, translation: vector }
            : { ...key, rotation: vector };
    });
    return { name, duration: 1, speed: 1, loop: true, reverse: false, repeat: 1, keys };
}

export function sampleAnimation(clip: AnimationClip, elapsed: number): PartPose {
    return interpolatePose(clip, computeClipTime(clip, elapsed));
}
export function computeClipTime(clip: AnimationClip, elapsed: number) {
    const cycles = Math.max(0, elapsed) * clip.speed / clip.duration;
    const nearest = Math.round(cycles);
    // Decimal durations can put a whole cycle a few floating-point steps before its boundary.
    const position = Math.abs(cycles - nearest) <= Number.EPSILON * cycles * 4 ? nearest : cycles;
    const ended = !clip.loop && position >= clip.repeat;
    const time = ended ? clip.duration : (position % 1) * clip.duration;
    return clip.reverse ? clip.duration - time : time;
}
export function interpolatePose(clip: AnimationClip, time: number): PartPose {
    const { keys } = clip;
    const next = keys.findIndex((key) => key.time >= time);
    const end = keys[next] ?? keys[keys.length - 1];
    const start = next > 0 ? keys[next - 1] : end;
    const fraction = start === end ? 0 : (time - start.time) / (end.time - start.time);
    function mix(a: number, b: number) {
        return a + (b - a) * fraction;
    }
    function vector(a: Triple, b: Triple): Triple {
        return [mix(a[0], b[0]), mix(a[1], b[1]), mix(a[2], b[2])];
    }
    // Angles are unwrapped so a recorded 360° turn stays a full rotation.
    return {
        translation: vector(start.translation, end.translation),
        rotation: vector(start.rotation, end.rotation),
        scale: mix(start.scale, end.scale)
    };
}

export function validateAnimation(part: ObjectPart) {
    const issues: string[] = [];
    const clip = part.clip;
    if (clip && !matchesTransport(clip)) {
        issues.push('Refit this transport to match its motion.');
    }
    if (part.ability === 'Follow turns') {
        return clip || part.whole || part.axis !== 'y' ? ['Use an upright part without a clip to follow turns.'] : [];
    }
    if (part.stiffness) {
        issues.push('Choose Follow turns before setting spring stiffness.');
    }
    if (!clip && part.ability !== 'Manual' && part.ability !== 'Light up') {
        issues.push('Choose a clip for this part ability.');
    }
    if (
        clip && clip.keys.some((key, i) => key.time > clip.duration || (i > 0 && key.time <= clip.keys[i - 1].time))
    ) {
        issues.push('Choose distinct, increasing key times within the clip.');
    }
    return issues;
}

export function movesIndependently(part: ObjectPart) {
    return !part.whole && (!!part.clip || part.ability === 'Follow turns');
}
