import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { scenery } from '../friend/scenery.ts';

function oval(color: number, [x, y, z]: [number, number, number]) {
    const ball = new T.Mesh(new T.SphereGeometry(1, 16, 12), new T.MeshStandardMaterial({ color }));
    ball.scale.set(x, y, z);
    return ball;
}

export function blossom() {
    const flower = new T.Group();
    const stem = oval(0x218552, [.09, .7, .09]);
    stem.position.y = .55;
    flower.add(stem);
    for (let i = 0; i < 7; i++) {
        const angle = Math.PI * 2 * i / 7;
        const petal = oval(0xffb41f, [.19, .34, .16]);
        petal.rotation.z = -angle;
        petal.position.set(Math.sin(angle) * .34, 1.29 + Math.cos(angle) * .34, 0);
        flower.add(petal);
    }
    const seed = oval(0xfffa95, [.29, .29, .23]);
    seed.material.emissive.set(0xffcc32);
    seed.position.set(0, 1.29, .11);
    flower.add(seed);
    flower.rotation.x = -.35;
    return flower;
}

export class Channel {
    readonly model = new T.Group();
    readonly flower = blossom();
    readonly planks = new T.Group();
    readonly stones = new T.Group();
    readonly other = scenery();
    readonly home = scenery();
    private readonly glints: T.Mesh;

    constructor() {
        this.home.scale.setScalar(.7);
        this.other.scale.setScalar(.7);
        this.other.rotation.y = .65;
        this.other.traverse((object) => {
            if (object instanceof T.Mesh && object.material instanceof T.MeshStandardMaterial) {
                object.material.color.set(0xd5deff);
            }
        });
        this.home.position.x = -5;
        this.other.position.x = 5;
        this.flower.position.set(5.45, 0, -1.05);
        this.model.add(this.home, this.other, this.flower, this.planks, this.stones);
        for (let i = 0; i < 11; i++) {
            const plank = new T.Mesh(
                new T.BoxGeometry(.31, .14, 1.35),
                new T.MeshStandardMaterial({ color: i % 2 ? 0xf1a458 : 0xffc56b })
            );
            plank.position.set((i - 5) * .34, .04 + Math.sin(i * Math.PI / 10) * .13, 0);
            this.planks.add(plank);
        }
        for (let i = -1; i <= 1; i++) {
            const stone = oval(0x9ac856, [.52, .29, .58]);
            stone.position.set(i * 1.03, -.11, 0);
            this.stones.add(stone);
        }
        const strokes = [];
        for (let i = 1; i < 310; i++) {
            const x = 17 * Math.sin(i * 512.21);
            const z = 14 * Math.cos(i * 33.4);
            strokes.push(
                new T.CircleGeometry(1, 10).rotateX(-Math.PI / 2).scale(
                    .06 + .3 * (i % 7) / 7,
                    1,
                    .022 + .011 * (i % 3)
                ).translate(x, -.18, z)
            );
        }
        this.glints = new T.Mesh(
            mergeGeometries(strokes),
            new T.MeshBasicMaterial({ color: 0xe0ffff, transparent: true, opacity: .6 })
        );
        this.model.add(this.glints);
    }

    pose(t: number, { bridge, stones, found }: { bridge: boolean; stones: number; found: boolean; }) {
        this.flower.rotation.order = 'YXZ';
        this.flower.rotation.y = -this.model.rotation.y;
        this.glints.rotation.y = -this.model.rotation.y;
        this.glints.visible = this.other.visible;
        this.glints.position.x = .12 * Math.sin(t);
        this.planks.visible = bridge;
        this.stones.children.forEach((stone, i) => stone.visible = i < stones);
        this.flower.rotation.z = Math.sin(t * 2) * .11;
        this.flower.scale.setScalar(found ? 1.32 : 1 + .04 * Math.sin(t * 3));
    }
}
