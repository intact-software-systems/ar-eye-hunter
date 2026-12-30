import type { GroundPoint } from '../world/fjord-world.ts';
import type { OccupiedBounds } from './physics/occupied-bounds.ts';
import type { PlayObject } from './play-object.ts';

export const verticalFovDegrees = 58;
export const nearClip = 0.025;
export const eyeHeight = 1.6;

export interface ViewAngles {
    readonly aspect: number;
    readonly yaw: number;
    readonly pitch: number;
}

export interface Point extends GroundPoint {
    readonly y: number;
}
export type Plane = (point: Point) => number;

export function clip(face: Point[], distance: Plane) {
    const result: Point[] = [];
    let previous = face[face.length - 1];
    let start = distance(previous);
    for (const point of face) {
        const end = distance(point);
        if ((start < 0) !== (end < 0)) {
            const fraction = start / (start - end);
            result.push({
                x: previous.x + fraction * (point.x - previous.x),
                y: previous.y + fraction * (point.y - previous.y),
                z: previous.z + fraction * (point.z - previous.z)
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

export function frustum({ yaw, pitch, aspect }: ViewAngles): Plane[] {
    const vertical = Math.tan(verticalFovDegrees * Math.PI / 360), horizontal = vertical * aspect;
    const sin = Math.sin(yaw), cos = Math.cos(yaw);
    const tilt = Math.sin(pitch), level = Math.cos(pitch);
    const right = (p: Point) => p.x * cos - p.z * sin;
    const forward = (p: Point) => -p.x * sin - p.z * cos;
    const up = (p: Point) => p.y * level - forward(p) * tilt;
    const depth = (p: Point) => forward(p) * level + p.y * tilt;
    return [
        (p) => depth(p) - nearClip,
        (p) => depth(p) * horizontal + right(p),
        (p) => depth(p) * horizontal - right(p),
        (p) => depth(p) * vertical + up(p),
        (p) => depth(p) * vertical - up(p)
    ];
}

// All points are relative to the viewer. The axes rotate with the live pose.
export interface Axis {
    project: Plane;
    min: number;
    max: number;
}

export function axes(object: PlayObject, bounds: OccupiedBounds, player: Point): Axis[] {
    const { box } = object;
    const sin = Math.sin(box.yaw), cos = Math.cos(box.yaw);
    const dx = box.x - player.x, dz = box.z - player.z;
    const x = bounds.x + dx * cos - dz * sin;
    const y = bounds.y + object.elevation - player.y;
    const z = bounds.z + dx * sin + dz * cos;
    return [
        { project: (p) => p.x * cos - p.z * sin, min: x - bounds.width / 2, max: x + bounds.width / 2 },
        { project: (p) => p.y, min: y - bounds.height / 2, max: y + bounds.height / 2 },
        { project: (p) => p.x * sin + p.z * cos, min: z - bounds.depth / 2, max: z + bounds.depth / 2 }
    ];
}

export function corners(box: Axis[], yaw: number) {
    const [right, up, forward] = box;
    const sin = Math.sin(yaw), cos = Math.cos(yaw);
    const points: Point[] = [];
    for (const y of [up.min, up.max]) {
        for (const x of [right.min, right.max]) {
            for (const z of [forward.min, forward.max]) {
                points.push({ x: x * cos + z * sin, y, z: z * cos - x * sin });
            }
        }
    }
    return points;
}

export function outside(points: Point[], planes: Plane[]) {
    return planes.some((plane) => points.every((p) => plane(p) < 0));
}

// A point behind a facing rectangle is hidden when its projection through
// the eye lands between both pairs of edges on that rectangle.
export function shadows(box: Axis[]) {
    // Close round-off gaps between adjacent blocks at their shared edges.
    // The tolerance is in metres on the occluding face.
    const epsilon = 1e-9;
    const result: Plane[][] = [];
    for (const normal of box) {
        if (normal.min <= 0 && normal.max >= 0) {
            continue;
        }
        const face = normal.min > 0 ? normal.min : normal.max;
        const scale = (p: Point) => normal.project(p) / face;
        const planes: Plane[] = [(p) => scale(p) - 1];
        for (const axis of box) {
            if (axis !== normal) {
                planes.push(
                    (p) => axis.project(p) - scale(p) * (axis.min - epsilon),
                    (p) => scale(p) * (axis.max + epsilon) - axis.project(p)
                );
            }
        }
        result.push(planes);
    }
    return result;
}
