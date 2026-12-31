import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

import { ThreeRigidModels } from '../../../packages/game-assets/three/three-rigid-models.ts';

import { createLandmark, type FjordLandmark } from '../src/scene/landscape/landmarks/fjord-landmarks.ts';
import { modelSource } from '../src/scene/model-source.ts';
import { Shore } from './shore.ts';

interface Site {
    readonly name: FjordLandmark;
    readonly x: number;
    readonly z: number;
    readonly yaw: number;
    readonly scale: number;
}

const tip = 3.35;
const span = 2.4;

export class Fjord {
    readonly model = new THREE.Group();
    private readonly pier = createPierSpan();
    private readonly dock = new THREE.Group();
    private readonly skiff = createSkiff();
    private readonly west = createIsland(2, 0.92);
    private readonly east = createIsland(2, 0.95);
    private readonly left = createIsland(2.8, 2.5);
    private readonly right = createIsland(2.9, 2.5);
    private readonly lifetime = new AbortController();

    constructor() {
        this.skiff.position.set(-1.96, 0, 5.03);
        this.skiff.rotation.y = 0.24;
        this.model.add(createLanterns());
        this.model.add(this.dock, this.skiff, this.west, this.east, this.left, this.right);
    }

    async load(): Promise<void> {
        const models = new ThreeRigidModels({ ...modelSource, fetch: globalThis.fetch });
        const { right } = await models.read('fjord-landmarks', 0, this.lifetime.signal);
        if (!right) {
            return;
        }
        this.west.add(createVillage(right.root, [
            { name: 'Lighthouse', x: 0.56, z: 0, yaw: 0.35, scale: 0.28 },
            { name: 'Boathouse', x: -0.64, z: 0.06, yaw: 0.42, scale: 0.24 },
            { name: 'FrostPine', x: -1.4, z: -0.22, yaw: 0.4, scale: 0.5 },
            { name: 'FrostPine', x: -0.15, z: -0.4, yaw: 0.2, scale: 0.36 },
            { name: 'Heather', x: 1.18, z: 0.21, yaw: 0, scale: 0.48 }
        ]));
        this.east.add(createVillage(right.root, [
            { name: 'Cabin', x: -0.31, z: 0.05, yaw: -0.43, scale: 0.31 },
            { name: 'FrostPine', x: 0.75, z: -0.31, yaw: 0.2, scale: 0.79 },
            { name: 'FrostPine', x: 1.29, z: 0.1, yaw: 0.5, scale: 0.53 },
            { name: 'FrostPine', x: -1.23, z: -0.15, yaw: 0.2, scale: 0.4 },
            { name: 'Fence', x: 0.49, z: 0.47, yaw: -0.18, scale: 0.31 }
        ]));
        this.left.add(createGrove(right.root, 1));
        this.right.add(createGrove(right.root, -1));
    }

    frame(width: number, height: number) {
        const bottom = height / (2 * Math.sin(0.74));
        const spans = Math.ceil((bottom + 1 - tip) / span);
        this.dock.clear();
        for (let i = 0; i < spans; i++) {
            const section = this.pier.clone();
            section.position.z = tip + i * span;
            this.dock.add(section);
        }

        const distance = Math.max(4.31, bottom * 0.51);
        const scale = Math.min(1.16, width * 0.091);
        this.west.position.set(-0.422 * width, 0, -distance);
        this.east.position.set(0.427 * width, 0, -distance - 0.16);
        this.west.scale.setScalar(scale);
        this.east.scale.setScalar(scale);
        this.left.position.set(-0.5 * width, 0, bottom * 0.9);
        this.right.position.set(0.5 * width, 0, bottom * 0.86);
        this.left.scale.setScalar(scale);
        this.right.scale.setScalar(scale);
    }

    pose(seconds: number) {
        this.skiff.position.y = 0.036 * Math.sin(1.73 * seconds);
        this.skiff.rotation.z = 0.045 * Math.cos(1.25 * seconds);
    }

    dispose() {
        this.lifetime.abort();
        this.model.traverse((part) => {
            if (part instanceof THREE.Mesh) {
                part.geometry.dispose();
                part.material.dispose();
            }
        });
        this.model.removeFromParent();
    }
}

function createGrove(source: THREE.Group, side: number) {
    return createVillage(source, [
        { name: 'FrostPine', x: 0.32 * side, z: -0.56, yaw: 0.25, scale: 1.14 },
        { name: 'FrostPine', x: 1.24 * side, z: -0.92, yaw: -0.62, scale: 0.69 },
        { name: 'FrostPine', x: 0.12 * side, z: 1.1, yaw: 0.1, scale: 0.86 },
        { name: 'Lantern', x: 1.9 * side, z: 0.48, yaw: -0.62 * side, scale: 0.55 },
        { name: 'Heather', x: 1.09 * side, z: 0.57, yaw: 0.12, scale: 0.76 },
        { name: 'Heather', x: 1.47 * side, z: 1.18, yaw: -0.24, scale: 0.52 }
    ]);
}

function createVillage(source: THREE.Group, sites: Site[]) {
    const village = new THREE.Group();
    for (const site of sites) {
        const landmark = createLandmark(source, site.name);
        if (!landmark) {
            continue;
        }
        const { root } = landmark;
        root.position.set(site.x, 0.215, site.z);
        root.rotation.y = site.yaw;
        root.scale.setScalar(site.scale);
        root.traverse((part) => {
            if (part instanceof THREE.Mesh) {
                part.castShadow = true;
                if (site.name === 'FrostPine') {
                    part.material = part.material.clone();
                    part.material.color.setHex(0x63b688);
                }
            }
        });
        village.add(root);
    }
    return village;
}

function createIsland(width: number, depth: number) {
    const rim = Array.from({ length: 23 }, (_, index) => {
        const angle = index * 2 * Math.PI / 23;
        const radius = 0.94 + 0.07 * Math.cos(5 * angle) + 0.047 * Math.sin(8 * angle);
        return { x: width * radius * Math.cos(angle), z: depth * radius * Math.sin(angle) };
    });
    const shore = Shore.draw(rim);
    if (!shore) {
        throw new Error('Invalid fjord shoreline');
    }
    const island = shore.model();
    const wash = new THREE.Mesh(
        new THREE.CircleGeometry(1, 32),
        new THREE.MeshBasicMaterial({ color: 0x64f5e2, transparent: true, opacity: 0.41, depthWrite: false })
    );
    wash.rotation.x = -Math.PI / 2;
    wash.scale.set(width + 0.41, depth + 0.38, 1);
    wash.position.y = -0.16;
    island.add(wash);
    return island;
}

function createPierSpan() {
    const pieces: THREE.BufferGeometry[] = [];
    const woods = [0xe6a565, 0xf3bd7e, 0xd98c57, 0xe9ac6c, 0xd59864, 0xf4b674];
    for (const [index, wood] of woods.entries()) {
        const z = 0.195 + index * 0.4;
        const board = new THREE.BoxGeometry(2.21 + 0.06 * Math.cos(index * 3), 0.14, 0.39);
        pieces.push(paint(board.translate(0, 0.15, z), wood));
        for (const x of [-0.84, 0.84]) {
            pieces.push(paint(new THREE.CylinderGeometry(0.026, 0.026, 0.012, 7).translate(x, 0.22, z), 0x684138));
        }
    }
    for (const x of [-1.04, 1.04]) {
        pieces.push(paint(new THREE.BoxGeometry(0.16, 0.19, span).translate(x, 0.02, span / 2), 0x763e2d));
        pieces.push(paint(new THREE.CylinderGeometry(0.14, 0.16, 0.87, 10).translate(x, 0.22, 0.2), 0x894c33));
        pieces.push(paint(new THREE.CylinderGeometry(0.121, 0.12, 0.02, 10).translate(x, 0.66, 0.2), 0xe6ae75));
        for (const y of [0.38, 0.435, 0.49]) {
            pieces.push(paint(new THREE.CylinderGeometry(0.164, 0.164, 0.049, 10).translate(x, y, 0.2), 0xf1cb89));
        }
        const rope = new THREE.QuadraticBezierCurve3(
            new THREE.Vector3(x, 0.46, 0.2),
            new THREE.Vector3(x, 0.09, 1.4),
            new THREE.Vector3(x, 0.46, 2.6)
        );
        pieces.push(paint(new THREE.TubeGeometry(rope, 14, 0.033, 6), 0xf2d397));
    }
    return createTimber(pieces);
}

function createSkiff() {
    const pieces: THREE.BufferGeometry[] = [];
    for (
        const [y, radius, color] of [[0, 0.39, 0xb73533], [0.1, 0.48, 0xed4d36], [0.2, 0.51, 0xffdfa2], [
            0.215,
            0.45,
            0x77392c
        ]]
    ) {
        const hull = new THREE.CylinderGeometry(radius, radius * 0.83, 0.11, 12).scale(1, 1, 2.34);
        pieces.push(paint(hull.translate(0, y, 0), color));
    }
    for (const z of [-0.45, 0, 0.45]) {
        pieces.push(paint(new THREE.BoxGeometry(0.82, 0.05, 0.16).translate(0, 0.29, z), 0xf6ab61));
    }
    for (const side of [-1, 1]) {
        const blade = new THREE.BoxGeometry(0.13, 0.048, 0.4).translate(0, 0, 0.64);
        const shaft = new THREE.BoxGeometry(0.045, 0.047, 1.41);
        for (const part of [blade, shaft]) {
            pieces.push(paint(part.rotateY(0.64 * side).translate(0, 0.35 + side * 0.028, 0), 0xffcd86));
        }
    }
    return createTimber(pieces);
}

function paint(geometry: THREE.BufferGeometry, color: number) {
    const colors = new Float32Array(geometry.attributes.position.count * 3);
    const pigment = new THREE.Color(color);
    for (let i = 0; i < colors.length; i += 3) {
        pigment.toArray(colors, i);
    }
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    return geometry;
}

function createTimber(pieces: THREE.BufferGeometry[]) {
    const mesh = new THREE.Mesh(
        mergeGeometries(pieces),
        new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true })
    );
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
}

function createLanterns() {
    const pieces: THREE.BufferGeometry[] = [];
    for (const x of [-1.04, 1.04]) {
        const z = tip + 0.2;
        pieces.push(paint(new THREE.CylinderGeometry(0.15, 0.13, 0.06, 8).translate(x, 0.69, z), 0x433142));
        pieces.push(paint(new THREE.CylinderGeometry(0.12, 0.12, 0.24, 8).translate(x, 0.84, z), 0xffe965));
        pieces.push(paint(new THREE.CylinderGeometry(0.05, 0.19, 0.12, 8).translate(x, 1.02, z), 0xaa3528));
        pieces.push(paint(new THREE.CylinderGeometry(0.035, 0.05, 0.06, 8).translate(x, 1.11, z), 0xe69732));
        for (const dx of [-0.095, 0.095]) {
            pieces.push(paint(new THREE.BoxGeometry(0.024, 0.24, 0.024).translate(x + dx, 0.84, z + 0.08), 0x552927));
        }
    }
    return createTimber(pieces);
}
