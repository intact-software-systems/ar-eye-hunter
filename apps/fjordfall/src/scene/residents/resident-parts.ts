import * as THREE from 'three';

import type { RigidInstance, ThreeRigidModels } from '../../../../../packages/game-assets/three/three-rigid-models.ts';

import { travelParts } from '../../abilities/travel/travel-parts.ts';
import { stripedFin } from '../creations/striped-fin.ts';
import { FaceExpression } from '../face/face-expression.ts';

export interface ResidentPose {
    readonly tick: number;
    readonly elapsed: number;
    readonly reduced: boolean;
    readonly night: boolean;
    readonly crossingMetres?: number;
}

interface Piece {
    readonly shape: 'round' | 'block' | 'fold' | 'stone' | 'drum' | 'ring';
    readonly color: number;
    readonly size: THREE.Vector3Tuple;
    readonly at: THREE.Vector3Tuple;
}

interface Mount {
    readonly hinge: THREE.Group;
    readonly fallback: THREE.Mesh;
}

const designs = {
    fin: { ...stripedFin, tint: 0xff8556 },
    ...travelParts
};

export class ResidentParts {
    readonly root = new THREE.Group();
    readonly face = new FaceExpression({ style: 'Pair', personality: 'Curious', tint: 0x41e3d1, flip: false }, .58);
    private readonly lifetime = new AbortController();
    private readonly shapes = {
        round: new THREE.SphereGeometry(.5, 12, 8),
        block: new THREE.BoxGeometry(),
        fold: new THREE.OctahedronGeometry(.5),
        stone: new THREE.DodecahedronGeometry(.55),
        drum: new THREE.CylinderGeometry(.5, .5, 1, 12),
        ring: new THREE.TorusGeometry(.4, .1, 6, 16)
    };
    private readonly paints = new Map<number, THREE.MeshLambertMaterial>();
    private readonly mounts: Record<keyof typeof designs, Mount[]> = { fin: [], wheels: [], wings: [] };
    private fin?: RigidInstance;
    private phase = 0;

    joint(parent: THREE.Group, at: THREE.Vector3Tuple, name: string) {
        const joint = new THREE.Group();
        joint.name = name;
        joint.position.set(...at);
        parent.add(joint);
        return joint;
    }

    piece(parent: THREE.Group, { shape, at, size, color }: Piece) {
        let paint = this.paints.get(color);
        if (!paint) {
            paint = new THREE.MeshLambertMaterial({ color, flatShading: true });
            this.paints.set(color, paint);
        }
        const mesh = new THREE.Mesh(this.shapes[shape], paint);
        mesh.position.set(...at);
        mesh.scale.set(...size);
        parent.add(mesh);
        return mesh;
    }

    mount(part: keyof typeof designs, hinge: THREE.Group, fallback: THREE.Mesh) {
        this.mounts[part].push({ hinge, fallback });
    }

    flick(phase: number) {
        this.phase = phase;
        this.fin?.pose('Flick', phase, designs.fin.tint);
    }

    async load(models: ThreeRigidModels, redraw: () => void) {
        await Promise.all([
            this.loadPart('fin', models, redraw),
            this.loadPart('wings', models, redraw),
            this.loadPart('wheels', models, redraw)
        ]);
    }

    private async loadPart(part: keyof typeof designs, models: ThreeRigidModels, redraw: () => void) {
        const mounts = this.mounts[part];
        if (!mounts.length) {
            return;
        }
        const { signal } = this.lifetime;
        const { asset, tint } = designs[part];
        const { right: model } = await models.read(asset, 0, signal);
        if (!model || signal.aborted) {
            return;
        }
        if (part === 'fin') {
            if (!model.pose('Flick', this.phase, tint)) {
                model.dispose();
                return;
            }
            this.fin = model;
        }
        else {
            model.tint(tint);
            if (part === 'wheels') {
                model.root.position.y = -.5;
            }
        }
        for (const [index, { hinge, fallback }] of mounts.entries()) {
            fallback.removeFromParent();
            hinge.add(index === 0 ? model.root : model.root.clone());
        }
        redraw();
    }

    dispose() {
        if (this.lifetime.signal.aborted) {
            return;
        }
        this.root.removeFromParent();
        this.lifetime.abort();
        this.face.dispose();
        for (const shape of Object.values(this.shapes)) {
            shape.dispose();
        }
        for (const paint of this.paints.values()) {
            paint.dispose();
        }
    }
}
