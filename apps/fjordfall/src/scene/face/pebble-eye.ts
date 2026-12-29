import * as THREE from 'three';

import type { ThreeRigidModels } from '../../../../../packages/game-assets/three/three-rigid-models.ts';

import type { FaceDesign } from '../../world/fjord-world.ts';
import { disposeTree } from '../dispose-tree.ts';

function disc(radius: number, color: number, z: number) {
    const mesh = new THREE.Mesh(new THREE.CircleGeometry(radius, 20), new THREE.MeshBasicMaterial({ color }));
    mesh.position.z = z;
    return mesh;
}

export class PebbleEye {
    readonly root = new THREE.Group();
    private readonly white = disc(.46, 0xfffced, .045);
    private readonly dot = disc(.15, 0x162644, .095);
    private readonly fallbackIris: ReturnType<typeof disc>;
    private readonly glints = new THREE.Group();
    private irisMaterial?: THREE.MeshStandardMaterial;
    private iris?: THREE.Mesh;
    private pupil?: THREE.Mesh;
    private readonly lifetime = new AbortController();

    constructor({ tint, style, highlight }: Pick<FaceDesign, 'tint' | 'style' | 'highlight'>) {
        // An opaque, dark bezel outlines pale bodies even without a light probe.
        const rim = new THREE.Mesh(
            new THREE.CylinderGeometry(style === 'Lens' ? .59 : .51, .48, .14, 24),
            new THREE.MeshBasicMaterial({ color: 0x192b42 })
        );
        rim.rotation.x = Math.PI / 2;
        rim.position.z = -.04;
        if (style === 'Lens') {
            this.root.add(disc(.54, tint, .036));
        }
        this.fallbackIris = disc(.265, tint, .075);
        this.dot.name = 'Pupil';
        if (highlight !== 'None') {
            this.addGlint(-.045, .054, .058);
            if (highlight === 'Twin') {
                this.addGlint(.057, -.04, .038);
            }
        }
        this.root.add(rim, this.white, this.fallbackIris, this.dot, this.glints);
    }

    private addGlint(x: number, y: number, radius: number) {
        const gleam = disc(radius, 0xffffff, .112);
        gleam.name = 'Gleam';
        gleam.position.x = x;
        gleam.position.y = y;
        this.glints.add(gleam);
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
        // The GLB shares its enamel and bakes highlights into the pupil's vertex colours.
        this.irisMaterial = iris.material.clone();
        this.irisMaterial.color.copy(this.fallbackIris.material.color);
        iris.material = this.irisMaterial;
        pupil.material = this.dot.material;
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
        this.glints.position.set(x, y, 0);
        if (this.iris && this.pupil) {
            this.iris.position.set(x, y, 0);
            this.pupil.position.set(x, y, 0);
        }
        else {
            this.dot.position.set(x, y, .095);
            this.fallbackIris.position.set(x, y, .075);
        }
    }

    dispose() {
        this.lifetime.abort();
        this.irisMaterial?.dispose();
        this.root.add(this.white, this.fallbackIris, this.dot);
        disposeTree(this.root);
        this.root.removeFromParent();
    }
}
