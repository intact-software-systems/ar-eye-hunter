import * as THREE from 'three';

import type { CompanionHouse } from '../../../world/companion-choice.ts';
import { creationFit } from '../../creations/creation-fit.ts';
import type { CreationMesh } from '../../creations/creation-mesh.ts';
import {
    cabinFurniture,
    cabinScale,
    setCabinGate
} from './companion-house.ts';

type Sitter = Pick<CreationMesh, 'root' | 'item'>;

export class CabinVisit {
    private readonly house: THREE.Group;
    private readonly roof: THREE.Object3D | undefined;
    private readonly furniture: ReturnType<typeof cabinFurniture>;
    private readonly away: boolean;
    private readonly point = new THREE.Vector3();
    private readonly offset = new THREE.Vector3();

    constructor(house: THREE.Group, design: CompanionHouse, away: boolean) {
        this.house = house;
        this.roof = house.getObjectByName('Cabin roof');
        this.furniture = cabinFurniture(design);
        this.away = away;
    }

    present(owner: Sitter, guest: Sitter | undefined, greeting: number) {
        const { x, z } = owner.root.position;
        const home = this.house.position;
        const distance = Math.hypot(x - home.x, z - home.z);
        const opening = this.away ? 1 : Math.max(greeting, Math.min(1, distance / .42));
        setCabinGate(this.house, opening);
        if (this.roof) {
            this.roof.visible = this.away || !guest || greeting < .5 || distance >= .42;
        }
        if (this.away || distance >= .42) {
            return;
        }
        const { owner: seat, guest: spare } = this.furniture;
        if (seat) {
            this.settle(owner, seat, 1 - distance / .42);
        }
        if (guest && spare && greeting) {
            this.settle(guest, spare, greeting * (1 - distance / .42));
        }
    }

    private settle(sitter: Sitter, seat: NonNullable<typeof this.furniture.owner>, weight: number) {
        const { root } = sitter;
        const fit = creationFit(root);
        const scale = seat.span * cabinScale / fit.span;
        const point = this.house.localToWorld(this.point.set(seat.x, seat.y, seat.z));
        point.addScaledVector(this.offset.copy(fit.base).applyQuaternion(root.quaternion), -scale);
        root.position.lerp(point, weight);
        root.scale.setScalar(THREE.MathUtils.lerp(sitter.item.scale ?? 1, scale, weight));
    }
}
