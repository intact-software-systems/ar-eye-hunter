import * as THREE from 'three';
import { clone } from 'three/addons/utils/SkeletonUtils.js';

import type { LayoutAnchor } from '../../packages/game-assets/layout.ts';
import type { LayoutPose } from '../../scripts/prepare-game-assets/read-game-layouts.ts';

import { InspectedModel, readStudioModel } from './inspected-model.ts';
import type { StudioLayout } from './vite.config.ts';

export class InspectedLayout {
    readonly asset: StudioLayout;
    readonly root = new THREE.Group();
    readonly models = new THREE.Group();
    readonly spawns = new THREE.Group();
    readonly interactions = new THREE.Group();
    readonly collisionBoxes = new THREE.Group();
    readonly navigationSurfaces = new THREE.Group();
    readonly bounds = new THREE.Box3();
    private readonly axes = new THREE.AxesHelper(1);
    private readonly highlight = new THREE.BoxHelper(this.models, 0xffde66);
    private readonly sources = new Map<string, InspectedModel>();
    private readonly boundedAnchors = new Map<string, THREE.Group>();
    private readonly edges = createBoxEdges();
    private readonly plane = new THREE.PlaneGeometry().rotateX(-Math.PI / 2);
    private readonly border = new THREE.EdgesGeometry(this.plane);
    private readonly fill = new THREE.MeshBasicMaterial({
        color: 0x50ed97,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: .35,
        depthWrite: false
    });
    private readonly mint = new THREE.LineBasicMaterial({ color: this.fill.color, depthTest: false });
    private readonly cyan = new THREE.LineBasicMaterial({ color: 0x54dcff, depthTest: false });
    private readonly selected = new THREE.LineBasicMaterial({ color: 0xff527d, depthTest: false });
    private readonly outlines = new Map<string, { wire: THREE.LineSegments; normal: THREE.LineBasicMaterial; }>();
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
        this.root.add(
            this.models,
            this.spawns,
            this.interactions,
            this.collisionBoxes,
            this.navigationSurfaces,
            this.axes,
            this.highlight
        );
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
        this.addProposals();
    }

    private addProposals() {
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
            this.addAnchor(box, this.collisionBoxes).add(this.createOutline(box.id, this.edges, this.cyan));
        }
        for (const surface of this.asset.navigationSurfaces) {
            this.addAnchor(surface, this.navigationSurfaces).add(
                new THREE.Mesh(this.plane, this.fill),
                this.createOutline(surface.id, this.border, this.mint)
            );
        }
        this.bounds.expandByObject(this.navigationSurfaces, true);
        this.bounds.expandByObject(this.collisionBoxes, true);
        this.bounds.expandByObject(this.spawns, true);
        this.bounds.expandByObject(this.interactions, true);
    }

    private createOutline(id: string, edges: THREE.EdgesGeometry, normal: THREE.LineBasicMaterial) {
        const wire = new THREE.LineSegments(edges, normal);
        wire.renderOrder = 6;
        this.outlines.set(id, { wire, normal });
        return wire;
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

    private addAnchor(item: LayoutPose, layer: THREE.Group) {
        const anchor = new THREE.Group();
        anchor.name = item.anchor;
        anchor.position.fromArray(item.translation);
        anchor.rotation.y = item.yaw;
        if ('dimensions' in item) {
            const size = item.dimensions;
            if (size.length === 2) {
                anchor.scale.set(size[0], 1, size[1]);
            }
            else {
                anchor.scale.fromArray(size);
            }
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
        for (const [key, { wire, normal }] of this.outlines) {
            wire.material = key === id ? this.selected : normal;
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
        this.plane.dispose();
        this.border.dispose();
        this.fill.dispose();
        this.mint.dispose();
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
