import type { GroundPoint } from '../world/fjord-world.ts';
import {
    computeDistance,
    toLocal,
    type PlayObject,
    type PlaySpace
} from './play-space.ts';

export const verticalFovDegrees = 58;
export const nearClip = 0.025;
export const eyeHeight = 1.6;

interface ViewAngles {
    readonly aspect: number;
    readonly yaw: number;
    readonly pitch: number;
}

const halfFov = verticalFovDegrees * Math.PI / 360;

export function computePrompt(target: PlayObject | undefined) {
    if (!target) {
        return '';
    }
    const drives = target.item.rules.some((rule) => rule.actions.some((action) => action.kind === 'Drive'));
    return (drives ? 'Drive ' : 'Interact with ') + target.item.name;
}

export function nearestInteraction(
    player: GroundPoint,
    view: ViewAngles,
    { objects, occupied }: PlaySpace
): PlayObject | undefined {
    let nearest: PlayObject | undefined;
    let range = 3;
    for (const object of objects) {
        if (occupied.has(object) || !object.item.rules.some((rule) => rule.trigger === 'Interact')) {
            continue;
        }
        const distance = computeDistance(player, object.box);
        if (distance > range || (nearest && distance === range)) {
            continue;
        }
        if (!inView(object, player, view)) {
            continue;
        }
        if (
            objects.some((other) =>
                other !== object && !other.open && other.item.solid && obscures(player, object, other)
            )
        ) {
            continue;
        }
        range = distance;
        nearest = object;
    }
    return nearest;
}

interface CameraPoint {
    right: number;
    up: number;
    depth: number;
}

// Clip the same face against every plane. Different corners can pass separate
// plane tests even when the entire creation is outside a screen corner.
function clipFace(face: CameraPoint[], distance: (point: CameraPoint) => number) {
    const result: CameraPoint[] = [];
    let previous = face[face.length - 1];
    let start = distance(previous);
    for (const point of face) {
        const end = distance(point);
        if ((start < 0) !== (end < 0)) {
            const fraction = start / (start - end);
            result.push({
                right: previous.right + fraction * (point.right - previous.right),
                up: previous.up + fraction * (point.up - previous.up),
                depth: previous.depth + fraction * (point.depth - previous.depth)
            });
        }
        if (end >= 0) {
            result.push(point);
        }
        previous = point;
        start = end;
    }
    return result;
}

function inView(object: PlayObject, player: GroundPoint, { yaw, pitch, aspect }: ViewAngles) {
    const { box, height } = object;
    const vertical = Math.tan(halfFov), horizontal = vertical * aspect;
    const planes: ((point: CameraPoint) => number)[] = [
        (p) => p.depth - nearClip,
        (p) => p.depth * horizontal + p.right,
        (p) => p.depth * horizontal - p.right,
        (p) => p.depth * vertical + p.up,
        (p) => p.depth * vertical - p.up
    ];
    const corners: CameraPoint[] = [];
    for (const y of [object.elevation - eyeHeight, object.elevation + height - eyeHeight]) {
        for (const x of [-box.width / 2, box.width / 2]) {
            for (const z of [-box.depth / 2, box.depth / 2]) {
                const dx = box.x - player.x + x * Math.cos(box.yaw) + z * Math.sin(box.yaw);
                const dz = box.z - player.z - x * Math.sin(box.yaw) + z * Math.cos(box.yaw);
                const forward = -dx * Math.sin(yaw) - dz * Math.cos(yaw);
                corners.push({
                    right: dx * Math.cos(yaw) - dz * Math.sin(yaw),
                    up: y * Math.cos(pitch) - forward * Math.sin(pitch),
                    depth: forward * Math.cos(pitch) + y * Math.sin(pitch)
                });
            }
        }
    }
    if (corners.some((point) => planes.every((distance) => distance(point) >= 0))) {
        return true;
    }
    const faces = [[0, 1, 3, 2], [4, 5, 7, 6], [0, 1, 5, 4], [2, 3, 7, 6], [0, 2, 6, 4], [1, 3, 7, 5]];
    return faces.some((indices) => {
        let face = indices.map((i) => corners[i]);
        for (const distance of planes) {
            face = clipFace(face, distance);
            if (!face.length) {
                return false;
            }
        }
        return true;
    });
}

function obscures(player: GroundPoint, target: PlayObject, obstacle: PlayObject): boolean {
    const box = obstacle.box;
    const start = toLocal(player, box), end = toLocal(target.box, box);
    let near = 0, far = 1;
    for (const [origin, destination, extent] of [[start.x, end.x, box.width / 2], [start.z, end.z, box.depth / 2]]) {
        const delta = destination - origin;
        if (Math.abs(delta) < 1e-9) {
            if (Math.abs(origin) > extent) {
                return false;
            }
            continue;
        }
        const a = (-extent - origin) / delta, b = (extent - origin) / delta;
        near = Math.max(near, Math.min(a, b));
        far = Math.min(far, Math.max(a, b));
        if (near > far) {
            return false;
        }
    }
    return eyeHeight + (Math.min(eyeHeight, target.height / 2) - eyeHeight) * far <= obstacle.height;
}
