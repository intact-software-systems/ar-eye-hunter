import * as THREE from 'three';

import type { ThreeRigidModels } from '../../../../../packages/game-assets/three/three-rigid-models.ts';

import { FaceExpression, pipEyes } from '../face/face-expression.ts';

export class PipKettle {
    readonly root = new THREE.Group();
    readonly face = new FaceExpression(pipEyes, .64);
    private readonly lifetime = new AbortController();
    private readonly shape = new THREE.SphereGeometry(1, 12, 8);
    private readonly enamel = new THREE.MeshLambertMaterial({ color: 0xf37a32 });
    private readonly trim = new THREE.MeshLambertMaterial({ color: 0x218f89 });
    private readonly fallback = new THREE.Group();
    private lid: THREE.Object3D;

    constructor() {
        const body = new THREE.Mesh(this.shape, this.enamel);
        body.position.set(-.044, .52, 0);
        body.scale.set(.52, .36, .43);
        const spout = body.clone();
        spout.position.set(.51, .62, 0);
        spout.rotation.z = -.8;
        spout.scale.set(.12, .32, .12);
        const cap = new THREE.Mesh(this.shape, this.trim);
        cap.position.set(-.044, .89, 0);
        cap.scale.set(.39, .1, .33);
        this.lid = new THREE.Group();
        this.lid.add(cap);
        for (const x of [-.25, .16]) {
            const boot = new THREE.Mesh(this.shape, this.trim);
            boot.position.set(x, .125, .06);
            boot.scale.set(.14, .125, .18);
            this.fallback.add(boot);
        }
        this.fallback.add(body, spout, this.lid);
        this.face.root.position.set(-.043616, .575, .427);
        this.root.add(this.fallback, this.face.root);
    }

    async load(models: ThreeRigidModels, redraw: () => void) {
        const { signal } = this.lifetime;
        const { right: model } = await models.read('pip-kettle', 0, signal);
        if (!model || signal.aborted) {
            return;
        }
        const lid = model.root.getObjectByName('Lid');
        if (!lid || !model.root.getObjectByName('Kettle')) {
            model.dispose();
            return;
        }
        lid.position.copy(this.lid.position);
        lid.rotation.copy(this.lid.rotation);
        this.lid = lid;
        this.fallback.removeFromParent();
        this.root.add(model.root);
        redraw();
    }

    wave(ticks: number, reduced: boolean) {
        const wave = Math.sin(Math.PI * Math.min(1, ticks / 84));
        this.root.position.y = 0;
        this.root.rotation.z = reduced ? .19 : .4 * wave * Math.sin(ticks * Math.PI / 21);
        this.tipLid(reduced ? -.4 : -.76 * wave);
    }

    react(ticks: number) {
        const hop = Math.sin(Math.PI * Math.min(1, ticks / 26));
        const peek = Math.sin(Math.PI * Math.min(1, Math.max(0, ticks - 5) / 40));
        this.root.position.y = .27 * hop;
        this.root.rotation.z = -.13 * hop;
        this.tipLid(-.85 * peek);
    }

    private tipLid(angle: number) {
        // The baked lid shares the body's origin. Keep the rear rim fixed during rotation.
        this.lid.rotation.x = angle;
        this.lid.position.set(0, .84, -.3).applyQuaternion(this.lid.quaternion).multiplyScalar(-1);
        this.lid.position.y += .84;
        this.lid.position.z -= .3;
    }

    dispose() {
        this.lifetime.abort();
        this.face.dispose();
        this.shape.dispose();
        this.enamel.dispose();
        this.trim.dispose();
    }
}
