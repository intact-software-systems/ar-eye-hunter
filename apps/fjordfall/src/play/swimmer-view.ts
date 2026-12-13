import type { PlayObject } from './play-space.ts';
import type { PlayFrame, PlayInput } from './solo-play.ts';

export interface SwimmerView {
    readonly id: string;
    readonly mode: 'Follow' | 'Become';
}
export interface Steering {
    readonly id: string;
    readonly input: PlayInput;
}
export function swimmerFrame(frame: PlayFrame, view: SwimmerView): PlayFrame {
    const fish = frame.poses.find((pose) => pose.id === view.id);
    if (!fish) {
        return frame;
    }
    const yaw = view.mode === 'Follow' ? 0 : fish.yaw + Math.PI / 2;
    const camera = { x: fish.x + 6 * Math.sin(yaw), z: fish.z + 6 * Math.cos(yaw), y: fish.y + 4, yaw, pitch: -.48 };
    return { ...frame, camera, prompt: '' };
}

export function steerSwimmer(body: PlayObject, input: PlayInput, step: number) {
    const yaw = body.box.yaw - input.strafe * step * 2;
    const distance = body.item.speed * step * input.move;
    const box = {
        ...body.box,
        yaw,
        x: body.box.x - distance * Math.cos(yaw),
        z: body.box.z + distance * Math.sin(yaw)
    };
    const altitude = Math.min(-body.bounds.height - .04, body.altitude + (input.lift ?? 0) * step);
    return { box, altitude };
}
