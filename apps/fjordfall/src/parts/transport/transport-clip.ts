import type { AnimationClip, AnimationKey } from '../animation.ts';

export interface Transport {
    readonly kind: 'Gripper';
    readonly axis: 'x' | 'z';
    readonly distance: number;
    readonly rise: number;
}

export function transportClip(transport: Transport): AnimationClip {
    const { axis, distance, rise, kind } = transport;
    function key(time: number, along: number, y: number): AnimationKey {
        return { time, translation: axis === 'x' ? [along, y, 0] : [0, y, along], rotation: [0, 0, 0], scale: 1 };
    }
    const keys = [key(0, 0, 0), key(1, 0, rise), key(2, distance, rise), key(3, distance, 0), key(4, 0, 0)];
    return { name: kind, transport, keys, duration: 4, loop: true, reverse: false, speed: 1, repeat: 1 };
}

export function matchesTransport(clip: AnimationClip) {
    if (!clip.transport) {
        return true;
    }
    const expected = transportClip(clip.transport);
    return clip.duration === expected.duration && clip.loop && !clip.reverse && clip.speed === 1 && clip.repeat === 1 &&
        clip.keys.length === expected.keys.length &&
        clip.keys.every((key, i) =>
            key.time === expected.keys[i].time && key.scale === 1 && key.rotation.every((n) => n === 0) &&
            key.translation.every((n, j) => n === expected.keys[i].translation[j])
        );
}
