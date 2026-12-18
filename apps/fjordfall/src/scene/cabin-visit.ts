import * as THREE from 'three';

import type { CompanionHouse } from '../world/companion-choice.ts';
import { cabinFurniture, cabinScale, setCabinGate } from './companion-house.ts';
import type { CreationMesh } from './creations/creation-mesh.ts';

type Sitter = Pick<CreationMesh, 'root' | 'item'>;

interface SeatFit {
    readonly span: number;
    readonly base: THREE.Vector3;
}

const fits = new WeakMap<Sitter, SeatFit>();

function measure(sitter: Sitter) {
    const cached = fits.get(sitter);
    if (cached) {
        return cached;
    }
    // Include mounted parts without baking the current world yaw or play scale into the fit.
    const { root } = sitter;
    root.updateWorldMatrix(true, true);
    const inverse = root.matrixWorld.clone().invert();
    const local = new THREE.Matrix4();
    const bounds = new THREE.Box3();
    const part = new THREE.Box3();
    root.traverseVisible((node) => {
        if (node instanceof THREE.Mesh) {
            const source = node instanceof THREE.InstancedMesh ? node : node.geometry;
            if (!source.boundingBox) {
                source.computeBoundingBox();
            }
            local.multiplyMatrices(inverse, node.matrixWorld);
            bounds.union(part.copy(source.boundingBox).applyMatrix4(local));
        }
    });
    const size = bounds.getSize(new THREE.Vector3());
    const fit = {
        span: Math.max(.001, size.x, size.y, size.z),
        base: bounds.getCenter(new THREE.Vector3()).setY(bounds.isEmpty() ? 0 : bounds.min.y)
    };
    fits.set(sitter, fit);
    return fit;
}

export class CabinVisit {
    private readonly house: THREE.Group;
    private readonly furniture: ReturnType<typeof cabinFurniture>;
    private readonly away: boolean;
    private readonly point = new THREE.Vector3();
    private readonly offset = new THREE.Vector3();

    constructor(house: THREE.Group, design: CompanionHouse, away: boolean) {
        this.house = house;
        this.furniture = cabinFurniture(design);
        this.away = away;
    }

    present(owner: Sitter, guest: Sitter | undefined, greeting: number) {
        const { x, z } = owner.root.position;
        const home = this.house.position;
        const distance = Math.hypot(x - home.x, z - home.z);
        const opening = this.away ? 1 : Math.max(greeting, Math.min(1, distance / .42));
        setCabinGate(this.house, opening);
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
        const fit = measure(sitter);
        const scale = seat.span * cabinScale / fit.span;
        const point = this.house.localToWorld(this.point.set(seat.x, seat.y, seat.z));
        point.addScaledVector(this.offset.copy(fit.base).applyQuaternion(root.quaternion), -scale);
        root.position.lerp(point, weight);
        root.scale.setScalar(THREE.MathUtils.lerp(sitter.item.scale ?? 1, scale, weight));
    }
}
