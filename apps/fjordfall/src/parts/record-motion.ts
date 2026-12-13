import { restPose, type AnimationClip, type AnimationKey } from './animation.ts';

function offset(value: number) {
    return Math.min(64, Math.max(-64, value));
}

interface MotionSample {
    readonly elapsed: number;
    readonly x: number;
    readonly y: number;
}

export function recordMotion(previous: readonly AnimationKey[], { elapsed, x, y }: MotionSample) {
    const time = Math.min(60, Math.max(.1, elapsed));
    const key: AnimationKey = { ...restPose, time, translation: [offset(x), offset(y), 0] };
    const last = previous[previous.length - 1];
    if (last.time >= time) {
        return [...previous.slice(0, -1), key];
    }
    // Thin intermediate samples while retaining both ends and the original timestamps.
    const keys = previous.length < 64 ? previous : previous.filter((_, index) => index % 2 === 0 || index === 63);
    return [...keys, key];
}

export function recordedClip(keys: readonly AnimationKey[]): AnimationClip {
    return {
        keys,
        duration: keys[keys.length - 1].time,
        name: 'Recorded',
        speed: 1,
        loop: false,
        reverse: false,
        repeat: 1
    };
}
