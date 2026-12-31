import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Outing } from './outing.ts';
import type { Shore } from './shore.ts';
import { jetty } from './walk.ts';

function bridge(shore: Shore) {
    const { x, z } = shore.center;
    const length = Math.hypot(x, z - jetty.z);
    const count = Math.ceil(length / .26);
    const pieces = [];
    for (let i = 0; i < count; i++) {
        const f = (i + .5) / count;
        const cx = x * f, cz = jetty.z + (z - jetty.z) * f;
        if (shore.contains({ x: cx, z: cz })) {
            continue;
        }
        const plank = new T.BoxGeometry(1.04 + .05 * Math.sin(i * 12), .12, length / count * .94);
        plank.rotateY(Math.atan2(-x, jetty.z - z)).translate(cx, .162, cz);
        pieces.push(plank);
    }
    return new T.Mesh(mergeGeometries(pieces), new T.MeshStandardMaterial({ color: 0xc68655 }));
}

export class Island {
    readonly group = new T.Group();
    private shown?: Shore;
    private link?: T.Mesh;
    private rise = 0;
    get lifting() {
        return this.rise > 0 && this.rise < 1;
    }
    show(game: Outing) {
        const next = game.islandPreview ?? game.shore;
        if (next !== this.shown) {
            this.group.traverse((object) => {
                if (object instanceof T.Mesh) {
                    object.geometry.dispose();
                    object.material.dispose();
                }
            });
            this.group.clear();
            this.shown = next;
            this.link = undefined;
            this.rise = game.islandPreview ? 0 : 1;
            if (next) {
                this.link = bridge(next);
                this.group.add(next.model(), this.link);
            }
        }
        if (this.link) {
            this.link.visible = !!game.shore;
            if (game.shore && this.rise === 0) {
                this.rise = .001;
            }
        }
    }
    lift(amount: number) {
        this.group.scale.y = .15 + .85 * amount;
        this.group.position.y = .4 * Math.sin(amount * Math.PI);
    }
    pose(dt: number) {
        if (this.lifting) {
            this.rise = Math.min(1, this.rise + dt * 1.8);
        }
        this.lift(this.rise);
    }
}
