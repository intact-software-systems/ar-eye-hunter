import { expect, it } from 'vitest';
import { PoseStream, recoverFrame } from '../../../../apps/fjordfall/src/multiplayer/simulation/pose-stream.ts';
import type { PlayFrame } from '../../../../apps/fjordfall/src/play/solo-play.ts';

it('sends full poses on a frozen tick so a late guest can join during pause', () => {
    const frame: PlayFrame = {
        tick: 5,
        players: [],
        camera: { x: 0, y: 1, z: 0, pitch: 0, yaw: 0 },
        poses: [{ id: 'far', x: 100, y: 0, z: 0, yaw: 0, rx: 0, rz: 0, lit: false, animations: [] }],
        occupied: undefined,
        prompt: '',
        speed: 0,
        sounds: [],
        message: ''
    };
    const stream = new PoseStream();
    stream.sample(frame, [frame]);
    const sample = stream.sample(frame, [frame]);
    expect(recoverFrame(undefined, { ...frame, poses: sample.poses }, sample.retained)).toEqual(frame);
});
