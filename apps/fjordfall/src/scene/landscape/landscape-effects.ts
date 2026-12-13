import { createSeededRandom } from '@shared/random/create-seeded-random.ts';
import * as THREE from 'three';
import { COVE_GROUND } from '../../world/cove.ts';
import { createFjordWater } from './fjord-water.ts';
import { LandscapeBlocks } from './landscape-blocks.ts';

function distantPeaks() {
    const random = createSeededRandom(41);
    const blocks = new LandscapeBlocks();
    for (let i = 0; i < 56; i++) {
        const angle = i * Math.PI / 28;
        const x = 99 * Math.cos(angle);
        const z = 99 * Math.sin(angle) - 10;
        const peak = 41 + 19 * random() + 8 * Math.cos(5 * angle);
        for (let tier = 0; tier < 4; tier++) {
            const width = 20 - tier * 5;
            const height = peak - (3 - tier) * 5;
            blocks.add([x, height - 17, z], [width, 34, width], 0x8094ad);
            blocks.add([x, height, z], [width + 0.2, 2.5, width + 0.2], 0xdceafa);
        }
    }
    return blocks.createMesh(null);
}

function cloudBank(altitude: number) {
    const random = createSeededRandom(altitude);
    const blocks = new LandscapeBlocks();
    for (let i = 0; i < 11; i++) {
        const angle = random() * 2 * Math.PI;
        const radius = 61 + random() * 12;
        const x = radius * Math.cos(angle);
        const z = radius * Math.sin(angle) - 10;
        const y = altitude + random() * 7;
        blocks.add([x, y, z], [15 + random() * 10, 1.1, 7], 0xb8c7dd);
        for (let puff = -2; puff <= 2; puff++) {
            const height = 1 + random() * 6;
            blocks.add([x + puff * 3.1, y + height / 2, z], [5, height, 5 + random() * 3], 0xfff7ef);
        }
    }
    const mesh = blocks.createMesh(null);
    mesh.name = 'Cloud bank';
    return mesh;
}

function groundDetail() {
    const blocks = new LandscapeBlocks();
    const random = createSeededRandom(984);
    const [near, bridge, far] = COVE_GROUND;
    for (const bank of [near, far]) {
        for (let i = 0; i < 400; i++) {
            const x = bank.minX + random() * (bank.maxX - bank.minX);
            const z = bank.minZ + random() * (bank.maxZ - bank.minZ);
            if (Math.abs(x) > bridge.maxX) {
                blocks.add([x, 0.025, z], [0.055, 0.04 + random() * 0.13, 0.055], 0x7c9f38);
                blocks.add([x + 0.06, 0.027, z], [0.05, 0.11, 0.05], 0xb1c65a);
            }
            else if (Math.abs(x) > 1.1) {
                blocks.add([x, 0.01, z], [0.12, 0.03, 0.08], i % 2 ? 0x938372 : 0xd2b892);
            }
        }
    }
    return blocks.createMesh(null);
}

// Soft, baked ambient occlusion under the workshop walls and the bridge uprights.
function contactShadows() {
    const pixels = new Uint8Array(32 * 32 * 4);
    for (let i = 0; i < 32 * 32; i++) {
        const x = i % 32 - 15.5;
        const y = Math.floor(i / 32) - 15.5;
        const falloff = Math.max(0, 1 - Math.hypot(x, y) / 16);
        pixels.set([255, 255, 255, Math.round(155 * falloff ** 2)], 4 * i);
    }
    const map = new THREE.DataTexture(pixels, 32, 32);
    map.magFilter = THREE.LinearFilter;
    map.needsUpdate = true;
    const material = new THREE.MeshBasicMaterial({ color: 0x1c2430, transparent: true, depthWrite: false, map });
    const geometry = new THREE.PlaneGeometry(2.6, 2.6).rotateX(-Math.PI / 2);
    const mesh = new THREE.InstancedMesh(geometry, material, 20);
    let index = 0;
    const [, bridge] = COVE_GROUND;
    for (const x of [bridge.minX + 0.4, bridge.maxX - 0.4]) {
        for (let post = 0; post <= 4; post++) {
            const z = bridge.minZ + 0.4 + post * (bridge.maxZ - bridge.minZ - 0.8) / 4;
            mesh.setMatrixAt(index++, new THREE.Matrix4().makeScale(0.3, 1, 0.72).setPosition(x, 0.009, z));
        }
    }
    for (let i = 0; i < 10; i++) {
        mesh.setMatrixAt(index++, new THREE.Matrix4().makeTranslation(-17.5 + i, 2.669, -9.83));
    }
    return mesh;
}

export class LandscapeEffects {
    private readonly group = new THREE.Group();
    private readonly water = createFjordWater();
    private readonly lower = cloudBank(31);
    private readonly upper = cloudBank(51);
    private readonly mountains = distantPeaks();
    private readonly detail = groundDetail();
    private readonly shadows = contactShadows();
    private reduced = false;
    private disposed = false;

    constructor(scene: THREE.Scene) {
        this.group.visible = false;
        this.group.add(this.water, this.lower, this.upper, this.mountains, this.detail, this.shadows);
        scene.add(this.group);
    }

    configure(level: 0 | 1 | 2 | 3, cove: boolean, reduced: boolean) {
        this.group.visible = cove && level > 0;
        this.reduced = reduced;
        this.water.visible = level >= 2;
        this.water.material.uniforms.detail.value = level === 3 ? 1 : 0;
        this.mountains.visible = level >= 2;
        this.shadows.visible = level >= 2;
        this.upper.visible = level === 3;
        this.detail.visible = level === 3;
    }

    animate(seconds: number) {
        if (!this.group.visible || this.reduced) {
            return;
        }
        this.lower.position.x = 8 * Math.sin(seconds * 0.026);
        this.upper.position.x = 11 * Math.sin(seconds * 0.014);
        this.water.material.uniforms.time.value = seconds;
    }

    dispose() {
        if (this.disposed) {
            return;
        }
        this.disposed = true;
        this.group.removeFromParent();
        this.shadows.material.map?.dispose();
        for (const mesh of [this.water, this.lower, this.upper, this.mountains, this.detail, this.shadows]) {
            if (mesh instanceof THREE.InstancedMesh) {
                mesh.dispose();
            }
            mesh.geometry.dispose();
            for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
                material.dispose();
            }
        }
        this.group.clear();
    }
}
