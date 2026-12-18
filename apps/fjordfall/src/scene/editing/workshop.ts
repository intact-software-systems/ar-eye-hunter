import * as THREE from 'three';

import { computeSize, computeVolume } from '../../drawing/extrusion.ts';
import type { Brush } from '../../drawing/sculpt/block-stroke.ts';
import type { WorldObject } from '../../world/fjord-world.ts';

function backdrop() {
    const sky = document.createElement('canvas');
    sky.width = 1536;
    sky.height = 900;
    const context = sky.getContext('2d')!;
    const gradient = context.createLinearGradient(0, 0, 0, sky.height);
    gradient.addColorStop(0, '#354f6b');
    gradient.addColorStop(0.43, '#99b8ce');
    gradient.addColorStop(1, '#435f7a');
    context.fillStyle = gradient;
    context.fillRect(0, 0, sky.width, sky.height);
    for (const layer of [0, 1, 2]) {
        context.fillStyle = ['#e5eff637', '#617e9829', '#394e6633'][layer];
        for (let x = 0; x < sky.width; x += 16) {
            const slope = 140 * Math.sin(Math.PI * x / sky.width);
            const peak = 48 * Math.cos(x / 83 + layer) + 20 * Math.sin(x / 23);
            const top = Math.round((168 + 64 * layer + slope + peak) / 12) * 12;
            context.fillRect(x, top, 16, sky.height);
        }
    }
    const texture = new THREE.CanvasTexture(sky);
    texture.colorSpace = THREE.SRGBColorSpace;
    return texture;
}

function createDrawingPaper() {
    const sheet = document.createElement('canvas');
    sheet.width = sheet.height = 512;
    const pen = sheet.getContext('2d')!;
    pen.fillStyle = '#fff7df';
    pen.fillRect(0, 0, 512, 512);
    pen.fillStyle = '#bcd2d7';
    for (let line = 16; line < 512; line += 24) {
        pen.fillRect(line, 0, 1, 512);
        pen.fillRect(0, line, 512, 1);
    }
    pen.fillStyle = '#eb9986';
    pen.fillRect(38, 0, 2, 512);
    for (let y = 34; y < 512; y += 48) {
        pen.fillStyle = '#395571';
        pen.fillRect(10, y, 12, 14);
        pen.fillStyle = '#7896ae';
        pen.fillRect(0, y + 3, 17, 6);
    }
    const map = new THREE.CanvasTexture(sheet);
    map.colorSpace = THREE.SRGBColorSpace;
    const paper = new THREE.Mesh(
        new THREE.PlaneGeometry(),
        new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false })
    );
    paper.visible = false;
    return paper;
}

function contactShadow() {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 128;
    const context = canvas.getContext('2d')!;
    const shade = context.createRadialGradient(64, 64, 4, 64, 64, 64);
    shade.addColorStop(0, '#0a192bc9');
    shade.addColorStop(0.6, '#0a192b70');
    shade.addColorStop(1, '#0a192b00');
    context.fillStyle = shade;
    context.fillRect(0, 0, 128, 128);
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
    readonly floor = new THREE.Group();
    private readonly paper = createDrawingPaper();
    private span = 0;
    private height = 0;
    private depth = 0;
    private readonly platform = new THREE.Mesh(
        new THREE.BoxGeometry(),
        new THREE.MeshLambertMaterial({ color: 0x526d84 })
    );
    private readonly grid = new THREE.GridHelper(1, 32, 0x87a5bd, 0x7896ae);
    private readonly shadow = contactShadow();
    private readonly arrow = new THREE.Group();
    private readonly mirror = new THREE.Mesh(
        new THREE.BoxGeometry(),
        new THREE.MeshBasicMaterial({
            color: 0xffdb59,
            transparent: true,
            opacity: .32,
            depthTest: false,
            depthWrite: false
        })
    );

    constructor() {
        super();
        const mint = new THREE.MeshBasicMaterial({ color: 0x63ffd4 });
        const shaft = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.008, 0.10), mint);
        const head = new THREE.Mesh(new THREE.ConeGeometry(0.066, 0.09, 4), mint);
        head.rotation.x = -Math.PI / 2;
        shaft.position.z = -0.06;
        head.position.z = -0.155;
        this.arrow.add(shaft, head);
        this.floor.add(this.platform, this.grid, this.shadow, this.arrow);
        this.mirror.visible = false;
        this.mirror.renderOrder = 1;
        const border = new THREE.LineSegments(
            new THREE.EdgesGeometry(this.mirror.geometry),
            new THREE.LineBasicMaterial({ color: 0xffdb59, transparent: true, depthTest: false, depthWrite: false })
        );
        border.renderOrder = 2;
        this.mirror.add(border);
        this.add(this.floor, this.paper, this.mirror);
    }
    frame(item: WorldObject) {
        const { width, height, depth } = computeSize(computeVolume(item.sketch), item.scale);
        const span = Math.max(width, height, depth);
        this.span = span;
        this.height = height;
        this.depth = depth;
        this.paper.scale.set(width + .28 * span, Math.max(height + .28 * span, .68 * span), 1);
        this.paper.position.y = height / 2;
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

    showMirror(axis: Brush['mirror']) {
        if (axis === 'Off' && !this.mirror.visible) {
            return false;
        }
        this.mirror.visible = axis !== 'Off';
        this.mirror.position.y = this.height / 2;
        const thin = this.span * .012;
        const edge = this.span * 1.08;
        this.mirror.scale.set(
            axis === 'Width' ? thin : edge,
            axis === 'Height' ? thin : edge,
            axis === 'Depth' ? thin : edge
        );
        return true;
    }

    reveal(mesh: THREE.Group, progress: number) {
        const thickness = Math.max(.015, progress);
        const lift = 4 * progress * (1 - progress);
        mesh.scale.z = mesh.scale.x * thickness;
        mesh.position.y = this.height * .105 * lift;

        this.paper.visible = progress < .74;
        this.paper.material.opacity = 1 - THREE.MathUtils.smoothstep(progress, .2, .74);
        this.paper.position.z = -this.depth * thickness / 2 - this.span * (.01 + .42 * progress);
        this.floor.position.y = -.24 * this.span * (1 - THREE.MathUtils.smoothstep(progress, .22, .76));
        this.arrow.visible = !this.paper.visible;
        this.shadow.material.opacity = 1 - .4 * lift;
    }
}
