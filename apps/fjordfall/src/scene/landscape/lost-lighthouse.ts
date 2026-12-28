import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

import type { RigidInstance, ThreeRigidModels } from '../../../../../packages/game-assets/three/three-rigid-models.ts';

const iron = 0x243547;
const ivory = 0xfff2ce;
const vermilion = 0xe44436;
const brass = 0xfbb448;
const lensHeight = 9;

export namespace LostLighthouse {
    export interface Frame {
        readonly powered: boolean;
        readonly reduced: boolean;
        readonly tick: number;
        readonly level: number;
    }
}

export class LostLighthouse {
    readonly root = new THREE.Group();
    private readonly models: ThreeRigidModels;
    private readonly redraw: () => void;
    private readonly tower: THREE.Mesh<THREE.BufferGeometry, THREE.MeshLambertMaterial>;
    private readonly windows: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
    private readonly crystal = new THREE.Mesh(new THREE.OctahedronGeometry(.64), new THREE.MeshBasicMaterial());
    private readonly sweep = createSweep();
    private readonly glow = createGlow();
    private readonly enamel = new Set<THREE.MeshStandardMaterial>();
    private detail?: number;
    private reservation?: AbortController;
    private lantern?: RigidInstance;
    private phase = 0;
    private tint = 0xffffff;
    private disposed = false;

    constructor(models: ThreeRigidModels, redraw: () => void) {
        this.models = models;
        this.redraw = redraw;
        const masonry: THREE.BufferGeometry[] = [];
        const glass: THREE.BufferGeometry[] = [];
        addLanding(masonry, glass);
        addTower(masonry, glass);
        addGallery(masonry);
        this.tower = new THREE.Mesh(
            mergeGeometries(masonry),
            new THREE.MeshLambertMaterial({
                flatShading: true,
                vertexColors: true
            })
        );
        this.windows = new THREE.Mesh(mergeGeometries(glass), new THREE.MeshBasicMaterial({ color: iron }));
        this.crystal.position.y = lensHeight;
        this.crystal.material.color.setHex(0x6fb5c3);
        this.root.add(this.tower, this.windows, this.crystal, this.sweep, this.glow);
    }

    play({ powered, tick, reduced, level }: LostLighthouse.Frame) {
        if (this.disposed) {
            return;
        }
        // The Blender Orrery makes one turn in six seconds, at 60 simulation ticks per second.
        this.phase = powered && !reduced ? tick % 360 / 360 : 0;
        this.tint = powered ? 0xffca6c : 0xb2d1de;
        this.windows.material.color.setHex(powered ? 0xffcf67 : iron);
        this.crystal.material.color.setHex(powered ? 0xfff4ac : 0x6fb5c3);
        this.sweep.visible = powered;
        this.glow.visible = powered;
        this.sweep.rotation.y = this.phase * 2 * Math.PI;

        const detail = level ? 3 - level : undefined;
        if (detail !== this.detail) {
            this.reservation?.abort();
            this.enamel.clear();
            this.lantern = undefined;
            this.crystal.visible = true;
            this.detail = detail;
            if (detail !== undefined) {
                this.reservation = new AbortController();
                void this.loadLantern(detail, this.reservation.signal);
            }
        }
        this.lantern?.pose('Orbit', this.phase, this.tint);
        for (const material of this.enamel) {
            material.emissiveIntensity = powered ? 1 : .08;
        }
    }

    private async loadLantern(detail: number, signal: AbortSignal) {
        const { right: lantern } = await this.models.read('atlas-beacon', detail, signal);
        if (signal.aborted || !lantern) {
            return;
        }
        if (!lantern.pose('Orbit', this.phase, this.tint)) {
            lantern.dispose();
            return;
        }
        this.lantern = lantern;
        lantern.root.traverse((node) => {
            if (node instanceof THREE.Mesh && node.material instanceof THREE.MeshStandardMaterial) {
                node.material.emissiveIntensity = this.sweep.visible ? 1 : .08;
                this.enamel.add(node.material);
            }
        });
        // Keep the exported pivot at the beam origin, with the Vault sunk into the gallery.
        lantern.root.position.y = lensHeight - 2.18;
        this.root.add(lantern.root);
        this.crystal.visible = false;
        this.redraw();
    }

    dispose() {
        if (this.disposed) {
            return;
        }
        this.disposed = true;
        this.root.removeFromParent();
        this.reservation?.abort();
        this.enamel.clear();
        this.glow.material.map?.dispose();
        this.glow.material.dispose();
        for (const mesh of [this.tower, this.windows, this.crystal, this.sweep]) {
            mesh.geometry.dispose();
            mesh.material.dispose();
        }
    }
}

function createGlow() {
    const pixels = new Uint8Array(64 * 64 * 4);
    for (let i = 0; i < 64 * 64; i++) {
        const radius = Math.hypot(i % 64 - 31.5, Math.floor(i / 64) - 31.5) / 32;
        pixels.set([255, 255, 255, Math.round(255 * Math.max(0, 1 - radius) ** 3)], 4 * i);
    }
    const map = new THREE.DataTexture(pixels, 64, 64);
    map.magFilter = THREE.LinearFilter;
    map.needsUpdate = true;
    const glow = new THREE.Sprite(
        new THREE.SpriteMaterial({
            map,
            color: 0xffbd48,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
            transparent: true
        })
    );
    glow.scale.set(7, 7, 1);
    glow.position.y = lensHeight;
    glow.visible = false;
    return glow;
}

function createSweep() {
    const geometry = new THREE.CylinderGeometry(.26, 2.7, 22, 24, 1, true);
    const points = geometry.getAttribute('position');
    const colors = new THREE.BufferAttribute(new Float32Array(points.count * 4), 4);
    for (let index = 0; index < points.count; index++) {
        colors.setXYZW(index, 1, .76, .29, points.getY(index) > 0 ? .46 : 0);
    }
    geometry.setAttribute('color', colors);
    geometry.translate(0, -11, 0).rotateZ(Math.PI / 2 - .15);
    const sweep = new THREE.Mesh(
        geometry,
        new THREE.MeshBasicMaterial({
            vertexColors: true,
            transparent: true,
            depthWrite: false,
            blending: THREE.AdditiveBlending,
            fog: false
        })
    );
    sweep.position.y = lensHeight;
    sweep.visible = false;
    return sweep;
}

function addLanding(masonry: THREE.BufferGeometry[], glass: THREE.BufferGeometry[]) {
    paint(masonry, new THREE.CylinderGeometry(1.9, 2.5, 1.5, 9).translate(0, -.1, 0), 0x586574);
    for (let index = 1; index <= 9; index++) {
        const rock = new THREE.DodecahedronGeometry(.67).scale(1, .7 + index % 3 * .25, 1.1);
        rock.rotateZ(index).translate(0, .07, 1.92).rotateY(index * Math.PI / 5);
        paint(masonry, rock, index % 2 ? 0x72818b : 0x485466);
    }
    for (let plank = 0; plank < 10; plank++) {
        paint(
            masonry,
            new THREE.BoxGeometry(1.65, .18, .25).translate(0, .58, 1.5 + plank * .265),
            plank % 2 ? 0xd78a49 : 0xb76939
        );
    }
    for (const x of [-.74, .74]) {
        for (const z of [2.15, 3.82]) {
            paint(masonry, new THREE.BoxGeometry(.18, 1.8, .18).translate(x, .19, z), 0x734738);
            paint(masonry, new THREE.BoxGeometry(.22, .11, .22).translate(x, 1.08, z), brass);
        }
        glass.push(new THREE.BoxGeometry(.17, .23, .17).translate(x, 1.24, 3.82));
        paint(masonry, new THREE.BoxGeometry(.26, .07, .26).translate(x, 1.39, 3.82), iron);
    }
}

function addTower(masonry: THREE.BufferGeometry[], glass: THREE.BufferGeometry[]) {
    paint(masonry, new THREE.CylinderGeometry(1.52, 1.68, .35, 16).translate(0, .77, 0), iron);
    for (let band = 0; band < 5; band++) {
        const radius = 1.45 - band * .1;
        const y = .9 + (band + .5) * 1.3;
        const stripe = new THREE.CylinderGeometry(radius - .1, radius, 1.3, 16, 1, true);
        paint(masonry, stripe.translate(0, y, 0), band % 2 ? vermilion : ivory);
        const firstWindow = band === 0 ? 1 : 0;
        for (let face = firstWindow; face < 4; face++) {
            const yaw = face * Math.PI / 2;
            const frame = new THREE.BoxGeometry(.43, .7, .15).translate(0, y, radius - .08);
            const pane = new THREE.BoxGeometry(.3, .52, .05).translate(0, y, radius);
            paint(masonry, frame.rotateY(yaw), iron);
            glass.push(pane.rotateY(yaw));
        }
    }
    paint(masonry, new THREE.BoxGeometry(.93, 1.65, .33).translate(0, 1.48, 1.38), iron);
    paint(masonry, new THREE.BoxGeometry(.72, 1.52, .08).translate(0, 1.44, 1.56), 0x197374);
    paint(masonry, new THREE.BoxGeometry(1.15, .14, .68).translate(0, 2.34, 1.46), vermilion);
    paint(masonry, new THREE.BoxGeometry(.1, .12, .09).translate(.23, 1.36, 1.63), brass);
    glass.push(new THREE.BoxGeometry(.4, .39, .06).translate(0, 1.85, 1.6));
}

function addGallery(masonry: THREE.BufferGeometry[]) {
    paint(masonry, new THREE.CylinderGeometry(1.44, .97, .37, 16).translate(0, 7.48, 0), iron);
    paint(masonry, new THREE.CylinderGeometry(1.5, 1.5, .14, 16).translate(0, 7.7, 0), brass);
    paint(masonry, new THREE.CylinderGeometry(.89, .89, .48, 16).translate(0, 8, 0), vermilion);
    for (let post = 0; post < 16; post++) {
        const yaw = post * Math.PI / 8;
        const rail = new THREE.BoxGeometry(.065, .66, .065).translate(0, 8.06, 1.4);
        paint(masonry, rail.rotateY(yaw), iron);
    }
    for (const corner of [1, 3, 5, 7]) {
        const mullion = new THREE.BoxGeometry(.11, 1.65, .11).translate(0, 9, .94);
        paint(masonry, mullion.rotateY(corner * Math.PI / 4), iron);
    }
    const handrail = new THREE.TorusGeometry(1.4, .055, 5, 16);
    paint(masonry, handrail.rotateX(Math.PI / 2).translate(0, 8.4, 0), iron);
    paint(masonry, new THREE.CylinderGeometry(1.22, 1.22, .14, 16).translate(0, 9.86, 0), iron);
    paint(masonry, new THREE.CylinderGeometry(.12, 1.21, .77, 16).translate(0, 10.29, 0), vermilion);
    paint(masonry, new THREE.CylinderGeometry(.04, .09, .67, 8).translate(0, 10.95, 0), iron);
    paint(masonry, new THREE.OctahedronGeometry(.17).translate(0, 11.28, 0), brass);
}

function paint(masonry: THREE.BufferGeometry[], geometry: THREE.BufferGeometry, hex: number) {
    const block = geometry.index ? geometry.toNonIndexed() : geometry;
    const count = block.getAttribute('position').count;
    const colors = new THREE.BufferAttribute(new Float32Array(count * 3), 3);
    const color = new THREE.Color(hex).multiplyScalar(1.75);
    for (let index = 0; index < count; index++) {
        colors.setXYZ(index, color.r, color.g, color.b);
    }
    block.setAttribute('color', colors);
    masonry.push(block);
}
