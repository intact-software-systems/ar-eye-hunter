import * as THREE from 'three';
import { clone } from 'three/addons/utils/SkeletonUtils.js';

import type { LayoutPlacement } from '../../packages/game-assets/layout.ts';

import { InspectedModel, readStudioModel } from './inspected-model.ts';
import type { StudioLayout } from './vite.config.ts';

export class InspectedLayout {
    readonly root = new THREE.Group();
    readonly instances = new THREE.Group();
    readonly bounds = new THREE.Box3();
    private readonly axes = new THREE.AxesHelper(1);
    private readonly highlight = new THREE.BoxHelper(this.instances, 0x75e4ce);
    private readonly sources = new Map<string, InspectedModel>();

    constructor() {
        this.root.add(this.instances, this.axes, this.highlight);
    }

    async load(layout: StudioLayout) {
        for (const placement of layout.placements) {
            let source = this.sources.get(placement.model);
            if (!source) {
                source = await readStudioModel(layout.game, layout.files[placement.model], []);
                this.sources.set(placement.model, source);
            }
            this.instances.add(createLayoutInstance(placement, source.model.scene));
        }
        this.bounds.setFromObject(this.instances, true);
    }

    select(index: number) {
        this.highlight.setFromObject(this.instances.children[index]);
    }

    dispose() {
        this.root.removeFromParent();
        this.axes.dispose();
        this.highlight.dispose();
        this.instances.traverse((node) => {
            if (node instanceof THREE.SkinnedMesh) {
                node.skeleton.dispose();
            }
        });
        for (const source of this.sources.values()) {
            source.dispose();
        }
    }
}

function createLayoutInstance(placement: LayoutPlacement, source: THREE.Object3D) {
    const anchor = new THREE.Group();
    anchor.name = placement.anchor;
    anchor.position.fromArray(placement.translation);
    anchor.rotation.y = placement.yaw;
    anchor.scale.setScalar(placement.scale);
    // The Babylon loader mirrors local X. Our layout camera convention mirrors Z instead.
    const facing = new THREE.Group();
    facing.rotation.y = Math.PI;
    facing.add(clone(source));
    anchor.add(facing);
    return anchor;
}
