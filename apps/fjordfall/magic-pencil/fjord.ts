import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const landing = 3.84;
const plankDepth = 0.3;
const planks = 8;
const span = planks * plankDepth;

export class Fjord {
    readonly model = new THREE.Group();
    private readonly grain = createGrain();
    private readonly timber = new THREE.Mesh(
        createSpan(),
        new THREE.MeshStandardMaterial({
            map: this.grain,
            vertexColors: true,
            roughness: 0.92
        })
    );
    private readonly reflection = createReflection();

    constructor() {
        this.timber.castShadow = true;
        this.timber.receiveShadow = true;
    }

    frame(width: number, height: number) {
        const reach = Math.max(45, Math.hypot(width, height) / Math.sin(0.45));
        const spans = Math.ceil((reach - landing) / span);
        this.model.clear();
        for (let i = 0; i < spans; i++) {
            const section = this.timber.clone();
            section.position.z = landing + i * span;
            this.model.add(section);
        }
        this.reflection.scale.y = spans * span;
        this.reflection.position.set(0, 0.008, landing + spans * span / 2);
        this.model.add(this.reflection);
    }

    pose(seconds: number) {
        this.reflection.material.uniforms.seconds.value = seconds;
    }

    dispose() {
        this.grain.dispose();
        this.timber.geometry.dispose();
        this.timber.material.dispose();
        this.reflection.geometry.dispose();
        this.reflection.material.dispose();
        this.model.removeFromParent();
    }
}

function createSpan() {
    const pieces: THREE.BufferGeometry[] = [];
    const woods = [0xf2bd8b, 0xd59969, 0xeeb180, 0xe2aa77, 0xd59c6d, 0xe7ad7c, 0xe0a46d, 0xf2bf8f];
    for (const [index, wood] of woods.entries()) {
        const z = (index + 0.5) * plankDepth;
        const board = new RoundedBoxGeometry(1.98, 0.126, 0.292, 1, 0.009);
        pieces.push(paint(board.translate(0, 0.157, z), wood, index));
        for (const x of [-0.79, 0.79]) {
            const nail = new THREE.CylinderGeometry(0.015, 0.018, 0.008, 6).translate(x, 0.22, z);
            pieces.push(paint(nail.toNonIndexed(), 0x57443d, 0));
        }
    }
    for (const x of [-1, 1]) {
        const joist = new RoundedBoxGeometry(span, 0.18, 0.18, 1, 0.008).rotateY(Math.PI / 2);
        pieces.push(paint(joist.translate(x * 0.78, 0.01, span / 2), 0x71452b, 5));
        const rim = new RoundedBoxGeometry(span, 0.09, 0.13, 1, 0.008).rotateY(Math.PI / 2);
        pieces.push(paint(rim.translate(x * 0.925, 0.255, span / 2), 0xd49962, 3));
        pieces.push(...createPost(x));
    }
    return mergeGeometries(pieces);
}

function createPost(x: number) {
    const z = 0.16;
    const pile = new RoundedBoxGeometry(0.94, 0.224, 0.224, 1, 0.011).rotateZ(Math.PI / 2);
    const cap = new RoundedBoxGeometry(0.262, 0.124, 0.262, 1, 0.01);
    const washer = new THREE.BoxGeometry(0.087, 0.009, 0.087).toNonIndexed();
    const bolt = new THREE.CylinderGeometry(0.021, 0.031, 0.023, 6).toNonIndexed();
    const tie = new THREE.CylinderGeometry(0.033, 0.037, 0.03, 6).rotateZ(Math.PI / 2).toNonIndexed();
    const pieces = [
        paint(pile.translate(x, 0.185, z), 0x94572e, 2),
        paint(cap.translate(x, 0.713, z), 0xda965c, 6),
        paint(washer.translate(x, 0.778, z), 0x635553, 5),
        paint(bolt.translate(x, 0.794, z), 0xbdb6a4, 0),
        paint(tie.translate(x * 1.115, 0.145, z), 0x8b8678, 3)
    ];
    for (const y of [0.494, 0.532, 0.57]) {
        const wrap = new THREE.TorusGeometry(0.154, 0.022, 6, 4).rotateX(Math.PI / 2).rotateY(Math.PI / 4);
        pieces.push(paint(wrap.toNonIndexed().translate(x, y, z), 0xc29c63, 2));
    }
    const rope = new THREE.QuadraticBezierCurve3(
        new THREE.Vector3(x, 0.54, z),
        new THREE.Vector3(x, 0.19, span / 2 + z),
        new THREE.Vector3(x, 0.54, span + z)
    );
    pieces.push(paint(new THREE.TubeGeometry(rope, 18, 0.023, 6).toNonIndexed(), 0xd3b17c, 1));
    return pieces;
}

function paint(geometry: THREE.BufferGeometry, color: number, row: number) {
    const { uv } = geometry.attributes;
    const colors = new Float32Array(uv.count * 3);
    const pigment = new THREE.Color(color);
    for (let i = 0; i < uv.count; i++) {
        pigment.toArray(colors, i * 3);
        uv.setY(i, (row + uv.getY(i)) / planks);
    }
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    return geometry;
}

function createGrain() {
    const size = 512;
    const pixels = new Uint8Array(size * size * 4);
    let seed = 792;
    let noise = 0.5;
    for (let y = 0; y < size; y++) {
        const board = Math.floor(y / 64);
        const knotX = 256 + 174 * Math.sin(board * 7);
        const knotY = y % 64 - 30 - 12 * Math.sin(board * 4);
        for (let x = 0; x < size; x++) {
            const radius = Math.hypot((x - knotX) * 0.37, knotY);
            const knot = Math.exp(-radius * radius / 125);
            const fiber = y + 1.8 * Math.sin(x / 59 + board) + knotY * knot * 2.7;
            const rings = Math.sin(fiber * 0.56 + Math.sin(fiber * 0.26));
            seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
            const fleck = seed / 4294967296;
            noise = noise * 0.89 + 0.11 * fleck;
            const wear = (noise - 0.5) * 251 + 38 * fleck;
            const edge = Math.min(y % 64, 63 - y % 64);
            const occlusion = 56 * Math.exp(-Math.min(x, size - 1 - x) / 32);
            const light = 188 + 29 * rings + 19 * Math.sin(fiber * 2.3) + wear - 102 * knot - 59 / (edge + 1) -
                occlusion;
            const offset = (y * size + x) * 4;
            pixels.fill(THREE.MathUtils.clamp(light, 0, 255), offset, offset + 3);
            pixels[offset + 3] = 255;
        }
    }
    const texture = new THREE.DataTexture(pixels, size, size);
    texture.generateMipmaps = true;
    texture.magFilter = THREE.LinearFilter;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.needsUpdate = true;
    return texture;
}

function createReflection() {
    const material = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        uniforms: { seconds: { value: 0 } },
        vertexShader: `
            varying vec3 world;
            void main() {
                world = (modelMatrix * vec4(position, 1.)).xyz;
                gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.);
            }`,
        fragmentShader: `
            varying vec3 world;
            uniform float seconds;
            void main() {
                float wave = sin(world.z * 68. + seconds * 2. + world.x * 3.)
                    + 0.55 * sin(world.z * 113. - seconds * 1.8);
                float x = abs(world.x + wave * .055);
                float post = mod(world.z - ${landing} + wave * .035, ${span});
                float shade = 1. - smoothstep(.81, 1.52, x);
                float mirror = (1. - smoothstep(.075, .22, abs(x - 1.))) * (1. - smoothstep(.14, .95, post));
                vec3 tint = mix(vec3(.009, .055, .087), vec3(.48, .25, .105), mirror * max(0., wave * .55));
                gl_FragColor = vec4(tint, shade * .52 + mirror * .32);
            }`
    });
    const reflection = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 1), material);
    reflection.rotation.x = -Math.PI / 2;
    return reflection;
}
