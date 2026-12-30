import { Ray, Vector3 } from 'three';
import { ClayBody, type Point3 } from '../clay.ts';
import { anchor } from '../drawing.ts';
import { drawingLimits, type Creature, type Limb } from '../sketchbook.ts';
import type { Stroke } from '../volume/field.ts';

export interface SculptMotion {
    readonly at: Point3;
    readonly motion: Vector3;
    readonly cut: boolean;
}

export function solidEdit(body: Creature, { at, motion, cut }: SculptMotion) {
    const strokes = body.strokes ?? [];
    const distance = motion.length();
    if (!distance || strokes.length >= drawingLimits.strokes) {
        return;
    }
    const xs = body.outline.map((p) => p.x);
    const ys = body.outline.map((p) => p.y);
    const size = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
    const radius = Math.min(.85, size * .135);
    const centre = new Vector3().copy(anchor(at, body.fullness));
    const travel = motion.clone();
    travel.z /= body.fullness;
    travel.clampLength(0, size * (cut ? 1.5 : 1));
    const axis = travel.clone().normalize();
    // Begin one radius behind the fingertip. The hemisphere reaches the contact at zero travel.
    const from = centre.addScaledVector(axis, -radius);
    const to = from.clone().add(travel);
    if (![...from, ...to].every((v) => Math.abs(v) <= drawingLimits.coordinate)) {
        return;
    }
    const stroke: Stroke = { from: { ...from }, to: { ...to }, radius, cut };
    const next = [...strokes, stroke];
    const shell = new ClayBody(body.outline, 1, next);
    const parts = moveRoots(body.parts, shell, stroke);
    if (!shell.geometry.index?.count || !parts) {
        shell.geometry.dispose();
        return;
    }
    return { drawing: { ...body, strokes: next, parts }, shell };
}

function moveRoots(parts: readonly Limb[], shell: ClayBody, stroke: Stroke) {
    const moved: Limb[] = [];
    const start = new Vector3().copy(stroke.from);
    const axis = new Vector3().copy(stroke.to).sub(start);
    const outside = axis.clone().normalize().multiplyScalar(stroke.cut ? -1 : 1);
    const reach = (stroke.cut ? 0 : axis.length()) + stroke.radius * 2;
    for (const part of parts) {
        const root = part.points[0];
        const offset = new Vector3().copy(root).sub(start);
        const t = Math.max(0, Math.min(1, offset.dot(axis) / axis.lengthSq()));
        if (offset.addScaledVector(axis, -t).length() > stroke.radius * 1.6) {
            moved.push(part);
            continue;
        }
        const contact = attachmentContact(shell, root, { outside, reach, radius: stroke.radius });
        if (!contact || contact.distanceTo(root) > axis.length() + stroke.radius) {
            return;
        }
        const shift = contact.sub(root);
        const points = part.points.map(({ x, y, z }) => ({ x: x + shift.x, y: y + shift.y, z: z + shift.z }));
        if (points.some((p) => Math.max(Math.abs(p.x), Math.abs(p.y), Math.abs(p.z)) > drawingLimits.coordinate)) {
            return;
        }
        moved.push({ ...part, points });
    }
    return moved;
}

interface Projection {
    readonly outside: Vector3;
    readonly reach: number;
    readonly radius: number;
}

function attachmentContact(shell: ClayBody, root: Point3, { outside, reach, radius }: Projection) {
    const origin = new Vector3().copy(root).addScaledVector(outside, reach);
    const near = shell.firstContact(new Ray(origin, outside.clone().negate()));
    // A cut can approach a mark from behind without breaking the far wall.
    const behind = new Vector3().copy(root).addScaledVector(outside, -.5 * radius);
    const far = shell.firstContact(new Ray(behind, outside));
    if (far && far.distanceTo(root) < Math.min(.25 * radius, near?.distanceTo(root) ?? Infinity)) {
        return far;
    }
    return near;
}
