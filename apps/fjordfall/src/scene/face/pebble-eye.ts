import * as THREE from 'three';

import type { ThreeRigidModels } from '../../../../../packages/game-assets/three/three-rigid-models.ts';

export class PebbleEye {
    readonly root = new THREE.Group();
    private readonly white = new THREE.Mesh(
        new THREE.CircleGeometry(.46, 20),
        new THREE.MeshBasicMaterial({ color: 0xfffced })
    );
    private readonly dot = new THREE.Mesh(
        new THREE.CircleGeometry(.22, 16),
        new THREE.MeshBasicMaterial({ color: 0x162644 })
    );
    private readonly fallbackIris: THREE.Mesh<THREE.CircleGeometry, THREE.MeshBasicMaterial>;
    private irisMaterial?: THREE.MeshStandardMaterial;
    private iris?: THREE.Mesh;
    private pupil?: THREE.Mesh;
    private readonly lifetime = new AbortController();

    constructor(tint: number) {
        this.fallbackIris = new THREE.Mesh(
            new THREE.CircleGeometry(.29, 20),
            new THREE.MeshBasicMaterial({ color: tint })
        );
        this.fallbackIris.position.z = .018;
        this.dot.position.z = .035;
        this.root.add(this.white, this.fallbackIris, this.dot);
    }

    async load(models: ThreeRigidModels, redraw: () => void) {
        const { signal } = this.lifetime;
        const { right: model } = await models.read('pebble-eye', 0, signal);
        if (signal.aborted || !model) {
            return;
        }
        const iris = model.root.getObjectByName('Iris');
        const pupil = model.root.getObjectByName('Pupil');
        if (
            !(iris instanceof THREE.Mesh) || !(iris.material instanceof THREE.MeshStandardMaterial) ||
            !(pupil instanceof THREE.Mesh)
        ) {
            model.dispose();
            return;
        }
        // All enamel shares one material in the GLB. Keep porcelain and highlights untinted.
        this.irisMaterial = iris.material.clone();
        this.irisMaterial.color.copy(this.fallbackIris.material.color);
        iris.material = this.irisMaterial;
        this.iris = iris;
        this.pupil = pupil;
        model.root.position.y = -.5;
        this.root.remove(this.white, this.fallbackIris, this.dot);
        this.root.add(model.root);
        this.pose(this.dot.position.x, this.dot.position.y, this.root.scale.y);
        redraw();
    }

    pose(x: number, y: number, open: number) {
        this.root.scale.y = open;
        this.dot.position.set(x, y, .035);
        this.fallbackIris.position.set(x, y, .018);
        if (this.iris && this.pupil) {
            this.iris.position.set(x, y, 0);
            this.pupil.position.set(x, y, 0);
        }
    }

    dispose() {
        this.lifetime.abort();
        this.irisMaterial?.dispose();
        this.white.geometry.dispose();
        this.white.material.dispose();
        this.fallbackIris.geometry.dispose();
        this.fallbackIris.material.dispose();
        this.dot.geometry.dispose();
        this.dot.material.dispose();
        this.root.removeFromParent();
    }
}
