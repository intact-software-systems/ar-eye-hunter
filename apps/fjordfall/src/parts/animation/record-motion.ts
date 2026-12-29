import {
    restPose,
    type AnimationClip,
    type AnimationKey,
    type Axis
} from './animation.ts';

export const recordingLimit = 60;
const returnTime = .2;

function offset(value: number) {
    return Math.min(64, Math.max(-64, value));
}

interface MotionSample {
    readonly elapsed: number;
    readonly x: number;
    readonly y: number;
    readonly axis?: Axis;
}

export function recordMotion(previous: readonly AnimationKey[], { elapsed, x, y, axis }: MotionSample) {
    // A joint's return already meets the minimum clip duration. Reserve time zero for rest.
    const firstTime = axis ? Number.EPSILON : .1;
    const time = Math.min(recordingLimit, Math.max(firstTime, elapsed));
    if (axis) {
        const turn = Math.min(120, Math.max(-120, x * 10));
        return appendKey(previous, {
            ...restPose,
            time,
            rotation: [axis === 'x' ? turn : 0, axis === 'y' ? turn : 0, axis === 'z' ? turn : 0]
        });
    }
    return appendKey(previous, { ...restPose, time, translation: [offset(x), offset(y), 0] });
}

function appendKey(previous: readonly AnimationKey[], key: AnimationKey) {
    const last = previous[previous.length - 1];
    if (last.time >= key.time) {
        return [...previous.slice(0, -1), key];
    }
    // Thin intermediate samples while retaining both ends and the original timestamps.
    const keys = previous.length < 64 ? previous : previous.filter((_, index) => index % 2 === 0 || index === 63);
    return [...keys, key];
}

export function recordedClip(keys: readonly AnimationKey[], axis?: Axis): AnimationClip {
    const release = keys[keys.length - 1];
    let duration = release.time;
    let playback = keys;
    if (axis) {
        // At the time limit, preserve the final angle and make room for the return.
        const latest = recordingLimit - returnTime;
        if (release.time > latest) {
            playback = [...keys.filter((key) => key.time < latest), { ...release, time: latest }];
        }
        duration = Math.min(latest, release.time) + returnTime;
        playback = appendKey(playback, { ...restPose, time: duration });
    }
    return {
        keys: playback,
        duration,
        name: axis ? 'Joint dance' : 'Recorded',
        speed: 1,
        loop: !!axis,
        reverse: false,
        repeat: 1
    };
}
