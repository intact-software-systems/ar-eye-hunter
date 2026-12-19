import * as THREE from 'three';
import type { PlayFrame } from '../../play/solo-play.ts';
import { VillageWalk } from '../../play/village-walk.ts';
import type { FjordWorld } from '../../world/fjord-world.ts';
import { disposeTree } from '../dispose-tree.ts';
import type { ResidentEncounter } from './resident-encounter.ts';

export class BasketDelivery extends THREE.Group {
    delivered = false;
    moving = false;
    private readonly walk: VillageWalk;
    readonly destination = new THREE.Vector3(0, .9, -5);

    constructor(world: FjordWorld) {
        super();
        const market = world.objects.find((item) => item.id === 'market');
        if (market) {
            this.destination.set(market.x, .9, market.z);
        }
        this.walk = new VillageWalk(world);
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

    place(root: THREE.Group, frame: PlayFrame, view: ResidentEncounter.View) {
        const point = this.walk.advance(frame.tick, frame.poses);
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

    dispose() {
        disposeTree(this);
    }
}
