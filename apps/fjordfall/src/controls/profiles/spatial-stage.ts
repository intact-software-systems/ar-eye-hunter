import * as THREE from 'three';

import {
    AREA,
    computeVolume,
    MAX_DEPTH,
    type Volume
} from '../../drawing/extrusion.ts';
import { visibleSurface } from '../../drawing/sculpt/block-stroke.ts';
import {
    computeSpatialBlocks,
    resolveSpatialInk,
    type SpatialStroke
} from '../../drawing/sculpt/space/spatial-stroke.ts';
import { createPullPreview } from '../../scene/creations/create-pull-preview.ts';
import { computeCornerMasks } from '../../scene/creations/surface-corners.ts';
import type { FjordScene } from '../../scene/fjord-scene.ts';
import type { SceneStage } from '../../scene/rendering/scene-stage.ts';
import type { WorldObject } from '../../world/fjord-world.ts';
import { cellCentre, SpatialView } from './spatial-view.ts';

export class SpatialStage {
    readonly view: SpatialView;
    private readonly stage: Pick<SceneStage, 'draw' | 'disposed'>;
    private readonly camera: Pick<FjordScene, 'orbit'>;
    private preview?: THREE.Mesh<THREE.BufferGeometry, THREE.MeshLambertMaterial>;
    private readonly fineCurves: boolean;
    private readonly contacts?: Uint8Array;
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
        this.fineCurves = creation?.fineCurves ?? false;
        if (item.surface === 'Smooth') {
            this.contacts = computeCornerMasks(visibleSurface(this.volume, item.parts ?? []));
        }
        this.view.grid.position.y += creation?.travel?.clearance ?? 0;
        creation?.root.add(this.view.grid);
        this.view.grid.updateWorldMatrix(true, false);
    }

    turn(dx: number, dy: number, scale = 1) {
        this.camera.orbit(-dx * Math.PI, dy * Math.PI, 1 / scale);
    }

    trace(path: SpatialStroke) {
        const { item, backRoom = 0 } = path;
        const ink = resolveSpatialInk(path, this.volume);
        if (ink === undefined || !item.sketch.palette[ink - 1]) {
            this.clear();
            return;
        }
        const blocks = computeSpatialBlocks(path, this.volume);
        if (typeof blocks === 'string') {
            this.clear();
            return blocks;
        }

        const material = this.preview?.material ?? new THREE.MeshLambertMaterial({ emissive: 0x164136 });
        material.color.set(item.sketch.palette[ink - 1].colour);
        // Bound the surface work per pointer sample to the largest solid pull.
        if (
            path.tool === 'Pull' && path.pointerType !== undefined && item.surface === 'Smooth' &&
            this.contacts && blocks.size <= MAX_DEPTH ** 3
        ) {
            this.removePreview();
            this.preview = createPullPreview({
                blocks,
                backRoom,
                contacts: this.contacts,
                fineCurves: this.fineCurves,
                volume: this.volume
            }, material);
            this.view.grid.add(this.preview);
        }
        else {
            this.drawBlocks(material, blocks, backRoom);
        }
        this.stage.draw();
    }

    private drawBlocks(material: THREE.MeshLambertMaterial, blocks: ReadonlySet<number>, backRoom: number) {
        const previous = this.preview;
        let preview: THREE.InstancedMesh<THREE.BoxGeometry, THREE.MeshLambertMaterial>;
        if (previous instanceof THREE.InstancedMesh && previous.instanceMatrix.count >= blocks.size) {
            preview = previous;
        }
        else {
            this.removePreview();
            preview = new THREE.InstancedMesh(
                new THREE.BoxGeometry(),
                material,
                THREE.MathUtils.ceilPowerOfTwo(Math.max(64, blocks.size))
            );
            preview.frustumCulled = false;
            this.view.grid.add(preview);
            this.preview = preview;
        }
        const matrix = new THREE.Matrix4();
        preview.count = 0;
        for (const cell of blocks) {
            if (!this.volume.cells[cell - backRoom * AREA]) {
                const position = cellCentre(cell);
                position.z -= backRoom;
                preview.setMatrixAt(preview.count++, matrix.setPosition(position));
            }
        }
        preview.instanceMatrix.clearUpdateRanges();
        preview.instanceMatrix.addUpdateRange(0, preview.count * 16);
        preview.instanceMatrix.needsUpdate = true;
    }

    private removePreview() {
        const mesh = this.preview;
        mesh?.removeFromParent();
        mesh?.geometry.dispose();
        if (mesh instanceof THREE.InstancedMesh) {
            mesh.dispose();
        }
        this.preview = undefined;
    }

    clear() {
        if (!this.preview) {
            return;
        }
        this.preview.material.dispose();
        this.removePreview();
        if (!this.stage.disposed) {
            this.stage.draw();
        }
    }

    dispose() {
        this.view.grid.removeFromParent();
        this.clear();
    }
}
