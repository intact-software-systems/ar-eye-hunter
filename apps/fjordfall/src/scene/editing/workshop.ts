import * as THREE from 'three';

import { computeSize, computeVolume } from '../../drawing/extrusion.ts';
import type { WorldObject } from '../../world/fjord-world.ts';

function backdrop() {
    const sky = document.createElement('canvas');
    sky.width = 1536;
    sky.height = 900;
    const ctx = sky.getContext('2d')!;
    const gradient = ctx.createLinearGradient(0, 0, 0, sky.height);
    gradient.addColorStop(0, '#354f6b');
    gradient.addColorStop(0.43, '#99b8ce');
    gradient.addColorStop(1, '#435f7a');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, sky.width, sky.height);
    for (const layer of [0, 1, 2]) {
        ctx.fillStyle = ['#e5eff637', '#617e9829', '#394e6633'][layer];
        for (let x = 0; x < sky.width; x += 16) {
            const slope = 140 * Math.sin(Math.PI * x / sky.width);
            const peak = 48 * Math.cos(x / 83 + layer) + 20 * Math.sin(x / 23);
            const top = Math.round((168 + 64 * layer + slope + peak) / 12) * 12;
            ctx.fillRect(x, top, 16, sky.height);
        }
    }
    const texture = new THREE.CanvasTexture(sky);
    texture.colorSpace = THREE.SRGBColorSpace;
    return texture;
}

function contactShadow() {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 128;
    const ctx = canvas.getContext('2d')!;
    const shade = ctx.createRadialGradient(64, 64, 4, 64, 64, 64);
    shade.addColorStop(0, '#0a192bc9');
    shade.addColorStop(0.6, '#0a192b70');
    shade.addColorStop(1, '#0a192b00');
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, 128, 128);
    const shadow = new THREE.Mesh(
        new THREE.PlaneGeometry(),
        new THREE.MeshBasicMaterial({
            map: new THREE.CanvasTexture(canvas),
            transparent: true,
            depthWrite: false
        })
    );
    shadow.rotation.x = -Math.PI / 2;
    return shadow;
}

export class Workshop extends THREE.Group {
    readonly sky = backdrop();
    private readonly platform = new THREE.Mesh(
        new THREE.BoxGeometry(),
        new THREE.MeshLambertMaterial({ color: 0x526d84 })
    );
    private readonly grid = new THREE.GridHelper(1, 32, 0x87a5bd, 0x7896ae);
    private readonly shadow = contactShadow();
    private readonly arrow = new THREE.Group();
    constructor() {
        super();
        const mint = new THREE.MeshBasicMaterial({ color: 0x63ffd4 });
        const shaft = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.008, 0.10), mint);
        const head = new THREE.Mesh(new THREE.ConeGeometry(0.066, 0.09, 4), mint);
        head.rotation.x = -Math.PI / 2;
        shaft.position.z = -0.06;
        head.position.z = -0.155;
        this.arrow.add(shaft, head);
        this.add(this.platform, this.grid, this.shadow, this.arrow);
    }
    frame(item: WorldObject) {
        const { width, height, depth } = computeSize(computeVolume(item.sketch), item.scale);
        const span = Math.max(width, height, depth);
        this.position.set(item.x, 0, item.z);
        this.rotation.y = item.turns * Math.PI / 2;
        this.platform.scale.set(span * 1.9, span * 0.08, span * 1.9);
        this.platform.position.y = -span * 0.042;
        this.grid.scale.setScalar(span * 1.9);
        this.grid.position.y = -span * 0.001;
        this.shadow.scale.set(width * 1.6, depth * 1.5 + width * 0.25, 1);
        const angle = item.forward * Math.PI / 2;
        const radius = (item.forward % 2 ? width : depth) / 2 + span * 0.04;
        this.arrow.rotation.y = angle;
        this.arrow.position.set(-Math.sin(angle) * radius, span * 0.008, -Math.cos(angle) * radius);
        this.arrow.scale.setScalar(span);
    }
}
