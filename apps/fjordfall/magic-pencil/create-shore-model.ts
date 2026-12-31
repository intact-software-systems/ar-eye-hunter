import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

import type { Shore } from './shore.ts';

const granite = [0x65768b, 0x858c96, 0x556982, 0x8c8a84, 0x596175, 0x99a3a5];
const grass = [0x5a8328, 0x7da729, 0x98b631, 0xc8d944];

export function createShoreModel(shore: Shore): THREE.Group {
    const outline = shore.rim.map(({ x, z }) => new THREE.Vector2(x, z));
    const pieces = [createMeadow(outline)];
    for (const [index, start] of outline.entries()) {
        const end = outline[(index + 1) % outline.length];
        pieces.push(...createCliff(start, end, index), ...createPlants(start, end, shore));
    }
    const geometry = mergeGeometries(pieces);
    const { position } = geometry.attributes;
    const uv = new THREE.BufferAttribute(new Float32Array(position.count * 2), 2);
    for (let i = 0; i < position.count; i++) {
        const height = position.getY(i);
        uv.setXY(i, (position.getX(i) + height) * 0.2, (position.getZ(i) + height) * 0.2);
    }
    geometry.setAttribute('uv', uv);
    const texture = createMottle();
    const material = new THREE.MeshStandardMaterial({ map: texture, vertexColors: true, flatShading: true });
    material.addEventListener('dispose', function releaseTexture () {
        texture.dispose();
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.receiveShadow = true;
    const island = new THREE.Group();
    island.add(mesh, createReflection(outline));
    return island;
}

function createMeadow(outline: THREE.Vector2[]) {
    const positions: number[] = [];
    for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(outline, [])) {
        for (const index of [a, c, b]) {
            positions.push(outline[index].x, 0.22, outline[index].y);
        }
    }
    const meadow = new THREE.BufferGeometry();
    meadow.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    meadow.computeVertexNormals();
    return tint(meadow, 0xa4c645);
}

function createMottle() {
    const size = 96;
    const pixels = new Uint8Array(size * size * 4);
    for (let row = 0; row < size; row++) {
        for (let col = 0; col < size; col++) {
            const patch = noise(Math.floor(row / 4) * 24 + Math.floor(col / 4));
            const fine = noise(row * size + col);
            const light = 112 + patch * 72 + fine * 68;
            const offset = (row * size + col) * 4;
            pixels[offset] = Math.min(255, light * (0.8 + patch * 0.38));
            pixels[offset + 1] = light;
            pixels[offset + 2] = Math.min(255, light * (1.18 - patch * 0.36));
            pixels[offset + 3] = 255;
        }
    }
    const texture = new THREE.DataTexture(pixels, size, size);
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.magFilter = THREE.NearestFilter;
    texture.generateMipmaps = true;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.needsUpdate = true;
    return texture;
}

function noise(seed: number) {
    const wave = Math.sin(seed * 127.1 + 13.37) * 43758.5453;
    return wave - Math.floor(wave);
}

function createCliff(start: THREE.Vector2, end: THREE.Vector2, index: number) {
    const cliff: THREE.BufferGeometry[] = [];
    const along = end.clone().sub(start);
    const count = Math.ceil(along.length() / 0.23);
    const width = along.length() / count;
    const turn = -along.angle();
    const outward = new THREE.Vector2(along.y, -along.x).normalize();
    const wall = new THREE.BoxGeometry(along.length(), 0.29, 0.015).toNonIndexed();
    wall.rotateY(turn).translate((start.x + end.x) / 2, 0.073, (start.y + end.y) / 2);
    cliff.push(tint(wall, 0x384656));
    for (let i = 0; i < count; i++) {
        const seed = index * 103 + i;
        const center = start.clone().lerp(end, (i + 0.5) / count);
        const depth = 0.11 + 0.21 * noise(seed);
        const height = 0.075 + 0.135 * noise(seed + 7);
        const rock = center.clone().addScaledVector(outward, depth * 0.37);
        const block = new THREE.BoxGeometry(width + 0.025, height + 0.08, depth).toNonIndexed();
        block.rotateY(turn).translate(rock.x, (height - 0.08) / 2, rock.y);
        cliff.push(tint(block, granite[Math.floor(noise(seed + 14) * granite.length)]));
        const sod = new THREE.BoxGeometry(width + 0.005, 0.08, 0.09).toNonIndexed();
        sod.rotateY(turn).translate(center.x, 0.179 - 0.025 * noise(seed + 8), center.y);
        cliff.push(tint(sod, grass[Math.floor(noise(seed + 18) * grass.length)]));
        if (noise(seed + 19) > 0.57) {
            const ledge = center.clone().addScaledVector(outward, depth);
            const slab = new THREE.BoxGeometry(width * 0.8, 0.115, 0.17).toNonIndexed();
            slab.rotateY(turn + 0.09).translate(ledge.x, 0.004, ledge.y);
            cliff.push(tint(slab, 0x4a6279));
        }
    }
    return cliff;
}

function createPlants(start: THREE.Vector2, end: THREE.Vector2, shore: Shore) {
    const plants: THREE.BufferGeometry[] = [];
    const along = end.clone().sub(start);
    const inward = new THREE.Vector2(-along.y, along.x).normalize();
    const count = Math.ceil(along.length() / 0.22);
    for (let i = 0; i < count; i++) {
        const point = start.clone().lerp(end, (i + 0.5) / count);
        const seed = point.x * 7 + point.y * 3;
        if (noise(seed) < 0.38) {
            continue;
        }
        point.addScaledVector(inward, 0.05 + noise(seed + 1) * 0.23);
        if (
            !shore.contains({ x: point.x, z: point.y }) ||
            Math.hypot(point.x - shore.center.x, point.y - shore.center.z) < 0.5
        ) {
            continue;
        }
        for (let blade = -1; blade <= 1; blade++) {
            const height = 0.055 + noise(seed + blade) * 0.13;
            const stalk = new THREE.BoxGeometry(0.033, height, 0.028).toNonIndexed();
            stalk.rotateZ(blade * 0.43).translate(point.x - blade * 0.046, 0.212 + height / 2, point.y);
            plants.push(tint(stalk, grass[Math.floor(noise(seed + blade + 5) * grass.length)]));
        }
        if (noise(seed + 10) > 0.76) {
            const bloom = new THREE.BoxGeometry(0.072, 0.053, 0.072).toNonIndexed();
            bloom.translate(point.x, 0.27 + noise(seed) * 0.13, point.y);
            plants.push(tint(bloom, noise(seed + 23) > 0.5 ? 0xffdb4e : 0xfffbe0));
        }
    }
    return plants;
}

function tint(geometry: THREE.BufferGeometry, color: number) {
    geometry.deleteAttribute('uv');
    const position = geometry.attributes.position;
    const colors = new Float32Array(position.count * 3);
    const paint = new THREE.Color(color);
    for (let i = 0; i < position.count; i++) {
        const light = THREE.MathUtils.clamp(0.35 + position.getY(i) * 4.5, 0.21, 1);
        colors[i * 3] = paint.r * light;
        colors[i * 3 + 1] = paint.g * light;
        colors[i * 3 + 2] = paint.b * light;
    }
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    return geometry;
}

function createReflection(outline: THREE.Vector2[]) {
    const positions: number[] = [];
    const fade: number[] = [];
    const indices: number[] = [];
    for (const [index, point] of outline.entries()) {
        const before = outline[(index + outline.length - 1) % outline.length];
        const after = outline[(index + 1) % outline.length];
        const tangent = point.clone().sub(before).normalize().add(after.clone().sub(point).normalize()).normalize();
        positions.push(point.x, 0.003, point.y, point.x + tangent.y * 0.8, 0.003, point.y - tangent.x * 0.8);
        fade.push(0, 1);
        const a = index * 2;
        const b = (a + 2) % (outline.length * 2);
        indices.push(a, b, a + 1, b, b + 1, a + 1);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('fade', new THREE.Float32BufferAttribute(fade, 1));
    geometry.setIndex(indices);
    const material = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        vertexShader: `
            attribute float fade;
            varying vec3 water;
            void main(){
                water=vec3(position.xz,fade);
                gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
            }`,
        fragmentShader: `
            varying vec3 water;
            void main(){
                float wave=sin(water.y*93.+sin(water.x*5.))+0.6*sin(water.y*174.+water.x*4.);
                float shade=1.-smoothstep(.18,.98,water.z+wave*.085);
                vec3 tint=mix(vec3(.004,.032,.067),vec3(.14,.22,.25),max(0.,wave*.45));
                gl_FragColor=vec4(tint,shade*.73);
            }`
    });
    return new THREE.Mesh(geometry, material);
}
