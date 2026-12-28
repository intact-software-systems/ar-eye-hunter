import { OrthographicCamera, Vector3, type Camera, type PerspectiveCamera } from 'three';

import { coveYaw } from '../../play/travel/compute-chase-offset.ts';
import type { Point } from '../../play/visibility.ts';
import type { Terrain } from '../../terrain/landscapes.ts';
import { COVE_GROUND } from '../../world/cove.ts';
import type { WorldObject } from '../../world/fjord-world.ts';
import type { BuildCamera } from './build-camera.ts';
import {
    cameraBounds,
    clearFocusYaws,
    tangent
} from './camera-fit.ts';

export const cameraViews = [
    '3D',
    'Front',
    'Right',
    'Back',
    'Left',
    'Top',
    'Bottom',
    'Front top right',
    'Front top left',
    'Back top right',
    'Back top left',
    'Front bottom right',
    'Front bottom left',
    'Back bottom right',
    'Back bottom left'
] as const;
export type CameraView = typeof cameraViews[number];

export const quarter = Math.PI / 2;

interface ObjectFocus {
    readonly item: WorldObject;
    readonly placement: boolean;
    readonly cove: boolean;
    readonly terrain: Terrain | undefined;
    readonly companions: BuildCamera.Workspace['companions'];
    readonly bounds: ReturnType<typeof frameBounds>;
    readonly aspect: number;
}

export function computeObjectFocus({ item, placement, cove, terrain, companions, bounds, aspect }: ObjectFocus) {
    const angle = direction('3D', item, cove);
    const initial = placement
        ? {
            yaw: angle.yaw,
            elevation: angle.elevation + .35,
            zoom: companions?.length ? 1.2 : item.swim ? 1.55 : 2.5,
            view: 'Free' as const
        }
        : { ...angle, zoom: 1, view: '3D' as const };
    const illustratedYaw = item.turns * quarter;
    const { value: yaw } = clearFocusYaws({ ...initial, bounds, aspect, terrain }, illustratedYaw).next();
    return yaw === undefined ? { ...initial, elevation: initial.elevation + .55 } : { ...initial, yaw };
}

export function signedTurn(angle: number) {
    return Math.atan2(Math.sin(angle), Math.cos(angle));
}

export function direction(view: CameraView, item: WorldObject, cove = false) {
    const illustrated = item.turns * quarter;
    if (view === '3D') {
        return { yaw: cove && item.swim ? coveYaw(item.z) : illustrated + 0.48, elevation: 0.33 };
    }
    const front = illustrated + item.forward * quarter + Math.PI;
    const right = view.toLowerCase().includes('right') ? 1 : view.toLowerCase().includes('left') ? -1 : 0;
    const back = view.startsWith('Back') ? -1 : view.startsWith('Front') ? 1 : 0;
    const up = view.toLowerCase().includes('top') ? 1 : view.toLowerCase().includes('bottom') ? -1 : 0;
    return { yaw: front + Math.atan2(right, back), elevation: Math.atan2(up, Math.hypot(right, back)) };
}

export function frameBounds(anchor: WorldObject, floor: number, companions: BuildCamera.Workspace['companions']) {
    const size = cameraBounds(anchor);
    if (!companions?.length) {
        return { ...size, x: anchor.x, y: floor + size.height / 2, z: anchor.z };
    }
    let left = anchor.x - size.width / 2, right = anchor.x + size.width / 2;
    let near = anchor.z - size.depth / 2, far = anchor.z + size.depth / 2;
    let bottom = floor, top = floor + size.height;
    for (const member of companions) {
        const { item } = member;
        const box = cameraBounds(item);
        left = Math.min(left, item.x - box.width / 2);
        right = Math.max(right, item.x + box.width / 2);
        near = Math.min(near, item.z - box.depth / 2);
        far = Math.max(far, item.z + box.depth / 2);
        bottom = Math.min(bottom, member.floor);
        top = Math.max(top, member.floor + box.height);
    }
    return {
        x: (left + right) / 2,
        y: (bottom + top) / 2,
        z: (near + far) / 2,
        width: right - left,
        height: top - bottom,
        depth: far - near
    };
}

function matchingView(item: WorldObject, elevation: number, yaw: number) {
    return cameraViews.find((name) => {
        const face = direction(name, item);
        return face.elevation === elevation && Math.abs(signedTurn(face.yaw - yaw)) < 1e-8;
    });
}

interface Following {
    readonly previous: WorldObject;
    readonly item: WorldObject;
    readonly floor: number;
    readonly previousFloor: number;
    readonly companions: BuildCamera.Workspace['companions'];
    readonly bounds: ReturnType<typeof frameBounds> | undefined;
    readonly center: Point;
    readonly fixed: boolean;
    readonly placementLens: Camera | undefined;
    readonly elevation: number;
    readonly yaw: number;
    readonly view: CameraView | 'Free';
}

interface DrawingFrame {
    readonly bounds: ReturnType<typeof frameBounds> | undefined;
    readonly center: Point;
    readonly view: CameraView | 'Free';
    readonly poseChanged: boolean;
}

export function computeDrawingFrame(frame: Following): DrawingFrame {
    const { previous, item, floor, previousFloor, companions, bounds, center, fixed, view } = frame;
    // A placement tap fixes the ground under the pointer. Recenter only if a later
    // adjustment would take the spot out of sight, preserving the angle and zoom.
    const moved = previous.x !== item.x || previous.z !== item.z || previousFloor !== floor;
    if (frame.placementLens && moved && (fixed || !bounds)) {
        const spot = new Vector3(item.x, floor, item.z).project(frame.placementLens);
        if (Math.max(Math.abs(spot.x), Math.abs(spot.y), Math.abs(spot.z)) > 1) {
            const next = bounds && frameBounds(item, floor, companions);
            return {
                bounds: next,
                center: next ?? { x: item.x, y: floor, z: item.z },
                view,
                poseChanged: true
            };
        }
    }
    if (!bounds || (previous === item && floor === previousFloor && !companions?.length)) {
        return { bounds, center, view, poseChanged: false };
    }
    // An overhead lens needs the new dimensions for zoom, but the ground must stay under the finger.
    const size = frameBounds(item, floor, companions);
    const turned = previous.forward !== item.forward || previous.turns !== item.turns;
    const relabel = turned && !perspectiveView(view);
    return {
        bounds: size,
        center: fixed ? center : {
            x: center.x + (size.x - bounds.x),
            y: center.y + (size.y - bounds.y),
            z: center.z + (size.z - bounds.z)
        },
        view: relabel ? matchingView(item, frame.elevation, frame.yaw) ?? view : view,
        poseChanged: relabel || (fixed && previous !== item)
    };
}

interface Pan {
    readonly dx: number;
    readonly dy: number;
    readonly height: number;
    readonly camera: PerspectiveCamera | OrthographicCamera;
    readonly mode: BuildCamera.Workspace['mode'];
    readonly distance: number;
    readonly elevation: number;
    readonly yaw: number;
}

export function computePan({ dx, dy, height, camera, mode, distance, elevation, yaw }: Pan) {
    const parallel = camera instanceof OrthographicCamera;
    const halfHeight = parallel ? camera.top : distance * tangent;
    const scale = 2 * halfHeight / height;
    const right = -dx * scale;
    if (mode === 'Build' && !parallel) {
        const back = -dy * scale / Math.sin(elevation);
        return new Vector3(
            right * Math.cos(yaw) + back * Math.sin(yaw),
            0,
            back * Math.cos(yaw) - right * Math.sin(yaw)
        );
    }
    return new Vector3(right, dy * scale, 0).applyQuaternion(camera.quaternion);
}

export function perspectiveView(view: CameraView | 'Free') {
    return view === '3D' || view === 'Free';
}

export function overview(aspect: number, placement: WorldObject | undefined, floor: number) {
    const [near, , far] = COVE_GROUND;
    const halfLength = (near.maxZ - far.minZ) / 2;
    const halfWidth = (near.maxX - near.minX) / 2;
    const elevation = 1.43;
    const visibleRadius = Math.max(halfLength, halfWidth / aspect);
    return {
        x: placement?.x ?? 0,
        y: placement ? floor : 0,
        z: placement?.z ?? near.maxZ - halfLength,
        elevation,
        distance: halfLength * Math.cos(elevation) + visibleRadius * 1.14 / tangent
    };
}
