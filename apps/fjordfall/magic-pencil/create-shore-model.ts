import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

import type { Shore, Spot } from './shore.ts';

const layers = [
    { y: 0.22, width: 0 },
    { y: 0.17, width: 0.055, color: 0xb9db68 },
    { y: 0.11, width: 0.07, color: 0x73a44e },
    { y: 0.052, width: 0.205, color: 0xffd99b },
    { y: -0.12, width: 0.25, color: 0x82858b }
];

export function createShoreModel(shore: Shore): THREE.Group {
    const outline = shore.rim.map(({ x, z }) => new THREE.Vector2(x, z));
    const positions: number[] = [];
    const colors: number[] = [];
    const rings = outline.map((_, index) => computeProfile(outline, index));
    for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(outline, [])) {
        for (const index of [a, c, b]) {
            positions.push(...rings[index][0].toArray());
            const color = new THREE.Color(0xa8d867).multiplyScalar(1 + 0.07 * Math.sin(index * 9));
            colors.push(...color.toArray());
        }
    }
    for (const [index, ring] of rings.entries()) {
        const next = rings[(index + 1) % rings.length];
        for (let row = 1; row < layers.length; row++) {
            const color = new THREE.Color(layers[row].color).multiplyScalar(1 + 0.08 * Math.cos(index * 3.7));
            for (const point of [ring[row - 1], next[row - 1], ring[row], next[row - 1], next[row], ring[row]]) {
                positions.push(...point.toArray());
                colors.push(...color.toArray());
            }
        }
    }

    const land = new THREE.BufferGeometry();
    land.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    land.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    land.computeVertexNormals();
    const geometry = mergeGeometries([land, ...createGroundCover(shore)]);
    const island = new THREE.Group();
    const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true }));
    mesh.receiveShadow = true;
    island.add(mesh);
    return island;
}

function computeProfile(outline: THREE.Vector2[], index: number): THREE.Vector3[] {
    const point = outline[index];
    const previous = outline[(index + outline.length - 1) % outline.length];
    const next = outline[(index + 1) % outline.length];
    const tangent = point.clone().sub(previous).normalize().add(next.clone().sub(point).normalize()).normalize();
    const scale = 1 + 0.14 * Math.cos(index * 4);
    return layers.map(({ width, y }) =>
        new THREE.Vector3(point.x + tangent.y * width * scale, y, point.y - tangent.x * width * scale)
    );
}

function createGroundCover(shore: Shore): THREE.BufferGeometry[] {
    const details: THREE.BufferGeometry[] = [];
    const stride = Math.max(1, Math.ceil(shore.rim.length / 24));
    for (let index = 0; index < shore.rim.length; index += stride) {
        const { x, z } = shore.rim[index];
        const dx = shore.center.x - x;
        const dz = shore.center.z - z;
        const distance = Math.hypot(dx, dz);
        if (distance < 0.7) {
            continue;
        }
        if (index / stride % 3 === 0) {
            details.push(createPebble({ x: x - dx * 0.18 / distance, z: z - dz * 0.18 / distance }, 0.16, 0x85959f));
            details.push(
                createPebble({ x: x - dx * 0.24 / distance + 0.12, z: z - dz * 0.24 / distance }, 0.09, 0xabb3ae)
            );
            continue;
        }
        const spot = { x: x + dx * 0.25 / distance, z: z + dz * 0.25 / distance };
        if (shore.contains(spot)) {
            details.push(...createFlower(spot, index / stride % 3 === 1 ? 0xfffcdf : 0xffa0a6));
        }
    }
    return details;
}

function createPebble({ x, z }: Spot, radius: number, color: number): THREE.BufferGeometry {
    const rock = new THREE.IcosahedronGeometry(radius).scale(1.2, 0.84, 1).translate(x, 0.036, z);
    return tint(rock, color);
}

function createFlower({ x, z }: Spot, color: number): THREE.BufferGeometry[] {
    const stem = new THREE.CylinderGeometry(0.012, 0.018, 0.12, 5).toNonIndexed().translate(x, 0.28, z);
    const bloom = [tint(stem, 0x639742), tint(new THREE.IcosahedronGeometry(0.035).translate(x, 0.35, z), 0xffc649)];
    for (let i = 0; i < 5; i++) {
        const angle = i * Math.PI * 2 / 5;
        const petal = new THREE.IcosahedronGeometry(0.042).scale(1, 0.6, 1);
        petal.translate(x + Math.cos(angle) * 0.048, 0.337, z + Math.sin(angle) * 0.048);
        bloom.push(tint(petal, color));
    }
    return bloom;
}

function tint(geometry: THREE.BufferGeometry, color: number): THREE.BufferGeometry {
    geometry.deleteAttribute('uv');
    const colors = new Float32Array(geometry.attributes.position.count * 3);
    const paint = new THREE.Color(color);
    for (let offset = 0; offset < colors.length; offset += 3) {
        paint.toArray(colors, offset);
    }
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    return geometry;
}
