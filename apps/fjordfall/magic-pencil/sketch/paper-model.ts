import * as T from 'three';
import type { Point } from '../../creature/clay.ts';
import type { Part, Sketchbook } from './sketchbook.ts';
import { solid } from './solid.ts';

const paints = [0x3d7982, 0xcb623e, 0xeab860, 0x517462, 0xc8dce2, 0x775645];

function piece(part: Part, index: number, flat: boolean) {
    const color = paints[part.colorIndex ?? index % paints.length];
    const depth = flat ? .01 : part.depth;
    const shape = solid(part.points, depth);
    const surface = flat
        ? new T.MeshBasicMaterial({ color, transparent: true, opacity: .23, depthWrite: false })
        : new T.MeshStandardMaterial({ color, vertexColors: true, roughness: .72, flatShading: true });
    const body = new T.Mesh(shape, surface);
    body.position.z = index * .003;
    body.renderOrder = index;
    if (flat) {
        const rim = new T.BufferGeometry().setFromPoints(part.points.map((p) => new T.Vector3(p.x, p.y, .011)));
        const border = new T.LineLoop(rim, new T.LineBasicMaterial({ color: 0x123747 }));
        body.add(border);
    }
    return body;
}

function dispose(item: T.Object3D) {
    item.traverse((child) => {
        if (child instanceof T.Mesh || child instanceof T.Line) {
            child.geometry.dispose();
            child.material.dispose();
        }
    });
}

function inside(p: Point, polygon: readonly Point[]) {
    let result = false;
    for (const [i, a] of polygon.entries()) {
        const b = polygon[(i + 1) % polygon.length];
        if ((a.y > p.y) !== (b.y > p.y) && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x) {
            result = !result;
        }
    }
    return result;
}

export interface Contact {
    index: number;
    corner?: Point;
}

export class PaperModel {
    readonly group = new T.Group();
    private readonly book: Sketchbook;
    private meshes: T.Mesh[] = [];
    private bottom = 0;
    private height = 0;
    yaw = -.48;
    constructor(book: Sketchbook) {
        this.book = book;
    }
    build() {
        dispose(this.group);
        this.group.clear();
        const page = this.book.page;
        this.meshes = page.parts.map((part, i) => piece(part, i, !page.solid));
        for (const mesh of this.meshes) {
            this.group.add(mesh);
        }
        if (page.solid) {
            this.layer(page.parts);
        }
        const ys = page.parts.flatMap((part) => part.points.map((p) => p.y));
        this.bottom = Math.min(...ys, 0);
        this.height = Math.max(...ys, 0) - this.bottom;
    }
    private layer(parts: Part[]) {
        for (const [i, part] of parts.entries()) {
            let base = 0;
            for (let j = i - 1; j >= 0; j--) {
                const parent = parts[j];
                if (part.points.every((p) => inside(p, parent.points))) {
                    base = this.meshes[j].position.z + parent.depth / 2 + part.depth / 2 - .012;
                    break;
                }
            }
            this.meshes[i].position.z = base + i * .002;
        }
    }
    preview(index: number, part: Part) {
        const item = this.meshes[index];
        item.geometry.dispose();
        item.geometry = solid(part.points, part.depth);
        if (item.material instanceof T.MeshStandardMaterial) {
            item.material.emissive.setHex(0x163f3b);
        }
        this.layer(this.book.page.parts.map((old, i) => i === index ? part : old));
    }
    pose(game: { sheets: boolean; book: boolean; position: { x: number; z: number; }; }, clock: number) {
        const page = this.book.page;
        this.group.visible = game.sheets || (!game.book && page.solid);
        if (!this.group.visible) {
            return;
        }
        if (game.sheets) {
            this.group.position.set(0, 0, 0);
            this.group.scale.setScalar(1);
            this.group.rotation.set(page.solid ? .22 : 0, page.solid ? this.yaw : 0, 0);
            return;
        }
        const size = Math.min(.82, 1.85 / Math.max(this.height, .1));
        this.group.scale.setScalar(size);
        const bob = page.alive ? .09 * Math.sin(clock * 4) + .16 : 0;
        const { x, z } = game.position;
        this.group.position.set(page.alive ? x - .93 : 0, .23 - this.bottom * size + bob, page.alive ? z : -.6);
        this.group.rotation.set(0, -.4 + (page.alive ? .17 * Math.sin(clock * 2) : 0), 0);
    }
    hit(ray: T.Raycaster): Contact | undefined {
        const hit = ray.intersectObjects(this.meshes, false)[0];
        if (!hit) {
            return;
        }
        const index = this.meshes.indexOf(hit.object as T.Mesh);
        const contact = this.group.worldToLocal(hit.point);
        const points = this.book.page.parts[index].points;
        const xs = points.map((p) => p.x);
        const ys = points.map((p) => p.y);
        let distance = Math.min(
            .125,
            (Math.max(...xs) - Math.min(...xs)) * .22,
            (Math.max(...ys) - Math.min(...ys)) * .22
        );
        let corner: Point | undefined;
        for (const p of points) {
            const d = Math.hypot(contact.x - p.x, contact.y - p.y);
            if (d < distance) {
                corner = p;
                distance = d;
            }
        }
        return { index, corner };
    }
}
