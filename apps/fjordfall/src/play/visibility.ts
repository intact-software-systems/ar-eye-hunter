import type { GroundPoint } from '../world/fjord-world.ts';
import type { OccupiedBounds } from './occupied-bounds.ts';
import type { PlayObject } from './play-space.ts';

export const verticalFovDegrees = 58;
export const nearClip = 0.025;
export const eyeHeight = 1.6;

export interface ViewAngles {
    readonly aspect: number;
    readonly yaw: number;
    readonly pitch: number;
}

interface Point extends GroundPoint {
    readonly y: number;
}
type Plane = (point: Point) => number;

function clip(face: Point[], distance: Plane) {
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
interface Axis {
    project: Plane;
    min: number;
    max: number;
}

function axes(object: PlayObject, bounds: OccupiedBounds, player: GroundPoint): Axis[] {
    const { box } = object;
    const sin = Math.sin(box.yaw), cos = Math.cos(box.yaw);
    const dx = box.x - player.x, dz = box.z - player.z;
    const x = bounds.x + dx * cos - dz * sin;
    const y = bounds.y + object.elevation - eyeHeight;
    const z = bounds.z + dx * sin + dz * cos;
    return [
        { project: (p) => p.x * cos - p.z * sin, min: x - bounds.width / 2, max: x + bounds.width / 2 },
        { project: (p) => p.y, min: y - bounds.height / 2, max: y + bounds.height / 2 },
        { project: (p) => p.x * sin + p.z * cos, min: z - bounds.depth / 2, max: z + bounds.depth / 2 }
    ];
}

// A point behind a facing rectangle is hidden when its projection through
// the eye lands between both pairs of edges on that rectangle.
function shadows(box: Axis[]) {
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

function subtract(face: Point[], shadow: Plane[]): Point[][] {
    const visible: Point[][] = [];
    let inside = face;
    for (const plane of shadow) {
        if (inside.every((p) => plane(p) < 0)) {
            return [face];
        }
        if (inside.some((p) => plane(p) < 0)) {
            visible.push(clip(inside, (p) => -plane(p)));
            inside = clip(inside, plane);
        }
    }
    return visible;
}

const faces = [[0, 1, 3, 2], [4, 5, 7, 6], [0, 1, 5, 4], [2, 3, 7, 6], [0, 2, 6, 4], [1, 3, 7, 5]];

interface Sight {
    player: GroundPoint;
    planes: Plane[];
    objects: readonly PlayObject[];
}

function corners(box: Axis[], yaw: number) {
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

function outside(points: Point[], planes: Plane[]) {
    return planes.some((plane) => points.every((p) => plane(p) < 0));
}

// A hidden parent excludes the whole branch. Only a visible, fully occupied
// leaf establishes that there is a block to interact with.
export function visible(target: PlayObject, sight: Sight, bounds = target.bounds): boolean {
    const points = corners(axes(target, bounds, sight.player), target.box.yaw);
    if (outside(points, sight.planes)) {
        return false;
    }
    if (!faces.some((indices) => visibleFace(indices.map((i) => points[i]), target, sight))) {
        return false;
    }
    return !bounds.children.length || bounds.children.some((child) => visible(target, sight, child));
}

function visibleFace(face: Point[], target: PlayObject, sight: Sight) {
    for (const plane of sight.planes) {
        face = clip(face, plane);
        if (!face.length) {
            return false;
        }
    }
    let pieces = [face];
    for (const other of sight.objects) {
        if (other === target || other.open || !other.item.solid) {
            continue;
        }
        pieces = removeHidden(pieces, { object: other, player: sight.player }, other.bounds);
        if (!pieces.length) {
            return false;
        }
    }
    return true;
}

interface Blocker {
    object: PlayObject;
    player: GroundPoint;
}

function removeHidden(pieces: Point[][], blocker: Blocker, bounds: OccupiedBounds): Point[][] {
    const shadow = shadows(axes(blocker.object, bounds, blocker.player));
    if (!bounds.children.length) {
        for (const planes of shadow) {
            pieces = pieces.flatMap((face) => subtract(face, planes));
        }
        return pieces;
    }
    if (shadow.every((planes) => pieces.every((face) => outside(face, planes)))) {
        return pieces;
    }
    for (const child of bounds.children) {
        pieces = removeHidden(pieces, blocker, child);
    }
    return pieces;
}
