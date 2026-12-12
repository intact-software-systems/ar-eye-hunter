import * as THREE from 'three';
import { clone } from 'three/addons/utils/SkeletonUtils.js';

import type { LayoutAnchor } from '../../packages/game-assets/layout.ts';
import type { LayoutCollisionBox } from '../../scripts/prepare-game-assets/read-game-layouts.ts';

import { InspectedModel, readStudioModel } from './inspected-model.ts';
import type { StudioLayout } from './vite.config.ts';

export class InspectedLayout {
    readonly asset: StudioLayout;
    readonly root = new THREE.Group();
    readonly models = new THREE.Group();
    readonly spawns = new THREE.Group();
    readonly interactions = new THREE.Group();
    readonly collisionBoxes = new THREE.Group();
    readonly bounds = new THREE.Box3();
    private readonly axes = new THREE.AxesHelper(1);
    private readonly highlight = new THREE.BoxHelper(this.models, 0xffde66);
    private readonly sources = new Map<string, InspectedModel>();
    private readonly boundedAnchors = new Map<string, THREE.Group>();
    private readonly edges = createBoxEdges();
    private readonly cyan = new THREE.LineBasicMaterial({ color: 0x54dcff, depthTest: false });
    private readonly selected = new THREE.LineBasicMaterial({ color: 0xff527d, depthTest: false });
    private readonly outlines = new Map<string, THREE.LineSegments>();
    private readonly diamond = createInteractionPointer();
    private readonly lilac = new THREE.MeshBasicMaterial({ color: 0xd0a4ff, side: THREE.DoubleSide, depthTest: false });
    private readonly arrow = createFacingArrow();
    private readonly amber = new THREE.MeshBasicMaterial({ color: 0xffaf70, side: THREE.DoubleSide, depthTest: false });
    private readonly disc = new THREE.RingGeometry(.32, .43, 32);

    constructor(asset: StudioLayout) {
        this.asset = asset;
        // A fitted proxy may coincide exactly with a selected model's bounds.
        this.highlight.renderOrder = 7;
        this.highlight.material.depthTest = false;
        this.root.add(this.models, this.spawns, this.interactions, this.collisionBoxes, this.axes, this.highlight);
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
            const marker = this.addMarker(spawn, this.spawns, length);
            marker.add(new THREE.Mesh(this.disc, this.amber), new THREE.Mesh(this.arrow, this.amber));
        }
        for (const interaction of this.asset.interactions) {
            const marker = this.addMarker(interaction, this.interactions, length);
            marker.add(new THREE.Mesh(this.diamond, this.lilac));
        }
        for (const box of this.asset.collisionBoxes) {
            const outline = new THREE.LineSegments(this.edges, this.cyan);
            outline.renderOrder = 6;
            this.outlines.set(box.id, outline);
            this.addAnchor(box, this.collisionBoxes).add(outline);
        }
        this.bounds.expandByObject(this.collisionBoxes, true);
        this.bounds.expandByObject(this.spawns, true);
        this.bounds.expandByObject(this.interactions, true);
    }

    private addMarker(item: LayoutAnchor, layer: THREE.Group, length: number) {
        const marker = new THREE.Group();
        // A glyph's local +Y points along the empty's glTF +Z.
        marker.rotation.x = Math.PI / 2;
        marker.scale.setScalar(length);
        marker.renderOrder = 5;
        this.addAnchor(item, layer).add(marker);
        return marker;
    }

    private addAnchor(item: LayoutAnchor | LayoutCollisionBox, layer: THREE.Group) {
        const anchor = new THREE.Group();
        anchor.name = item.anchor;
        anchor.position.fromArray(item.translation);
        anchor.rotation.y = item.yaw;
        if ('dimensions' in item) {
            anchor.scale.fromArray(item.dimensions);
        }
        else {
            anchor.scale.setScalar(item.scale);
            this.boundedAnchors.set(item.id, anchor);
        }
        layer.add(anchor);
        return anchor;
    }

    select(id: string) {
        const anchor = this.boundedAnchors.get(id);
        // Colour the wire itself so selection keeps the authored orientation.
        for (const [key, outline] of this.outlines) {
            outline.material = key === id ? this.selected : this.cyan;
        }
        this.highlight.visible = !!anchor;
        if (anchor) {
            this.highlight.setFromObject(anchor);
        }
    }

    dispose() {
        this.root.removeFromParent();
        this.axes.dispose();
        this.highlight.dispose();
        this.edges.dispose();
        this.cyan.dispose();
        this.selected.dispose();
        this.diamond.dispose();
        this.lilac.dispose();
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

function createBoxEdges() {
    const cube = new THREE.BoxGeometry();
    const edges = new THREE.EdgesGeometry(cube);
    cube.dispose();
    return edges;
}

function createInteractionPointer() {
    const diamond = new THREE.Shape().moveTo(0, .38).lineTo(-.38, 0).lineTo(0, -.38).lineTo(.38, 0);
    const pointer = new THREE.Shape().moveTo(0, .88).lineTo(-.38, .5).lineTo(-.26, .38).lineTo(0, .64).lineTo(.26, .38)
        .lineTo(.38, .5);
    return new THREE.ShapeGeometry([diamond, pointer]);
}

function createFacingArrow() {
    const shape = new THREE.Shape()
        .moveTo(0, 1).lineTo(-.37, .52).lineTo(-.1, .52).lineTo(-.1, -.08)
        .lineTo(.1, -.08).lineTo(.1, .52).lineTo(.37, .52);
    return new THREE.ShapeGeometry(shape);
}
