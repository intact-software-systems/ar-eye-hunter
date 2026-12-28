import * as THREE from 'three';

import { picnicAtMarket } from '../../games/picnic.ts';
import type { PlayFrame } from '../../play/solo-play.ts';
import { VillageWalk } from '../../play/village/village-walk.ts';
import type { FjordWorld } from '../../world/fjord-world.ts';
import { disposeTree } from '../dispose-tree.ts';
import type { PipKettle } from './pip-kettle.ts';
import type { ResidentEncounter } from './resident-encounter.ts';

interface BasketVisit {
    readonly pip: PipKettle;
    readonly root: THREE.Group;
    readonly frame: PlayFrame;
    readonly view: ResidentEncounter.View;
    readonly previous: number | undefined;
}
export class BasketDelivery extends THREE.Group {
    delivered = false;
    moving = false;
    private readonly packed: boolean;
    private readonly walk: VillageWalk;
    readonly destination = new THREE.Vector3(0, .9, -5);

    constructor(world: FjordWorld) {
        super();
        const market = world.objects.find((item) => item.id === 'market');
        if (market) {
            this.destination.set(market.x, .9, market.z);
        }
        this.packed = world.objects.some((item) => item.id === 'picnic-basket');
        this.walk = new VillageWalk(world);
        if (this.packed) {
            return;
        }
        const weave = new THREE.MeshLambertMaterial({ color: 0xffb834 });
        const tub = new THREE.Mesh(new THREE.CylinderGeometry(.31, .24, .29, 10), weave);
        const handle = new THREE.Mesh(new THREE.TorusGeometry(.25, .035, 6, 12, Math.PI), weave);
        handle.position.y = .11;
        this.add(tub, handle);
        for (const x of [-.12, .12]) {
            const apple = new THREE.Mesh(
                new THREE.SphereGeometry(.13, 8, 6),
                new THREE.MeshLambertMaterial({ color: x < 0 ? 0xeb3343 : 0x99db58 })
            );
            apple.position.set(x, .15, 0);
            this.add(apple);
        }
    }

    present({ pip, root, frame, view, previous }: BasketVisit) {
        const approach = this.place(root, frame, view) ? previous ?? frame.tick : undefined;
        if (approach !== undefined && !this.moving) {
            pip.wave(frame.tick - approach, view.reduced);
        }
        else {
            pip.react(Infinity);
        }
        pip.face.glance(this.destination, frame.tick, view.reduced);
        return approach;
    }

    place(root: THREE.Group, frame: PlayFrame, view: ResidentEncounter.View) {
        const point = this.packed ? this.findPicnic(frame) : this.walk.advance(frame.tick, frame.poses);

        this.delivered = point.delivered;
        this.moving = !point.delivered && point.z < 5;
        root.visible = true;
        root.scale.setScalar(.72);
        root.position.set(
            point.x,
            point.y + (this.moving && !view.reduced ? .06 * Math.abs(Math.sin(frame.tick * .17)) : 0),
            point.z
        );
        root.rotation.y = this.moving ? Math.PI : 0;
        this.position.set(-.68, point.delivered ? .15 : .42, .2);
        return view.walker && Math.hypot(view.walker.x - point.x, view.walker.z - point.z) < 5;
    }

    private findPicnic(frame: PlayFrame) {
        const basket = frame.poses.find((pose) => pose.id === 'picnic-basket');
        const market = frame.poses.find((pose) => pose.id === 'market');
        if (basket && market && picnicAtMarket(basket, market)) {
            return { x: market.x - .85, z: market.z + 1, y: 0, delivered: true };
        }
        return { x: 0, z: 5, y: 0, delivered: false };
    }

    dispose() {
        disposeTree(this);
    }
}
