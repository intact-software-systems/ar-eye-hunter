import * as THREE from 'three';

import type { SceneHit } from '../../drawing/extrusion.ts';
import { coveWaterDepth, coveWaterLevel } from '../../world/cove.ts';
import type { GroundPoint, WorldObject } from '../../world/fjord-world.ts';
import { onGround } from '../../world/geometry/footprint.ts';
import { CreationMesh } from '../creations/creation-mesh.ts';

import type { SceneStage } from '../rendering/scene-stage.ts';
export function castRay(stage: SceneStage, point: GroundPoint) {
    const rect = stage.renderer.domElement.getBoundingClientRect();
    const ray = new THREE.Raycaster();
    ray.setFromCamera(
        new THREE.Vector2((point.x - rect.left) / rect.width * 2 - 1, 1 - (point.z - rect.top) / rect.height * 2),
        stage.lens
    );
    return ray;
}
export function inRectangle(stage: SceneStage, rect: DOMRect) {
    const canvas = stage.renderer.domElement.getBoundingClientRect();
    const ids: string[] = [];
    for (const [id, entry] of stage.objects) {
        const center = entry.drawingBounds().getCenter(new THREE.Vector3()).project(stage.lens);
        const x = canvas.left + (center.x + 1) * canvas.width / 2;
        const y = canvas.top + (1 - center.y) * canvas.height / 2;
        if (Math.abs(center.z) <= 1 && x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) {
            ids.push(id);
        }
    }
    return ids;
}
interface Placement {
    readonly pending: WorldObject;
    readonly grid: boolean;
}
export function placement(stage: SceneStage, point: GroundPoint, { pending, grid }: Placement) {
    stage.build.releaseFrame();
    const ray = castRay(stage, point);
    const owners = new Map<THREE.Object3D, CreationMesh>();
    for (const entry of stage.objects.values()) {
        if (entry.item.id === pending.id || (pending.group && entry.item.group === pending.group)) {
            continue;
        }
        for (const { surface } of entry.pieces) {
            owners.set(surface.mesh, entry);
        }
    }
    const hit = ray.intersectObjects([...owners.keys()], false)[0];
    const ground = hit ? { x: hit.point.x, z: hit.point.z } : groundPoint(stage, point);
    if (!ground) {
        return;
    }
    const unit = grid ? 1 : 10;
    const x = Math.round(ground.x * unit) / unit, z = Math.round(ground.z * unit) / unit;
    if (!hit) {
        return { ...pending, x, z };
    }
    const level = stage.surface({ x, z });
    const top = owners.get(hit.object)!.drawingBounds().max.y;
    return { ...pending, x, z, height: Math.min(64, Math.max(0, Math.round((top - level) * 1000) / 1000)) };
}
export function groundPoint(stage: SceneStage, point: GroundPoint): GroundPoint | undefined {
    if (stage.chunks) {
        const hit = castRay(stage, point).intersectObjects(stage.chunks.children)[0];
        if (hit) {
            return { x: hit.point.x, z: hit.point.z };
        }
    }
    const { ray } = castRay(stage, point);
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0));
    const hit = ray.intersectPlane(plane, new THREE.Vector3());
    // A visible bank or bridge wins over the lower channel behind it.
    if (!stage.terrain && hit && !onGround({ x: hit.x, z: hit.z, width: 0, depth: 0, yaw: 0 })) {
        plane.constant = -coveWaterLevel;
        const water = ray.intersectPlane(plane, new THREE.Vector3());
        if (water && coveWaterDepth(water, 0, 0)) {
            hit.copy(water);
        }
    }
    if (hit) {
        return { x: Math.round(hit.x * 10) / 10, z: Math.round(hit.z * 10) / 10 };
    }
}
export function pick(stage: SceneStage, point: GroundPoint): SceneHit | undefined {
    return pickSurface(castRay(stage, point), stage.objects);
}
export function pickSurface(
    ray: THREE.Raycaster,
    objects: Iterable<readonly [string, CreationMesh]>
): SceneHit | undefined {
    let distance = Infinity;
    let result: SceneHit | undefined;
    for (const [id, entry] of objects) {
        for (const { surface } of entry.pieces) {
            const hit = ray.intersectObject(surface.mesh, false)[0];
            if (!hit || hit.faceIndex == null || hit.distance >= distance) {
                continue;
            }
            distance = hit.distance;
            const code = surface.faces[Math.floor(hit.faceIndex / 2)];
            result = { id, block: Math.floor(code / 6), face: code % 6 };
        }
    }
    return result;
}
