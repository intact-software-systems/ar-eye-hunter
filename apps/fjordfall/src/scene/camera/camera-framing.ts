import type { BuildCamera } from './build-camera.ts';

import { coveYaw } from '../../play/travel/compute-chase-offset.ts';
import { COVE_GROUND } from '../../world/cove.ts';
import type { WorldObject } from '../../world/fjord-world.ts';
import { cameraBounds, tangent } from './camera-fit.ts';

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

export function matchingView(item: WorldObject, elevation: number, yaw: number) {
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
    readonly center: { x: number; y: number; z: number; };
}

export function followDrawing({ previous, item, floor, previousFloor, companions, bounds, center }: Following) {
    if (bounds) {
        const size = previous === item && floor === previousFloor && !companions?.length
            ? bounds
            : frameBounds(item, floor, companions);
        center.x += size.x - bounds.x;
        center.y += size.y - bounds.y;
        center.z += size.z - bounds.z;
        return size;
    }
}

export function perspectiveView(view: CameraView | 'Free') {
    return view === '3D' || view === 'Free';
}

export function needsViewUpdate(previous: WorldObject, item: WorldObject, view: CameraView | 'Free') {
    return (previous.forward !== item.forward || previous.turns !== item.turns) && !perspectiveView(view);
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
