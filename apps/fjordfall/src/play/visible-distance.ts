import type { GroundPoint } from '../world/fjord-world.ts';
import { faceDistance } from '../world/footprint.ts';
import type { OccupiedBounds } from './occupied-bounds.ts';
import type { PlayObject } from './play-space.ts';

import { axes, clip, corners, outside, shadows, type Plane, type Point } from './visibility.ts';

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
    readonly player: GroundPoint;
    readonly range: number;
    readonly planes: Plane[];
    readonly objects: readonly PlayObject[];
}

// A parent box can rule out a whole branch, but only occupied leaves can win.
export function visibleDistance(target: PlayObject, sight: Sight, bounds = target.bounds): number {
    const box = axes(target, bounds, sight.player);
    const minimum = Math.hypot(Math.max(0, box[0].min, -box[0].max), Math.max(0, box[2].min, -box[2].max));
    if (minimum > sight.range) {
        return Infinity;
    }
    const points = corners(box, target.box.yaw);
    if (outside(points, sight.planes)) {
        return Infinity;
    }
    let distance = Infinity;
    for (const indices of faces) {
        const face = indices.map((i) => points[i]);
        if (!bounds.children.length && faceDistance(face) > Math.min(distance, sight.range)) {
            continue;
        }
        const pieces = visibleFace(face, target, sight);
        if (!pieces.length) {
            continue;
        }
        if (bounds.children.length) {
            for (const child of bounds.children) {
                const range = Math.min(sight.range, distance);
                distance = Math.min(distance, visibleDistance(target, { ...sight, range }, child));
            }
            return distance;
        }
        for (const piece of pieces) {
            distance = Math.min(distance, faceDistance(piece));
        }
        if (distance <= minimum) {
            break;
        }
    }
    return distance;
}

function visibleFace(face: Point[], target: PlayObject, sight: Sight) {
    for (const plane of sight.planes) {
        face = clip(face, plane);
        if (!face.length) {
            return [];
        }
    }
    let pieces = [face];
    for (const other of sight.objects) {
        if (other === target || other.open || !other.item.solid) {
            continue;
        }
        pieces = removeHidden(pieces, { object: other, player: sight.player }, other.bounds);
        if (!pieces.length) {
            return [];
        }
    }
    return pieces;
}

interface Blocker {
    object: PlayObject;
    player: GroundPoint;
}

function removeHidden(pieces: Point[][], blocker: Blocker, bounds: OccupiedBounds): Point[][] {
    const shadow = shadows(axes(blocker.object, bounds, blocker.player));
    const clear: Point[][] = [];
    const candidates: Point[][] = [];
    for (const face of pieces) {
        if (shadow.every((planes) => outside(face, planes))) {
            clear.push(face);
        }
        else {
            candidates.push(face);
        }
    }
    if (!candidates.length) {
        return pieces;
    }
    let remaining = candidates;
    if (bounds.children.length) {
        for (const child of bounds.children) {
            remaining = removeHidden(remaining, blocker, child);
        }
    }
    else {
        for (const planes of shadow) {
            remaining = remaining.flatMap((face) => subtract(face, planes));
        }
    }
    return clear.concat(remaining);
}
