import * as T from 'three';
import type { ClayVolume } from './clay-volume.ts';
import { paintMask } from './features.ts';

import { blossom } from './channel.ts';
const sphere = new T.SphereGeometry(1, 20, 14);

function bead(color: number, [x, y, z]: [number, number, number]) {
    const mesh = new T.Mesh(sphere, new T.MeshStandardMaterial({ color }));
    mesh.scale.set(x, y, z);
    return mesh;
}

export class ClayFriend {
    readonly flower = blossom();
    readonly model = new T.Group();
    readonly body = new T.Mesh<T.BufferGeometry, T.MeshStandardMaterial>(
        new T.BufferGeometry(),
        new T.MeshStandardMaterial({ vertexColors: true, roughness: .72 })
    );
    private readonly eyes = [new T.Group(), new T.Group()];
    private readonly smile = bead(0x301f3b, [.067, .044, .027]);
    private readonly feet = [bead(0xfc7551, [.23, .16, .28]), bead(0xfc7551, [.23, .16, .28])];
    private floor = -1;
    private bounce = 1;

    constructor() {
        this.flower.scale.setScalar(.32);
        this.flower.visible = false;
        this.model.add(this.flower, this.body, ...this.eyes, this.smile, ...this.feet);
        for (const [i, eye] of this.eyes.entries()) {
            const iris = bead(0x231736, [.095, .132, .074]);
            const shine = bead(0xffffff, [.034, .034, .019]);
            shine.position.set(-.027, .048, .065);
            const cheek = bead(0xfc4f67, [.1, .051, .05]);
            cheek.position.set(i ? .105 : -.105, -.154, -.05);
            eye.add(iris, shine, cheek);
        }
    }

    show(volume: ClayVolume, ink: T.Vector3[], awake: boolean) {
        const mesh = volume.surface();
        this.body.geometry.dispose();
        this.body.geometry = mesh;
        mesh.computeBoundingBox();
        const bounds = mesh.boundingBox!;
        this.floor = bounds.min.y;
        this.bounce = T.MathUtils.clamp((bounds.max.y - this.floor) / (bounds.max.x - bounds.min.x), .5, 1.6);
        const centre = this.colorSkin(mesh, ink);
        this.placeFace(volume, awake, centre);
    }
    rememberFlower(found: boolean) {
        this.flower.visible = found;
    }

    private colorSkin(mesh: T.BufferGeometry, ink: T.Vector3[]) {
        const p = mesh.getAttribute('position');
        const flex = new Float32Array(p.count * 3);
        const colors = new Float32Array(p.count * 3);
        const color = new T.Color();
        const point = new T.Vector3();
        const berry = new T.Color(0xe4476b);
        const peach = new T.Color(0xff9950);
        const paint = new T.Color(0xffef9e);
        const painted = paintMask(ink);
        let face = -Infinity;
        const centre = new T.Vector3();
        for (let i = 0; i < p.count; i++) {
            point.fromBufferAttribute(p, i);
            flex[3 * i + 1] = .4 * Math.max(0, Math.abs(point.x) - .85);
            const score = point.z - .72 * Math.hypot(point.x, point.y - .08);
            if (score > face) {
                face = score;
                centre.copy(point);
            }
            color.copy(berry).lerp(peach, T.MathUtils.clamp(.54 + point.y * .48 + point.z * .15, 0, 1));
            if (painted(point)) {
                color.copy(paint);
            }
            color.toArray(colors, i * 3);
        }
        mesh.morphTargetsRelative = true;
        mesh.morphAttributes.position = [new T.BufferAttribute(flex, 3)];
        this.body.updateMorphTargets();
        mesh.setAttribute('color', new T.BufferAttribute(colors, 3));
        return centre;
    }
    private placeFace(volume: ClayVolume, awake: boolean, centre: T.Vector3) {
        const mesh = this.body.geometry;
        const bounds = mesh.boundingBox!;
        const vertices = mesh.getAttribute('position');
        for (let i = 0; i < vertices.count; i++) {
            if (vertices.getY(i) === bounds.max.y) {
                this.flower.position.fromBufferAttribute(vertices, i);
                break;
            }
        }
        const space = Math.min(.3, (bounds.max.x - bounds.min.x) * .17, Math.max(.1, centre.z * .46));
        for (const [i, eye] of this.eyes.entries()) {
            const x = centre.x + (i ? space : -space);
            let z = centre.z;
            for (let k = 30; k > 0; k--) {
                if (volume.sample({ x, y: centre.y, z: k / 32 }) >= 0) {
                    z = k / 32 + .035;
                    break;
                }
            }
            eye.position.set(x, centre.y, z);
            eye.scale.setScalar(space / .3);
            this.feet[i].position.set(i ? .33 : -.33, this.floor - .02, 0);
            this.feet[i].visible = awake;
        }
        this.smile.position.copy(centre);
        this.smile.position.y -= space * .39;
        this.smile.visible = awake;
    }

    pose(time: number, { awake, moving, flying = false }: { awake: boolean; moving: boolean; flying?: boolean; }) {
        this.body.morphTargetInfluences![0] = flying ? Math.sin(time * 12) : 0;
        const blink = awake ? Math.min(1, .08 + 12 * Math.abs(time % 4 - 3.74)) : .13;
        for (const [i, eye] of this.eyes.entries()) {
            eye.children[0].scale.y = .132 * blink;
            eye.children[1].visible = blink > .7;
            this.feet[i].position.z = moving ? .2 * Math.sin(time * 13 + i * Math.PI) : .05;
        }
        const breath = Math.sin(time * 3) * .022;
        this.model.scale.y = 1 + breath;
        this.model.rotation.z = moving ? .13 * Math.sin(time * 10) : breath;
        this.model.position.y = -this.floor + (awake ? .15 : 0) +
            (moving ? .22 * this.bounce * Math.abs(Math.sin(time * 6.5)) : 0);
    }
}
