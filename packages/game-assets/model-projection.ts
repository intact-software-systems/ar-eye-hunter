import type { Camera } from '@babylonjs/core/Cameras/camera.js';
import { Frustum } from '@babylonjs/core/Maths/math.frustum.js';
import type { Plane } from '@babylonjs/core/Maths/math.plane.js';
import { Vector3, type Matrix } from '@babylonjs/core/Maths/math.vector.js';
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode.js';

import type { ResolvedModelQuality } from './model-quality.ts';

export interface ModelProjection {
    readonly planes: Plane[];
    readonly transform: Matrix;
    readonly focalPixels: number;
    readonly quality: ResolvedModelQuality;
    readonly maxTextureSize: number;
}

export function computeModelProjection(
    camera: Camera,
    quality: ResolvedModelQuality,
    maxTextureSize: number
): ModelProjection {
    camera.getViewMatrix();
    const projection = camera.getProjectionMatrix();
    const transform = camera.getTransformationMatrix();
    return {
        planes: Frustum.GetPlanes(transform),
        transform,
        focalPixels: camera.getEngine().getRenderHeight() * camera.viewport.height * projection.m[5] / 2,
        quality,
        maxTextureSize
    };
}

export class ProjectedModelBounds {
    private readonly centre = new Vector3();

    computePixels(parent: TransformNode, heightMetres: number, frame: ModelProjection): number {
        const world = parent.computeWorldMatrix(true);
        const height = heightMetres * Math.hypot(world.m[4], world.m[5], world.m[6]);
        Vector3.TransformCoordinatesFromFloatsToRef(0, heightMetres / 2, 0, world, this.centre);
        // The base-centred art fits a sphere with space for swinging limbs and orbiting parts.
        for (const plane of frame.planes) {
            if (plane.dotCoordinate(this.centre) < -height * 0.75) {
                return 0;
            }
        }
        const { x, y, z } = this.centre;
        const m = frame.transform.m;
        const clipW = x * m[3] + y * m[7] + z * m[11] + m[15];
        return height * frame.focalPixels / Math.max(clipW, 0.001);
    }
}
