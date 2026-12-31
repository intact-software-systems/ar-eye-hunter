import * as THREE from 'three';

import { AREA, BLOCK_SIZE, computeVolume, MAX_DEPTH, type Volume } from '../../drawing/extrusion.ts';
import { visibleSurface } from '../../drawing/sculpt/block-stroke.ts';
import {
    computeSpatialBlocks,
    resolveSpatialInk,
    type SpatialStroke
} from '../../drawing/sculpt/space/spatial-stroke.ts';
import { createVoxelMesh, SurfaceAtlas, type VoxelMesh } from '../../scene/voxel-mesh.ts';
import type { WorldObject } from '../../world/fjord-world.ts';
import { cellCentre, SpatialView } from './spatial-view.ts';

export class SpatialStage {
    readonly view = new SpatialView();
    private readonly renderer: THREE.WebGLRenderer;
    private readonly scene = new THREE.Scene();
    private readonly atlas = new SurfaceAtlas();
    private readonly preview = new THREE.InstancedMesh(
        new THREE.BoxGeometry(1, 1, 1),
        new THREE.MeshLambertMaterial({ emissive: 0x164136 }),
        AREA * MAX_DEPTH
    );
    private volume: Volume;
    model: VoxelMesh;

    constructor(canvas: HTMLCanvasElement, item: WorldObject, level: number) {
        this.renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: level > 0 });
        this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, level > 0 ? 2 : 1));
        this.preview.count = 0;
        this.preview.frustumCulled = false;
        const sun = new THREE.DirectionalLight(0xfff6de, 2.2);
        sun.position.set(-4, 7, 5);
        this.scene.add(sun, new THREE.HemisphereLight(0xecfaff, 0x91b0cd, 1.95), this.preview);
        this.volume = computeVolume(item.sketch);
        this.model = this.build(item);
        this.view.fit(this.volume);
        this.resize();
    }

    private build(item: WorldObject) {
        const volume = visibleSurface(this.volume, item.parts ?? []);
        const model = createVoxelMesh(volume, this.atlas.material, item);
        model.mesh.scale.setScalar(1 / BLOCK_SIZE);
        model.mesh.position.set((volume.minX + volume.maxX) / 2, -volume.maxRow - .5, (volume.minZ + volume.maxZ) / 2);
        this.scene.add(model.mesh);
        return model;
    }

    replace(item: WorldObject, shift: number) {
        this.view.centre.z += shift;
        this.view.turn(0, 0);
        this.preview.count = 0;
        this.scene.remove(this.model.mesh);
        this.model.mesh.geometry.dispose();
        this.volume = computeVolume(item.sketch);
        this.model = this.build(item);
        this.render();
    }

    trace(path: SpatialStroke) {
        const { item, backRoom = 0 } = path;
        const ink = resolveSpatialInk(path, this.volume);
        if (ink === undefined) {
            return;
        }
        const matrix = new THREE.Matrix4();
        this.preview.material.color.set(item.sketch.palette[ink - 1].colour);
        this.preview.count = 0;
        const blocks = computeSpatialBlocks(path, this.volume);
        if (typeof blocks === 'string') {
            this.clear();
            return blocks;
        }
        for (const cell of blocks) {
            const block = cell - backRoom * AREA;
            if (!this.volume.cells[block]) {
                const position = cellCentre(cell);
                position.z -= backRoom;
                this.preview.setMatrixAt(this.preview.count++, matrix.setPosition(position));
            }
        }
        this.preview.instanceMatrix.clearUpdateRanges();
        this.preview.instanceMatrix.addUpdateRange(0, this.preview.count * 16);
        this.preview.instanceMatrix.needsUpdate = true;
        this.render();
    }

    clear() {
        this.preview.count = 0;
        this.render();
    }

    fit() {
        this.view.fit(this.volume);
        this.render();
    }

    resize() {
        const { clientWidth, clientHeight } = this.renderer.domElement;
        if (clientWidth && clientHeight) {
            this.renderer.setSize(clientWidth, clientHeight, false);
            this.view.resize(clientWidth / clientHeight);
            this.render();
        }
    }

    render() {
        this.renderer.render(this.scene, this.view.camera);
    }

    dispose() {
        this.model.mesh.geometry.dispose();
        this.preview.geometry.dispose();
        this.preview.material.dispose();
        this.preview.dispose();
        this.atlas.material.dispose();
        this.atlas.map.dispose();
        this.renderer.dispose();
    }
}
