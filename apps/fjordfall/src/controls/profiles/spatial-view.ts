import * as THREE from 'three';

import {
    AREA,
    BLOCK_SIZE,
    blockCenter,
    GRID_SIZE,
    MAX_DEPTH,
    type Volume
} from '../../drawing/extrusion.ts';
import type { PullShape } from '../../drawing/sculpt/space/spatial-stroke.ts';
import { pickSurface } from '../../scene/editing/scene-picking.ts';
import type { SceneStage } from '../../scene/rendering/scene-stage.ts';
import type { WorldObject } from '../../world/fjord-world.ts';

export interface CanvasPoint {
    readonly x: number;
    readonly y: number;
}
export interface CanvasPointer extends CanvasPoint {
    readonly clientX: number;
    readonly clientY: number;
    readonly pointerType: string;
    readonly rect: DOMRect;
}

interface CanvasMotion {
    readonly dx: number;
    readonly dy: number;
    readonly scale: number;
}

// Sample only at contact. Equal-distance hits prefer screen right, then clockwise.
export function resolveGrab<T>(
    point: CanvasPoint | CanvasPointer,
    pick: (candidate: CanvasPoint) => T | undefined
): T | undefined {
    const exact = pick(point);
    if (exact !== undefined || !('pointerType' in point) || point.pointerType !== 'touch') {
        return exact;
    }
    for (const radius of [3, 5, 7]) {
        const count = radius === 7 ? 16 : 8;
        for (let i = 0; i < count; i++) {
            const angle = i * 2 * Math.PI / count;
            const x = point.x + Math.cos(angle) * radius / point.rect.width;
            const y = point.y + Math.sin(angle) * radius / point.rect.height;
            if (x >= 0 && x <= 1 && y >= 0 && y <= 1) {
                const hit = pick({ x, y });
                if (hit !== undefined) {
                    return hit;
                }
            }
        }
    }
}

export function computeCanvasMotion(
    previous: CanvasPointer,
    point: CanvasPointer,
    other: CanvasPointer | undefined
): CanvasMotion | undefined {
    const dx = point.x - previous.x;
    const dy = point.y - previous.y;
    if (!other) {
        return dx || dy ? { dx, dy, scale: 1 } : undefined;
    }
    const distance = (p: CanvasPointer) => Math.hypot(other.clientX - p.clientX, other.clientY - p.clientY);
    const scale = distance(point) / distance(previous);
    if (Number.isFinite(scale) && scale > 0) {
        return { dx: dx / 2, dy: dy / 2, scale };
    }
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

export class SpatialView {
    private readonly stage: Pick<SceneStage, 'objects' | 'lens'>;
    readonly grid = new THREE.Group();
    private readonly centre = new THREE.Vector3();
    private readonly ray = new THREE.Raycaster();

    constructor(stage: Pick<SceneStage, 'objects' | 'lens'>, volume: Volume) {
        this.stage = stage;
        this.grid.position.fromArray(blockCenter(volume, 0)).multiplyScalar(BLOCK_SIZE);
        this.grid.scale.setScalar(BLOCK_SIZE);
        this.centre.set(
            (volume.minX + volume.maxX) / 2,
            -(volume.minRow + volume.maxRow) / 2,
            (volume.minZ + volume.maxZ) / 2
        );
    }

    private aim(point: CanvasPoint) {
        this.ray.setFromCamera(new THREE.Vector2(2 * point.x - 1, 1 - 2 * point.y), this.stage.lens);
        return this.ray;
    }

    // Map a workshop ray to the original grid, including the model's scale, turn and origin.
    private gridRay(ray: THREE.Ray) {
        return ray.applyMatrix4(this.grid.matrixWorld.clone().invert());
    }

    step() {
        const middle = this.grid.localToWorld(this.centre.clone());
        const unit = this.grid.getWorldScale(new THREE.Vector3()).x;
        const camera = this.stage.lens;
        const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
        const up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
        const centre = middle.clone().project(camera);
        return {
            x: (middle.clone().addScaledVector(right, unit).project(camera).x - centre.x) / 2,
            y: (middle.addScaledVector(up, unit).project(camera).y - centre.y) / 2
        };
    }

    start(
        point: CanvasPoint | CanvasPointer,
        depth: number,
        mode: 'Pencil' | 'Brush' | PullShape
    ): DrawingPlane | PullPlane | undefined {
        const pulling = mode !== 'Pencil' && mode !== 'Brush';
        const pick = (candidate: CanvasPoint) => pickSurface(this.aim(candidate), this.stage.objects);
        const hit = pulling ? resolveGrab(point, pick) : pick(point);
        // The unadjusted finger ray anchors pullOffset, even when a neighbouring ray found the block.
        const ray = this.gridRay(this.aim(point).ray);
        const normal = ray.direction.clone();
        // When looking at the back, reserve the unused depth behind the model for this stroke.
        const backRoom = normal.z > 0 ? MAX_DEPTH - depth : 0;
        if (!hit) {
            if (pulling) {
                return;
            }
            const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, this.centre);
            const position = ray.intersectPlane(plane, new THREE.Vector3());
            const start = position ? cellAt(position, backRoom) : undefined;
            return start === undefined ? undefined : { start, plane, backRoom };
        }

        const { block, face } = hit;
        const axis = Math.floor(face / 2);
        const outward = new THREE.Vector3().setComponent(axis, [-1, 1, 1, -1, -1, 1][face]);
        const start = block + backRoom * AREA;
        const origin = cellCentre(block);
        if (!pulling) {
            origin.add(outward);
        }
        if (cellAt(origin, backRoom) === undefined) {
            return;
        }

        const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, origin);
        // At a grazing angle, following the face would stretch a small drag into a long line.
        const followFace = !pulling || (mode === 'Curl' && 'pointerType' in point);
        const surface = followFace && normal.dot(outward) <= -.5
            ? new THREE.Plane().setFromNormalAndCoplanarPoint(outward, origin)
            : undefined;
        if (pulling) {
            const pullOffset = origin.sub(ray.intersectPlane(plane, new THREE.Vector3())!);
            return { address: block * 6 + face, start, plane, surface, backRoom, pullOffset };
        }
        return { start, plane, surface, backRoom };
    }

    project(point: CanvasPoint, guide: DrawingPlane | PullPlane) {
        const { plane, surface, backRoom } = guide;
        const ray = this.gridRay(this.aim(point).ray);
        const position = ray.intersectPlane(plane, new THREE.Vector3());
        if (!position) {
            return;
        }
        if ('pullOffset' in guide) {
            position.add(guide.pullOffset);
            ray.origin.add(guide.pullOffset);
        }
        // Keep the screen-facing stroke outside the model when the tilted plane cuts into it.
        if (surface && surface.distanceToPoint(position) < 0 && !ray.intersectPlane(surface, position)) {
            return;
        }
        // A full-depth model can still grow sideways across its front or back.
        if ('pullOffset' in guide && Math.abs(ray.direction.z) >= .5) {
            position.z = THREE.MathUtils.clamp(position.z, -backRoom, MAX_DEPTH - 1 - backRoom);
        }
        return cellAt(position, backRoom);
    }
}

// Camera yaw is relative to the chosen front. Shape patches use the original drawing columns.
export function toDrawingColumns(item: WorldObject, cameraYaw: number, sideways: number) {
    const yaw = cameraYaw + item.forward * Math.PI / 2 + Math.PI - (item.headingOffset ?? 0);
    return Math.cos(yaw) < -1e-6 ? -sideways : sideways;
}
