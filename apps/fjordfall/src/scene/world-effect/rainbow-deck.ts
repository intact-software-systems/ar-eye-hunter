import * as THREE from 'three';

import type { RainbowBridge } from '../../play/effects/rainbow-bridge.ts';
import type { CoveShore } from '../landscape/cove/add-shore.ts';

const stripes = [0xf45c69, 0xff9e44, 0xffdb60, 0x54d5a2, 0x48acea, 0x9a77ee];
const ivory = 0xfff3cb;
const shadow = 0x503f75;

export class RainbowDeck extends THREE.InstancedMesh<THREE.BoxGeometry, THREE.MeshBasicMaterial> {
    readonly bridge: RainbowBridge;
    private readonly shore: CoveShore | undefined;
    private readonly plank = new THREE.Object3D();
    private readonly color = new THREE.Color();

    constructor(bridge: RainbowBridge, shore: CoveShore | undefined) {
        const { start, end, length, width, floor } = bridge;
        const panels = Math.ceil(length / 1.6);
        const pairs = Math.max(1, Math.floor(length / 5));
        super(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial(), 1 + stripes.length + 4 + panels - 1 + pairs * 8);
        this.bridge = bridge;
        this.shore = shore;
        shore?.openLandings(start.x, width);
        this.position.set((start.x + end.x) / 2, floor, (start.z + end.z) / 2);
        this.rotation.y = Math.atan2(end.x - start.x, end.z - start.z);
        this.count = 0;

        this.board(shadow, [0, -.09, 0], [width, .18, length]);
        const lane = (width - .16) / stripes.length;
        for (const [i, tint] of stripes.entries()) {
            this.board(tint, [(i - 2.5) * lane, .016, 0], [lane, .032, length]);
        }
        for (const side of [-1, 1]) {
            this.board(ivory, [side * (width / 2 - .04), .024, 0], [.08, .048, length]);
            this.board(shadow, [side * (width / 2 - .09), .017, 0], [.02, .034, length]);
            for (let i = 0; i < pairs; i++) {
                const z = side * (i + .55) * length / (2 * pairs);
                this.chevron(side, z);
            }
        }
        for (let i = 1; i < panels; i++) {
            this.board(shadow, [0, .017, length * (i / panels - .5)], [width - .18, .034, .019]);
        }
    }

    override dispose() {
        this.shore?.restore();
        return super.dispose();
    }

    private chevron(direction: number, z: number) {
        for (const side of [-1, 1]) {
            this.plank.rotation.y = direction * side * .59;
            this.board(shadow, [side * .146, .019, z], [.43, .038, .14]);
            this.board(ivory, [side * .146, .021, z], [.38, .042, .086]);
        }
        this.plank.rotation.y = 0;
    }

    private board(tint: number, point: readonly [number, number, number], size: readonly [number, number, number]) {
        this.plank.position.set(...point);
        this.plank.scale.set(...size);
        this.plank.updateMatrix();
        this.setColorAt(this.count, this.color.setHex(tint));
        this.setMatrixAt(this.count++, this.plank.matrix);
    }
}
