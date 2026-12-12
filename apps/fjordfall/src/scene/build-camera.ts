import * as THREE from 'three';

import { computeSize, computeVolume } from '../drawing/extrusion.ts';
import { verticalFovDegrees } from '../play/nearest-interaction.ts';
import { COVE_GROUND } from '../world/cove.ts';
import type { WorldObject } from '../world/fjord-world.ts';

export class BuildCamera {
    readonly camera: THREE.PerspectiveCamera;
    private readonly center = new THREE.Vector3(0, 0, 3);
    private yaw = 0;
    private elevation = 0.63;
    private distance = 15;
    private mapVisible = false;

    constructor(camera: THREE.PerspectiveCamera) {
        this.camera = camera;
    }
    resize() {
        if (this.mapVisible) {
            this.focus(undefined);
        }
    }
    pan(dx: number, dy: number, height: number) {
        const scale = 2 * this.distance * Math.tan(verticalFovDegrees * Math.PI / 360) / height;
        const right = -dx * scale;
        const back = -dy * scale / Math.sin(this.elevation);
        this.center.x += right * Math.cos(this.yaw) + back * Math.sin(this.yaw);
        this.center.z += back * Math.cos(this.yaw) - right * Math.sin(this.yaw);
        this.mapVisible = false;
    }
    focus(item: WorldObject | undefined) {
        if (item) {
            const { width, height, depth } = computeSize(computeVolume(item.sketch));
            this.center.set(item.x, height / 2, item.z);
            this.yaw = 0.48 + item.turns * Math.PI / 2;
            this.elevation = 0.33;
            this.distance = Math.max(1.3, Math.max(width, depth, height) * 1.75 / Math.min(this.camera.aspect, 1));
        }
        else {
            const [near, , far] = COVE_GROUND;
            const halfLength = (near.maxZ - far.minZ) / 2;
            const halfWidth = (near.maxX - near.minX) / 2;
            this.center.set(0, 0, near.maxZ - halfLength);
            this.yaw = 0;
            this.elevation = 1.43;
            const visibleRadius = Math.max(halfLength, halfWidth / this.camera.aspect);
            this.distance = halfLength * Math.cos(this.elevation) +
                visibleRadius * 1.14 / Math.tan(verticalFovDegrees * Math.PI / 360);
        }
        this.orbit(0, 0, 1);
        this.mapVisible = !item;
    }
    orbit(horizontal: number, vertical: number, zoom: number) {
        if (horizontal || vertical || zoom !== 1) {
            this.mapVisible = false;
        }
        this.elevation = THREE.MathUtils.clamp(this.elevation + vertical, 0.07, 1.53);
        this.yaw += horizontal;
        this.distance = THREE.MathUtils.clamp(this.distance * zoom, 0.3, 210);
        this.camera.position.setFromSphericalCoords(this.distance, Math.PI / 2 - this.elevation, this.yaw).add(
            this.center
        );
        this.camera.lookAt(this.center);
    }
}
