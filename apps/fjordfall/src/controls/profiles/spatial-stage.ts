import * as THREE from 'three';

import { AREA, computeVolume, type Volume } from '../../drawing/extrusion.ts';
import {
    computeSpatialBlocks,
    resolveSpatialInk,
    type SpatialStroke
} from '../../drawing/sculpt/space/spatial-stroke.ts';
import type { FjordScene } from '../../scene/fjord-scene.ts';
import type { SceneStage } from '../../scene/rendering/scene-stage.ts';
import type { WorldObject } from '../../world/fjord-world.ts';
import { cellCentre, SpatialView } from './spatial-view.ts';

export class SpatialStage {
    readonly view: SpatialView;
    private readonly stage: Pick<SceneStage, 'draw' | 'disposed'>;
    private readonly camera: Pick<FjordScene, 'orbit'>;
    private preview?: THREE.InstancedMesh<THREE.BoxGeometry, THREE.MeshLambertMaterial>;
    private readonly volume: Volume;

    constructor(
        stage: Pick<SceneStage, 'objects' | 'lens' | 'draw' | 'disposed'>,
        item: WorldObject,
        camera: Pick<FjordScene, 'orbit'>
    ) {
        this.stage = stage;
        this.camera = camera;
        this.volume = computeVolume(item.sketch);
        this.view = new SpatialView(stage, this.volume);
        const creation = stage.objects.get(item.id);
        this.view.grid.position.y += creation?.travel?.clearance ?? 0;
        creation?.root.add(this.view.grid);
        this.view.grid.updateWorldMatrix(true, false);
    }

    turn(dx: number, dy: number, scale = 1) {
        this.camera.orbit(-dx * Math.PI, dy * Math.PI, 1 / scale);
    }

    private reserve(count: number) {
        const previous = this.preview;
        if (previous && previous.instanceMatrix.count >= count) {
            return previous;
        }
        previous?.removeFromParent();
        previous?.dispose();
        const mesh = new THREE.InstancedMesh(
            previous?.geometry ?? new THREE.BoxGeometry(1, 1, 1),
            previous?.material ?? new THREE.MeshLambertMaterial({ emissive: 0x164136 }),
            THREE.MathUtils.ceilPowerOfTwo(Math.max(64, count))
        );
        mesh.frustumCulled = false;
        this.view.grid.add(mesh);
        this.preview = mesh;
        return mesh;
    }

    trace(path: SpatialStroke) {
        const { item, backRoom = 0 } = path;
        const ink = resolveSpatialInk(path, this.volume);
        if (ink === undefined) {
            return;
        }
        const blocks = computeSpatialBlocks(path, this.volume);
        if (typeof blocks === 'string') {
            this.clear();
            return blocks;
        }
        const matrix = new THREE.Matrix4();
        const preview = this.reserve(blocks.size);
        preview.material.color.set(item.sketch.palette[ink - 1].colour);
        preview.count = 0;
        for (const cell of blocks) {
            const block = cell - backRoom * AREA;
            if (!this.volume.cells[block]) {
                const position = cellCentre(cell);
                position.z -= backRoom;
                preview.setMatrixAt(preview.count++, matrix.setPosition(position));
            }
        }
        preview.instanceMatrix.clearUpdateRanges();
        preview.instanceMatrix.addUpdateRange(0, preview.count * 16);
        preview.instanceMatrix.needsUpdate = true;
        this.stage.draw();
    }

    clear() {
        if (this.preview?.count && !this.stage.disposed) {
            this.preview.count = 0;
            this.stage.draw();
        }
    }

    dispose() {
        this.view.grid.removeFromParent();
        this.preview?.geometry.dispose();
        this.preview?.material.dispose();
        this.preview?.dispose();
        this.clear();
    }
}
