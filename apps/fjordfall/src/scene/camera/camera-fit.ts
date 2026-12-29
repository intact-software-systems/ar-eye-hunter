import { computeTravelSize } from '../../abilities/travel/travel-parts.ts';
import {
    BLOCK_SIZE,
    blockCenter,
    computeSize,
    computeVolume
} from '../../drawing/extrusion.ts';
import type { AnimationClip } from '../../parts/animation/animation.ts';
import { computeChaseOffset, covePitch } from '../../play/travel/compute-chase-offset.ts';
import { nearClip, verticalFovDegrees, type Point } from '../../play/visibility.ts';
import type { Terrain } from '../../terrain/landscapes.ts';
import { coveWaterLevel } from '../../world/cove.ts';
import type { GroundPoint, WorldObject } from '../../world/fjord-world.ts';

export const firstPersonRadius = .2;
export const tangent = Math.tan(verticalFovDegrees * Math.PI / 360);
const coverage = 0.7;

export function cameraBounds(item: WorldObject) {
    const size = computeTravelSize(computeSize(computeVolume(item.sketch)), item);
    return item.turns % 2 ? { width: size.depth, height: size.height, depth: size.width } : size;
}

interface MotionOrigin {
    readonly pivot: readonly number[];
    readonly unit: number;
}

interface MotionBounds {
    readonly min: number[];
    readonly max: number[];
}

interface PreviewBounds {
    readonly width: number;
    readonly height: number;
    readonly depth: number;
    readonly bottom: number;
}

export function computePreviewBounds(item: WorldObject, clips: 'automatic' | 'all' = 'automatic'): PreviewBounds {
    const volume = computeVolume(item.sketch);
    const size = computeTravelSize(computeSize(volume), item);
    const bounds = {
        min: [-size.width / 2, 0, -size.depth / 2],
        max: [size.width / 2, size.height, size.depth / 2]
    };
    const unit = BLOCK_SIZE * (item.scale ?? 1);
    const active = item.parts?.filter((part) => !part.hidden && (clips === 'all' || part.ability === 'Automatic')) ??
        [];
    // Apply individual tracks first. The whole-model pivot moves both those pieces and the mounted art.
    for (const part of active) {
        if (part.whole || !part.blocks.length || !part.clip) {
            continue;
        }
        const piece = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
        for (const block of part.blocks) {
            const center = blockCenter(volume, block);
            for (let i = 0; i < 3; i++) {
                piece.min[i] = Math.min(piece.min[i], (center[i] - .5) * unit);
                piece.max[i] = Math.max(piece.max[i], (center[i] + .5) * unit);
            }
        }
        const motion = computeMotionBounds(piece, part.clip, { pivot: blockCenter(volume, part.pivot), unit });
        for (let i = 0; i < 3; i++) {
            bounds.min[i] = Math.min(bounds.min[i], motion.min[i]);
            bounds.max[i] = Math.max(bounds.max[i], motion.max[i]);
        }
    }
    const whole = active.find((part) => part.whole);
    const { min, max } = whole?.clip
        ? computeMotionBounds(bounds, whole.clip, { pivot: blockCenter(volume, whole.pivot), unit })
        : bounds;
    const width = 2 * Math.max(-min[0], max[0]);
    const depth = 2 * Math.max(-min[2], max[2]);
    const horizontal = item.turns % 2 ? { width: depth, depth: width } : { width, depth };
    return { ...horizontal, height: max[1] - min[1], bottom: min[1] };
}

function computeMotionBounds(
    bounds: MotionBounds,
    clip: AnimationClip,
    { pivot, unit }: MotionOrigin
): MotionBounds {
    const min = bounds.min.slice();
    const max = bounds.max.slice();
    const rotating = pivot.map((_, i) => clip.keys.some((key) => key.rotation[i] !== 0));
    const radial = rotating.map((_, i) => rotating.some((turn, j) => turn && j !== i));
    // Bound the full arc between keys, including unwrapped 360-degree turns.
    const radius = Math.hypot(
        ...pivot.map((value, i) =>
            radial[i] ? Math.max(Math.abs(min[i] - value * unit), Math.abs(max[i] - value * unit)) : 0
        )
    );
    for (let i = 0; i < 3; i++) {
        const origin = pivot[i] * unit;
        const low = radial[i] ? -radius : min[i] - origin;
        const high = radial[i] ? radius : max[i] - origin;
        for (const key of clip.keys) {
            const moved = origin + key.translation[i] * unit;
            min[i] = Math.min(min[i], moved + low * key.scale);
            max[i] = Math.max(max[i], moved + high * key.scale);
        }
    }
    return { min, max };
}

interface Projection {
    readonly yaw: number;
    readonly elevation: number;
    readonly aspect: number;
}

export function computePreviewDistance(bounds: ReturnType<typeof cameraBounds>, projection: Projection) {
    const fit = fitFrame(bounds, projection);
    return Math.max(firstPersonRadius + nearClip, fit.distance * Math.cos(projection.elevation));
}

// Rotate the eight occupied bounds corners into camera space, before the camera backs away.
export function fitFrame(bounds: ReturnType<typeof cameraBounds>, { yaw, elevation, aspect }: Projection) {
    const corners = [];
    let halfHeight = 0;
    let closest = 0;
    for (const x of [-bounds.width / 2, bounds.width / 2]) {
        for (const z of [-bounds.depth / 2, bounds.depth / 2]) {
            const right = (x * Math.cos(yaw) - z * Math.sin(yaw)) / aspect;
            const forward = x * Math.sin(yaw) + z * Math.cos(yaw);
            for (const y of [-bounds.height / 2, bounds.height / 2]) {
                const up = y * Math.cos(elevation) - forward * Math.sin(elevation);
                const depth = forward * Math.cos(elevation) + y * Math.sin(elevation);
                halfHeight = Math.max(halfHeight, Math.abs(right), Math.abs(up));
                closest = Math.max(closest, depth);
                corners.push({ right, up, depth });
            }
        }
    }
    // Perspective magnifies nearer corners. Solve for the projected span and keep every edge on screen.
    let near = closest + nearClip;
    let far = near + halfHeight / (tangent * coverage);
    for (let iteration = 0; iteration < 18; iteration++) {
        const distance = (near + far) / 2;
        let left = 0, right = 0, bottom = 0, top = 0;
        for (const corner of corners) {
            const scale = 1 / ((distance - corner.depth) * tangent);
            left = Math.min(left, corner.right * scale);
            right = Math.max(right, corner.right * scale);
            bottom = Math.min(bottom, corner.up * scale);
            top = Math.max(top, corner.up * scale);
        }
        if (Math.max(right - left, top - bottom) > 2 * coverage || Math.max(right, -left, top, -bottom) > 0.96) {
            near = distance;
        }
        else {
            far = distance;
        }
    }
    return { distance: far, minimum: closest + nearClip, halfHeight: halfHeight / coverage };
}

interface PerspectiveFrame extends Projection {
    readonly cove: boolean;
    readonly floor: number;
    readonly center: GroundPoint;
    readonly zoom: number;
}

// Keep the requested orbit intact when the cove bank forces a steeper angle for this frame.
export function fitPerspective(bounds: ReturnType<typeof cameraBounds>, frame: PerspectiveFrame) {
    const { yaw, elevation, aspect, zoom, center, floor } = frame;
    function distanceAt(angle: number) {
        const fit = fitFrame(bounds, { yaw, elevation: angle, aspect });
        return Math.min(210, fit.minimum + (fit.distance - fit.minimum) * zoom);
    }
    const distance = distanceAt(elevation);
    if (!frame.cove || floor > coveWaterLevel) {
        return { distance, elevation };
    }
    const { x, z } = center;
    const clear = -covePitch({ x, z, yaw, distance, desired: -elevation });
    if (clear === elevation) {
        return { distance, elevation };
    }
    const raised = distanceAt(clear);
    return { distance: raised, elevation: -covePitch({ x, z, yaw, distance: raised, desired: -clear }) };
}

interface FocusPath {
    readonly yaw: number;
    readonly elevation: number;
    readonly zoom: number;
    readonly bounds: ReturnType<typeof cameraBounds> & Point;
    readonly aspect: number;
    readonly terrain: Terrain | undefined;
}

export function* clearFocusYaws(path: FocusPath, illustratedYaw?: number) {
    const { elevation, zoom, bounds, aspect, terrain } = path;
    if (!terrain) {
        yield path.yaw;
        return;
    }
    // Look around a nearby tree before falling back to a steeper view of the ground.
    const yaws = [0, -Math.PI / 3, Math.PI / 3, -2 * Math.PI / 3, 2 * Math.PI / 3, Math.PI]
        .map((turn) => path.yaw + turn);
    if (illustratedYaw !== undefined) {
        // Try angles closer to the illustrated face before showing a thin edge.
        const edge = (yaw: number) => Number(Math.abs(Math.cos(yaw - illustratedYaw)) < Math.SQRT1_2);
        yaws.sort((left, right) => edge(left) - edge(right));
    }
    for (const yaw of yaws) {
        const fit = fitPerspective(bounds, {
            yaw,
            elevation,
            aspect,
            zoom,
            center: bounds,
            cove: false,
            floor: bounds.y - bounds.height / 2
        });
        const distance = fit.distance * Math.cos(elevation);
        const clear = computeChaseOffset({
            origin: bounds,
            yaw,
            distance,
            slope: Math.tan(elevation),
            subject: undefined,
            objects: [],
            continuous: true,
            terrain
        });
        if (clear >= distance) {
            yield yaw;
        }
    }
}
