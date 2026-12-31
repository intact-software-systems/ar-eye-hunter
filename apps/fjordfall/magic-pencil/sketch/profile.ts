import {
    Box2,
    ShapeUtils,
    Vector2
} from 'three';

import { crosses, type Point } from '../../creature/clay.ts';

export function profile(points: readonly Point[], snap = false): Point[] | undefined {
    if (points.some(({ x, y }) => !Number.isFinite(x) || !Number.isFinite(y))) {
        return undefined;
    }
    const path: Vector2[] = [];
    for (const { x, y } of points) {
        const point = new Vector2(x, y);
        if (path.length === 0 || path[path.length - 1].distanceTo(point) > .01) {
            path.push(point);
        }
    }
    const bounds = new Box2().setFromPoints(path);
    const span = bounds.getSize(new Vector2()).length();
    if (!Number.isFinite(span) || span < .09 || path.length > 2048) {
        return undefined;
    }

    const gap = path[0].distanceTo(path[path.length - 1]);
    const shape = gap < span * .19 ? computeLoop(trimOverlap(path, span), span, snap) : computeRibbon(path, span, snap);
    for (const point of shape) {
        point.clampScalar(-2, 2);
    }
    if (shape.length < 3 || shape.length > 96 || crosses(shape)) {
        return undefined;
    }
    const area = ShapeUtils.area(shape);
    if (Math.abs(area) < .003) {
        return undefined;
    }
    if (area < 0) {
        shape.reverse();
    }
    return shape.map(({ x, y }) => ({ x, y }));
}

function trimOverlap(path: Vector2[], span: number): Vector2[] {
    let end = path.length - 1;
    while (end > 2 && path[end - 1].distanceTo(path[0]) < path[end].distanceTo(path[0])) {
        end--;
    }
    return path.slice(0, end + (path[end].distanceTo(path[0]) < span * .055 ? 0 : 1));
}

function computeLoop(path: Vector2[], span: number, snap: boolean): Vector2[] {
    const center = new Box2().setFromPoints(path).getCenter(new Vector2());
    // Start at an extremity so lifting the pen midway along a side does not invent a corner.
    let start = 0;
    for (const [index, point] of path.entries()) {
        if (point.distanceToSquared(center) > path[start].distanceToSquared(center)) {
            start = index;
        }
    }
    const loop = path.slice(start).concat(path.slice(0, start + 1));
    const contour = simplify(loop, snap ? Math.max(.009, span * .009) : Math.max(.005, span * .005)).slice(0, -1);
    if (!snap || contour.length < 3 || contour.length > 96 || crosses(contour)) {
        return contour;
    }
    const corners = simplify(loop, span * .045).slice(0, -1);
    if (corners.length === 3) {
        return corners;
    }
    if (corners.length === 4) {
        return computeBox(corners) ?? contour;
    }
    return computeCircle(path) ?? contour;
}

function computeCircle(path: Vector2[]): Vector2[] | undefined {
    const area = ShapeUtils.area(path);
    if (path.length < 12 || Math.abs(area) < .003) {
        return undefined;
    }
    // Area weighting keeps the centre stable when the pencil slows along part of the loop.
    const center = new Vector2();
    for (const [index, a] of path.entries()) {
        const b = path[(index + 1) % path.length];
        center.addScaledVector(a.clone().add(b), a.cross(b));
    }
    center.divideScalar(6 * area);
    const radius = Math.sqrt(Math.abs(area) / Math.PI);
    if (path.some((point) => Math.abs(point.distanceTo(center) - radius) > radius * .13)) {
        return undefined;
    }
    return Array.from({ length: 48 }, (_, index) => {
        const angle = index * Math.PI / 24;
        return new Vector2(Math.cos(angle), Math.sin(angle)).multiplyScalar(radius).add(center);
    });
}

function computeBox(corners: Vector2[]): Vector2[] | undefined {
    const [a, b, c, d] = corners;
    const width = b.clone().sub(a);
    const height = d.clone().sub(a);
    const opposite = c.clone().sub(d);
    const tolerance = Math.min(width.length(), height.length()) * .13;
    if (
        width.distanceTo(opposite) > tolerance ||
        Math.abs(width.clone().normalize().dot(height.clone().normalize())) > .13
    ) {
        return undefined;
    }
    const center = a.clone().add(b).add(c).add(d).multiplyScalar(.25);
    const axis = aligned(width.add(opposite).multiplyScalar(.25), false);
    const normal = new Vector2(-axis.y, axis.x).normalize();
    normal.multiplyScalar(normal.dot(height.add(c.clone().sub(b))) / 4);
    const longer = Math.max(axis.length(), normal.length());
    if (Math.abs(axis.length() - normal.length()) <= longer * .12) {
        const halfSide = (axis.length() + normal.length()) / 2;
        axis.setLength(halfSide);
        normal.setLength(halfSide);
    }
    return [
        center.clone().sub(axis).sub(normal),
        center.clone().add(axis).sub(normal),
        center.clone().add(axis).add(normal),
        center.clone().sub(axis).add(normal)
    ];
}

function aligned(edge: Vector2, diagonals: boolean): Vector2 {
    const tolerance = edge.length() * .085;
    if (Math.abs(edge.x) < tolerance) {
        return new Vector2(0, edge.y);
    }
    if (Math.abs(edge.y) < tolerance) {
        return new Vector2(edge.x, 0);
    }
    if (diagonals && Math.abs(Math.abs(edge.x) - Math.abs(edge.y)) < tolerance * Math.SQRT2) {
        return new Vector2(Math.sign(edge.x), Math.sign(edge.y)).setLength(edge.length());
    }
    return edge;
}

function computeSpine(path: Vector2[], span: number, snap: boolean): Vector2[] {
    if (!snap) {
        return simplify(path, Math.max(.005, span * .005));
    }
    if (simplify(path, span * .045).length > 2) {
        return simplify(path, Math.max(.012, span * .014));
    }
    const start = path[0];
    const end = path[path.length - 1];
    const mid = start.clone().lerp(end, .5);
    const direction = aligned(end.clone().sub(start), true);
    return [mid.clone().addScaledVector(direction, -.5), mid.clone().addScaledVector(direction, .5)];
}

function computeRibbon(path: Vector2[], span: number, snap: boolean): Vector2[] {
    const spine = computeSpine(path, span, snap);
    if (spine.length > 48) {
        return [];
    }
    const left: Vector2[] = [];
    const right: Vector2[] = [];
    const radius = Math.min(.095, span * .13);
    for (const [index, point] of spine.entries()) {
        const previous = spine[Math.max(0, index - 1)];
        const next = spine[Math.min(index + 1, spine.length - 1)];
        const normal = new Vector2(previous.y - next.y, next.x - previous.x).normalize();
        const width = radius * (1 - .69 * index / (spine.length - 1));
        left.push(point.clone().addScaledVector(normal, width));
        right.push(point.clone().addScaledVector(normal, -width));
    }
    return right.concat(left.reverse());
}

function simplify(path: Vector2[], tolerance: number): Vector2[] {
    const start = path[0];
    const end = path[path.length - 1];
    const edge = end.clone().sub(start);
    const length = edge.lengthSq();
    let split = 0;
    let error = tolerance;
    for (let index = 1; index < path.length - 1; index++) {
        const offset = path[index].clone().sub(start);
        const t = length === 0 ? 0 : Math.max(0, Math.min(1, offset.dot(edge) / length));
        const distance = offset.addScaledVector(edge, -t).length();
        if (distance > error) {
            split = index;
            error = distance;
        }
    }
    if (!split) {
        return [start, end];
    }
    const first = simplify(path.slice(0, split + 1), tolerance);
    return first.slice(0, -1).concat(simplify(path.slice(split), tolerance));
}
