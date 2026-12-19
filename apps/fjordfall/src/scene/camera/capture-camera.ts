import * as THREE from 'three';
import type { WorldObject } from '../../world/fjord-world.ts';
import { direction, type CameraView, type frameBounds } from './camera-framing.ts';
import type { CameraPose } from './camera-poses.ts';

interface CameraSnapshot {
    readonly center: THREE.Vector3;
    readonly bounds?: ReturnType<typeof frameBounds>;
    readonly item?: WorldObject;
    readonly transitioning: boolean;
    readonly mapVisible: boolean;
    readonly view: CameraView | 'Free';
    readonly yaw: number;
    readonly elevation: number;
    readonly distance: number;
    readonly zoom: number;
}

export function captureCamera(camera: CameraSnapshot): CameraPose {
    const center = camera.center.clone();
    if (camera.bounds && camera.item) {
        center.sub(new THREE.Vector3(camera.bounds.x, camera.bounds.y, camera.bounds.z));
    }
    // A named view can keep its screen orientation when forward changes. Only an unfinished
    // transition needs the target angles instead of the actual ones.
    const angles = camera.transitioning && camera.item && camera.view !== 'Free'
        ? direction(camera.view, camera.item)
        : undefined;
    return {
        view: camera.view,
        framing: camera.mapVisible ? 'map' : camera.bounds ? 'object' : 'world',
        x: center.x,
        y: center.y,
        z: center.z,
        yaw: angles?.yaw ?? camera.yaw,
        elevation: angles?.elevation ?? camera.elevation,
        distance: camera.distance,
        zoom: camera.zoom
    };
}
