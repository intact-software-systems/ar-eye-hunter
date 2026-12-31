import * as THREE from 'three';

import {
    AREA,
    GRID_SIZE,
    MAX_DEPTH,
    type Volume
} from '../../drawing/extrusion.ts';
import type { SpatialStroke } from '../../drawing/sculpt/space/spatial-stroke.ts';
import type { VoxelMesh } from '../../scene/voxel-mesh.ts';

export interface CanvasPoint {
    readonly x: number;
    readonly y: number;
}

export interface DrawingPlane {
    readonly start: number;
    readonly backRoom: number;
    readonly plane: THREE.Plane;
    readonly surface?: THREE.Plane;
}

interface PullPlane extends DrawingPlane {
    readonly address: number;
    readonly pullOffset: THREE.Vector3;
}

interface StrokeTarget {
    readonly model: VoxelMesh;
    readonly depth: number;
    readonly mode: SpatialStroke['tool'];
}

export function cellCentre(block: number) {
    return new THREE.Vector3(block % GRID_SIZE, -Math.floor(block % AREA / GRID_SIZE), Math.floor(block / AREA));
}

function cellAt(point: THREE.Vector3, backRoom: number) {
    const x = Math.round(point.x);
    const row = Math.round(-point.y);
    const z = Math.round(point.z) + backRoom;
    if (x < 0 || row < 0 || z < 0 || x >= GRID_SIZE || row >= GRID_SIZE || z >= MAX_DEPTH) {
        return;
    }
    return x + row * GRID_SIZE + z * AREA;
}

// Use grid units throughout. Keep the centre fixed across strokes so the drawing never slides under the pointer.
export class SpatialView {
    readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, .1, 500);
    readonly centre = new THREE.Vector3();
    private readonly ray = new THREE.Raycaster();
    private yaw = -.32;
    private pitch = .18;
    private readonly fittedSize = new THREE.Vector3();
    private aspect = 1;
    private zoom = 1;

    fit(volume: Volume) {
        this.centre.set(
            (volume.minX + volume.maxX) / 2,
            -(volume.minRow + volume.maxRow) / 2,
            (volume.minZ + volume.maxZ) / 2
        );
        this.fittedSize.set(
            volume.maxX - volume.minX + 1,
            volume.maxRow - volume.minRow + 1,
            volume.maxZ - volume.minZ + 1
        );
        this.zoom = 1;
        this.update();
    }

    resize(aspect: number) {
        this.aspect = aspect;
        this.update();
    }

    turn(dx: number, dy: number, scale = 1) {
        this.yaw -= dx * Math.PI;
        this.pitch = THREE.MathUtils.clamp(this.pitch + dy * Math.PI, -1.56, 1.56);
        this.zoom = THREE.MathUtils.clamp(this.zoom * scale, .4, 5);
        this.update();
    }

    private drawingSpan() {
        const { x, y, z } = this.fittedSize;
        const widthScale = Math.max(1, this.aspect);
        const span = Math.max(18, 1.75 * Math.max(x / widthScale, y, z));
        // As the long axis turns upright, restore up to the original square framing.
        const up = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 1);
        const height = Math.abs(up.x) * x + Math.abs(up.y) * y + Math.abs(up.z) * z;
        return Math.max(span, Math.min(1.75 * x, 1.25 * height));
    }

    private update() {
        const camera = this.camera;
        camera.position.setFromSphericalCoords(150, Math.PI / 2 - this.pitch, this.yaw).add(this.centre);
        camera.lookAt(this.centre);
        camera.updateMatrixWorld();
        const half = this.drawingSpan() / (2 * this.zoom);
        camera.right = half * Math.max(1, this.aspect);
        camera.left = -camera.right;
        camera.top = half * Math.max(1, 1 / this.aspect);
        camera.bottom = -camera.top;
        camera.updateProjectionMatrix();
    }

    private aim(point: CanvasPoint) {
        this.ray.setFromCamera(new THREE.Vector2(2 * point.x - 1, 1 - 2 * point.y), this.camera);
        return this.ray;
    }

    start(point: CanvasPoint, { model, depth, mode }: StrokeTarget): DrawingPlane | PullPlane | undefined {
        const ray = this.aim(point);
        const hit = ray.intersectObject(model.mesh, false)[0];
        const normal = ray.ray.direction.clone();
        // When looking at the back, reserve the unused depth behind the model for this stroke.
        const backRoom = normal.z > 0 ? MAX_DEPTH - depth : 0;
        if (hit?.faceIndex == null) {
            if (mode === 'Pull') {
                return;
            }
            const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, this.centre);
            const position = ray.ray.intersectPlane(plane, new THREE.Vector3());
            const start = position ? cellAt(position, backRoom) : undefined;
            return start === undefined ? undefined : { start, plane, backRoom };
        }

        const address = model.faces[Math.floor(hit.faceIndex / 2)];
        const block = Math.floor(address / 6);
        const start = block + backRoom * AREA;
        if (mode === 'Pull') {
            const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, hit.point);
            const pullOffset = cellCentre(block).sub(hit.point);
            return { address, start, plane, backRoom, pullOffset };
        }
        const face = address % 6;
        const axis = Math.floor(face / 2);
        const outward = new THREE.Vector3().setComponent(axis, [-1, 1, 1, -1, -1, 1][face]);
        const origin = cellCentre(block).add(outward);
        if (cellAt(origin, backRoom) === undefined) {
            return;
        }

        const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, origin);
        // At a grazing angle, following the face would stretch a small drag into a long line.
        if (normal.dot(outward) > -.5) {
            return { start, plane, backRoom };
        }
        const surface = new THREE.Plane().setFromNormalAndCoplanarPoint(outward, origin);
        return { start, plane, surface, backRoom };
    }

    project(point: CanvasPoint, guide: DrawingPlane | PullPlane) {
        const { plane, surface, backRoom } = guide;
        const ray = this.aim(point).ray;
        const position = ray.intersectPlane(plane, new THREE.Vector3());
        if (position && 'pullOffset' in guide) {
            position.add(guide.pullOffset);
            // A full-depth model can still grow sideways across its front or back.
            if (Math.abs(ray.direction.z) >= .5) {
                position.z = THREE.MathUtils.clamp(position.z, -backRoom, MAX_DEPTH - 1 - backRoom);
            }
        }
        // Keep the screen-facing stroke outside the model when the tilted plane cuts into it.
        if (position && surface && surface.distanceToPoint(position) < 0) {
            ray.intersectPlane(surface, position);
        }
        return position ? cellAt(position, backRoom) : undefined;
    }
}
