import * as THREE from 'three';
import { clone } from 'three/addons/utils/SkeletonUtils.js';

import type { LayoutAnchor } from '../../packages/game-assets/layout.ts';

import { InspectedModel, readStudioModel } from './inspected-model.ts';
import type { StudioLayout } from './vite.config.ts';

export class InspectedLayout {
    readonly asset: StudioLayout;
    readonly root = new THREE.Group();
    readonly models = new THREE.Group();
    readonly markers = new THREE.Group();
    readonly bounds = new THREE.Box3();
    private readonly axes = new THREE.AxesHelper(1);
    private readonly highlight = new THREE.BoxHelper(this.models, 0x75e4ce);
    private readonly sources = new Map<string, InspectedModel>();
    private readonly anchors = new Map<string, THREE.Group>();
    private readonly arrow = createFacingArrow();
    private readonly amber = new THREE.MeshBasicMaterial({ color: 0xffaf70, side: THREE.DoubleSide, depthTest: false });
    private readonly disc = new THREE.RingGeometry(.32, .43, 32);

    constructor(asset: StudioLayout) {
        this.asset = asset;
        this.root.add(this.models, this.markers, this.axes, this.highlight);
    }

    async load() {
        for (const placement of this.asset.placements) {
            let source = this.sources.get(placement.model);
            if (!source) {
                source = await readStudioModel(this.asset.game, this.asset.files[placement.model], []);
                this.sources.set(placement.model, source);
            }
            const anchor = this.addAnchor(placement, this.models);
            // The Babylon loader mirrors local X. Our layout camera convention mirrors Z instead.
            const facing = new THREE.Group();
            facing.rotation.y = Math.PI;
            facing.add(clone(source.model.scene));
            anchor.add(facing);
        }
        this.bounds.setFromObject(this.models, true);
        const span = this.asset.referenceSpanMetres;
        if (span !== undefined) {
            const half = span / 2;
            this.bounds.expandByPoint(new THREE.Vector3(-half, 0, -half));
            this.bounds.expandByPoint(new THREE.Vector3(half, 0, half));
            this.axes.scale.setScalar(span / 18);
        }
        const length = (span ?? this.bounds.getSize(new THREE.Vector3()).length()) / 15;
        for (const spawn of this.asset.spawns) {
            const anchor = this.addAnchor(spawn, this.markers);
            const marker = new THREE.Group();
            marker.rotation.x = Math.PI / 2;
            marker.scale.setScalar(length);
            marker.renderOrder = 5;
            marker.add(new THREE.Mesh(this.disc, this.amber), new THREE.Mesh(this.arrow, this.amber));
            anchor.add(marker);
        }
        this.bounds.expandByObject(this.markers, true);
    }

    private addAnchor(item: LayoutAnchor, layer: THREE.Group) {
        const anchor = new THREE.Group();
        anchor.name = item.anchor;
        anchor.position.fromArray(item.translation);
        anchor.rotation.y = item.yaw;
        anchor.scale.setScalar(item.scale);
        this.anchors.set(item.id, anchor);
        layer.add(anchor);
        return anchor;
    }

    select(id: string) {
        const anchor = this.anchors.get(id);
        this.highlight.visible = !!anchor;
        if (anchor) {
            this.highlight.setFromObject(anchor);
        }
    }

    dispose() {
        this.root.removeFromParent();
        this.axes.dispose();
        this.highlight.dispose();
        this.amber.dispose();
        this.arrow.dispose();
        this.disc.dispose();
        this.models.traverse((node) => {
            if (node instanceof THREE.SkinnedMesh) {
                node.skeleton.dispose();
            }
        });
        for (const source of this.sources.values()) {
            source.dispose();
        }
    }
}

// Stand the arrow's 2D +Y along glTF +Z. Marker yaw comes directly from the empty.
function createFacingArrow() {
    const shape = new THREE.Shape()
        .moveTo(0, 1).lineTo(-.37, .52).lineTo(-.1, .52).lineTo(-.1, -.08)
        .lineTo(.1, -.08).lineTo(.1, .52).lineTo(.37, .52);
    return new THREE.ShapeGeometry(shape);
}
