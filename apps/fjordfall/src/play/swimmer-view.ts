import type { PlayObject } from './play-space.ts';
import type { PlayFrame, PlayInput } from './solo-play.ts';
import { verticalFovDegrees } from './visibility.ts';

export interface SwimmerView {
    readonly id: string;
    readonly mode: 'Follow' | 'Become';
}
export interface Steering {
    readonly id: string;
    readonly input: PlayInput;
}
export function swimmerControls(
    view: SwimmerView | undefined,
    bodies: ReadonlyMap<string, PlayObject>,
    input: PlayInput
) {
    if (!view) {
        return;
    }
    const body = bodies.get(view.id);
    if (!body?.item.swim || body.broken) {
        return;
    }
    return { mode: view.mode, body, steering: view.mode === 'Become' ? { id: view.id, input } : undefined };
}
export function swimmerFrame(frame: PlayFrame, view: ReturnType<typeof swimmerControls>, aspect: number): PlayFrame {
    if (!view) {
        return frame;
    }
    const { bounds, item } = view.body;
    const fish = frame.poses.find((pose) => pose.id === item.id);
    if (!fish) {
        return frame;
    }
    const yaw = view.mode === 'Follow' ? 0 : fish.yaw + Math.PI / 2;
    const halfAngle = Math.atan(Math.tan(verticalFovDegrees * Math.PI / 360) * Math.min(1, Math.max(.1, aspect)) * .84);
    const radius = Math.hypot(bounds.width, bounds.height, bounds.depth) / 2;
    const distance = Math.max(3, radius / Math.sin(halfAngle));
    const pitch = -.48;
    const reach = distance * Math.cos(pitch);
    const camera = {
        x: fish.x + reach * Math.sin(yaw),
        z: fish.z + reach * Math.cos(yaw),
        y: fish.y + bounds.y - distance * Math.sin(pitch),
        yaw,
        pitch
    };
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
    // A diver returns gradually to neutral depth after the player lets go.
    const depth = Math.max(.05, Math.min(.3, .12 * body.physics.weight));
    const restore = (-body.bounds.height - depth - body.altitude) * (1 - Math.exp(-step * 2));
    const rise = input.lift ? input.lift * step : Math.max(-step, Math.min(step, restore));
    const altitude = Math.min(-body.bounds.height - .04, body.altitude + rise);
    return { box, altitude };
}
